import { randomBytes } from "node:crypto";
import { link, mkdir, open, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { canonicalJsonFile } from "../canonical-json.js";
import { listActiveCollectionContexts } from "../collection-storage/active-collection.js";
import { containedJoin } from "../collection-storage/paths.js";
import { hashCanonical } from "../fingerprint.js";
import { withPublicationReadLock } from "../publication/publication-lock.js";
import type { AuthorityReader } from "../publication/authority-inventory.js";

const sha256 = z.string().regex(/^sha256:[0-9a-f]{64}$/u);
const buildId = z.string().regex(/^build_[0-9a-f]{64}$/u);
const snapshotFileSchema = z.object({ relativePath: z.string().min(1), sha256, contentsUtf8: z.string() }).strict();
const snapshotEntrySchema = z.object({
  routeKey: z.string().min(1),
  collectionId: z.string().min(1),
  buildId,
  manifestHash: sha256,
  files: z.array(snapshotFileSchema),
}).strict();
const priorAuthoritySnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  runId: z.string().min(1),
  entries: z.array(snapshotEntrySchema),
  snapshotHash: sha256,
}).strict();

export type PriorAuthoritySnapshot = z.infer<typeof priorAuthoritySnapshotSchema>;
export type PriorAuthoritySnapshotEntry = z.infer<typeof snapshotEntrySchema>;

export function priorAuthoritySnapshotRelativePath(runId: string): string {
  return `.work/collections/${runId}/agent-curation/prior-authority-snapshot.json`;
}

function withoutHash(snapshot: PriorAuthoritySnapshot): Omit<PriorAuthoritySnapshot, "snapshotHash"> {
  const { snapshotHash: _hash, ...content } = snapshot;
  return content;
}

export function parsePriorAuthoritySnapshot(raw: string, runId: string): PriorAuthoritySnapshot {
  const snapshot = priorAuthoritySnapshotSchema.parse(JSON.parse(raw));
  if (snapshot.runId !== runId || hashCanonical(withoutHash(snapshot)) !== snapshot.snapshotHash) {
    throw new Error("prior authority snapshot 与 run/hash 不匹配");
  }
  for (const entry of snapshot.entries) {
    for (const file of entry.files) {
      if (hashCanonical(file.contentsUtf8) !== file.sha256) {
        throw new Error(`prior authority snapshot 文件 hash 不匹配：${entry.routeKey}/${file.relativePath}`);
      }
    }
  }
  return snapshot;
}

export async function persistPriorAuthoritySnapshot(
  destination: string,
  snapshot: PriorAuthoritySnapshot,
  runId: string,
): Promise<PriorAuthoritySnapshot> {
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  const temporary = `${destination}.${process.pid}.${randomBytes(12).toString("hex")}.tmp`;
  try {
    const temporaryHandle = await open(temporary, "wx", 0o600);
    try {
      await temporaryHandle.writeFile(canonicalJsonFile(snapshot), "utf8");
      await temporaryHandle.sync();
    } finally {
      await temporaryHandle.close();
    }
    await link(temporary, destination);
    const directoryHandle = await open(dirname(destination), "r");
    try {
      await directoryHandle.sync();
    } finally {
      await directoryHandle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    await rm(temporary, { force: true });
  }
  return parsePriorAuthoritySnapshot(await readFile(destination, "utf8"), runId);
}

async function optionalText(path: string): Promise<string | null> {
  return readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

/** Captures each verified active build by value exactly once for the lifetime of a run. */
export async function ensurePriorAuthoritySnapshot(workspaceRoot: string, runId: string): Promise<PriorAuthoritySnapshot> {
  const root = resolve(workspaceRoot);
  const destination = join(root, priorAuthoritySnapshotRelativePath(runId));
  const existing = await readFile(destination, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existing !== null) return parsePriorAuthoritySnapshot(existing, runId);

  const snapshot = await withPublicationReadLock(root, async () => {
    const entries: PriorAuthoritySnapshotEntry[] = [];
    for (const context of await listActiveCollectionContexts(root)) {
      const paths = [
        `collections/${context.routeKey}/collection.yaml`,
        `collections/${context.routeKey}/connections.yaml`,
        `collections/${context.routeKey}/connection-closure.lock.json`,
        ...context.collection.bookKeys.map((bookKey) => `books/${bookKey}/book-map.yaml`),
      ];
      const files: PriorAuthoritySnapshotEntry["files"][number][] = [];
      for (const relativePath of paths) {
        const contentsUtf8 = await optionalText(containedJoin(context.build.authorityRoot, relativePath));
        if (contentsUtf8 === null) {
          if (relativePath.endsWith("connection-closure.lock.json")) continue;
          throw new Error(`verified predecessor 缺少 prior snapshot 文件：${context.routeKey}/${relativePath}`);
        }
        files.push({ relativePath, contentsUtf8, sha256: hashCanonical(contentsUtf8) });
      }
      files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
      entries.push({
        routeKey: context.routeKey,
        collectionId: context.collection.id,
        buildId: context.build.buildId,
        manifestHash: context.build.manifestHash,
        files,
      });
    }
    entries.sort((left, right) => left.routeKey.localeCompare(right.routeKey));
    const content = { schemaVersion: 1 as const, runId, entries };
    return priorAuthoritySnapshotSchema.parse({ ...content, snapshotHash: hashCanonical(content) });
  });

  return persistPriorAuthoritySnapshot(destination, snapshot, runId);
}

export async function loadPriorAuthoritySnapshot(workspaceRoot: string, runId: string): Promise<PriorAuthoritySnapshot> {
  return parsePriorAuthoritySnapshot(
    await readFile(join(resolve(workspaceRoot), priorAuthoritySnapshotRelativePath(runId)), "utf8"),
    runId,
  );
}

function missing(path: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
}

/** AuthorityReader view over frozen bytes; target-route book maps win over same-key maps elsewhere. */
export function createPriorAuthoritySnapshotReader(
  snapshot: PriorAuthoritySnapshot,
  targetRouteKey?: string,
): AuthorityReader {
  const entries = [...snapshot.entries].sort((left, right) => left.routeKey.localeCompare(right.routeKey));
  const byRoute = new Map(entries.map((entry) => [entry.routeKey, new Map(entry.files.map((file) => [file.relativePath, file.contentsUtf8]))]));
  return {
    async list(path) {
      if (path === "curation/collections") return entries.map((entry) => entry.routeKey);
      throw missing(path);
    },
    async readText(path) {
      const collectionMatch = /^curation\/collections\/([^/]+)\/(.+)$/u.exec(path);
      if (collectionMatch) {
        const value = byRoute.get(collectionMatch[1]!)?.get(`collections/${collectionMatch[1]}/${collectionMatch[2]}`);
        if (value !== undefined) return value;
        throw missing(path);
      }
      const bookMatch = /^curation\/books\/([^/]+)\/book-map\.yaml$/u.exec(path);
      if (bookMatch) {
        const relative = `books/${bookMatch[1]}/book-map.yaml`;
        const preferred = targetRouteKey ? byRoute.get(targetRouteKey)?.get(relative) : undefined;
        if (preferred !== undefined) return preferred;
        for (const entry of entries) {
          const value = byRoute.get(entry.routeKey)?.get(relative);
          if (value !== undefined) return value;
        }
      }
      throw missing(path);
    },
  };
}
