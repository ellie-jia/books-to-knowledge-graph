import {
  EXHAUSTIVE_THEME_PAIR_LIMIT,
  connectionAgentSupplementPairSchema,
  MAX_CURATION_STAGE_INPUT_BYTES,
  MAX_CURATION_TOTAL_INPUT_BYTES,
  connectionCandidateSchema,
  connectionCandidateSetSchema,
  derivedThemeDocumentSchema,
  scopedThemeKey,
  scopedThemeRefSchema,
  type ConnectionCandidate,
  type ConnectionCandidateSet,
  type DerivedThemeDocument,
  type ScopedThemeRef,
} from "@bkg/schema";
import { canonicalJson, canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";

const ALGORITHM_VERSION = "1.0.0" as const;
const BUDGET_ERROR_CODE = "connection_theme_pair_budget_exceeded" as const;
const CONNECTION_CANDIDATES_RELATIVE_PATH =
  ".work/collections/{runId}/agent-curation/connections/requests/connection-candidates.json";

export type AgentSupplementThemePair = {
  readonly themeRefs: readonly [ScopedThemeRef, ScopedThemeRef];
  readonly reason: string;
};

export type ConnectionCandidateGenerationInput = {
  readonly documents: readonly DerivedThemeDocument[];
  /** The caller may provide the already-consumed portion of the total curation input. */
  readonly priorInputBytes?: number;
  /** Test and offline callers may use a stricter budget; production defaults are the schema constants. */
  readonly maxStageInputBytes?: number;
  readonly maxTotalInputBytes?: number;
  /** Kept injectable for boundary tests; the production default is EXHAUSTIVE_THEME_PAIR_LIMIT. */
  readonly exhaustiveThemePairLimit?: number;
};

export type ConnectionThemePairBudgetExceededDetails = {
  readonly code: typeof BUDGET_ERROR_CODE;
  readonly stage: "connections";
  readonly mode: "exhaustive" | "retrieval";
  readonly crossBookThemePairCount: number;
  readonly candidateCount: number;
  readonly encodedInputBytes: number;
  readonly totalInputBytes: number;
  readonly stageInputBudgetBytes: number;
  readonly totalInputBudgetBytes: number;
};

export class ConnectionThemePairBudgetExceededError extends Error {
  readonly code = BUDGET_ERROR_CODE;
  readonly stage = "connections" as const;
  readonly details: ConnectionThemePairBudgetExceededDetails;

  constructor(details: Omit<ConnectionThemePairBudgetExceededDetails, "code" | "stage">) {
    super("connection_theme_pair_budget_exceeded");
    this.name = "ConnectionThemePairBudgetExceededError";
    this.details = { code: BUDGET_ERROR_CODE, stage: "connections", ...details };
    Object.assign(this, this.details);
  }
}

function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const sharedLength = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const leftPoint = leftPoints[index]!.codePointAt(0)!;
    const rightPoint = rightPoints[index]!.codePointAt(0)!;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
  }
  return leftPoints.length - rightPoints.length;
}

function compareRefs(left: ScopedThemeRef, right: ScopedThemeRef): number {
  return compareCodePoints(scopedThemeKey(left), scopedThemeKey(right));
}

function assertPositiveBudget(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${label} 必须是正整数`);
  return value;
}

function assertNonNegativeBytes(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${label} 必须是非负整数`);
  return value;
}

function sortedDocuments(input: readonly DerivedThemeDocument[]): DerivedThemeDocument[] {
  const documents = input
    .map((document) => derivedThemeDocumentSchema.parse(document))
    .sort((left, right) => compareRefs(left.themeRef, right.themeRef));
  const seen = new Set<string>();
  for (const document of documents) {
    const key = scopedThemeKey(document.themeRef);
    if (seen.has(key)) throw new Error(`主题文档重复：${key}`);
    seen.add(key);
  }
  return documents;
}

function sortUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(compareCodePoints);
}

function lexicalTokensForText(text: string): readonly string[] {
  const normalized = text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/gu, " ");
  const tokens = new Set<string>();
  for (const match of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0]!;
    if (/^\p{Script=Han}+$/u.test(token)) {
      const characters = [...token];
      for (let index = 0; index + 1 < characters.length; index += 1) {
        tokens.add(`${characters[index]}${characters[index + 1]}`);
      }
    } else if (token.length > 1) {
      tokens.add(token);
    }
  }
  return sortUnique(tokens);
}

function lexicalTokens(document: DerivedThemeDocument): readonly string[] {
  return lexicalTokensForText(`${document.title}\n${document.summary}\n${document.searchText}`);
}

function titleSummaryTokens(document: DerivedThemeDocument): readonly string[] {
  return lexicalTokensForText(`${document.title}\n${document.summary}`);
}

function jaccard(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 && right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection += 1;
  return intersection / (left.size + right.size - intersection);
}

function pairKey(themeRefs: readonly [ScopedThemeRef, ScopedThemeRef]): string {
  return themeRefs.map(scopedThemeKey).join("|");
}

function orderedPair(left: ScopedThemeRef, right: ScopedThemeRef): [ScopedThemeRef, ScopedThemeRef] {
  return compareRefs(left, right) < 0 ? [left, right] : [right, left];
}

function candidateFor(input: {
  readonly themeRefs: readonly [ScopedThemeRef, ScopedThemeRef];
  readonly origin: ConnectionCandidate["origin"];
  readonly sharedTokens: readonly string[];
  readonly supplementReason: string | null;
}): ConnectionCandidate {
  const themeRefs = orderedPair(input.themeRefs[0], input.themeRefs[1]);
  const content = { themeRefs };
  return connectionCandidateSchema.parse({
    candidateKey: `candidate-${hashCanonical(content).slice("sha256:".length, "sha256:".length + 16)}`,
    themeRefs,
    origin: input.origin,
    sharedTokens: sortUnique(input.sharedTokens),
    supplementReason: input.supplementReason,
  });
}

function documentsByBook(documents: readonly DerivedThemeDocument[]): Map<string, DerivedThemeDocument[]> {
  const byBook = new Map<string, DerivedThemeDocument[]>();
  for (const document of documents) {
    const book = byBook.get(document.themeRef.bookKey) ?? [];
    book.push(document);
    byBook.set(document.themeRef.bookKey, book);
  }
  return byBook;
}

function crossBookThemePairCount(byBook: ReadonlyMap<string, readonly DerivedThemeDocument[]>): number {
  const books = [...byBook.keys()].sort(compareCodePoints);
  let count = 0;
  for (let leftBook = 0; leftBook < books.length; leftBook += 1) {
    for (let rightBook = leftBook + 1; rightBook < books.length; rightBook += 1) {
      count += byBook.get(books[leftBook]!)!.length * byBook.get(books[rightBook]!)!.length;
    }
  }
  return count;
}

function* crossBookPairs(
  byBook: ReadonlyMap<string, readonly DerivedThemeDocument[]>,
): Generator<[DerivedThemeDocument, DerivedThemeDocument]> {
  const books = [...byBook.keys()].sort(compareCodePoints);
  for (let leftBook = 0; leftBook < books.length; leftBook += 1) {
    for (let rightBook = leftBook + 1; rightBook < books.length; rightBook += 1) {
      for (const leftDocument of byBook.get(books[leftBook]!)!) {
        for (const rightDocument of byBook.get(books[rightBook]!)!) yield [leftDocument, rightDocument];
      }
    }
  }
}

function retrievalCandidates(
  documents: readonly DerivedThemeDocument[],
  tokenByDocument: ReadonlyMap<string, readonly string[]>,
): ConnectionCandidate[] {
  const documentsByKey = new Map(documents.map((document) => [scopedThemeKey(document.themeRef), document] as const));
  const maximumDocumentFrequency = Math.max(2, Math.floor(0.30 * documents.length));
  const documentFrequency = new Map<string, number>();
  for (const tokens of tokenByDocument.values()) {
    for (const token of new Set(tokens)) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
  }
  const retainedTokens = new Map([...tokenByDocument].map(([key, tokens]) => [
    key,
    tokens.filter((token) => (documentFrequency.get(token) ?? 0) <= maximumDocumentFrequency),
  ] as const));
  const titleSummaryByDocument = new Map(documents.map((document) => [
    scopedThemeKey(document.themeRef),
    new Set(titleSummaryTokens(document).filter((token) => (documentFrequency.get(token) ?? 0) <= maximumDocumentFrequency)),
  ] as const));
  const inverted = new Map<string, Set<string>>();
  for (const [key, tokens] of retainedTokens.entries()) {
    for (const token of tokens) {
      const entries = inverted.get(token) ?? new Set<string>();
      entries.add(key);
      inverted.set(token, entries);
    }
  }
  const retrieved = new Map<string, { readonly themeRefs: [ScopedThemeRef, ScopedThemeRef]; readonly sharedTokens: Set<string> }>();
  for (const document of documents) {
    const documentKey = scopedThemeKey(document.themeRef);
    for (const token of retainedTokens.get(documentKey) ?? []) {
      for (const otherKey of inverted.get(token) ?? []) {
        const other = documentsByKey.get(otherKey);
        if (!other || other.themeRef.bookKey === document.themeRef.bookKey) continue;
        const themeRefs = orderedPair(document.themeRef, other.themeRef) as [ScopedThemeRef, ScopedThemeRef];
        const key = pairKey(themeRefs);
        const existing = retrieved.get(key);
        if (existing) {
          existing.sharedTokens.add(token);
        } else {
          retrieved.set(key, { themeRefs, sharedTokens: new Set([token]) });
        }
      }
    }
  }
  return [...retrieved.entries()]
    .filter(([, entry]) => {
      if (entry.sharedTokens.size >= 3) return true;
      const [left, right] = entry.themeRefs.map(scopedThemeKey);
      return jaccard(titleSummaryByDocument.get(left!) ?? new Set(), titleSummaryByDocument.get(right!) ?? new Set()) >= 0.12;
    })
    .sort(([left], [right]) => compareCodePoints(left, right))
    .map(([, entry]) => candidateFor({
      themeRefs: entry.themeRefs,
      origin: "retrieval",
      sharedTokens: [...entry.sharedTokens],
      supplementReason: null,
    }));
}

export function mergeConnectionSupplements(
  candidates: readonly ConnectionCandidate[],
  supplements: readonly AgentSupplementThemePair[],
  documents: readonly DerivedThemeDocument[],
): ConnectionCandidate[] {
  const documentKeys = new Set(documents.map((document) => scopedThemeKey(document.themeRef)));
  const byPair = new Map(candidates.map((candidate) => [pairKey(candidate.themeRefs), candidate] as const));
  for (const supplement of supplements) {
    connectionAgentSupplementPairSchema.parse(supplement);
    const [left, right] = supplement.themeRefs.map((ref) => scopedThemeRefSchema.parse(ref)) as [ScopedThemeRef, ScopedThemeRef];
    const leftKey = scopedThemeKey(left);
    const rightKey = scopedThemeKey(right);
    if (!documentKeys.has(leftKey) || !documentKeys.has(rightKey)) throw new Error("Agent supplement 引用了不存在的主题文档");
    if (left.bookKey === right.bookKey) throw new Error("Agent supplement 必须连接不同书籍");
    if (leftKey === rightKey) throw new Error("Agent supplement 不得重复主题");
    const themeRefs = orderedPair(left, right) as [ScopedThemeRef, ScopedThemeRef];
    const key = pairKey(themeRefs);
    if (byPair.has(key)) throw new Error(`Agent supplement 与确定性候选重复：${key}`);
    byPair.set(key, candidateFor({
      themeRefs,
      origin: "agent_supplement",
      sharedTokens: [],
      supplementReason: supplement.reason,
    }));
  }
  return [...byPair.values()].sort((left, right) => compareCodePoints(pairKey(left.themeRefs), pairKey(right.themeRefs)));
}

function encodedInputBytes(documents: readonly DerivedThemeDocument[], candidates: readonly ConnectionCandidate[]): number {
  return Buffer.byteLength(canonicalJson({ documents, candidates }), "utf8");
}

function encodedInputBytesForIterable(
  documents: readonly DerivedThemeDocument[],
  candidates: Iterable<ConnectionCandidate>,
): { readonly bytes: number; readonly candidateCount: number } {
  const documentsJson = canonicalJson(documents);
  let bytes = Buffer.byteLength('{"candidates":[', "utf8") + Buffer.byteLength(`],"documents":${documentsJson}}`, "utf8");
  let first = true;
  let candidateCount = 0;
  for (const candidate of candidates) {
    if (!first) bytes += Buffer.byteLength(",", "utf8");
    first = false;
    candidateCount += 1;
    bytes += Buffer.byteLength(canonicalJson(candidate), "utf8");
  }
  return { bytes, candidateCount };
}

export type ConnectionCandidateArtifactEncoding = {
  readonly artifact: ConnectionCandidateSet | null;
  readonly contents: string | null;
  readonly bytes: number;
  readonly encodedInputBytes: number;
  readonly totalInputBytes: number;
};

export function encodeConnectionCandidateArtifact(input: {
  readonly mode: "exhaustive" | "retrieval";
  readonly documents: readonly DerivedThemeDocument[];
  readonly candidates: readonly ConnectionCandidate[] | Iterable<ConnectionCandidate>;
  readonly crossBookThemePairCount: number;
  readonly priorInputBytes: number;
  readonly stageInputBudgetBytes: number;
  readonly totalInputBudgetBytes: number;
  readonly agentSupplementCount: number;
}): ConnectionCandidateArtifactEncoding {
  const materialized = Array.isArray(input.candidates);
  const measured = materialized
    ? { bytes: encodedInputBytes(input.documents, input.candidates), candidateCount: input.candidates.length }
    : encodedInputBytesForIterable(input.documents, input.candidates);
  const emptyCandidatesBytes = Buffer.byteLength(canonicalJson({ documents: input.documents, candidates: [] }), "utf8");
  const candidatePayloadDelta = measured.bytes - emptyCandidatesBytes;
  const build = (totalInputBytes: number): { readonly artifact: ConnectionCandidateSet | null; readonly contents: string; readonly bytes: number } => {
    const receiptContent = {
      schemaVersion: 1 as const,
      algorithmVersion: ALGORITHM_VERSION,
      mode: input.mode,
      themeDocumentRefs: input.documents.map((document) => document.themeRef),
      crossBookThemePairCount: input.crossBookThemePairCount,
      candidateCount: measured.candidateCount,
      encodedInputBytes: measured.bytes,
      totalInputBytes,
      stageInputBudgetBytes: input.stageInputBudgetBytes,
      totalInputBudgetBytes: input.totalInputBudgetBytes,
      agentSupplementCount: input.agentSupplementCount,
    };
    const artifactValue = {
      schemaVersion: 1,
      mode: input.mode,
      documents: input.documents,
      candidates: materialized ? input.candidates : [],
      receipt: { ...receiptContent, receiptHash: hashCanonical(receiptContent) },
    };
    const artifact = materialized ? connectionCandidateSetSchema.parse(artifactValue) : null;
    const contents = canonicalJsonFile(artifactValue);
    const bytes = materialized
      ? Buffer.byteLength(contents, "utf8")
      : Buffer.byteLength(contents, "utf8") + candidatePayloadDelta;
    return { artifact, contents, bytes };
  };

  let totalInputBytes = input.priorInputBytes + measured.bytes + Math.max(0, candidatePayloadDelta);
  for (let iteration = 0; iteration < 16; iteration += 1) {
    const encoded = build(totalInputBytes);
    const nextTotalInputBytes = input.priorInputBytes + encoded.bytes;
    if (nextTotalInputBytes === totalInputBytes) {
      if (materialized) return { ...encoded, encodedInputBytes: measured.bytes, totalInputBytes: nextTotalInputBytes };
      return {
        artifact: null,
        contents: null,
        bytes: encoded.bytes,
        encodedInputBytes: measured.bytes,
        totalInputBytes: nextTotalInputBytes,
      };
    }
    totalInputBytes = nextTotalInputBytes;
  }
  throw new RangeError("connection candidate artifact byte size did not converge");
}

function throwBudgetError(input: {
  readonly mode: "exhaustive" | "retrieval";
  readonly crossBookThemePairCount: number;
  readonly candidateCount: number;
  readonly encodedInputBytes: number;
  readonly totalInputBytes: number;
  readonly stageInputBudgetBytes: number;
  readonly totalInputBudgetBytes: number;
}): never {
  throw new ConnectionThemePairBudgetExceededError(input);
}

export function generateConnectionCandidates(input: ConnectionCandidateGenerationInput): ConnectionCandidateSet {
  const stageInputBudgetBytes = input.maxStageInputBytes ?? MAX_CURATION_STAGE_INPUT_BYTES;
  const totalInputBudgetBytes = input.maxTotalInputBytes ?? MAX_CURATION_TOTAL_INPUT_BYTES;
  const priorInputBytes = input.priorInputBytes ?? 0;
  const pairLimit = input.exhaustiveThemePairLimit ?? EXHAUSTIVE_THEME_PAIR_LIMIT;
  assertPositiveBudget(stageInputBudgetBytes, "MAX_CURATION_STAGE_INPUT_BYTES");
  assertPositiveBudget(totalInputBudgetBytes, "MAX_CURATION_TOTAL_INPUT_BYTES");
  assertNonNegativeBytes(priorInputBytes, "priorInputBytes");
  assertNonNegativeBytes(pairLimit, "EXHAUSTIVE_THEME_PAIR_LIMIT");

  const documents = sortedDocuments(input.documents);
  const byBook = documentsByBook(documents);
  const themePairCount = crossBookThemePairCount(byBook);
  const exhaustiveCandidates = () => (function* (): Generator<ConnectionCandidate> {
    for (const [left, right] of crossBookPairs(byBook)) {
      yield candidateFor({
        themeRefs: [left.themeRef, right.themeRef],
        origin: "exhaustive",
        sharedTokens: [],
        supplementReason: null,
      });
    }
  })();
  const exhaustiveArtifact = themePairCount <= pairLimit && priorInputBytes <= stageInputBudgetBytes && priorInputBytes <= totalInputBudgetBytes
    ? encodeConnectionCandidateArtifact({
      mode: "exhaustive",
      documents,
      candidates: exhaustiveCandidates(),
      crossBookThemePairCount: themePairCount,
      priorInputBytes,
      stageInputBudgetBytes,
      totalInputBudgetBytes,
      agentSupplementCount: 0,
    })
    : null;
  const useExhaustive = themePairCount <= pairLimit
    && exhaustiveArtifact !== null
    && exhaustiveArtifact.totalInputBytes <= stageInputBudgetBytes
    && exhaustiveArtifact.totalInputBytes <= totalInputBudgetBytes;
  const mode = useExhaustive ? "exhaustive" : "retrieval";
  const candidates = useExhaustive
    ? [...exhaustiveCandidates()]
    : retrievalCandidates(
      documents,
      new Map(documents.map((document) => [scopedThemeKey(document.themeRef), lexicalTokens(document)] as const)),
    );
  const encoded = encodeConnectionCandidateArtifact({
    mode,
    documents,
    candidates,
    crossBookThemePairCount: themePairCount,
    priorInputBytes,
    stageInputBudgetBytes,
    totalInputBudgetBytes,
    agentSupplementCount: 0,
  });
  if (encoded.totalInputBytes > totalInputBudgetBytes || encoded.totalInputBytes > stageInputBudgetBytes) {
    return throwBudgetError({
      mode,
      crossBookThemePairCount: themePairCount,
      candidateCount: candidates.length,
      encodedInputBytes: encoded.encodedInputBytes,
      totalInputBytes: encoded.totalInputBytes,
      stageInputBudgetBytes,
      totalInputBudgetBytes,
    });
  }
  return encoded.artifact!;
}

export { BUDGET_ERROR_CODE as CONNECTION_THEME_PAIR_BUDGET_EXCEEDED };

export const connectionCandidatesRelativePath = (runId: string): string =>
  CONNECTION_CANDIDATES_RELATIVE_PATH.replace("{runId}", runId);
