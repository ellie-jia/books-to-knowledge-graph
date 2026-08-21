import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  collectionCurationSchema,
  connectionsSchema,
  MAX_CONNECTION_RETRIEVAL_UTF8_BYTES,
  parseScopedRef,
  priorConnectionsSchema,
  routeKeySchema,
  semanticKeySchema,
  type Connection,
  type ScopedPriorRef,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import { withPublicationReadLock } from "../publication/publication-lock.js";
import { assertNoSymlinkAncestors } from "../workflow/run-store.js";
import type { AuthorityReader } from "../publication/authority-inventory.js";

export type PriorConnection = {
  readonly ref: ScopedPriorRef;
  readonly connection: Connection;
};

export type PriorConnectionsResult = {
  readonly collectionBookKeys: readonly string[];
  readonly priorConnections: readonly PriorConnection[];
  readonly priorAuthoritySnapshotHash: string;
};

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertUtf8ByteBudget(value: string, label: string): void {
  const bytes = Buffer.byteLength(value, "utf8");
  if (bytes > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
    throw new RangeError(`${label} exceeds ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES} UTF-8 bytes (actual ${bytes})`);
  }
}

function assertContained(rootReal: string, candidateReal: string, label: string): void {
  if (candidateReal !== rootReal && !candidateReal.startsWith(`${rootReal}${sep}`)) {
    throw new Error(`${label} 逃出 workspace：${candidateReal}`);
  }
}

function assertSameFileIdentity(
  expected: Awaited<ReturnType<typeof lstat>>,
  actual: Awaited<ReturnType<typeof lstat>>,
  label: string,
): void {
  if (
    expected.dev !== actual.dev
    || expected.ino !== actual.ino
    || expected.size !== actual.size
    || expected.mtimeMs !== actual.mtimeMs
    || expected.ctimeMs !== actual.ctimeMs
  ) {
    throw new Error(`${label} 在读取期间发生替换或变化`);
  }
}

async function readBounded(
  handle: Awaited<ReturnType<typeof open>>,
  maxBytes: number,
  label: string,
): Promise<Buffer> {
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

async function readAuthorityText(workspaceRoot: string, relativePath: string, label: string): Promise<string> {
  const root = resolve(workspaceRoot);
  const path = resolve(root, relativePath);
  await assertNoSymlinkAncestors(root, relativePath);
  const rootReal = await realpath(root);
  const initialReal = await realpath(path);
  assertContained(rootReal, initialReal, label);
  const initial = await lstat(path);
  if (initial.isSymbolicLink() || !initial.isFile()) throw new Error(`${label} 必须是普通文件：${path}`);
  if (initial.size > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
    throw new RangeError(`${label} exceeds ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES} UTF-8 bytes (actual ${initial.size})`);
  }

  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) throw new Error(`${label} 必须是普通文件：${path}`);
    assertSameFileIdentity(initial, opened, label);
    const bytes = await readBounded(handle, MAX_CONNECTION_RETRIEVAL_UTF8_BYTES, label);
    const afterHandle = await handle.stat();
    const afterPath = await lstat(path);
    assertSameFileIdentity(opened, afterHandle, label);
    assertSameFileIdentity(initial, afterPath, label);
    await assertNoSymlinkAncestors(root, relativePath);
    const afterReal = await realpath(path);
    assertContained(rootReal, afterReal, label);
    if (afterReal !== initialReal) throw new Error(`${label} 在读取期间发生路径替换：${path}`);
    if (bytes.length > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
      throw new RangeError(`${label} exceeds ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES} UTF-8 bytes (actual ${bytes.length})`);
    }
    const text = bytes.toString("utf8");
    assertUtf8ByteBudget(text, label);
    return text;
  } finally {
    await handle.close();
  }
}

async function readCollection(root: string, routeKey: string): Promise<{
  readonly collection: ReturnType<typeof collectionCurationSchema.parse>;
  readonly raw: string;
}> {
  const routeDir = join(root, CURATION_COLLECTIONS_DIR, routeKey);
  const routeInfo = await lstat(routeDir);
  if (routeInfo.isSymbolicLink() || !routeInfo.isDirectory()) throw new Error(`route authority 非普通目录：${routeDir}`);
  const raw = await readAuthorityText(
    root,
    `${CURATION_COLLECTIONS_DIR}/${routeKey}/collection.yaml`,
    `${routeKey}/collection.yaml`,
  );
  return { collection: collectionCurationSchema.parse(parseYaml(raw)), raw };
}

async function readConnections(root: string, routeKey: string): Promise<{
  readonly connections: ReturnType<typeof connectionsSchema.parse>;
  readonly raw: string;
}> {
  const raw = await readAuthorityText(
    root,
    `${CURATION_COLLECTIONS_DIR}/${routeKey}/connections.yaml`,
    `${routeKey}/connections.yaml`,
  );
  return { connections: connectionsSchema.parse(parseYaml(raw)), raw };
}

function assertEndpointRouteMembers(routeKey: string, routeBookKeys: ReadonlySet<string>, connection: Connection): void {
  for (const ref of [connection.from, connection.to]) {
    const { scope } = parseScopedRef(ref);
    if (!routeBookKeys.has(scope)) throw new Error(`${routeKey}/connections.yaml 引用了 route 外书籍：${scope}`);
  }
}

function assertRetainedConnectionMembers(
  routeKey: string,
  routeBookKeys: ReadonlySet<string>,
  collectionBookKeys: ReadonlySet<string>,
  connection: Connection,
): void {
  const refs = [connection.from, connection.to, ...connection.evidenceSourceRefs];
  for (const ref of refs) {
    const { scope } = parseScopedRef(ref);
    if (!routeBookKeys.has(scope)) throw new Error(`${routeKey}/connections.yaml 引用了 route 外书籍：${scope}`);
    if (!collectionBookKeys.has(scope)) {
      throw new Error(`${routeKey}/connections.yaml 引用了当前 collection 外书籍或来源：${scope}`);
    }
  }
}

/**
 * Discover prior connections from authoritative curation routes. Collection membership is read
 * before connections so unrelated malformed relation files can be ignored, while malformed
 * membership or any related authority error remains fail-closed.
 */
async function loadRelevantPriorConnectionsUnlocked(
  workspaceRoot: string,
  collectionBookKeys: readonly string[],
): Promise<PriorConnectionsResult> {
  const parsedCollectionBookKeys = collectionBookKeys.map((bookKey) => semanticKeySchema.parse(bookKey));
  if (parsedCollectionBookKeys.length === 0 || new Set(parsedCollectionBookKeys).size !== parsedCollectionBookKeys.length) {
    throw new Error("collectionBookKeys 必须是非空且不重复的 semantic keys");
  }
  const targetBooks = new Set(parsedCollectionBookKeys);
  {
    const root = resolve(workspaceRoot);
    const collectionsRoot = join(root, CURATION_COLLECTIONS_DIR);
    const rootInfo = await lstat(collectionsRoot);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error(`权威 collections 目录非法：${collectionsRoot}`);
    const entries = await readdir(collectionsRoot, { withFileTypes: true });
    const priorConnections: PriorConnection[] = [];
    const authoritySnapshot: Array<{
      routeKey: string;
      bookKeys: readonly string[];
      collectionHash: string;
      connectionsHash: string | null;
    }> = [];

    for (const entry of entries.sort((left, right) => compare(left.name, right.name))) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error(`权威 route 目录非法：${join(collectionsRoot, entry.name)}`);
      const routeKey = routeKeySchema.parse(entry.name);
      const collectionRead = await readCollection(root, routeKey);
      const collection = collectionRead.collection;
      const routeBookKeys = new Set(collection.bookKeys);
      const intersects = collection.bookKeys.some((bookKey) => targetBooks.has(bookKey));
      if (!intersects) {
        authoritySnapshot.push({
          routeKey,
          bookKeys: [...collection.bookKeys],
          collectionHash: hashCanonical(collectionRead.raw),
          connectionsHash: null,
        });
        continue;
      }

      const connectionsRead = await readConnections(root, routeKey);
      const connections = connectionsRead.connections;
      const parsedConnections = [...connections.connections].sort((left, right) => compare(left.key, right.key));
      for (const connection of parsedConnections) {
        assertEndpointRouteMembers(routeKey, routeBookKeys, connection);
        const fromBook = parseScopedRef(connection.from).scope;
        const toBook = parseScopedRef(connection.to).scope;
        if (!targetBooks.has(fromBook) || !targetBooks.has(toBook)) continue;
        assertRetainedConnectionMembers(routeKey, routeBookKeys, targetBooks, connection);
        priorConnections.push({
          ref: { routeKey, connectionKey: connection.key, connectionHash: hashCanonical(connection) },
          connection,
        });
      }
      authoritySnapshot.push({
        routeKey,
        bookKeys: [...collection.bookKeys],
        collectionHash: hashCanonical(collectionRead.raw),
        connectionsHash: hashCanonical({ collection: collectionRead.raw, connections: connectionsRead.raw }),
      });
    }

    priorConnections.sort((left, right) =>
      compare(left.ref.routeKey, right.ref.routeKey) || compare(left.ref.connectionKey, right.ref.connectionKey),
    );
    const validatedPriorConnections = priorConnectionsSchema.parse(priorConnections);
    return {
      collectionBookKeys: [...parsedCollectionBookKeys],
      priorConnections: validatedPriorConnections,
      priorAuthoritySnapshotHash: hashCanonical(authoritySnapshot),
    };
  }
}

export async function loadRelevantPriorConnections(
  workspaceRoot: string,
  collectionBookKeys: readonly string[],
): Promise<PriorConnectionsResult> {
  return withPublicationReadLock(workspaceRoot, () => loadRelevantPriorConnectionsUnlocked(workspaceRoot, collectionBookKeys));
}

/** Use only while the caller already holds the exclusive publication lock. */
export async function loadRelevantPriorConnectionsUnderPublicationLock(
  workspaceRoot: string,
  collectionBookKeys: readonly string[],
): Promise<PriorConnectionsResult> {
  return loadRelevantPriorConnectionsUnlocked(workspaceRoot, collectionBookKeys);
}

/** Recomputes the global relevant-prior snapshot exclusively from frozen inventory bytes. */
export async function loadRelevantPriorConnectionsFromReader(
  reader: AuthorityReader,
  collectionBookKeys: readonly string[],
): Promise<PriorConnectionsResult> {
  const parsedCollectionBookKeys = collectionBookKeys.map((bookKey) => semanticKeySchema.parse(bookKey));
  if (parsedCollectionBookKeys.length === 0 || new Set(parsedCollectionBookKeys).size !== parsedCollectionBookKeys.length) {
    throw new Error("collectionBookKeys 必须是非空且不重复的 semantic keys");
  }
  const targetBooks = new Set(parsedCollectionBookKeys);
  const priorConnections: PriorConnection[] = [];
  const authoritySnapshot: Array<{ routeKey: string; bookKeys: readonly string[]; collectionHash: string; connectionsHash: string | null }> = [];
  for (const name of [...await reader.list(CURATION_COLLECTIONS_DIR)].sort(compare)) {
    const routeKey = routeKeySchema.parse(name);
    const collectionRaw = await reader.readText(`${CURATION_COLLECTIONS_DIR}/${routeKey}/collection.yaml`);
    const collection = collectionCurationSchema.parse(parseYaml(collectionRaw));
    const routeBookKeys = new Set(collection.bookKeys);
    if (!collection.bookKeys.some((bookKey) => targetBooks.has(bookKey))) {
      authoritySnapshot.push({ routeKey, bookKeys: [...collection.bookKeys], collectionHash: hashCanonical(collectionRaw), connectionsHash: null });
      continue;
    }
    const connectionsRaw = await reader.readText(`${CURATION_COLLECTIONS_DIR}/${routeKey}/connections.yaml`);
    const connections = connectionsSchema.parse(parseYaml(connectionsRaw));
    for (const connection of [...connections.connections].sort((left, right) => compare(left.key, right.key))) {
      assertEndpointRouteMembers(routeKey, routeBookKeys, connection);
      const fromBook = parseScopedRef(connection.from).scope;
      const toBook = parseScopedRef(connection.to).scope;
      if (!targetBooks.has(fromBook) || !targetBooks.has(toBook)) continue;
      assertRetainedConnectionMembers(routeKey, routeBookKeys, targetBooks, connection);
      priorConnections.push({ ref: { routeKey, connectionKey: connection.key, connectionHash: hashCanonical(connection) }, connection });
    }
    authoritySnapshot.push({
      routeKey,
      bookKeys: [...collection.bookKeys],
      collectionHash: hashCanonical(collectionRaw),
      connectionsHash: hashCanonical({ collection: collectionRaw, connections: connectionsRaw }),
    });
  }
  priorConnections.sort((left, right) => compare(left.ref.routeKey, right.ref.routeKey) || compare(left.ref.connectionKey, right.ref.connectionKey));
  return {
    collectionBookKeys: [...parsedCollectionBookKeys],
    priorConnections: priorConnectionsSchema.parse(priorConnections),
    priorAuthoritySnapshotHash: hashCanonical(authoritySnapshot),
  };
}

export const discoverRelevantPriorConnections = loadRelevantPriorConnections;
export const loadPriorConnections = loadRelevantPriorConnections;
