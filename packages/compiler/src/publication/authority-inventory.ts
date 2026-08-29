import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, readFile, realpath } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import { collectionCurationSchema, routeKeySchema, semanticKeySchema } from "@bkg/schema";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { hashCanonical } from "../fingerprint.js";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";
import { SourceSnapshotError, captureSourceSnapshot } from "./source-snapshot.js";
import { assertNoSymlinkAncestors } from "../workflow/run-store.js";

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

/**
 * What one raw `collection.sourceInputs` expression (a file, directory, or quoted glob) currently
 * expands to. Captured explicitly — not just derived from `files`/`directories` — so that a file
 * being added to or removed from a directory/glob's membership always changes `inventoryHash`,
 * even when every individual file's own bytes stay the same.
 */
export type ExpandedSourceInput = {
  readonly expression: string;
  readonly matchedRelativePaths: readonly string[];
};

export type AuthorityInventory = {
  readonly files: readonly AuthorityFile[];
  readonly directories: readonly AuthorityDirectory[];
  readonly expandedSourceInputs: readonly ExpandedSourceInput[];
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

function assertStableIdentity(
  expected: Awaited<ReturnType<typeof lstat>>,
  actual: Awaited<ReturnType<typeof lstat>>,
  label: string,
): void {
  if (expected.dev !== actual.dev || expected.ino !== actual.ino || expected.size !== actual.size ||
      expected.mtimeMs !== actual.mtimeMs || expected.ctimeMs !== actual.ctimeMs) {
    throw new AuthorityInventoryError(`authority 输入在捕获期间发生替换或变化：${label}`);
  }
}

async function assertStableRealPath(root: string, relativePath: string, expectedReal: string): Promise<void> {
  await assertNoSymlinkAncestors(root, relativePath);
  const rootReal = await realpath(root);
  const currentReal = await realpath(resolveContained(root, relativePath));
  if (currentReal !== expectedReal || (currentReal !== rootReal && !currentReal.startsWith(`${rootReal}${sep}`))) {
    throw new AuthorityInventoryError(`authority 输入在捕获期间发生路径替换：${relativePath}`);
  }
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
  readonly expandedSourceInputs: Map<string, ExpandedSourceInput>;
  readonly onCaptureStat?: (kind: "file" | "directory", relativePath: string) => Promise<void>;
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
  await capture.onCaptureStat?.("file", relativePath);
  if (stat.isSymbolicLink()) {
    throw new AuthorityInventoryError(`authority 输入不得是 symbolic link：${relativePath}`);
  }
  if (!stat.isFile()) throw new AuthorityInventoryError(`authority 输入不是普通文件：${relativePath}`);
  await assertNoSymlinkAncestors(root, relativePath);
  const initialReal = await realpath(absolute);
  const rootReal = await realpath(root);
  if (initialReal !== rootReal && !initialReal.startsWith(`${rootReal}${sep}`)) {
    throw new AuthorityInventoryError(`authority 输入逃出了工作区：${relativePath}`);
  }
  const handle = await open(absolute, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  let bytes: Buffer;
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) throw new AuthorityInventoryError(`authority 输入不是普通文件：${relativePath}`);
    assertStableIdentity(stat, opened, relativePath);
    bytes = await handle.readFile();
    const afterHandle = await handle.stat();
    const afterPath = await lstat(absolute);
    assertStableIdentity(opened, afterHandle, relativePath);
    assertStableIdentity(stat, afterPath, relativePath);
    await assertStableRealPath(root, relativePath, initialReal);
  } finally {
    await handle.close();
  }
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

async function captureDirectory(root: string, capture: MutableCapture, relativePath: string): Promise<readonly string[]> {
  const existing = capture.directories.get(relativePath);
  if (existing) return existing.state === "listed" ? existing.entries : [];

  const absolute = resolveContained(root, relativePath);
  const stat = await lstat(absolute).catch((error: NodeJS.ErrnoException) => {
    if (isEnoent(error)) return null;
    throw error;
  });
  if (stat?.isSymbolicLink()) {
    throw new AuthorityInventoryError(`authority 目录不得是 symbolic link：${relativePath}`);
  }
  if (stat && !stat.isDirectory()) throw new AuthorityInventoryError(`authority 路径不是目录：${relativePath}`);
  if (stat) await assertNoSymlinkAncestors(root, relativePath);
  const initialReal = stat ? await realpath(absolute) : null;
  if (stat) await capture.onCaptureStat?.("directory", relativePath);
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
  for (const name of names) {
    const child = await lstat(join(absolute, name));
    if (child.isSymbolicLink()) {
      throw new AuthorityInventoryError(`authority 目录成员不得是 symbolic link：${relativePath}/${name}`);
    }
  }
  if (!stat || !initialReal) throw new AuthorityInventoryError(`authority 目录在捕获期间出现：${relativePath}`);
  const after = await lstat(absolute);
  assertStableIdentity(stat, after, relativePath);
  await assertStableRealPath(root, relativePath, initialReal);
  capture.directories.set(relativePath, { state: "listed", path: relativePath, entries: names });
  return names;
}

function bufferedText(file: AuthorityFile): string {
  if (file.state !== "buffered") {
    throw new AuthorityInventoryError(`${file.path} 期望已缓冲，实际状态是 ${file.state}`);
  }
  return Buffer.from(file.bytes).toString("utf8");
}

/**
 * Safely buffers one file below an already-verified authority root. This is the narrow primitive
 * used by activation-time CAS checks: O_NOFOLLOW, stable inode/stat checks and ancestor/realpath
 * containment are identical to a full authority inventory capture without assuming a legacy
 * workspace `curation/` layout.
 */
export async function readStableAuthorityText(authorityRoot: string, relativePath: string): Promise<string> {
  const capture: MutableCapture = {
    files: new Map(),
    directories: new Map(),
    expandedSourceInputs: new Map(),
  };
  const file = await captureFile(resolve(authorityRoot), capture, relativePath);
  if (file.state === "missing") throw enoentError(relativePath);
  return bufferedText(file);
}

function seal(capture: MutableCapture, resolverFingerprint: string): AuthorityInventory {
  const files = [...capture.files.values()].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const directories = [...capture.directories.values()].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  const expandedSourceInputs = [...capture.expandedSourceInputs.values()].sort((left, right) =>
    left.expression < right.expression ? -1 : left.expression > right.expression ? 1 : 0,
  );
  const inventoryHash = hashCanonical({
    files: files.map(fileIdentity),
    directories,
    expandedSourceInputs,
    resolverFingerprint,
  });
  return { files, directories, expandedSourceInputs, resolverFingerprint, inventoryHash };
}

/**
 * Expands one raw `sourceInputs` expression (a file, directory, or quoted glob) via
 * `captureSourceSnapshot`, registers every matched file as a `streamHashed` `AuthorityFile`
 * (reusing an already-captured entry when two expressions overlap), and records the match set
 * itself so a file being added to or removed from the expansion is visible in `inventoryHash`
 * even when it doesn't change any individual file's bytes.
 */
async function captureExpandedSourceInput(
  root: string,
  capture: MutableCapture,
  expression: string,
): Promise<void> {
  if (capture.expandedSourceInputs.has(expression)) return;
  let snapshot;
  try {
    snapshot = await captureSourceSnapshot([expression], { workspaceRoot: root });
  } catch (error) {
    if (error instanceof SourceSnapshotError) {
      throw new AuthorityInventoryError(error.message);
    }
    throw error;
  }
  const matchedRelativePaths: string[] = [];
  for (const file of snapshot.files) {
    matchedRelativePaths.push(file.relativePath);
    if (!capture.files.has(file.relativePath)) {
      capture.files.set(file.relativePath, {
        state: "streamHashed",
        path: file.relativePath,
        size: file.size,
        modifiedAt: new Date(file.mtimeMs).toISOString(),
        sha256: file.sha256,
      });
    }
  }
  capture.expandedSourceInputs.set(expression, { expression, matchedRelativePaths });
}

export type CaptureAuthorityInventoryOptions = {
  readonly getAnchorResolverFingerprint?: (workspaceRoot: string) => Promise<string>;
  /**
   * BookKeys to capture in addition to whatever `routeKeys` themselves declare — for a book that
   * is an "active orphan" (a P0-F confirmed-removed book: no current Collection references it, but
   * its Book Package and curation are never deleted). A caller verifying an orphan bookKey is still
   * intact and reusable (Task 15's active-key reuse contract) passes it here rather than needing a
   * synthetic route just to reach the same capture logic.
   */
  readonly extraBookKeys?: readonly string[];
  /** Deterministic race-injection hook for security tests; production callers omit it. */
  readonly onCaptureStat?: (kind: "file" | "directory", relativePath: string) => Promise<void>;
};

/**
 * Captures one immutable, in-memory snapshot of every byte a publication candidate for
 * `routeKeys` may legitimately read: each route's curation directory (including its `views/`
 * membership), every book it declares (plus any `options.extraBookKeys`, e.g. an active-orphan
 * book no current route declares), that book's compiled package, the collection's Gate 1
 * artifacts, and a streamed hash of every file each raw `sourceInputs` expression currently
 * expands to (a single file, or every matching file under a directory/glob). It never throws for
 * an individually-missing path — "missing" is a faithful, recorded state; a downstream loader
 * (via `AuthorityReader`) decides whether that path was actually required. A directory/glob
 * expression matching zero files is not an error either — it just contributes nothing to `files`,
 * while still being recorded in `expandedSourceInputs` so a later match appearing is detected.
 */
export async function captureAuthorityInventory(
  workspaceRoot: string,
  routeKeys: readonly string[],
  options: CaptureAuthorityInventoryOptions = {},
): Promise<AuthorityInventory> {
  const root = resolve(workspaceRoot);
  const getFingerprint = options.getAnchorResolverFingerprint ?? getCurrentAnchorResolverFingerprint;
  const capture: MutableCapture = {
    files: new Map(),
    directories: new Map(),
    expandedSourceInputs: new Map(),
    ...(options.onCaptureStat ? { onCaptureStat: options.onCaptureStat } : {}),
  };

  const bookKeys = new Set<string>();
  const collectionIds = new Set<string>();
  for (const bookKey of options.extraBookKeys ?? []) {
    semanticKeySchema.parse(bookKey);
    bookKeys.add(bookKey);
  }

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
    // Missing is an explicit frozen state: multi-book publication validators fail closed while
    // single-book Collections remain unaffected, and a concurrent lock creation/removal changes
    // inventoryHash just like any other authority byte transition.
    await captureFile(root, capture, `${collectionDir}/connection-closure.lock.json`);
    await captureFile(root, capture, `${collectionDir}/synthesis.yaml`);
    await captureFile(root, capture, `${collectionDir}/curation.lock.json`);
    await captureFile(root, capture, `${collectionDir}/identity.lock.json`);

    const viewNames = await captureDirectory(root, capture, `${collectionDir}/views`);
    for (const name of viewNames) {
      if (name.endsWith(".yaml")) await captureFile(root, capture, `${collectionDir}/views/${name}`);
    }

    for (const sourceInput of collection.sourceInputs) {
      await captureExpandedSourceInput(root, capture, sourceInput);
    }
  }

  for (const bookKey of bookKeys) {
    semanticKeySchema.parse(bookKey);
    const bookDir = `${CURATION_BOOKS_DIR}/${bookKey}`;
    await captureFile(root, capture, `${bookDir}/book-map.yaml`);
    await captureFile(root, capture, `${bookDir}/anchors.lock.json`);
    await captureFile(root, capture, `${bookDir}/identity.lock.json`);

    // Chapter Digests are authority curation, not private chapter-analysis proof. Capture the
    // directory membership and every listed YAML before publication so the immutable reader can
    // reproduce both the present and wholly-absent bootstrap states without falling through to
    // live filesystem bytes.
    const digestDir = `${bookDir}/chapter-digests`;
    const digestNames = await captureDirectory(root, capture, digestDir);
    for (const name of digestNames) {
      await captureFile(root, capture, `${digestDir}/${name}`);
    }
    await captureFile(root, capture, `${bookDir}/chapter-digests.lock.json`);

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
