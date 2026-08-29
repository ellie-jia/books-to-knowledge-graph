import { parse as parseYaml } from "yaml";
import {
  collectionCurationSchema,
  connectionsSchema,
  parseScopedRef,
  priorConnectionsSchema,
  routeKeySchema,
  semanticKeySchema,
  type Connection,
  type ScopedPriorRef,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import type { AuthorityReader } from "../publication/authority-inventory.js";
import type { PriorAuthoritySnapshot } from "./prior-authority-snapshot.js";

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

/** Replays relevant priors exclusively from the immutable, run-bound active-build snapshot. */
export function loadRelevantPriorConnectionsFromSnapshot(
  snapshot: PriorAuthoritySnapshot,
  collectionBookKeys: readonly string[],
): PriorConnectionsResult {
  const parsedCollectionBookKeys = collectionBookKeys.map((bookKey) => semanticKeySchema.parse(bookKey));
  if (parsedCollectionBookKeys.length === 0 || new Set(parsedCollectionBookKeys).size !== parsedCollectionBookKeys.length) {
    throw new Error("collectionBookKeys 必须是非空且不重复的 semantic keys");
  }
  const targetBooks = new Set(parsedCollectionBookKeys);
  const priorConnections: PriorConnection[] = [];
  const authoritySnapshot: Array<{ routeKey: string; bookKeys: readonly string[]; collectionHash: string; connectionsHash: string | null }> = [];
  for (const entry of snapshot.entries) {
    const byPath = new Map(entry.files.map((file) => [file.relativePath, file.contentsUtf8]));
    const collectionRaw = byPath.get(`collections/${entry.routeKey}/collection.yaml`);
    if (collectionRaw === undefined) throw new Error(`prior snapshot 缺少 collection.yaml：${entry.routeKey}`);
    const collection = collectionCurationSchema.parse(parseYaml(collectionRaw));
    const routeBookKeys = new Set(collection.bookKeys);
    if (!collection.bookKeys.some((bookKey) => targetBooks.has(bookKey))) {
      authoritySnapshot.push({ routeKey: entry.routeKey, bookKeys: [...collection.bookKeys], collectionHash: hashCanonical(collectionRaw), connectionsHash: null });
      continue;
    }
    const connectionsRaw = byPath.get(`collections/${entry.routeKey}/connections.yaml`);
    if (connectionsRaw === undefined) throw new Error(`prior snapshot 缺少 connections.yaml：${entry.routeKey}`);
    const connections = connectionsSchema.parse(parseYaml(connectionsRaw));
    for (const connection of [...connections.connections].sort((left, right) => compare(left.key, right.key))) {
      assertEndpointRouteMembers(entry.routeKey, routeBookKeys, connection);
      const fromBook = parseScopedRef(connection.from).scope;
      const toBook = parseScopedRef(connection.to).scope;
      if (!targetBooks.has(fromBook) || !targetBooks.has(toBook)) continue;
      assertRetainedConnectionMembers(entry.routeKey, routeBookKeys, targetBooks, connection);
      priorConnections.push({
        ref: { routeKey: entry.routeKey, connectionKey: connection.key, connectionHash: hashCanonical(connection) },
        connection,
      });
    }
    authoritySnapshot.push({
      routeKey: entry.routeKey,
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
