import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { link, lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  bookMapSchema,
  collectionCurationSchema,
  connectionsSchema,
  parseScopedRef,
  routeKeySchema,
  semanticKeySchema,
  type BookMap,
  type Connection,
  type ConnectionCandidate,
  type ConnectionDisposition,
  type ScopedThemeRef,
} from "@bkg/schema";
import {
  CONNECTION_CLOSURE_LOCK_FILENAME,
  connectionClosureLockSchema,
  MAX_CONNECTION_CLOSURE_LOCK_BYTES,
  type ConnectionClosureLock,
} from "@bkg/schema/src/connection-closure-lock.js";
import { canonicalJson, canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";
import { assertNoSymlinkAncestors } from "../workflow/run-store.js";
import { rewriteRegularFile } from "./actions.js";
import { generateConnectionCandidates, mergeConnectionSupplements } from "./connection-candidates.js";
import {
  assertConnectionDispositionReceiptHash,
  validateConnectionDispositionClosure,
  type ConnectionDispositionClosure,
} from "./connection-disposition.js";
import { deriveThemeDocuments } from "./theme-documents.js";
import type { PriorConnection } from "./prior-connections.js";
import type { AuthorityReader } from "../publication/authority-inventory.js";

const AUTHORITY_LOCK_REPLAY_REASON = "authority-lock-replay" as const;

export class ConnectionClosureLockMissingError extends Error {
  readonly code = "connection_closure_lock_missing" as const;

  constructor(routeKey: string) {
    super(`connection_closure_lock_missing: ${routeKey}/${CONNECTION_CLOSURE_LOCK_FILENAME}`);
    this.name = "ConnectionClosureLockMissingError";
  }
}

export type BuildConnectionClosureLockInput = {
  readonly routeKey: string;
  readonly collectionBookKeys: readonly string[];
  readonly bookMapSha256: Readonly<Record<string, string>>;
  readonly connectionsSha256: string;
  readonly sourceRunId: string;
  readonly receipt: import("@bkg/schema").ConnectionDispositionReceipt;
  readonly candidates: readonly import("@bkg/schema").ConnectionCandidate[];
  readonly priorConnections: readonly PriorConnection[];
  readonly acceptedConnections: readonly import("@bkg/schema").Connection[];
};

export type ReplayConnectionClosureLockInput = {
  readonly root: string;
  readonly routeKey: string;
  readonly lock: ConnectionClosureLock;
};

type DurableConnectionDisposition = ConnectionClosureLock["dispositions"][number];

type ThemeClosure = {
  readonly themeRef: ScopedThemeRef;
  readonly itemRefs: ReadonlySet<string>;
  readonly sourceRefs: ReadonlySet<string>;
};

type BookMapClosure = {
  readonly collectionBookKeys: ReadonlySet<string>;
  readonly itemKeysByBook: ReadonlyMap<string, ReadonlySet<string>>;
  readonly sourceKeysByBook: ReadonlyMap<string, ReadonlySet<string>>;
  readonly themeByScopedKey: ReadonlyMap<string, ThemeClosure>;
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

function sortedUniqueSemanticKeys(values: readonly string[], label: string): string[] {
  const sorted = values.map((value) => semanticKeySchema.parse(value)).sort(compareCodePoints);
  if (new Set(sorted).size !== sorted.length) throw new Error(`${label} must be sorted unique semantic keys`);
  return sorted;
}

function sortedPriorConnections(values: readonly PriorConnection[]): PriorConnection[] {
  return [...values].sort((left, right) =>
    compareCodePoints(left.ref.routeKey, right.ref.routeKey)
    || compareCodePoints(left.ref.connectionKey, right.ref.connectionKey)
    || compareCodePoints(left.ref.connectionHash, right.ref.connectionHash),
  );
}

function assertEqualCanonical(actual: unknown, expected: unknown, message: string): void {
  if (canonicalJson(actual) !== canonicalJson(expected)) throw new Error(message);
}

function withoutLockHash(lock: ConnectionClosureLock | Omit<ConnectionClosureLock, "lockHash">): Omit<ConnectionClosureLock, "lockHash"> {
  const value = lock as ConnectionClosureLock;
  const { lockHash: _lockHash, ...content } = value;
  return content;
}

function sha256Utf8(raw: string): string {
  return `sha256:${createHash("sha256").update(raw, "utf8").digest("hex")}`;
}

function assertContained(rootReal: string, candidateReal: string, label: string): void {
  if (candidateReal !== rootReal && !candidateReal.startsWith(`${rootReal}${sep}`)) {
    throw new Error(`${label} escapes workspace: ${candidateReal}`);
  }
}

function assertRawUtf8Budget(raw: string, maxBytes: number, label: string): void {
  const bytes = Buffer.byteLength(raw, "utf8");
  if (bytes > maxBytes) throw new RangeError(`${label} exceeds ${maxBytes} UTF-8 bytes (actual ${bytes})`);
}

function assertCanonicalLockBudget(lock: ConnectionClosureLock, label: string): void {
  assertRawUtf8Budget(canonicalJsonFile(lock), MAX_CONNECTION_CLOSURE_LOCK_BYTES, label);
}

function assertRecordKeys(record: Readonly<Record<string, string>>, expectedKeys: readonly string[], label: string): void {
  const actual = Object.keys(record).sort(compareCodePoints);
  if (canonicalJson(actual) !== canonicalJson(expectedKeys)) {
    throw new Error(`${label} keys do not match collectionBookKeys`);
  }
}

function scopedThemeRefKey(ref: ScopedThemeRef): string {
  return `${ref.bookKey}/${ref.themeKey}`;
}

function buildBookMapClosure(bookMaps: readonly BookMap[], collectionBookKeys: readonly string[]): BookMapClosure {
  const collectionBookKeySet = new Set(collectionBookKeys);
  const itemKeysByBook = new Map<string, ReadonlySet<string>>();
  const sourceKeysByBook = new Map<string, ReadonlySet<string>>();
  const themeByScopedKey = new Map<string, ThemeClosure>();
  for (const bookMap of bookMaps) {
    if (!collectionBookKeySet.has(bookMap.book)) throw new Error(`Book Map 不属于当前 collection：${bookMap.book}`);
    const itemKeys = new Set(bookMap.items.map((item) => item.key));
    const sourceKeys = new Set(Object.keys(bookMap.sources));
    itemKeysByBook.set(bookMap.book, itemKeys);
    sourceKeysByBook.set(bookMap.book, sourceKeys);
    for (const theme of bookMap.themes) {
      themeByScopedKey.set(`${bookMap.book}/${theme.key}`, {
        themeRef: { bookKey: bookMap.book, themeKey: theme.key },
        itemRefs: new Set(theme.itemRefs),
        sourceRefs: new Set(theme.sourceRefs),
      });
    }
  }
  if (itemKeysByBook.size !== collectionBookKeySet.size) throw new Error("Book Map closure 与 collectionBookKeys 不一致");
  return { collectionBookKeys: collectionBookKeySet, itemKeysByBook, sourceKeysByBook, themeByScopedKey };
}

function assertScopedItemRefInClosure(ref: string, closure: BookMapClosure, label: string): { readonly bookKey: string; readonly localKey: string } {
  const { scope, localKey } = parseScopedRef(ref);
  if (!closure.collectionBookKeys.has(scope)) throw new Error(`${label} 引用了 route 外 book：${scope}`);
  if (!closure.itemKeysByBook.get(scope)?.has(localKey)) throw new Error(`${label} 引用了未知 item：${ref}`);
  return { bookKey: scope, localKey };
}

function assertScopedSourceRefInClosure(ref: string, closure: BookMapClosure, label: string): { readonly bookKey: string; readonly localKey: string } {
  const { scope, localKey } = parseScopedRef(ref);
  if (!closure.collectionBookKeys.has(scope)) throw new Error(`${label} 引用了 route 外 book：${scope}`);
  if (!closure.sourceKeysByBook.get(scope)?.has(localKey)) throw new Error(`${label} 引用了未知 source：${ref}`);
  return { bookKey: scope, localKey };
}

function assertThemeInClosure(ref: ScopedThemeRef, closure: BookMapClosure, label: string): ThemeClosure {
  if (!closure.collectionBookKeys.has(ref.bookKey)) throw new Error(`${label} 引用了 route 外 theme book：${ref.bookKey}`);
  const theme = closure.themeByScopedKey.get(scopedThemeRefKey(ref));
  if (!theme) throw new Error(`${label} 引用了未知 theme：${scopedThemeRefKey(ref)}`);
  return theme;
}

function assertConnectionWithinBookMapClosure(connection: Connection, closure: BookMapClosure, label: string): {
  readonly from: { readonly bookKey: string; readonly localKey: string };
  readonly to: { readonly bookKey: string; readonly localKey: string };
  readonly evidence: readonly { readonly bookKey: string; readonly localKey: string }[];
} {
  const from = assertScopedItemRefInClosure(connection.from, closure, `${label}.from`);
  const to = assertScopedItemRefInClosure(connection.to, closure, `${label}.to`);
  const evidence = connection.evidenceSourceRefs.map((ref, index) =>
    assertScopedSourceRefInClosure(ref, closure, `${label}.evidenceSourceRefs[${index}]`),
  );
  return { from, to, evidence };
}

function assertAcceptedConnectionAlignsWithThemePair(
  connection: Connection,
  themeRefs: readonly [ScopedThemeRef, ScopedThemeRef],
  closure: BookMapClosure,
  label: string,
): void {
  const themes = new Map(themeRefs.map((ref) => [ref.bookKey, assertThemeInClosure(ref, closure, label)] as const));
  const parsed = assertConnectionWithinBookMapClosure(connection, closure, label);
  const expectedBooks = [...themes.keys()].sort(compareCodePoints);
  const actualBooks = [parsed.from.bookKey, parsed.to.bookKey].sort(compareCodePoints);
  if (canonicalJson(actualBooks) !== canonicalJson(expectedBooks)) {
    throw new Error(`${label} 端点 book scopes 与 candidate theme pair 不一致`);
  }
  for (const endpoint of [parsed.from, parsed.to]) {
    const theme = themes.get(endpoint.bookKey);
    if (!theme?.itemRefs.has(endpoint.localKey)) {
      throw new Error(`${label} 端点 item 不属于对应 candidate theme：${endpoint.bookKey}/${endpoint.localKey}`);
    }
  }
  for (const evidence of parsed.evidence) {
    const theme = themes.get(evidence.bookKey);
    if (!theme?.sourceRefs.has(evidence.localKey)) {
      throw new Error(`${label} evidence source 不属于对应 candidate theme：${evidence.bookKey}/${evidence.localKey}`);
    }
  }
}

function assertDurableAcceptedDispositionClosure(input: {
  readonly disposition: DurableConnectionDisposition;
  readonly candidatesByKey: ReadonlyMap<string, ConnectionCandidate>;
  readonly closure: BookMapClosure;
  readonly label: string;
}): void {
  if (input.disposition.disposition !== "accepted") return;
  if (input.disposition.proposedConnection === null) throw new Error(`${input.label} accepted disposition 缺少 proposedConnection`);
  if (input.disposition.priorRef !== null) {
    assertConnectionWithinBookMapClosure(input.disposition.proposedConnection, input.closure, input.label);
    return;
  }
  const themeRefs = input.disposition.candidateKey !== null
    ? input.candidatesByKey.get(input.disposition.candidateKey)?.themeRefs
    : input.disposition.supplementThemeRefs;
  if (!themeRefs) throw new Error(`${input.label} 引用了未知 candidate theme pair`);
  assertAcceptedConnectionAlignsWithThemePair(input.disposition.proposedConnection, themeRefs, input.closure, input.label);
}

function connectionClosureLockRelativePath(routeKey: string): string {
  return `${CURATION_COLLECTIONS_DIR}/${routeKeySchema.parse(routeKey)}/${CONNECTION_CLOSURE_LOCK_FILENAME}`;
}

async function readBounded(handle: Awaited<ReturnType<typeof open>>, maxBytes: number, label: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1));
  let total = 0;
  while (total <= maxBytes) {
    const remaining = maxBytes + 1 - total;
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, remaining), null);
    if (bytesRead === 0) break;
    chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    total += bytesRead;
    if (total > maxBytes) throw new RangeError(`${label} exceeds ${maxBytes} UTF-8 bytes (actual ${total})`);
  }
  return Buffer.concat(chunks, total);
}

async function readAuthorityText(
  workspaceRoot: string,
  relativePath: string,
  label: string,
  maxBytes = MAX_CONNECTION_CLOSURE_LOCK_BYTES,
  missingFactory?: () => Error,
): Promise<string> {
  const root = resolve(workspaceRoot);
  const absolutePath = resolve(root, relativePath);
  if (absolutePath !== root && !absolutePath.startsWith(`${root}${sep}`)) throw new Error(`${label} path escapes workspace`);
  await assertNoSymlinkAncestors(root, relativePath);
  let initial;
  try {
    initial = await lstat(absolutePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" && missingFactory) throw missingFactory();
    throw error;
  }
  if (initial.isSymbolicLink() || !initial.isFile()) throw new Error(`${label} must be a regular file`);
  if (initial.size > maxBytes) throw new RangeError(`${label} exceeds ${maxBytes} UTF-8 bytes (actual ${initial.size})`);
  const rootReal = await realpath(root);
  const initialReal = await realpath(absolutePath);
  assertContained(rootReal, initialReal, label);

  const handle = await open(absolutePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== initial.dev || opened.ino !== initial.ino || opened.size !== initial.size) {
      throw new Error(`${label} changed before read`);
    }
    const bytes = await readBounded(handle, maxBytes, label);
    const afterHandle = await handle.stat();
    const afterPath = await lstat(absolutePath);
    if (
      afterHandle.dev !== opened.dev
      || afterHandle.ino !== opened.ino
      || afterHandle.size !== opened.size
      || afterPath.dev !== initial.dev
      || afterPath.ino !== initial.ino
      || afterPath.size !== initial.size
    ) {
      throw new Error(`${label} changed during read`);
    }
    await assertNoSymlinkAncestors(root, relativePath);
    const afterReal = await realpath(absolutePath);
    assertContained(rootReal, afterReal, label);
    if (afterReal !== initialReal) throw new Error(`${label} path changed during read`);
    const raw = bytes.toString("utf8");
    assertRawUtf8Budget(raw, maxBytes, label);
    return raw;
  } finally {
    await handle.close();
  }
}

function parseBoundedConnectionClosureLockJson(raw: string): unknown {
  assertRawUtf8Budget(raw, MAX_CONNECTION_CLOSURE_LOCK_BYTES, "connection closure lock");
  return JSON.parse(raw) as unknown;
}

type LockParentGuard = {
  readonly path: string;
  readonly handle: Awaited<ReturnType<typeof open>>;
  readonly dev: number;
  readonly ino: number;
  readonly real: string;
};

async function openLockParentGuards(path: string, workspaceRoot: string): Promise<LockParentGuard[]> {
  const paths: string[] = [];
  for (let current = dirname(path); ; current = dirname(current)) {
    paths.push(current);
    if (current === workspaceRoot) break;
    if (dirname(current) === current) break;
  }
  const guards: LockParentGuard[] = [];
  try {
    for (const parent of paths) {
      const handle = await open(parent, fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW);
      try {
        const info = await handle.stat();
        const real = await realpath(parent);
        if (!info.isDirectory()) throw new Error(`Compiler 写入目标父目录必须是普通目录：${parent}`);
        guards.push({ path: parent, handle, dev: info.dev, ino: info.ino, real });
      } catch (error) {
        await handle.close();
        throw error;
      }
    }
    return guards;
  } catch (error) {
    await closeLockParentGuards(guards);
    throw error;
  }
}

async function revalidateLockParentGuards(guards: readonly LockParentGuard[], subject: string): Promise<void> {
  for (const guard of guards) {
    const current = await lstat(guard.path);
    const currentReal = await realpath(guard.path);
    if (!current.isDirectory() || current.dev !== guard.dev || current.ino !== guard.ino || currentReal !== guard.real) {
      throw new Error(`${subject} 父目录在操作期间发生变化：${guard.path}`);
    }
  }
}

async function closeLockParentGuards(guards: readonly LockParentGuard[]): Promise<void> {
  await Promise.all(guards.map(async (guard) => guard.handle.close()));
}

async function fsyncLockDirectory(directory: string): Promise<void> {
  const handle = await open(directory, fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function ensureLockDirectory(workspaceRoot: string, directory: string, relativePath: string): Promise<void> {
  const root = resolve(workspaceRoot);
  await assertNoSymlinkAncestors(root, relativePath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await assertNoSymlinkAncestors(root, relativePath);
}

async function writeNewRegularFile(workspaceRoot: string, relativePath: string, contents: string): Promise<void> {
  const root = resolve(workspaceRoot);
  const absolutePath = resolve(root, relativePath);
  if (absolutePath !== root && !absolutePath.startsWith(`${root}${sep}`)) throw new Error(`Compiler 写入目标逃出 workspace：${relativePath}`);
  const rootReal = await realpath(root);
  const directory = dirname(absolutePath);
  await ensureLockDirectory(root, directory, relativePath);
  const guards = await openLockParentGuards(absolutePath, root);
  const temporaryPath = join(directory, `.${basename(absolutePath)}.${randomBytes(8).toString("hex")}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    await revalidateLockParentGuards(guards, relativePath);
    handle = await open(
      temporaryPath,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
      0o600,
    );
    await handle.writeFile(contents, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      // link(2) is an atomic create-if-absent primitive when both paths share this directory.
      await link(temporaryPath, absolutePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error(`connection closure lock 已存在，拒绝覆盖：${relativePath}`, { cause: error });
      }
      throw error;
    }
    await revalidateLockParentGuards(guards, relativePath);
    await fsyncLockDirectory(directory);
  } finally {
    await handle?.close();
    await unlink(temporaryPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await closeLockParentGuards(guards);
  }
  await assertNoSymlinkAncestors(root, relativePath);
  const finalInfo = await lstat(absolutePath);
  if (finalInfo.isSymbolicLink() || !finalInfo.isFile()) throw new Error(`Compiler 写入目标发生变化：${relativePath}`);
  const finalReal = await realpath(absolutePath);
  assertContained(rootReal, finalReal, relativePath);
}

async function readCollection(root: string, routeKey: string, reader?: AuthorityReader): Promise<ReturnType<typeof collectionCurationSchema.parse>> {
  const path = `${CURATION_COLLECTIONS_DIR}/${routeKeySchema.parse(routeKey)}/collection.yaml`;
  const raw = reader ? await reader.readText(path) : await readAuthorityText(root, path, `${routeKey}/collection.yaml`);
  return collectionCurationSchema.parse(parseYaml(raw));
}

async function readConnections(root: string, routeKey: string, reader?: AuthorityReader): Promise<{
  readonly connections: ReturnType<typeof connectionsSchema.parse>;
  readonly sha256: string;
}> {
  const path = `${CURATION_COLLECTIONS_DIR}/${routeKeySchema.parse(routeKey)}/connections.yaml`;
  const raw = reader ? await reader.readText(path) : await readAuthorityText(root, path, `${routeKey}/connections.yaml`);
  return { connections: connectionsSchema.parse(parseYaml(raw)), sha256: sha256Utf8(raw) };
}

async function readBookMap(root: string, bookKey: string, reader?: AuthorityReader): Promise<{ readonly bookMap: BookMap; readonly sha256: string }> {
  const parsedBookKey = semanticKeySchema.parse(bookKey);
  const path = `${CURATION_BOOKS_DIR}/${parsedBookKey}/book-map.yaml`;
  const raw = reader ? await reader.readText(path) : await readAuthorityText(root, path, `${parsedBookKey}/book-map.yaml`);
  const bookMap = bookMapSchema.parse(parseYaml(raw));
  if (bookMap.book !== parsedBookKey) throw new Error(`Book Map path/book mismatch: ${parsedBookKey}`);
  return { bookMap, sha256: sha256Utf8(raw) };
}

export function computeConnectionClosureLockHash(lock: ConnectionClosureLock | Omit<ConnectionClosureLock, "lockHash">): string {
  return hashCanonical(withoutLockHash(lock));
}

export function assertConnectionClosureLockHash(lock: ConnectionClosureLock): ConnectionClosureLock {
  const parsed = connectionClosureLockSchema.parse(lock);
  if (parsed.lockHash !== computeConnectionClosureLockHash(parsed)) {
    throw new Error("connection closure lock hash mismatch");
  }
  assertCanonicalLockBudget(parsed, "connection closure lock");
  return parsed;
}

/** Rebinds a sealed closure proof when the same Collection identity activates under a new route. */
export function rebaseConnectionClosureLock(
  lock: ConnectionClosureLock,
  fromRouteKey: string,
  toRouteKey: string,
): ConnectionClosureLock {
  const parsed = assertConnectionClosureLockHash(lock);
  const mapRoute = (routeKey: string): string => routeKey === fromRouteKey ? toRouteKey : routeKey;
  const content = {
    ...parsed,
    routeKey: routeKeySchema.parse(toRouteKey),
    priorConnections: parsed.priorConnections.map((prior) => ({
      ...prior,
      ref: { ...prior.ref, routeKey: mapRoute(prior.ref.routeKey) },
    })),
    dispositions: parsed.dispositions.map((disposition) => ({
      ...disposition,
      priorRef: disposition.priorRef
        ? { ...disposition.priorRef, routeKey: mapRoute(disposition.priorRef.routeKey) }
        : null,
    })),
  };
  const { lockHash: _oldHash, ...withoutHash } = content;
  return assertConnectionClosureLockHash(connectionClosureLockSchema.parse({
    ...withoutHash,
    lockHash: computeConnectionClosureLockHash(withoutHash),
  }));
}

export function buildConnectionClosureLock(input: BuildConnectionClosureLockInput): ConnectionClosureLock {
  const receipt = assertConnectionDispositionReceiptHash(input.receipt);
  const collectionBookKeys = sortedUniqueSemanticKeys(input.collectionBookKeys, "collectionBookKeys");
  assertRecordKeys(input.bookMapSha256, collectionBookKeys, "bookMapSha256");
  const closure = validateConnectionDispositionClosure({
    candidates: input.candidates,
    mode: receipt.mode,
    deterministicCandidateSetHash: receipt.deterministicCandidateSetHash,
    agentSupplementThemePairs: receipt.agentSupplementThemePairs,
    priorConnections: input.priorConnections,
    priorAuthoritySnapshotHash: receipt.priorAuthoritySnapshotHash,
    dispositions: receipt.dispositions,
    acceptedConnections: input.acceptedConnections,
  });
  if (receipt.finalCandidateSetHash !== hashCanonical(input.candidates.map((candidate) => candidate.candidateKey))) {
    throw new Error("connection disposition receipt finalCandidateSetHash does not match candidates");
  }
  assertEqualCanonical(receipt.dispositions, closure.dispositions, "connection disposition receipt dispositions are not canonical");
  assertEqualCanonical(receipt.acceptedRelations, closure.acceptedRelations, "connection disposition receipt acceptedRelations are not canonical");
  const durableDispositions = closure.dispositions.map(({ reason: _reason, ...disposition }) => disposition);
  const content = {
    schemaVersion: 1 as const,
    routeKey: routeKeySchema.parse(input.routeKey),
    collectionBookKeys,
    bookMapSha256: Object.fromEntries(collectionBookKeys.map((bookKey) => [bookKey, input.bookMapSha256[bookKey]!])),
    connectionsSha256: input.connectionsSha256,
    mode: receipt.mode,
    deterministicCandidateSetHash: receipt.deterministicCandidateSetHash,
    finalCandidateSetHash: receipt.finalCandidateSetHash,
    agentSupplementThemePairs: receipt.agentSupplementThemePairs,
    priorConnections: sortedPriorConnections(input.priorConnections),
    candidateCount: input.candidates.length,
    dispositions: durableDispositions,
    acceptedConnections: closure.acceptedConnections,
    sourceRunId: input.sourceRunId,
  };
  const lock = connectionClosureLockSchema.parse({ ...content, lockHash: hashCanonical(content) });
  assertCanonicalLockBudget(lock, "connection closure lock");
  return lock;
}

async function replayConnectionClosureLockWithOptionalReader(input: ReplayConnectionClosureLockInput, reader?: AuthorityReader): Promise<ConnectionDispositionClosure> {
  const routeKey = routeKeySchema.parse(input.routeKey);
  const lock = assertConnectionClosureLockHash(input.lock);
  if (lock.routeKey !== routeKey) throw new Error("connection closure lock routeKey mismatch");
  const collection = await readCollection(input.root, routeKey, reader);
  const collectionBookKeys = sortedUniqueSemanticKeys(collection.bookKeys, "current collection bookKeys");
  assertEqualCanonical(collectionBookKeys, lock.collectionBookKeys, "connection closure lock collectionBookKeys do not match current collection");
  assertRecordKeys(lock.bookMapSha256, collectionBookKeys, "bookMapSha256");

  const bookMapReads = await Promise.all(collectionBookKeys.map((bookKey) => readBookMap(input.root, bookKey, reader)));
  const currentBookMapSha256 = Object.fromEntries(collectionBookKeys.map((bookKey, index) => [bookKey, bookMapReads[index]!.sha256]));
  assertEqualCanonical(currentBookMapSha256, lock.bookMapSha256, "connection closure lock Book Map SHA mismatch");
  const bookMapClosure = buildBookMapClosure(bookMapReads.map((entry) => entry.bookMap), collectionBookKeys);

  const candidateSet = generateConnectionCandidates({
    documents: deriveThemeDocuments(bookMapReads.map((entry) => entry.bookMap)),
    ...(lock.mode === "retrieval" ? { exhaustiveThemePairLimit: 0 } : {}),
  });
  if (candidateSet.mode !== lock.mode) throw new Error("connection closure lock mode cannot be replayed from current Book Maps");
  const deterministicCandidateSetHash = hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey));
  if (deterministicCandidateSetHash !== lock.deterministicCandidateSetHash) {
    throw new Error("connection closure lock deterministic candidate hash mismatch");
  }
  if (lock.mode === "exhaustive" && lock.agentSupplementThemePairs.length > 0) {
    throw new Error("exhaustive connection closure lock must not contain Agent supplements");
  }
  const candidates = mergeConnectionSupplements(candidateSet.candidates, lock.agentSupplementThemePairs, candidateSet.documents);
  const finalCandidateSetHash = hashCanonical(candidates.map((candidate) => candidate.candidateKey));
  if (finalCandidateSetHash !== lock.finalCandidateSetHash) throw new Error("connection closure lock final candidate hash mismatch");
  if (lock.candidateCount !== candidates.length) throw new Error("connection closure lock candidateCount mismatch");
  const candidatesByKey = new Map(candidates.map((candidate) => [candidate.candidateKey, candidate] as const));

  const connections = await readConnections(input.root, routeKey, reader);
  if (connections.sha256 !== lock.connectionsSha256) throw new Error("connection closure lock connections SHA mismatch");
  for (const connection of connections.connections.connections) {
    assertConnectionWithinBookMapClosure(connection, bookMapClosure, `connections.yaml:${connection.key}`);
  }
  for (const [index, disposition] of lock.dispositions.entries()) {
    assertDurableAcceptedDispositionClosure({
      disposition,
      candidatesByKey,
      closure: bookMapClosure,
      label: `connection closure disposition[${index}]`,
    });
  }
  const dispositions: ConnectionDisposition[] = lock.dispositions.map((disposition) => ({
    ...disposition,
    reason: AUTHORITY_LOCK_REPLAY_REASON,
  }));
  const closure = validateConnectionDispositionClosure({
    candidates,
    mode: lock.mode,
    deterministicCandidateSetHash,
    agentSupplementThemePairs: lock.agentSupplementThemePairs,
    priorConnections: lock.priorConnections,
    priorAuthoritySnapshotHash: hashCanonical(lock.priorConnections),
    dispositions,
    acceptedConnections: connections.connections.connections,
  });
  assertEqualCanonical(closure.acceptedConnections, lock.acceptedConnections, "connection closure lock acceptedConnections mismatch");
  return closure;
}

export async function replayConnectionClosureLock(input: ReplayConnectionClosureLockInput): Promise<ConnectionDispositionClosure> {
  return replayConnectionClosureLockWithOptionalReader(input);
}

/** Replays exclusively against bytes frozen in an authority inventory. */
export async function replayInventoryConnectionClosureLock(input: ReplayConnectionClosureLockInput & {
  readonly reader: AuthorityReader;
}): Promise<ConnectionDispositionClosure> {
  return replayConnectionClosureLockWithOptionalReader(input, input.reader);
}

export async function readInventoryConnectionClosureLock(reader: AuthorityReader, routeKey: string): Promise<ConnectionClosureLock> {
  const parsedRouteKey = routeKeySchema.parse(routeKey);
  const raw = await reader.readText(connectionClosureLockRelativePath(parsedRouteKey)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new ConnectionClosureLockMissingError(parsedRouteKey);
    throw error;
  });
  return assertConnectionClosureLockHash(connectionClosureLockSchema.parse(parseBoundedConnectionClosureLockJson(raw)));
}

export async function readConnectionClosureLock(root: string, routeKey: string): Promise<ConnectionClosureLock> {
  const parsedRouteKey = routeKeySchema.parse(routeKey);
  const raw = await readAuthorityText(
    root,
    connectionClosureLockRelativePath(parsedRouteKey),
    `${parsedRouteKey}/${CONNECTION_CLOSURE_LOCK_FILENAME}`,
    MAX_CONNECTION_CLOSURE_LOCK_BYTES,
    () => new ConnectionClosureLockMissingError(parsedRouteKey),
  );
  return assertConnectionClosureLockHash(connectionClosureLockSchema.parse(parseBoundedConnectionClosureLockJson(raw)));
}

async function writeConnectionClosureLockAt(
  root: string,
  relativePath: string,
  routeKey: string,
  lock: ConnectionClosureLock,
): Promise<void> {
  const parsedRouteKey = routeKeySchema.parse(routeKey);
  const parsed = assertConnectionClosureLockHash(lock);
  if (parsed.routeKey !== parsedRouteKey) throw new Error("connection closure lock routeKey mismatch");
  const contents = canonicalJsonFile(parsed);
  assertRawUtf8Budget(contents, MAX_CONNECTION_CLOSURE_LOCK_BYTES, "connection closure lock");
  try {
    const existing = await lstat(resolve(root, relativePath));
    if (existing.isSymbolicLink() || !existing.isFile()) throw new Error(`connection closure lock target must be a regular file: ${relativePath}`);
    await rewriteRegularFile(root, relativePath, contents);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await writeNewRegularFile(root, relativePath, contents);
  }
}

export async function writeConnectionClosureLock(candidateRoot: string, routeKey: string, lock: ConnectionClosureLock): Promise<void> {
  const parsedRouteKey = routeKeySchema.parse(routeKey);
  return writeConnectionClosureLockAt(candidateRoot, connectionClosureLockRelativePath(parsedRouteKey), parsedRouteKey, lock);
}

/** Hardened writer for a sealed build's portable `authority/` layout (no leading `curation/`). */
export async function writeInventoryConnectionClosureLock(authorityRoot: string, routeKey: string, lock: ConnectionClosureLock): Promise<void> {
  const parsedRouteKey = routeKeySchema.parse(routeKey);
  return writeConnectionClosureLockAt(
    authorityRoot,
    `collections/${parsedRouteKey}/${CONNECTION_CLOSURE_LOCK_FILENAME}`,
    parsedRouteKey,
    lock,
  );
}
