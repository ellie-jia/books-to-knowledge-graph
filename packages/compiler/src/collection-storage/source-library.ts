import { createHash, randomBytes } from "node:crypto";
import { cp, lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { packageIdSchema } from "@bkg/schema";
import { libraryBookPackageRoot, librarySourceRoot } from "./paths.js";

export class SourceLibraryCorruptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceLibraryCorruptionError";
  }
}

export type IngestSourcePackageInput = {
  readonly workspaceRoot: string;
  readonly sourceBytes: Uint8Array;
  /** Including the leading dot, e.g. `.epub` — used to name `library/sources/<sourceSha256>/original<ext>`. */
  readonly sourceExtension: string;
  readonly parserFingerprint: string;
  /** Absolute path to the Parser's already-written candidate package directory to ingest from. */
  readonly packageCandidateRoot: string;
};

export type IngestedSourcePackage = {
  readonly sourceSha256: string;
  readonly packageId: string;
  readonly sourceRoot: string;
  readonly packageRoot: string;
  readonly treeHash: string;
};

function sha256Bytes(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** Content-address for one exact (source, parser) pair — independent of bookKey or Collection. */
export function parserPackageRequestKey(sourceSha256: string, parserFingerprint: string): string {
  return createHash("sha256").update(`${sourceSha256}\0${parserFingerprint}`).digest("hex");
}

function packageIdFor(sourceSha256: string, parserFingerprint: string): string {
  return packageIdSchema.parse(`pkg_${parserPackageRequestKey(sourceSha256, parserFingerprint)}`);
}

async function fsyncPath(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** Hashes a file's bytes, or a directory's sorted file tree, into one deterministic digest. */
export async function treeHash(absolutePath: string): Promise<string> {
  const stat = await lstat(absolutePath);
  if (stat.isSymbolicLink()) {
    throw new SourceLibraryCorruptionError(`library 中出现非常规文件：${absolutePath}`);
  }
  if (stat.isFile()) {
    return sha256Bytes(await readFile(absolutePath));
  }

  const files: { readonly path: string; readonly sha256: string }[] = [];
  async function walk(dir: string, relative: string): Promise<void> {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    for (const entry of entries) {
      const absoluteChild = join(dir, entry.name);
      const relativeChild = relative ? `${relative}/${entry.name}` : entry.name;
      const childStat = await lstat(absoluteChild);
      if (childStat.isDirectory()) {
        await walk(absoluteChild, relativeChild);
      } else if (childStat.isFile()) {
        files.push({ path: relativeChild, sha256: sha256Bytes(await readFile(absoluteChild)) });
      } else {
        throw new SourceLibraryCorruptionError(`library 中出现非常规文件：${absoluteChild}`);
      }
    }
  }
  await walk(absolutePath, "");
  return `sha256:${createHash("sha256").update(JSON.stringify(files)).digest("hex")}`;
}

async function fsyncTreeBottomUp(absolutePath: string): Promise<void> {
  const stat = await lstat(absolutePath);
  if (stat.isFile()) {
    await fsyncPath(absolutePath);
    return;
  }
  for (const entry of await readdir(absolutePath, { withFileTypes: true })) {
    await fsyncTreeBottomUp(join(absolutePath, entry.name));
  }
  await fsyncPath(absolutePath);
}

/** Copies `sourceDir` into `destination` durably: temp sibling, fsync every file, then rename. */
async function copyDurable(sourceDir: string, destination: string): Promise<void> {
  const tmp = `${destination}.tmp-${randomBytes(8).toString("hex")}`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(dirname(tmp), { recursive: true });
  await cp(sourceDir, tmp, { recursive: true });
  await fsyncTreeBottomUp(tmp);
  await rename(tmp, destination);
  await fsyncPath(dirname(destination));
}

/** A source is content-addressed by its own hash: existence at that path is proof of validity. */
async function ensureSourceIngested(
  workspaceRoot: string,
  sourceSha256: string,
  sourceBytes: Uint8Array,
  sourceExtension: string,
): Promise<string> {
  const sourceRoot = librarySourceRoot(workspaceRoot, sourceSha256);
  const originalPath = join(sourceRoot, `original${sourceExtension}`);
  if (await pathExists(originalPath)) return sourceRoot;

  const tmp = `${originalPath}.tmp-${randomBytes(8).toString("hex")}`;
  await mkdir(dirname(tmp), { recursive: true });
  await writeFile(tmp, sourceBytes);
  await fsyncPath(tmp);
  await rename(tmp, originalPath);
  await fsyncPath(dirname(originalPath));
  return sourceRoot;
}

/**
 * A packageId combines two independent inputs (source hash, parser fingerprint) rather than
 * hashing the parsed output itself, so — unlike a source — an existing packageId's bytes must be
 * re-verified against the fresh candidate on every call: a match is a cache hit, a mismatch means
 * the same declared identity now disagrees with itself, which the parser's own byte-identical
 * rerun check should already have ruled out.
 */
async function ensurePackageIngested(
  workspaceRoot: string,
  packageId: string,
  packageCandidateRoot: string,
): Promise<{ readonly packageRoot: string; readonly treeHash: string }> {
  const packageRoot = libraryBookPackageRoot(workspaceRoot, packageId);
  const candidateHash = await treeHash(packageCandidateRoot);
  if (await pathExists(packageRoot)) {
    const existingHash = await treeHash(packageRoot);
    if (existingHash !== candidateHash) {
      throw new SourceLibraryCorruptionError(
        `packageId ${packageId} 已存在但内容不一致（既有 ${existingHash}，本次 ${candidateHash}）：` +
          `同一 packageId 必须永远对应同一份字节`,
      );
    }
    return { packageRoot, treeHash: existingHash };
  }
  await copyDurable(packageCandidateRoot, packageRoot);
  return { packageRoot, treeHash: candidateHash };
}

/**
 * Ingests one book's original source and its already-parsed candidate output into the shared,
 * immutable `library/`. Re-derives `sourceSha256` from `sourceBytes` itself rather than trusting
 * a caller-supplied hash, so the library never records an identity it hasn't verified.
 */
export async function ingestSourcePackage(input: IngestSourcePackageInput): Promise<IngestedSourcePackage> {
  const sourceSha256 = sha256Bytes(input.sourceBytes);
  const packageId = packageIdFor(sourceSha256, input.parserFingerprint);
  const sourceRoot = await ensureSourceIngested(
    input.workspaceRoot,
    sourceSha256,
    input.sourceBytes,
    input.sourceExtension,
  );
  const { packageRoot, treeHash: packageTreeHash } = await ensurePackageIngested(
    input.workspaceRoot,
    packageId,
    input.packageCandidateRoot,
  );
  return { sourceSha256, packageId, sourceRoot, packageRoot, treeHash: packageTreeHash };
}
