import { isAbsolute, resolve } from "node:path";
import { sha256Schema } from "@bkg/schema";

export class UnsafeLibraryPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeLibraryPathError";
  }
}

/**
 * Joins `segments` onto `root`, rejecting any segment that could walk the result outside `root`
 * (absolute path, `.`/`..` component, null byte). Every collection-storage path constructor goes
 * through this so a caller-controlled id (packageId, sourceSha256, routeKey, buildId, operationId)
 * can never place a read or write outside its intended subtree.
 */
export function containedJoin(root: string, ...segments: readonly string[]): string {
  const resolvedRoot = resolve(root);
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment.includes("\0") ||
      isAbsolute(segment) ||
      segment.split(/[\\/]/).some((part) => part === "." || part === "..")
    ) {
      throw new UnsafeLibraryPathError(`不安全的路径片段：${segment}`);
    }
  }
  const joined = resolve(resolvedRoot, ...segments);
  if (joined !== resolvedRoot && !joined.startsWith(`${resolvedRoot}/`)) {
    throw new UnsafeLibraryPathError(`路径逃出根目录 ${resolvedRoot}：${joined}`);
  }
  return joined;
}

const LIBRARY_SOURCES_SEGMENTS = ["library", "sources"] as const;
const LIBRARY_BOOK_PACKAGES_SEGMENTS = ["library", "book-packages"] as const;

/** `sha256:<hex>` is not a safe single path segment on every filesystem; store it colon-free. */
export function sourceDirName(sourceSha256: string): string {
  return `sha256_${sha256Schema.parse(sourceSha256).slice("sha256:".length)}`;
}

/** `library/sources/<sourceSha256>/` — the immutable original file for one exact source. */
export function librarySourceRoot(workspaceRoot: string, sourceSha256: string): string {
  return containedJoin(workspaceRoot, ...LIBRARY_SOURCES_SEGMENTS, sourceDirName(sourceSha256));
}

/**
 * `library/book-packages/<packageId>/` — one exact source's immutable Parser output, stored under
 * a canonical placeholder `bookKey` shared by every Collection that curates it. Do not read the
 * files at this path directly (`readBookPackageFiles`) outside `source-library.ts` itself — every
 * other caller wants `readProjectedBookPackage(workspaceRoot, packageId, bookKey)`, which restores
 * the real, Collection-local `bookKey` before handing the content back.
 */
export function libraryBookPackageRoot(workspaceRoot: string, packageId: string): string {
  return containedJoin(workspaceRoot, ...LIBRARY_BOOK_PACKAGES_SEGMENTS, packageId);
}

const COLLECTION_BUILDS_SEGMENTS = ["compiled", "collections"] as const;

/**
 * `compiled/collections/<collectionId>/builds/<buildId>/` — one sealed build's own immutable
 * storage. `current.json` (see `activation/transaction.ts`) is the only mutable pointer into this
 * content-addressed space; nothing under a given `buildId` is ever rewritten once sealed.
 */
export function collectionBuildRoot(workspaceRoot: string, collectionId: string, buildId: string): string {
  return containedJoin(workspaceRoot, ...COLLECTION_BUILDS_SEGMENTS, collectionId, "builds", buildId);
}
