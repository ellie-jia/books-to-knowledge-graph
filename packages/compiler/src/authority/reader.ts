import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { assertNoSymlinkAncestors } from "../workflow/run-store.js";

/** Minimal, explicit I/O surface for one already-selected authority root. */
export type AuthorityReader = {
  readonly readText: (path: string) => Promise<string>;
  readonly list: (path: string) => Promise<readonly string[]>;
};

export class AuthorityReaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthorityReaderError";
  }
}

export function isMissingPathError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "ENOENT";
}

function enoentError(path: string): NodeJS.ErrnoException {
  const error = new Error(`ENOENT: no such file or directory, open '${path}'`) as NodeJS.ErrnoException;
  error.code = "ENOENT";
  return error;
}

function resolveContained(root: string, relativePath: string): string {
  const target = resolve(root, relativePath);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new AuthorityReaderError(`authority path escaped its explicit root: ${relativePath}`);
  }
  return target;
}

/** Reads only below the root supplied by the caller; it never discovers workspace-global authority. */
export function createFilesystemReader(authorityRoot: string): AuthorityReader {
  const root = resolve(authorityRoot);
  return {
    async readText(path) {
      try {
        return await readFile(resolveContained(root, path), "utf8");
      } catch (error) {
        if (isMissingPathError(error)) throw enoentError(path);
        throw error;
      }
    },
    async list(path) {
      try {
        return [...(await readdir(resolveContained(root, path)))].sort();
      } catch (error) {
        if (isMissingPathError(error)) throw enoentError(path);
        throw error;
      }
    },
  };
}

function assertStableIdentity(
  expected: Awaited<ReturnType<typeof lstat>>,
  actual: Awaited<ReturnType<typeof lstat>>,
  label: string,
): void {
  if (
    expected.dev !== actual.dev || expected.ino !== actual.ino || expected.size !== actual.size ||
    expected.mtimeMs !== actual.mtimeMs || expected.ctimeMs !== actual.ctimeMs
  ) {
    throw new AuthorityReaderError(`authority input changed while being read: ${label}`);
  }
}

/** Stable O_NOFOLLOW read used by activation-time CAS checks within an explicit build authority. */
export async function readStableAuthorityText(authorityRoot: string, relativePath: string): Promise<string> {
  const root = resolve(authorityRoot);
  const absolute = resolveContained(root, relativePath);
  const before = await lstat(absolute).catch((error: NodeJS.ErrnoException) => {
    if (isMissingPathError(error)) return null;
    throw error;
  });
  if (!before) throw enoentError(relativePath);
  if (before.isSymbolicLink() || !before.isFile()) {
    throw new AuthorityReaderError(`authority input must be a regular non-symlink file: ${relativePath}`);
  }
  await assertNoSymlinkAncestors(root, relativePath);
  const rootReal = await realpath(root);
  const initialReal = await realpath(absolute);
  if (initialReal !== rootReal && !initialReal.startsWith(`${rootReal}${sep}`)) {
    throw new AuthorityReaderError(`authority input escaped its explicit root: ${relativePath}`);
  }
  const handle = await open(absolute, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    assertStableIdentity(before, opened, relativePath);
    const bytes = await handle.readFile();
    assertStableIdentity(opened, await handle.stat(), relativePath);
    assertStableIdentity(before, await lstat(absolute), relativePath);
    if ((await realpath(absolute)) !== initialReal) {
      throw new AuthorityReaderError(`authority input path changed while being read: ${relativePath}`);
    }
    // Force byte materialization before returning; useful when callers hash after the stable read.
    createHash("sha256").update(bytes).digest();
    return bytes.toString("utf8");
  } finally {
    await handle.close();
  }
}
