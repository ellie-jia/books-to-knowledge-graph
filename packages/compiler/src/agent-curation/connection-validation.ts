import { constants as fsConstants } from "node:fs";
import { lstat, open, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import {
  type BookMap,
  type CollectionCuration,
  type Connections,
  type ConnectionClosureLock,
  connectionDispositionReceiptSchema,
  connectionClosureLockSchema,
  MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES,
  runIdSchema,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { assertNoSymlinkAncestors } from "../workflow/run-store.js";
import { withPublicationReadLock } from "../publication/publication-lock.js";
import { generateConnectionCandidates, mergeConnectionSupplements } from "./connection-candidates.js";
import {
  buildConnectionClosureLock,
  ConnectionClosureLockMissingError,
  readConnectionClosureLock,
  readInventoryConnectionClosureLock,
  replayConnectionClosureLock,
  replayInventoryConnectionClosureLock,
} from "./connection-closure-lock.js";
import type { AuthorityReader } from "../publication/authority-inventory.js";
import {
  assertConnectionDispositionPriorAuthoritySnapshot,
  assertConnectionDispositionReceiptHash,
  buildConnectionDispositionReceipt,
} from "./connection-disposition.js";
import {
  loadRelevantPriorConnections,
  loadRelevantPriorConnectionsFromReader,
  loadRelevantPriorConnectionsUnderPublicationLock,
  type PriorConnectionsResult,
} from "./prior-connections.js";
import { deriveThemeDocuments } from "./theme-documents.js";

export type CandidateConnectionFacts = {
  readonly closureLock: ConnectionClosureLock | null;
  readonly proofKind: "run_receipt" | "authority_lock";
  readonly acceptedConnectionKeys: readonly string[];
  readonly candidateCountsByBook: Readonly<Record<string, number>>;
  readonly candidateCount: number;
  readonly priorCount: number;
  readonly dispositionSubjectCount: number;
};

export type PublicationCandidateConnectionFacts = Omit<CandidateConnectionFacts, "closureLock" | "proofKind"> & {
  readonly closureLock: ConnectionClosureLock;
  readonly proofKind: "authority_lock";
};

export type CandidateConnectionValidationInputs = {
  readonly workspaceRoot: string;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly bookMaps: readonly {
    readonly bookKey: string;
    readonly bookMap: BookMap;
    readonly bookMapSha256: string;
  }[];
  readonly connections: Connections;
  readonly connectionsSha256: string;
  /** Frozen while the stage loader held its single publication shared lock. */
  readonly inheritedAuthorityFacts?: PublicationCandidateConnectionFacts | null;
  readonly authorityConnectionSnapshotCaptured?: true;
};

export type PublicationCandidateConnectionClosure =
  | { readonly kind: "inherited"; readonly lock: ConnectionClosureLock }
  | { readonly kind: "regenerated"; readonly lock: ConnectionClosureLock };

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

function pathInside(root: string, target: string): boolean {
  const base = resolve(root);
  const candidate = resolve(target);
  return candidate === base || candidate.startsWith(`${base}${sep}`);
}

function externalPriorConnections(
  priors: readonly import("./prior-connections.js").PriorConnection[],
  ownRouteKey: string,
): readonly import("./prior-connections.js").PriorConnection[] {
  return priors.filter((prior) => prior.ref.routeKey !== ownRouteKey);
}

function sortedStrings(values: readonly string[]): string[] {
  return [...values].sort(compareCodePoints);
}

function bookMapSha256ByBook(
  bookMaps: readonly { readonly bookKey: string; readonly bookMapSha256: string }[],
): Readonly<Record<string, string>> {
  return Object.freeze(Object.fromEntries(
    sortedStrings(bookMaps.map((entry) => entry.bookKey)).map((bookKey) => {
      const entry = bookMaps.find((candidate) => candidate.bookKey === bookKey);
      if (!entry) throw new Error(`missing Book Map SHA for ${bookKey}`);
      return [bookKey, entry.bookMapSha256] as const;
    }),
  ));
}

function sameCanonical(left: unknown, right: unknown): boolean {
  return hashCanonical(left) === hashCanonical(right);
}

function lockBindsConnectionInputs(
  lock: ConnectionClosureLock,
  input: CandidateConnectionValidationInputs,
): boolean {
  return lock.routeKey === input.routeKey &&
    sameCanonical(lock.collectionBookKeys, sortedStrings(input.collection.bookKeys)) &&
    sameCanonical(lock.bookMapSha256, bookMapSha256ByBook(input.bookMaps)) &&
    lock.connectionsSha256 === input.connectionsSha256;
}

function candidateCountsByBook(
  collectionBookKeys: readonly string[],
  candidates: readonly import("@bkg/schema").ConnectionCandidate[],
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = Object.fromEntries(
    collectionBookKeys.map((bookKey) => [bookKey, 0]),
  );
  for (const candidate of candidates) {
    for (const ref of candidate.themeRefs) {
      counts[ref.bookKey] = (counts[ref.bookKey] ?? 0) + 1;
    }
  }
  return Object.freeze(counts);
}

function rebuildConnectionCandidates(input: {
  readonly bookMaps: readonly { readonly bookMap: BookMap }[];
  readonly mode: "exhaustive" | "retrieval";
  readonly agentSupplementThemePairs: readonly import("./connection-candidates.js").AgentSupplementThemePair[];
}): {
  readonly deterministicCandidates: readonly import("@bkg/schema").ConnectionCandidate[];
  readonly candidates: readonly import("@bkg/schema").ConnectionCandidate[];
  readonly deterministicCandidateSetHash: string;
} {
  const candidateSet = generateConnectionCandidates({
    documents: deriveThemeDocuments(input.bookMaps.map((entry) => entry.bookMap)),
    ...(input.mode === "retrieval" ? { exhaustiveThemePairLimit: 0 } : {}),
  });
  if (candidateSet.mode !== input.mode) throw new Error("connection candidate mode cannot be rebuilt from current Book Maps");
  const deterministicCandidateSetHash = hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey));
  const candidates = mergeConnectionSupplements(
    candidateSet.candidates,
    input.agentSupplementThemePairs,
    candidateSet.documents,
  );
  return Object.freeze({
    deterministicCandidates: Object.freeze(candidateSet.candidates),
    candidates: Object.freeze(candidates),
    deterministicCandidateSetHash,
  });
}

function factsFromClosure(input: {
  readonly closureLock: ConnectionClosureLock | null;
  readonly proofKind: CandidateConnectionFacts["proofKind"];
  readonly collectionBookKeys: readonly string[];
  readonly candidates: readonly import("@bkg/schema").ConnectionCandidate[];
  readonly priorCount: number;
  readonly dispositionSubjectCount: number;
  readonly acceptedConnections: readonly import("@bkg/schema").Connection[];
}): CandidateConnectionFacts {
  return Object.freeze({
    closureLock: input.closureLock,
    proofKind: input.proofKind,
    acceptedConnectionKeys: Object.freeze(input.acceptedConnections.map((connection) => connection.key).sort(compareCodePoints)),
    candidateCountsByBook: candidateCountsByBook(input.collectionBookKeys, input.candidates),
    candidateCount: input.candidates.length,
    priorCount: input.priorCount,
    dispositionSubjectCount: input.dispositionSubjectCount,
  });
}

export async function validatePublicationConnectionAuthorityLock(input: {
  readonly candidateRoot: string;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly bookMaps: readonly { readonly bookKey: string; readonly bookMap: BookMap }[];
}): Promise<PublicationCandidateConnectionFacts> {
  const lock = await readConnectionClosureLock(input.candidateRoot, input.routeKey);
  const closure = await replayConnectionClosureLock({
    root: input.candidateRoot,
    routeKey: input.routeKey,
    lock,
  });

  // `replayConnectionClosureLock()` is the Task2 authority for semantic closure validation. This
  // layer only rebuilds the same candidate input to expose publication facts that are not stored
  // directly in the lock (currently the per-book candidate participation counts).
  const rebuilt = rebuildConnectionCandidates({
    bookMaps: input.bookMaps,
    mode: lock.mode,
    agentSupplementThemePairs: lock.agentSupplementThemePairs,
  });
  if (rebuilt.deterministicCandidateSetHash !== lock.deterministicCandidateSetHash) {
    throw new Error("connection closure lock deterministic candidate hash mismatch");
  }
  const facts = factsFromClosure({
    closureLock: lock,
    proofKind: "authority_lock",
    collectionBookKeys: input.collection.bookKeys,
    candidates: rebuilt.candidates,
    priorCount: lock.priorConnections.length,
    dispositionSubjectCount: lock.dispositions.length,
    acceptedConnections: closure.acceptedConnections,
  });
  return facts as PublicationCandidateConnectionFacts;
}

export async function validateInventoryPublicationConnectionAuthorityLock(input: {
  readonly workspaceRoot: string;
  readonly reader: AuthorityReader;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly bookMaps: readonly { readonly bookKey: string; readonly bookMap: BookMap }[];
}): Promise<PublicationCandidateConnectionFacts | null> {
  if (input.collection.bookKeys.length <= 1) return null;
  const lock = await readInventoryConnectionClosureLock(input.reader, input.routeKey);
  const closure = await replayInventoryConnectionClosureLock({
    root: input.workspaceRoot,
    routeKey: input.routeKey,
    lock,
    reader: input.reader,
  });
  const freshPrior = await loadRelevantPriorConnectionsFromReader(input.reader, input.collection.bookKeys);
  if (hashCanonical(externalPriorConnections(freshPrior.priorConnections, input.routeKey)) !==
      hashCanonical(externalPriorConnections(lock.priorConnections, input.routeKey))) {
    throw new Error("connection closure lock prior authority freshness mismatch");
  }
  const rebuilt = rebuildConnectionCandidates({
    bookMaps: input.bookMaps,
    mode: lock.mode,
    agentSupplementThemePairs: lock.agentSupplementThemePairs,
  });
  return factsFromClosure({
    closureLock: lock,
    proofKind: "authority_lock",
    collectionBookKeys: input.collection.bookKeys,
    candidates: rebuilt.candidates,
    priorCount: lock.priorConnections.length,
    dispositionSubjectCount: lock.dispositions.length,
    acceptedConnections: closure.acceptedConnections,
  }) as PublicationCandidateConnectionFacts;
}

/**
 * Final trust point for a fully assembled workflow candidate. Every multi-book route is replayed
 * from the final tree, then its external prior snapshot is compared with priors recomputed from
 * that same tree. This catches cross-route staleness introduced by the target update itself.
 */
export async function assertFinalCandidateConnectionClosurePriorsFresh(input: {
  readonly candidateRoot: string;
  readonly routes: readonly {
    readonly routeKey: string;
    readonly collection: CollectionCuration;
  }[];
}): Promise<void> {
  for (const { routeKey, collection } of [...input.routes].sort((left, right) =>
    left.routeKey < right.routeKey ? -1 : left.routeKey > right.routeKey ? 1 : 0,
  )) {
    if (collection.bookKeys.length <= 1) continue;
    const lock = await readConnectionClosureLock(input.candidateRoot, routeKey);
    await replayConnectionClosureLock({ root: input.candidateRoot, routeKey, lock });
    const fresh = await loadRelevantPriorConnectionsUnderPublicationLock(input.candidateRoot, collection.bookKeys);
    if (hashCanonical(externalPriorConnections(fresh.priorConnections, routeKey)) !==
        hashCanonical(externalPriorConnections(lock.priorConnections, routeKey))) {
      throw new Error(`final publication candidate connection closure prior freshness mismatch：${routeKey}`);
    }
  }
}

function resolveContainedRoot(workspaceRoot: string, maybeRoot: string, label: string): string {
  const root = resolve(workspaceRoot);
  const candidate = isAbsolute(maybeRoot) ? resolve(maybeRoot) : resolve(root, maybeRoot);
  if (!pathInside(root, candidate)) throw new Error(`${label} root escapes workspace：${maybeRoot}`);
  return candidate;
}

async function readBoundedReceiptBytes(
  handle: Awaited<ReturnType<typeof open>>,
  label: string,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES + 1));
  let total = 0;
  while (total <= MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES) {
    const remaining = MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES + 1 - total;
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, remaining), null);
    if (bytesRead === 0) break;
    chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    total += bytesRead;
    if (total > MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES) {
      throw new RangeError(`${label} exceeds ${MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES} UTF-8 bytes (actual ${total})`);
    }
  }
  return Buffer.concat(chunks, total);
}

async function readRunConnectionReceipt(
  workspaceRoot: string,
  runRoot: string,
): Promise<import("@bkg/schema").ConnectionDispositionReceipt> {
  const absoluteRunRoot = resolveContainedRoot(workspaceRoot, runRoot, "run");
  const relativePath = "agent-curation/candidates/connection-disposition-receipt.json";
  const absolutePath = resolve(absoluteRunRoot, relativePath);
  if (!pathInside(absoluteRunRoot, absolutePath)) throw new Error("connection disposition receipt path escapes run root");
  const workspaceRelativePath = relative(resolve(workspaceRoot), absolutePath).split(sep).join("/");
  if (workspaceRelativePath.startsWith("../") || workspaceRelativePath === "..") {
    throw new Error("connection disposition receipt path escapes workspace");
  }
  await assertNoSymlinkAncestors(resolve(workspaceRoot), workspaceRelativePath);
  let initial;
  try {
    initial = await lstat(absolutePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("connection disposition receipt required", { cause: error });
    }
    throw error;
  }
  if (initial.isSymbolicLink() || !initial.isFile()) throw new Error("connection disposition receipt must be a regular file");
  if (initial.size > MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES) {
    throw new RangeError(`connection disposition receipt exceeds ${MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES} UTF-8 bytes (actual ${initial.size})`);
  }
  const workspaceReal = await realpath(resolve(workspaceRoot));
  const rootReal = await realpath(absoluteRunRoot);
  const pathReal = await realpath(absolutePath);
  if (!pathInside(workspaceReal, rootReal)) throw new Error("run root escapes workspace through symlink ancestry");
  if (!pathInside(rootReal, pathReal)) throw new Error("connection disposition receipt escapes run root");
  const handle = await open(absolutePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== initial.dev || opened.ino !== initial.ino || opened.size !== initial.size) {
      throw new Error("connection disposition receipt changed before read");
    }
    const bytes = await readBoundedReceiptBytes(handle, "connection disposition receipt");
    const afterHandle = await handle.stat();
    const afterPath = await lstat(absolutePath);
    await assertNoSymlinkAncestors(resolve(workspaceRoot), workspaceRelativePath);
    if (
      afterHandle.dev !== opened.dev ||
      afterHandle.ino !== opened.ino ||
      afterHandle.size !== opened.size ||
      afterPath.dev !== initial.dev ||
      afterPath.ino !== initial.ino ||
      afterPath.size !== initial.size
    ) {
      throw new Error("connection disposition receipt changed during read");
    }
    return assertConnectionDispositionReceiptHash(
      connectionDispositionReceiptSchema.parse(JSON.parse(bytes.toString("utf8"))),
    );
  } finally {
    await handle.close();
  }
}

async function loadFreshPriorConnections(
  authorityRoot: string,
  collectionBookKeys: readonly string[],
  mode: "shared_lock" | "caller_holds_publication_lock",
): Promise<PriorConnectionsResult> {
  const collectionsRoot = resolve(authorityRoot, "curation/collections");
  try {
    const info = await lstat(collectionsRoot);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`历史 connections authority 非普通目录：${collectionsRoot}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return Object.freeze({
        collectionBookKeys: Object.freeze([...collectionBookKeys]),
        priorConnections: Object.freeze([]),
        priorAuthoritySnapshotHash: hashCanonical([]),
      });
    }
    throw error;
  }
  const loaded = mode === "shared_lock"
    ? await loadRelevantPriorConnections(authorityRoot, collectionBookKeys)
    : await loadRelevantPriorConnectionsUnderPublicationLock(authorityRoot, collectionBookKeys);
  return Object.freeze({
    collectionBookKeys: Object.freeze([...loaded.collectionBookKeys]),
    priorConnections: Object.freeze([...loaded.priorConnections]),
    priorAuthoritySnapshotHash: loaded.priorAuthoritySnapshotHash,
  });
}

async function validateRunReceiptAgainstInputs(input: {
  readonly candidateInputs: CandidateConnectionValidationInputs;
  readonly runRoot: string;
  readonly authorityRoot: string;
  readonly priorMode: "shared_lock" | "caller_holds_publication_lock";
}): Promise<{
  readonly receipt: import("@bkg/schema").ConnectionDispositionReceipt;
  readonly rebuiltReceipt: import("@bkg/schema").ConnectionDispositionReceipt;
  readonly candidates: readonly import("@bkg/schema").ConnectionCandidate[];
  readonly prior: PriorConnectionsResult;
}> {
  const receipt = await readRunConnectionReceipt(input.candidateInputs.workspaceRoot, input.runRoot);
  const prior = await loadFreshPriorConnections(
    input.authorityRoot,
    input.candidateInputs.collection.bookKeys,
    input.priorMode,
  );
  assertConnectionDispositionPriorAuthoritySnapshot(receipt, prior.priorAuthoritySnapshotHash);
  const rebuilt = rebuildConnectionCandidates({
    bookMaps: input.candidateInputs.bookMaps,
    mode: receipt.mode,
    agentSupplementThemePairs: receipt.agentSupplementThemePairs,
  });
  if (rebuilt.deterministicCandidateSetHash !== receipt.deterministicCandidateSetHash) {
    throw new Error("connection disposition receipt deterministicCandidateSetHash does not match current Book Maps");
  }
  if (receipt.finalCandidateSetHash !== hashCanonical(rebuilt.candidates.map((candidate) => candidate.candidateKey))) {
    throw new Error("connection disposition receipt finalCandidateSetHash does not match current candidate set");
  }
  const rebuiltReceipt = buildConnectionDispositionReceipt({
    candidates: rebuilt.candidates,
    mode: receipt.mode,
    deterministicCandidateSetHash: rebuilt.deterministicCandidateSetHash,
    agentSupplementThemePairs: receipt.agentSupplementThemePairs,
    priorConnections: prior.priorConnections,
    priorAuthoritySnapshotHash: prior.priorAuthoritySnapshotHash,
    dispositions: receipt.dispositions,
    acceptedConnections: input.candidateInputs.connections.connections,
  });
  if (canonicalJsonFile(rebuiltReceipt) !== canonicalJsonFile(receipt)) {
    throw new Error("connection disposition receipt does not match current candidate inputs");
  }
  return Object.freeze({
    receipt,
    rebuiltReceipt,
    candidates: Object.freeze(rebuilt.candidates),
    prior,
  });
}

export async function validateStageCandidateConnections(input: {
  readonly stageInputs: CandidateConnectionValidationInputs;
  readonly runRoot: string;
}): Promise<CandidateConnectionFacts | null> {
  if (input.stageInputs.collection.bookKeys.length <= 1) return null;
  if (
    input.stageInputs.authorityConnectionSnapshotCaptured &&
    input.stageInputs.inheritedAuthorityFacts &&
    !lockBindsConnectionInputs(input.stageInputs.inheritedAuthorityFacts.closureLock, input.stageInputs)
  ) {
    throw new Error("frozen authority connection facts do not bind current stage inputs");
  }
  const inherited = input.stageInputs.authorityConnectionSnapshotCaptured
    ? input.stageInputs.inheritedAuthorityFacts ?? null
    : await withPublicationReadLock(input.stageInputs.workspaceRoot, () =>
      captureStageAuthorityConnectionFactsUnderPublicationLock(input.stageInputs),
    );
  if (inherited) return inherited;

  const receipt = await validateRunReceiptAgainstInputs({
    candidateInputs: input.stageInputs,
    runRoot: input.runRoot,
    authorityRoot: input.stageInputs.workspaceRoot,
    priorMode: "shared_lock",
  });
  const sourceRunId = runIdSchema.parse(basename(resolveContainedRoot(
    input.stageInputs.workspaceRoot,
    input.runRoot,
    "run",
  )));
  const provisionalLock = buildConnectionClosureLock({
    routeKey: input.stageInputs.routeKey,
    collectionBookKeys: input.stageInputs.collection.bookKeys,
    bookMapSha256: bookMapSha256ByBook(input.stageInputs.bookMaps),
    connectionsSha256: input.stageInputs.connectionsSha256,
    sourceRunId,
    receipt: receipt.rebuiltReceipt,
    candidates: receipt.candidates,
    priorConnections: receipt.prior.priorConnections,
    acceptedConnections: input.stageInputs.connections.connections,
  });
  return factsFromClosure({
    closureLock: provisionalLock,
    proofKind: "run_receipt",
    collectionBookKeys: input.stageInputs.collection.bookKeys,
    candidates: receipt.candidates,
    priorCount: receipt.prior.priorConnections.length,
    dispositionSubjectCount: receipt.rebuiltReceipt.dispositions.length,
    acceptedConnections: input.stageInputs.connections.connections,
  });
}

/** Caller must already hold the publication lock; this function never acquires or nests one. */
export async function captureStageAuthorityConnectionFactsUnderPublicationLock(
  stageInputs: CandidateConnectionValidationInputs,
): Promise<PublicationCandidateConnectionFacts | null> {
  let authorityLock: ConnectionClosureLock | null = null;
  try {
    authorityLock = await readConnectionClosureLock(stageInputs.workspaceRoot, stageInputs.routeKey);
  } catch (error) {
    if (!(error instanceof ConnectionClosureLockMissingError)) throw error;
  }
  if (authorityLock && lockBindsConnectionInputs(authorityLock, stageInputs)) {
    const closure = await replayConnectionClosureLock({
      root: stageInputs.workspaceRoot,
      routeKey: stageInputs.routeKey,
      lock: authorityLock,
    });
    const rebuilt = rebuildConnectionCandidates({
      bookMaps: stageInputs.bookMaps,
      mode: authorityLock.mode,
      agentSupplementThemePairs: authorityLock.agentSupplementThemePairs,
    });
    return factsFromClosure({
      closureLock: authorityLock,
      proofKind: "authority_lock",
      collectionBookKeys: stageInputs.collection.bookKeys,
      candidates: rebuilt.candidates,
      priorCount: authorityLock.priorConnections.length,
      dispositionSubjectCount: authorityLock.dispositions.length,
      acceptedConnections: closure.acceptedConnections,
    }) as PublicationCandidateConnectionFacts;
  }
  return null;
}

export async function preparePublicationConnectionClosureFromInputs(input: {
  readonly candidateRoot: string;
  readonly routeKey: string;
  readonly runRoot: string;
  readonly authorityRoot: string;
  readonly authorityRouteKey?: string;
  readonly candidateInputs: CandidateConnectionValidationInputs;
}): Promise<PublicationCandidateConnectionClosure | null> {
  if (input.candidateInputs.collection.bookKeys.length <= 1) return null;
  const authorityRouteKey = input.authorityRouteKey ?? input.routeKey;
  const freshPrior = await loadFreshPriorConnections(
    input.authorityRoot,
    input.candidateInputs.collection.bookKeys,
    "caller_holds_publication_lock",
  );
  let candidateLock: ConnectionClosureLock | null = null;
  try {
    candidateLock = await readConnectionClosureLock(input.candidateRoot, input.routeKey);
  } catch (error) {
    if (!(error instanceof ConnectionClosureLockMissingError)) throw error;
  }
  if (candidateLock && lockBindsConnectionInputs(candidateLock, input.candidateInputs)) {
    let authorityLock: ConnectionClosureLock | null = null;
    try {
      authorityLock = await readConnectionClosureLock(input.authorityRoot, authorityRouteKey);
    } catch (error) {
      if (!(error instanceof ConnectionClosureLockMissingError)) throw error;
    }
    if (authorityLock &&
        authorityRouteKey === input.routeKey && authorityLock.lockHash === candidateLock.lockHash &&
        lockBindsConnectionInputs(authorityLock, input.candidateInputs)) {
      const [candidateBytes, authorityBytes] = await Promise.all([
        readFile(resolveContainedRoot(
          input.candidateRoot,
          `curation/collections/${authorityRouteKey}/connection-closure.lock.json`,
          "candidate connection closure lock",
        )),
        readFile(resolveContainedRoot(
          input.authorityRoot,
          `curation/collections/${input.routeKey}/connection-closure.lock.json`,
          "authority connection closure lock",
        )),
      ]);
      if (candidateBytes.equals(authorityBytes)) {
        if (hashCanonical(externalPriorConnections(freshPrior.priorConnections, authorityRouteKey)) !==
            hashCanonical(externalPriorConnections(authorityLock.priorConnections, authorityRouteKey))) {
          // Current global authority no longer matches the durable closure; fall through to the
          // current run receipt, which must explicitly recurate the changed prior surface.
        } else {
          await Promise.all([
            replayConnectionClosureLock({
              root: input.candidateRoot,
              routeKey: authorityRouteKey,
              lock: candidateLock,
            }),
            replayConnectionClosureLock({
              root: input.authorityRoot,
              routeKey: input.routeKey,
              lock: authorityLock,
            }),
          ]);
          return Object.freeze({ kind: "inherited" as const, lock: candidateLock });
        }
      }
    }
  }

  if (authorityRouteKey !== input.routeKey) {
    const authorityLock = await readConnectionClosureLock(input.authorityRoot, authorityRouteKey);
    const authorityInputs = { ...input.candidateInputs, routeKey: authorityRouteKey };
    if (!lockBindsConnectionInputs(authorityLock, authorityInputs)) {
      throw new Error("pure rename authority connection closure does not bind current candidate inputs");
    }
    await replayConnectionClosureLock({ root: input.authorityRoot, routeKey: authorityRouteKey, lock: authorityLock });
    if (hashCanonical(externalPriorConnections(freshPrior.priorConnections, authorityRouteKey)) !==
        hashCanonical(externalPriorConnections(authorityLock.priorConnections, authorityRouteKey))) {
      throw new Error("pure rename authority connection closure prior freshness mismatch; connections recuration required");
    }
    const migratedPriorConnections = authorityLock.priorConnections.map((prior) => prior.ref.routeKey === authorityRouteKey
      ? { ...prior, ref: { ...prior.ref, routeKey: input.routeKey } }
      : prior).sort((left, right) =>
        compareCodePoints(left.ref.routeKey, right.ref.routeKey) ||
        compareCodePoints(left.ref.connectionKey, right.ref.connectionKey),
      );
    const migratedDispositions = authorityLock.dispositions.map((disposition) =>
      disposition.priorRef?.routeKey === authorityRouteKey
        ? { ...disposition, priorRef: { ...disposition.priorRef, routeKey: input.routeKey } }
        : disposition,
    ).sort((left, right) => {
      const key = (value: typeof left): string => value.candidateKey !== null
        ? `candidate:${value.candidateKey}`
        : value.priorRef !== null
          ? `prior:${value.priorRef.routeKey}/${value.priorRef.connectionKey}`
          : `supplement:${value.supplementThemeRefs!.map((ref) => `${ref.bookKey}/${ref.themeKey}`).join("|")}`;
      return compareCodePoints(key(left), key(right));
    });
    const { lockHash: _oldHash, ...content } = authorityLock;
    const renamedContent = {
      ...content,
      routeKey: input.routeKey,
      bookMapSha256: bookMapSha256ByBook(input.candidateInputs.bookMaps),
      connectionsSha256: input.candidateInputs.connectionsSha256,
      priorConnections: migratedPriorConnections,
      dispositions: migratedDispositions,
    };
    const renamedLock = connectionClosureLockSchema.parse({
      ...renamedContent,
      lockHash: hashCanonical(renamedContent),
    });
    await replayConnectionClosureLock({
      root: input.candidateRoot,
      routeKey: input.routeKey,
      lock: renamedLock,
    });
    return Object.freeze({ kind: "regenerated" as const, lock: renamedLock });
  }

  const receipt = await validateRunReceiptAgainstInputs({
    candidateInputs: input.candidateInputs,
    runRoot: input.runRoot,
    authorityRoot: input.authorityRoot,
    priorMode: "caller_holds_publication_lock",
  });
  const sourceRunId = runIdSchema.parse(basename(resolveContainedRoot(input.candidateInputs.workspaceRoot, input.runRoot, "run")));
  const lock = buildConnectionClosureLock({
    routeKey: input.routeKey,
    collectionBookKeys: input.candidateInputs.collection.bookKeys,
    bookMapSha256: bookMapSha256ByBook(input.candidateInputs.bookMaps),
    connectionsSha256: input.candidateInputs.connectionsSha256,
    sourceRunId,
    receipt: receipt.rebuiltReceipt,
    candidates: receipt.candidates,
    priorConnections: receipt.prior.priorConnections,
    acceptedConnections: input.candidateInputs.connections.connections,
  });
  return Object.freeze({ kind: "regenerated" as const, lock });
}
