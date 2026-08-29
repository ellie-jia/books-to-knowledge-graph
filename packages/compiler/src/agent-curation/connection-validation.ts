import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import {
  type BookMap,
  type CollectionCuration,
  type Connections,
  type ConnectionClosureLock,
  connectionDispositionReceiptSchema,
  MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES,
  runIdSchema,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { assertNoSymlinkAncestors } from "../workflow/run-store.js";
import { generateConnectionCandidates, mergeConnectionSupplements } from "./connection-candidates.js";
import {
  buildConnectionClosureLock,
  ConnectionClosureLockMissingError,
  readInventoryConnectionClosureLock,
  replayInventoryConnectionClosureLock,
} from "./connection-closure-lock.js";
import type { AuthorityReader } from "../publication/authority-inventory.js";
import { createPriorAuthoritySnapshotReader, type PriorAuthoritySnapshot } from "./prior-authority-snapshot.js";
import {
  assertConnectionDispositionPriorAuthoritySnapshot,
  assertConnectionDispositionReceiptHash,
  buildConnectionDispositionReceipt,
} from "./connection-disposition.js";
import { loadRelevantPriorConnectionsFromReader, type PriorConnectionsResult } from "./prior-connections.js";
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

export async function validateStageCandidateConnections(input: {
  readonly stageInputs: CandidateConnectionValidationInputs;
  readonly runRoot: string;
  readonly priorConnections?: PriorConnectionsResult;
  readonly priorSnapshot?: PriorAuthoritySnapshot;
}): Promise<CandidateConnectionFacts | null> {
  if (input.stageInputs.collection.bookKeys.length <= 1) return null;
  if (
    input.stageInputs.authorityConnectionSnapshotCaptured &&
    input.stageInputs.inheritedAuthorityFacts &&
    !lockBindsConnectionInputs(input.stageInputs.inheritedAuthorityFacts.closureLock, input.stageInputs)
  ) {
    throw new Error("frozen authority connection facts do not bind current stage inputs");
  }
  const inheritedFromCaller = input.stageInputs.authorityConnectionSnapshotCaptured
    ? input.stageInputs.inheritedAuthorityFacts ?? null
    : null;
  let inherited = inheritedFromCaller;
  if (!inherited && input.priorSnapshot) {
    try {
      inherited = await validateInventoryPublicationConnectionAuthorityLock({
        workspaceRoot: input.stageInputs.workspaceRoot,
        reader: createPriorAuthoritySnapshotReader(input.priorSnapshot, input.stageInputs.routeKey),
        routeKey: input.stageInputs.routeKey,
        collection: input.stageInputs.collection,
        bookMaps: input.stageInputs.bookMaps,
      });
      if (inherited && !lockBindsConnectionInputs(inherited.closureLock, input.stageInputs)) inherited = null;
    } catch (error) {
      if (!(error instanceof ConnectionClosureLockMissingError)) throw error;
      inherited = null;
    }
  }
  if (inherited) return inherited;

  if (!input.priorConnections) throw new Error("stage connection validation 缺少 run-bound prior authority snapshot");
  const receiptValue = await readRunConnectionReceipt(input.stageInputs.workspaceRoot, input.runRoot);
  assertConnectionDispositionPriorAuthoritySnapshot(receiptValue, input.priorConnections.priorAuthoritySnapshotHash);
  const rebuilt = rebuildConnectionCandidates({
    bookMaps: input.stageInputs.bookMaps,
    mode: receiptValue.mode,
    agentSupplementThemePairs: receiptValue.agentSupplementThemePairs,
  });
  const rebuiltReceipt = buildConnectionDispositionReceipt({
    candidates: rebuilt.candidates,
    mode: receiptValue.mode,
    deterministicCandidateSetHash: rebuilt.deterministicCandidateSetHash,
    agentSupplementThemePairs: receiptValue.agentSupplementThemePairs,
    priorConnections: input.priorConnections.priorConnections,
    priorAuthoritySnapshotHash: input.priorConnections.priorAuthoritySnapshotHash,
    dispositions: receiptValue.dispositions,
    acceptedConnections: input.stageInputs.connections.connections,
  });
  if (canonicalJsonFile(rebuiltReceipt) !== canonicalJsonFile(receiptValue)) {
    throw new Error("connection disposition receipt does not match run-bound candidate/snapshot inputs");
  }
  const receipt = { receipt: receiptValue, rebuiltReceipt, candidates: rebuilt.candidates, prior: input.priorConnections };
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
