import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  candidateBookSummarySchema,
  generationRequestSchema,
  type CandidateBookSummary,
  type GenerationConfirmationDefaults,
  type GenerationDecision,
  type GenerationRequest,
  type GenerationRequestInput,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { assertCurationTransferManifestHash } from "./curation-transfer.js";

/**
 * Only the fields `summarizeCandidateBook` needs — deliberately not `.strict()`: `parse-report.json`
 * carries many more fields (see `books_to_kg.report.build_report`) that are free to grow without
 * this reader breaking. `physicalUnitCount`/`structureSource` live only in this report, not in the
 * Book Package manifest (Task 7) — `sourceFormat`/`parserProfile` are read from the manifest
 * instead, since a `reuse_active` book's candidate directory always has a manifest but may carry
 * over a stale-looking report from whichever run last actually parsed it.
 */
const parseReportPhysicalFactsSchema = z.object({
  physicalUnitCount: z.number().int().nonnegative(),
  structureSource: z.string().min(1),
});

/**
 * Exact pre-multi-format candidate shape used by already-confirmed workflow runs. This is kept
 * private to the Compiler's resume reader: current request builders and confirmation commands
 * continue to require the full `candidateBookSummarySchema`.
 */
const legacyConfirmedCandidateBookSummarySchema = candidateBookSummarySchema.omit({
  sourceFormat: true,
  parserProfile: true,
  physicalUnitCount: true,
  structureSource: true,
});

const legacyConfirmedGenerationRequestSchema = generationRequestSchema.extend({
  candidateBooks: z.array(legacyConfirmedCandidateBookSummarySchema).min(1),
});

type LegacyConfirmedGenerationRequest = z.infer<typeof legacyConfirmedGenerationRequestSchema>;
export type ConfirmedGenerationRequest = GenerationRequest | LegacyConfirmedGenerationRequest;

async function readParseReportPhysicalFacts(
  candidatePackageDir: string,
): Promise<{ readonly physicalUnitCount: number; readonly structureSource: string }> {
  const raw = await readFile(join(candidatePackageDir, "parse-report.json"), "utf8");
  return parseReportPhysicalFactsSchema.parse(JSON.parse(raw));
}

/**
 * Builds the real, machine-verifiable confirmation summary shown to the Agent before a generation
 * run: actual candidate book facts, never sample numbers. Provider, token counts, and duration are
 * deliberately absent — those are the Agent's own knowledge of its current execution
 * configuration, added only in the returned `generationDecision` (see `@bkg/schema`'s
 * `generationDecisionSchema`), never guessed here. See product-spec.md §8.1 "生成确认".
 */

export class GenerationRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationRequestError";
  }
}

export type { CandidateBookSummary, GenerationConfirmationDefaults, GenerationRequest, GenerationRequestInput };

/**
 * Reads a candidate Book Package (already written under the run's candidate root) for its real
 * facts. `physicalUnitCount`/`structureSource` live only in `parse-report.json` (Task 7), not the
 * manifest — `reuse_active` copies the whole candidate package directory byte-for-byte (see
 * `reuseAuthorityBookPackage` in parser-worker.ts), so the report is always present there too,
 * carried over from whichever run last actually parsed this book.
 */
export async function summarizeCandidateBook(candidatePackageDir: string): Promise<CandidateBookSummary> {
  const [{ manifest, chapters, paragraphs }, { physicalUnitCount, structureSource }] = await Promise.all([
    readBookPackageFiles(candidatePackageDir),
    readParseReportPhysicalFacts(candidatePackageDir),
  ]);
  return {
    bookKey: manifest.bookKey,
    title: manifest.title,
    chapterCount: chapters.chapters.length,
    paragraphCount: paragraphs.length,
    sourceGranularity: manifest.sourceGranularity,
    traceabilityStatus: manifest.traceabilityStatus,
    parserFingerprint: manifest.parserFingerprint,
    sourceFormat: manifest.sourceFormat,
    parserProfile: manifest.parserProfile,
    physicalUnitCount,
    structureSource,
  };
}

/** product-spec.md §8.1 "生成确认": synthesis purpose, `study` depth, unless the Agent overrides. */
export const DEFAULT_GENERATION_CONFIG = { purpose: "synthesis" as const, depth: "study" as const };

/** Batch form of `summarizeCandidateBook`, in the given order — build-coordinator.ts always has more than one candidate book to summarize at once. */
export async function summarizeCandidateBooks(
  candidatePackageDirs: readonly string[],
): Promise<readonly CandidateBookSummary[]> {
  return Promise.all(candidatePackageDirs.map((dir) => summarizeCandidateBook(dir)));
}

/**
 * Covers candidate books, the input snapshot, default config, and the Skill conflict set
 * (detected conflict + resolution, whichever is known at the time). Resolving a conflict changes
 * `skillConflictChoice` from `null` to a concrete choice, which — by design — changes this hash:
 * any confirmation computed against the pre-resolution hash is stale and must be rejected.
 */
export function computeGenerationRequestHash(input: GenerationRequestInput): string {
  return hashCanonical(input);
}

export function buildGenerationRequest(input: GenerationRequestInput): GenerationRequest {
  if (input.candidateBooks.length === 0) {
    throw new GenerationRequestError("generation request 至少需要一本候选书籍");
  }
  if (input.curationTransferManifest !== null) assertCurationTransferManifestHash(input.curationTransferManifest);
  return generationRequestSchema.parse({ ...input, requestHash: computeGenerationRequestHash(input) });
}

/**
 * The sole safe way to read `generation-request.json` back off disk: structural validation first
 * (a byte-shape that doesn't match `generationRequestSchema` is rejected before any hash logic
 * runs), then the request's own `requestHash` is independently recomputed from its *other* fields
 * and compared — never just trusted as whatever the file happens to already claim, which would let
 * a request be edited in place (bookKeys, candidate summaries, the Skill conflict set) without its
 * `requestHash` ever having to change to match. Only once the file is proven internally consistent
 * is the Agent's `generationDecision.requestHash` checked against it — a stale or forged decision
 * reference is rejected outright, never silently accepted.
 */
export function parseAndVerifyGenerationRequest(
  raw: string,
  boundRequestHash: string,
  decisionRequestHash: string,
): GenerationRequest {
  const parsed = parseGenerationRequestJson(raw);
  return verifyGenerationRequestBinding(
    generationRequestSchema.parse(parsed),
    boundRequestHash,
    decisionRequestHash,
  );
}

/**
 * Resume-only reader for a request whose confirmation decision is already durably bound to the
 * run. It accepts either the current contract or the exact pre-multi-format contract (all four
 * source metadata fields absent from every candidate book). It never fills in missing facts, and
 * it verifies the original legacy content hash, so partially migrated or edited requests remain
 * invalid. Do not use this reader to create or confirm new runs.
 */
export function parseAndVerifyConfirmedGenerationRequest(
  raw: string,
  boundRequestHash: string,
  decisionRequestHash: string,
): ConfirmedGenerationRequest {
  const parsed = parseGenerationRequestJson(raw);
  const current = generationRequestSchema.safeParse(parsed);
  const request = current.success
    ? current.data
    : legacyConfirmedGenerationRequestSchema.parse(parsed);
  return verifyGenerationRequestBinding(request, boundRequestHash, decisionRequestHash);
}

function parseGenerationRequestJson(raw: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new GenerationRequestError(
      `generation-request.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parsed;
}

function verifyGenerationRequestBinding<T extends ConfirmedGenerationRequest>(
  request: T,
  boundRequestHash: string,
  decisionRequestHash: string,
): T {
  if (request.curationTransferManifest !== null) assertCurationTransferManifestHash(request.curationTransferManifest);
  const { requestHash, ...content } = request;
  const recomputed = hashCanonical(content);
  if (recomputed !== requestHash) {
    throw new GenerationRequestError(
      `generation-request.json 的 requestHash（${requestHash}）与其内容重新计算的结果` +
        `（${recomputed}）不一致；文件可能已被篡改或与其余字段不同步，拒绝信任`,
    );
  }
  if (requestHash !== boundRequestHash) {
    throw new GenerationRequestError(
      `generation-request.json 的 requestHash（${requestHash}）与 run 记录的 generationRequestHash` +
        `（${boundRequestHash}）不一致；request 在 run 进入 awaiting_confirmation 后已被替换`,
    );
  }
  if (decisionRequestHash !== requestHash) {
    throw new GenerationRequestError(
      `generationDecision.requestHash（${decisionRequestHash}）与当前 request hash` +
        `（${requestHash}）不一致；request 在决定提交前已发生变化，需要重新确认`,
    );
  }
  return request;
}

/** The confirmed book range must be exactly the Compiler-generated candidate range. */
export function assertGenerationDecisionBookKeys(
  request: GenerationRequest,
  decision: GenerationDecision,
): void {
  const expected = request.candidateBooks.map((book) => book.bookKey).sort();
  const actual = [...decision.bookKeys].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new GenerationRequestError(
      `generationDecision.bookKeys（${actual.join(", ")}）与 generation request 的候选书单` +
        `（${expected.join(", ")}）不一致`,
    );
  }
}

const RESERVED_PROVIDER_NEUTRAL_ESTIMATE_METHODS = new Set([
  "ceil_transfer_utf8_bytes_div_3",
  "chunks_times_2048_target",
  "deterministic_manifest_fallback",
]);

/** Validates the request-aware execution truth table at the final decision boundary. */
export function assertGenerationDecisionMatchesRequest(
  request: GenerationRequest,
  decision: GenerationDecision,
): void {
  if ((decision.focus ?? null) !== (request.confirmationDefaults.focus ?? null)) {
    throw new GenerationRequestError("generationDecision.focus 与 generation request 不一致");
  }
  if (decision.executionMode === "remote" && request.chapterTransferManifest === null && request.curationTransferManifest === null) {
    throw new GenerationRequestError("没有任何 transfer manifest 时不得选择 remote；请重新确认并使用 local");
  }
  if (decision.executionMode === "remote" && request.curationTransferManifest !== null && decision.curationTransferEstimate === null) {
    throw new GenerationRequestError("remote 决策必须携带 curationTransferEstimate");
  }
  if (decision.curationTransferEstimate !== null) {
    if (request.curationTransferManifest === null) throw new GenerationRequestError("没有策展传输清单时不得携带 curationTransferEstimate");
    if (decision.curationTransferEstimate.estimatedInputTokens > request.curationTransferManifest.totals.maxInputTokens
      || decision.curationTransferEstimate.estimatedOutputTokens > request.curationTransferManifest.totals.maxOutputTokens) {
      throw new GenerationRequestError("curationTransferEstimate 超过清单 token ceilings");
    }
  }
  if (decision.executionMode === "remote" && request.chapterTransferManifest !== null && decision.chapterTransferEstimate === null) {
    throw new GenerationRequestError("remote 决策必须携带 chapterTransferEstimate");
  }
  if (decision.chapterTransferEstimate !== null) {
    if (request.chapterTransferManifest === null) {
      throw new GenerationRequestError("没有章节传输清单时不得携带 chapterTransferEstimate");
    }
    if (decision.chapterTransferEstimate.estimatedOutputTokens > request.chapterTransferManifest.totals.maxOutputTokens) {
      throw new GenerationRequestError("chapterTransferEstimate.estimatedOutputTokens 超过清单的 maxOutputTokens");
    }
    if (RESERVED_PROVIDER_NEUTRAL_ESTIMATE_METHODS.has(decision.chapterTransferEstimate.estimateMethod)) {
      throw new GenerationRequestError("chapterTransferEstimate.estimateMethod 必须标识实际 provider/model estimator");
    }
  }
}
