import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { extname, isAbsolute, join, resolve } from "node:path";

/**
 * Scans build/update input expressions into a stable, cross-language-consistent file snapshot.
 *
 * Mirrors `parser/books_to_kg/input_scanner.py`'s extension, exclusion, symlink and sort
 * contract — both sides must produce the same `expandedPaths` for every case in
 * `fixtures/workflow/source-scan-cases.json`. See product-spec.md §8.1, §11.
 *
 * Unlike the Python `analyze` CLI (which still tolerates cwd-relative resolution when
 * `--workspace` is omitted, for backward compatibility), every compiler entrypoint always has an
 * explicit absolute workspace root, so this module has no cwd-relative fallback to preserve.
 */

export class SourceSnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceSnapshotError";
  }
}

/** Must stay identical to `parser/books_to_kg/input_scanner.py`'s `KNOWN_FORMATS`. */
const KNOWN_FORMATS = new Set([
  ".pdf", ".epub", ".docx", ".html", ".htm", ".xhtml", ".md", ".markdown", ".txt", ".text",
  ".rst", ".adoc", ".asciidoc", ".rtf", ".mobi", ".azw", ".azw3",
]);

/**
 * Must stay identical to `parser/books_to_kg/input_scanner.py`'s `ELIGIBLE_FORMATS` — the
 * first-batch ready formats (Task 7 §Step 3): EPUB, PDF, DOCX, HTML, text family. RTF/MOBI/AZW
 * stay recognized-but-not-eligible; this scanner only classifies by extension (the Python `analyze`
 * CLI is what actually verifies magic bytes/container structure and fails closed on mismatch).
 */
export const ELIGIBLE_SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".epub", ".pdf", ".docx", ".html", ".htm", ".xhtml", ".md", ".markdown", ".txt", ".text",
  ".rst", ".adoc", ".asciidoc",
]);

/** Must stay identical to `parser/books_to_kg/input_scanner.py`'s `EXCLUDED_TOP_LEVEL_DIRS`. */
const EXCLUDED_TOP_LEVEL_DIRS = new Set(["compiled", "curation", "dist", ".work"]);

export type SourceSnapshotFile = {
  readonly relativePath: string;
  readonly extension: string;
  readonly eligible: boolean;
  readonly size: number;
  readonly mtimeMs: number;
  readonly sha256: string;
};

export type SourceSnapshot = {
  /** Raw user-typed expressions, insertion order preserved, exact duplicates removed. */
  readonly sourceInputs: readonly string[];
  /** Expanded, hashed file snapshot — sorted by codepoint order of `relativePath`. */
  readonly files: readonly SourceSnapshotFile[];
};

/** Same non-BMP-safe comparator as packages/schema/src/publication.ts and workflow-run.ts. */
function compareCodePoints(left: string, right: string): number {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftPoint = left.codePointAt(leftIndex)!;
    const rightPoint = right.codePointAt(rightIndex)!;
    if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }
  return leftIndex === left.length ? (rightIndex === right.length ? 0 : -1) : 1;
}

function hasWildcard(segment: string): boolean {
  return segment.includes("*") || segment.includes("?");
}

function segmentToRegExp(segment: string): RegExp {
  let pattern = "^";
  for (const char of segment) {
    if (char === "*") pattern += "[^/]*";
    else if (char === "?") pattern += "[^/]";
    else pattern += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${pattern}$`);
}

/** Standard recursive glob matcher: `**` consumes zero or more whole path segments. */
function matchesGlobSegments(pattern: readonly string[], pathParts: readonly string[]): boolean {
  if (pattern.length === 0) return pathParts.length === 0;
  const [head, ...restPattern] = pattern;
  if (head === "**") {
    for (let consumed = 0; consumed <= pathParts.length; consumed += 1) {
      if (matchesGlobSegments(restPattern, pathParts.slice(consumed))) return true;
    }
    return false;
  }
  if (pathParts.length === 0) return false;
  return segmentToRegExp(head!).test(pathParts[0]!) && matchesGlobSegments(restPattern, pathParts.slice(1));
}

type PathKind = "symlink" | "dir" | "file" | "other" | "missing";

async function pathKind(absolutePath: string): Promise<PathKind> {
  let info;
  try {
    info = await lstat(absolutePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
  if (info.isSymbolicLink()) return "symlink";
  if (info.isDirectory()) return "dir";
  if (info.isFile()) return "file";
  return "other";
}

/**
 * Recursively lists real files under `absoluteDir`, keyed by their path relative to
 * `absoluteDir` (POSIX-joined). Skips symlinks and any hidden (dot-prefixed) entry at any depth —
 * this pruning is safe unconditionally, independent of where the workspace root is; the
 * workspace-scoped "generated top-level directory" exclusion is applied separately by the caller,
 * since "top level" is only meaningful relative to the workspace root, not an arbitrary walk root.
 */
async function collectDirectoryFiles(
  absoluteDir: string,
  relativeParts: readonly string[],
  out: Map<string, string>,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(absoluteDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
    const childParts = [...relativeParts, entry.name];
    const childAbsolute = join(absoluteDir, entry.name);
    if (entry.isDirectory()) {
      await collectDirectoryFiles(childAbsolute, childParts, out);
    } else if (entry.isFile()) {
      out.set(childParts.join("/"), childAbsolute);
    }
  }
}

/** `null` when `absolutePath` is outside `workspaceRoot`, hidden, or under a generated top-level dir. */
function workspaceRelativeOrNull(absolutePath: string, workspaceRoot: string): string | null {
  if (absolutePath !== workspaceRoot && !absolutePath.startsWith(`${workspaceRoot}/`)) return null;
  const relative = absolutePath === workspaceRoot ? "" : absolutePath.slice(workspaceRoot.length + 1);
  if (relative.length === 0) return null;
  const parts = relative.split("/");
  if (EXCLUDED_TOP_LEVEL_DIRS.has(parts[0]!)) return null;
  if (parts.some((part) => part.startsWith("."))) return null;
  return parts.join("/");
}

/** Expands one expression to `workspace-relative path -> absolute path`, applying every exclusion rule. */
async function expandExpression(
  expression: string,
  workspaceRoot: string,
): Promise<Map<string, string>> {
  const candidateAbsolute = resolve(isAbsolute(expression) ? expression : join(workspaceRoot, expression));
  const kind = await pathKind(candidateAbsolute);
  const out = new Map<string, string>();

  if (kind === "symlink") {
    throw new SourceSnapshotError(`输入表达式不得直接指向 symbolic link：${expression}`);
  }
  if (kind === "dir") {
    const collected = new Map<string, string>();
    await collectDirectoryFiles(candidateAbsolute, [], collected);
    for (const absolutePath of collected.values()) {
      const relative = workspaceRelativeOrNull(absolutePath, workspaceRoot);
      if (relative !== null) out.set(relative, absolutePath);
    }
    return out;
  }
  if (kind === "file") {
    const relative = workspaceRelativeOrNull(candidateAbsolute, workspaceRoot);
    if (relative !== null) out.set(relative, candidateAbsolute);
    return out;
  }
  if (kind === "other") return out;

  // "missing": either a literal path that doesn't exist, or a glob pattern. Split into the
  // literal (non-wildcard) prefix segments and the remaining glob segments, then walk from the
  // literal prefix directory and filter by the glob pattern — mirrors Python's
  // `glob.glob(pattern, recursive=True)`, without adding a glob dependency for one CLI convenience.
  const patternSegments = candidateAbsolute.split("/").filter((segment) => segment.length > 0);
  const literalPrefix: string[] = [];
  const globSegments: string[] = [];
  let sawWildcard = false;
  for (const segment of patternSegments) {
    if (!sawWildcard && !hasWildcard(segment)) literalPrefix.push(segment);
    else {
      sawWildcard = true;
      globSegments.push(segment);
    }
  }
  if (!sawWildcard) return out; // no wildcard anywhere: it was just a literal missing path

  const searchRoot = `/${literalPrefix.join("/")}`;
  if ((await pathKind(searchRoot)) !== "dir") return out;

  const collected = new Map<string, string>();
  await collectDirectoryFiles(searchRoot, [], collected);
  for (const [relativeToRoot, absolutePath] of collected) {
    if (!matchesGlobSegments(globSegments, relativeToRoot.split("/"))) continue;
    const relative = workspaceRelativeOrNull(absolutePath, workspaceRoot);
    if (relative !== null) out.set(relative, absolutePath);
  }
  return out;
}

function sha256OfFile(absolutePath: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(absolutePath);
    stream.on("data", (chunk) => hash.update(chunk as Buffer));
    stream.on("end", () => resolvePromise(`sha256:${hash.digest("hex")}`));
    stream.on("error", reject);
  });
}

export type CaptureSourceSnapshotOptions = {
  readonly workspaceRoot: string;
};

/**
 * Expands `expressions` and returns the deduplicated, sorted, hashed snapshot of every recognized
 * file (`KNOWN_FORMATS`) found under `workspaceRoot`. Does not derive a `bookKey` — that is a
 * later-stage identity decision (see `bookKeyAssignmentSchema` in `@bkg/schema`), not a scanning
 * concern.
 */
export async function captureSourceSnapshot(
  expressions: readonly string[],
  options: CaptureSourceSnapshotOptions,
): Promise<SourceSnapshot> {
  if (!isAbsolute(options.workspaceRoot)) {
    throw new SourceSnapshotError(`workspace 必须是绝对路径：${options.workspaceRoot}`);
  }
  const workspaceRoot = resolve(options.workspaceRoot);

  const seenExpressions: string[] = [];
  for (const expression of expressions) {
    if (!seenExpressions.includes(expression)) seenExpressions.push(expression);
  }

  const collected = new Map<string, string>();
  for (const expression of seenExpressions) {
    for (const [relativePath, absolutePath] of await expandExpression(expression, workspaceRoot)) {
      if (!collected.has(relativePath)) collected.set(relativePath, absolutePath);
    }
  }

  const files: SourceSnapshotFile[] = [];
  for (const [relativePath, absolutePath] of collected) {
    const extension = extname(relativePath).toLowerCase();
    if (!KNOWN_FORMATS.has(extension)) continue;
    const stat = await lstat(absolutePath);
    files.push({
      relativePath,
      extension,
      eligible: ELIGIBLE_SOURCE_EXTENSIONS.has(extension),
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      sha256: await sha256OfFile(absolutePath),
    });
  }
  files.sort((left, right) => compareCodePoints(left.relativePath, right.relativePath));

  return { sourceInputs: seenExpressions, files };
}
