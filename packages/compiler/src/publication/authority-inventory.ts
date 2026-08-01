import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import { collectionCurationSchema, routeKeySchema, semanticKeySchema } from "@bkg/schema";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { hashCanonical } from "../fingerprint.js";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";

/**
 * A workspace-relative POSIX path bound to exactly one of three states. Missing, fully-buffered,
 * and hash-only-streamed are kept as distinct variants (not `bytes: null`) so a caller can never
 * accidentally treat an unread raw source input as "buffered but empty".
 */
export type AuthorityFile =
  | { readonly state: "missing"; readonly path: string }
  | {
      readonly state: "buffered";
      readonly path: string;
      readonly bytes: Uint8Array;
      readonly size: number;
      readonly modifiedAt: string;
      readonly sha256: string;
    }
  | {
      readonly state: "streamHashed";
      readonly path: string;
      readonly size: number;
      readonly modifiedAt: string;
      readonly sha256: string;
    };

export type AuthorityDirectory =
  | { readonly state: "missing"; readonly path: string }
  | { readonly state: "listed"; readonly path: string; readonly entries: readonly string[] };

export type AuthorityInventory = {
  readonly files: readonly AuthorityFile[];
  readonly directories: readonly AuthorityDirectory[];
  readonly resolverFingerprint: string;
  readonly inventoryHash: string;
};

/**
 * The only I/O surface `loadCuration` / `loadViews` / the identity ledger loader may use once
 * bound to publication. `path` is always workspace-relative POSIX; the filesystem reader resolves
 * it under one root, the inventory reader looks it up in a pre-captured snapshot. Neither variant
 * exposes an `exists` primitive on purpose — callers must attempt `readText`/`list` and catch the
 * `ENOENT`-coded rejection, so a "does this exist" check can never silently diverge from the read
 * that follows it.
 */
export type AuthorityReader = {
  readonly readText: (path: string) => Promise<string>;
  readonly list: (path: string) => Promise<readonly string[]>;
};

export class AuthorityInventoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthorityInventoryError";
  }
}

/** Shared by every `AuthorityReader` consumer to tell "does not exist" apart from a real read failure. */
export function isMissingPathError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "ENOENT";
}

const isEnoent = isMissingPathError;

function enoentError(path: string): NodeJS.ErrnoException {
  const error = new Error(`ENOENT: no such file or directory, open '${path}'`) as NodeJS.ErrnoException;
  error.code = "ENOENT";
  return error;
}

function resolveContained(root: string, relativePath: string): string {
  const target = resolve(root, relativePath);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new AuthorityInventoryError(`authority 路径逃出了工作区根目录：${relativePath}`);
  }
  return target;
}

function sha256OfBytes(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** Excludes `modifiedAt`/`bytes` on purpose: a stat-only mtime change must never look like drift. */
function fileIdentity(file: AuthorityFile): unknown {
  return file.state === "missing"
    ? { path: file.path, state: file.state }
    : { path: file.path, state: file.state, size: file.size, sha256: file.sha256 };
}

/** Preserves the filesystem's default reader behavior; used by `compile staging` and other non-publish callers. */
export function createFilesystemReader(workspaceRoot: string): AuthorityReader {
  const root = resolve(workspaceRoot);
  return {
    async readText(path) {
      try {
        return await readFile(resolveContained(root, path), "utf8");
      } catch (error) {
        if (isEnoent(error)) throw enoentError(path);
        throw error;
      }
    },
    async list(path) {
      try {
        return [...(await readdir(resolveContained(root, path)))].sort();
      } catch (error) {
        if (isEnoent(error)) throw enoentError(path);
        throw error;
      }
    },
  };
}

/** Serves only what was captured; a path absent from the inventory is `ENOENT`, exactly like a real miss. */
export function createInventoryReader(inventory: AuthorityInventory): AuthorityReader {
  const filesByPath = new Map(inventory.files.map((file) => [file.path, file] as const));
  const directoriesByPath = new Map(inventory.directories.map((directory) => [directory.path, directory] as const));
  return {
    async readText(path) {
      const file = filesByPath.get(path);
      if (!file || file.state === "missing") throw enoentError(path);
      if (file.state === "streamHashed") {
        throw new AuthorityInventoryError(
          `${path} 在 authority inventory 中只做了流式 hash，未缓冲为可解析文本：不能把原始输入当作 curation 内容读取`,
        );
      }
      return Buffer.from(file.bytes).toString("utf8");
    },
    async list(path) {
      const directory = directoriesByPath.get(path);
      if (!directory || directory.state === "missing") throw enoentError(path);
      return directory.entries;
    },
  };
}

type MutableCapture = {
  readonly files: Map<string, AuthorityFile>;
  readonly directories: Map<string, AuthorityDirectory>;
};

async function captureFile(root: string, capture: MutableCapture, relativePath: string): Promise<AuthorityFile> {
  const existing = capture.files.get(relativePath);
  if (existing) return existing;

  const absolute = resolveContained(root, relativePath);
  const stat = await lstat(absolute).catch((error: NodeJS.ErrnoException) => {
    if (isEnoent(error)) return null;
    throw error;
  });
  if (!stat) {
    const entry: AuthorityFile = { state: "missing", path: relativePath };
    capture.files.set(relativePath, entry);
    return entry;
  }
  if (stat.isSymbolicLink()) {
    throw new AuthorityInventoryError(`authority 输入不得是 symbolic link：${relativePath}`);
  }
  const bytes = await readFile(absolute);
  const entry: AuthorityFile = {
    state: "buffered",
    path: relativePath,
    bytes,
    size: bytes.byteLength,
    modifiedAt: stat.mtime.toISOString(),
    sha256: sha256OfBytes(bytes),
  };
  capture.files.set(relativePath, entry);
  return entry;
}

/** Streams the digest so a multi-hundred-MB EPUB never sits fully buffered in memory twice. */
async function captureStreamHashed(root: string, capture: MutableCapture, relativePath: string): Promise<AuthorityFile> {
  const existing = capture.files.get(relativePath);
  if (existing) return existing;

  const absolute = resolveContained(root, relativePath);
  const stat = await lstat(absolute).catch((error: NodeJS.ErrnoException) => {
    if (isEnoent(error)) return null;
    throw error;
  });
  if (!stat) {
    const entry: AuthorityFile = { state: "missing", path: relativePath };
    capture.files.set(relativePath, entry);
    return entry;
  }
  if (stat.isSymbolicLink()) {
    throw new AuthorityInventoryError(`authority 输入不得是 symbolic link：${relativePath}`);
  }
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(absolute)) {
    const buffer = chunk as Buffer;
    hash.update(buffer);
    size += buffer.byteLength;
  }
  const entry: AuthorityFile = {
    state: "streamHashed",
    path: relativePath,
    size,
    modifiedAt: stat.mtime.toISOString(),
    sha256: `sha256:${hash.digest("hex")}`,
  };
  capture.files.set(relativePath, entry);
  return entry;
}

async function captureDirectory(root: string, capture: MutableCapture, relativePath: string): Promise<readonly string[]> {
  const existing = capture.directories.get(relativePath);
  if (existing) return existing.state === "listed" ? existing.entries : [];

  const absolute = resolveContained(root, relativePath);
  const names = await readdir(absolute)
    .then((entries) => [...entries].sort())
    .catch((error: NodeJS.ErrnoException) => {
      if (isEnoent(error)) return null;
      throw error;
    });
  if (names === null) {
    capture.directories.set(relativePath, { state: "missing", path: relativePath });
    return [];
  }
  capture.directories.set(relativePath, { state: "listed", path: relativePath, entries: names });
  return names;
}

function bufferedText(file: AuthorityFile): string {
  if (file.state !== "buffered") {
    throw new AuthorityInventoryError(`${file.path} 期望已缓冲，实际状态是 ${file.state}`);
  }
  return Buffer.from(file.bytes).toString("utf8");
}

function seal(capture: MutableCapture, resolverFingerprint: string): AuthorityInventory {
  const files = [...capture.files.values()].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const directories = [...capture.directories.values()].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  const inventoryHash = hashCanonical({
    files: files.map(fileIdentity),
    directories,
    resolverFingerprint,
  });
  return { files, directories, resolverFingerprint, inventoryHash };
}

export type CaptureAuthorityInventoryOptions = {
  readonly getAnchorResolverFingerprint?: (workspaceRoot: string) => Promise<string>;
};

/**
 * Captures one immutable, in-memory snapshot of every byte a publication candidate for
 * `routeKeys` may legitimately read: each route's curation directory (including its `views/`
 * membership), every book it declares, that book's compiled package, the collection's Gate 1
 * artifacts, and a streamed hash of every raw `sourceInputs` file. It never throws for an
 * individually-missing path — "missing" is a faithful, recorded state; a downstream loader
 * (via `AuthorityReader`) decides whether that path was actually required.
 */
export async function captureAuthorityInventory(
  workspaceRoot: string,
  routeKeys: readonly string[],
  options: CaptureAuthorityInventoryOptions = {},
): Promise<AuthorityInventory> {
  const root = resolve(workspaceRoot);
  const getFingerprint = options.getAnchorResolverFingerprint ?? getCurrentAnchorResolverFingerprint;
  const capture: MutableCapture = { files: new Map(), directories: new Map() };

  const bookKeys = new Set<string>();
  const collectionIds = new Set<string>();

  // The root membership is authority too: a route added after discovery must invalidate the
  // snapshot even though it was not present in the caller's original routeKeys array.
  await captureDirectory(root, capture, CURATION_COLLECTIONS_DIR);

  for (const routeKey of routeKeys) {
    routeKeySchema.parse(routeKey);
    const collectionDir = `${CURATION_COLLECTIONS_DIR}/${routeKey}`;
    await captureDirectory(root, capture, collectionDir);

    const collectionFile = await captureFile(root, capture, `${collectionDir}/collection.yaml`);
    if (collectionFile.state === "missing") {
      throw new AuthorityInventoryError(`${collectionDir}/collection.yaml 不存在`);
    }
    const collection = collectionCurationSchema.parse(parseYaml(bufferedText(collectionFile)));
    collectionIds.add(collection.id);
    for (const bookKey of collection.bookKeys) bookKeys.add(bookKey);

    await captureFile(root, capture, `${collectionDir}/connections.yaml`);
    await captureFile(root, capture, `${collectionDir}/synthesis.yaml`);
    await captureFile(root, capture, `${collectionDir}/identity.lock.json`);

    const viewNames = await captureDirectory(root, capture, `${collectionDir}/views`);
    for (const name of viewNames) {
      if (name.endsWith(".yaml")) await captureFile(root, capture, `${collectionDir}/views/${name}`);
    }

    for (const sourceInput of collection.sourceInputs) {
      await captureStreamHashed(root, capture, sourceInput);
    }
  }

  for (const bookKey of bookKeys) {
    semanticKeySchema.parse(bookKey);
    const bookDir = `${CURATION_BOOKS_DIR}/${bookKey}`;
    await captureFile(root, capture, `${bookDir}/book-map.yaml`);
    await captureFile(root, capture, `${bookDir}/anchors.lock.json`);
    await captureFile(root, capture, `${bookDir}/identity.lock.json`);

    const packageDir = `${COMPILED_BOOKS_DIR}/${bookKey}`;
    await captureFile(root, capture, `${packageDir}/manifest.json`);
    await captureFile(root, capture, `${packageDir}/chapters.json`);
    await captureFile(root, capture, `${packageDir}/anchors.json`);
    await captureFile(root, capture, `${packageDir}/paragraphs.jsonl`);
  }

  for (const collectionId of collectionIds) {
    const workDir = `.work/collections/${collectionId}`;
    await captureFile(root, capture, `${workDir}/gate-1-assessment.yaml`);
    await captureFile(root, capture, `${workDir}/gate-1-report.json`);
  }

  const resolverFingerprint = await getFingerprint(workspaceRoot);
  return seal(capture, resolverFingerprint);
}

/**
 * Content-identity equality: directory membership, missing/present state, size, and hash must
 * match exactly; a stat-only `modifiedAt` change never counts as drift (Decision 7).
 */
export function authorityInventoriesMatch(before: AuthorityInventory, after: AuthorityInventory): boolean {
  return before.inventoryHash === after.inventoryHash;
}

/** Throws with the specific changed paths so a blocked publish can be diagnosed without a re-diff. */
export function assertAuthorityInventoryUnchanged(before: AuthorityInventory, after: AuthorityInventory): void {
  if (authorityInventoriesMatch(before, after)) return;

  const beforeFiles = new Map(before.files.map((file) => [file.path, JSON.stringify(fileIdentity(file))]));
  const afterFiles = new Map(after.files.map((file) => [file.path, JSON.stringify(fileIdentity(file))]));
  const changedFiles = [...new Set([...beforeFiles.keys(), ...afterFiles.keys()])]
    .filter((path) => beforeFiles.get(path) !== afterFiles.get(path))
    .sort();

  const beforeDirs = new Map(before.directories.map((dir) => [dir.path, JSON.stringify(dir)]));
  const afterDirs = new Map(after.directories.map((dir) => [dir.path, JSON.stringify(dir)]));
  const changedDirs = [...new Set([...beforeDirs.keys(), ...afterDirs.keys()])]
    .filter((path) => beforeDirs.get(path) !== afterDirs.get(path))
    .sort();

  const changed = [...changedFiles, ...changedDirs.map((path) => `${path}/`)];
  throw new AuthorityInventoryError(
    `authority inventory 在加载期间发生变化，候选不能进入 commit：${changed.join(", ")}`,
  );
}
