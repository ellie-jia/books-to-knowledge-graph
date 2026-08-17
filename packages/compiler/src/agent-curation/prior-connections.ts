import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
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

export type PriorConnection = {
  readonly ref: ScopedPriorRef;
  readonly connection: Connection;
};

export type PriorConnectionsResult = {
  readonly collectionBookKeys: readonly string[];
  readonly priorConnections: readonly PriorConnection[];
  readonly priorAuthoritySnapshotHash: string;
};

function assertRegularAuthorityFile(path: string, label: string): Promise<Awaited<ReturnType<typeof lstat>>> {
  return lstat(path).then((info) => {
    if (info.isSymbolicLink()) throw new Error(`${label} 不得是 symbolic link：${path}`);
    if (!info.isFile()) throw new Error(`${label} 必须是普通文件：${path}`);
    return info;
  });
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertUtf8ByteBudget(value: string, label: string): void {
  const bytes = Buffer.byteLength(value, "utf8");
  if (bytes > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
    throw new RangeError(`${label} exceeds ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES} UTF-8 bytes (actual ${bytes})`);
  }
}

async function readCollection(root: string, routeKey: string): Promise<{
  readonly collection: ReturnType<typeof collectionCurationSchema.parse>;
  readonly raw: string;
}> {
  const routeDir = join(root, CURATION_COLLECTIONS_DIR, routeKey);
  const routeInfo = await lstat(routeDir);
  if (routeInfo.isSymbolicLink() || !routeInfo.isDirectory()) throw new Error(`route authority 非普通目录：${routeDir}`);
  const collectionPath = join(routeDir, "collection.yaml");
  const info = await assertRegularAuthorityFile(collectionPath, "collection.yaml");
  if (info.size > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
    throw new RangeError(
      `${routeKey}/collection.yaml exceeds ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES} UTF-8 bytes (actual ${info.size})`,
    );
  }
  const raw = await readFile(collectionPath, "utf8");
  assertUtf8ByteBudget(raw, `${routeKey}/collection.yaml`);
  return { collection: collectionCurationSchema.parse(parseYaml(raw)), raw };
}

async function readConnections(root: string, routeKey: string): Promise<{
  readonly connections: ReturnType<typeof connectionsSchema.parse>;
  readonly raw: string;
}> {
  const path = join(resolve(root), CURATION_COLLECTIONS_DIR, routeKey, "connections.yaml");
  const info = await assertRegularAuthorityFile(path, "connections.yaml");
  if (info.size > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
    throw new RangeError(
      `${routeKey}/connections.yaml exceeds ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES} UTF-8 bytes (actual ${info.size})`,
    );
  }
  const raw = await readFile(path, "utf8");
  assertUtf8ByteBudget(raw, `${routeKey}/connections.yaml`);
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
export async function loadRelevantPriorConnections(
  workspaceRoot: string,
  collectionBookKeys: readonly string[],
): Promise<PriorConnectionsResult> {
  const parsedCollectionBookKeys = collectionBookKeys.map((bookKey) => semanticKeySchema.parse(bookKey));
  if (parsedCollectionBookKeys.length === 0 || new Set(parsedCollectionBookKeys).size !== parsedCollectionBookKeys.length) {
    throw new Error("collectionBookKeys 必须是非空且不重复的 semantic keys");
  }
  const targetBooks = new Set(parsedCollectionBookKeys);
  return withPublicationReadLock(workspaceRoot, async () => {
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
  });
}

export const discoverRelevantPriorConnections = loadRelevantPriorConnections;
export const loadPriorConnections = loadRelevantPriorConnections;
