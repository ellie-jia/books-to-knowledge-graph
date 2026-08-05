import { execFile } from "node:child_process";
import { cp, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { BookKeyAssignmentMode } from "@bkg/schema";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR } from "../paths.js";

const execFileAsync = promisify(execFile);

// packages/compiler/src/workflow/ -> repo root, up 4 levels — same depth and same
// import.meta.url-based derivation as curation/resolver-fingerprint.ts and
// curation/book-write-lock.ts, so this resolves identically regardless of the caller's cwd.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const PARSER_DIR = resolve(REPO_ROOT, "parser");

/**
 * Produces one bookKey's candidate Book Package for a `build`/`update` workflow run: either by
 * spawning the Python `analyze` CLI (for `new_key`/`reuse_identity_rebuild`) or by copying the
 * existing authoritative package/curation straight across (for `reuse_active`, which must never
 * invoke the Parser at all). Anchor lock preparation is a separate concern — see
 * `prepare-anchor-locks.ts`, invoked by the coordinator alongside this module, not from within it.
 * See product-spec.md §11.1 "新增来源的身份确认".
 */

export class ParserWorkerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParserWorkerError";
  }
}

// --- analyze invocation (new_key / reuse_identity_rebuild) --------------------------------------

export type AnalyzeInvocation = {
  readonly sourceAbsolutePath: string;
  readonly bookKey: string;
  /** Candidate Book Package root, e.g. `.work/collections/<runId>/compiled`. */
  readonly candidateCompiledRoot: string;
  readonly workspaceRoot: string;
};

/** Pure: the exact argv `analyze` is invoked with, one file at a time (`--book-key` requires it). */
export function buildAnalyzeArgv(invocation: AnalyzeInvocation): readonly string[] {
  return [
    "analyze",
    invocation.sourceAbsolutePath,
    "--out",
    invocation.candidateCompiledRoot,
    "--book-key",
    invocation.bookKey,
    "--workspace",
    invocation.workspaceRoot,
  ];
}

export type ParseReport = {
  readonly parserFingerprint: string;
  readonly bookKey: string;
  readonly sourceSha256: string;
  readonly sourceGranularity: string;
  readonly traceabilityStatus: string;
  readonly unsupportedReason: string | null;
  readonly eligibilityFailures: readonly string[];
  readonly byteIdenticalRerun: boolean | null;
};

function packageDir(candidateCompiledRoot: string, bookKey: string): string {
  return join(resolve(candidateCompiledRoot), "books", bookKey);
}

async function readParseReport(candidateCompiledRoot: string, bookKey: string): Promise<ParseReport> {
  const path = join(packageDir(candidateCompiledRoot, bookKey), "parse-report.json");
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new ParserWorkerError(
      `${bookKey}：analyze 未产生 parse-report.json（${path}）：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ParserWorkerError(`${path} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  return parsed as ParseReport;
}

/**
 * Spawns `analyze` for exactly one bookKey and reads back its `parse-report.json` — never parses
 * human-readable stdout for status (product-spec §8.1: only JSON fields are authoritative). Exit
 * code alone is not consulted either; the report's own `traceabilityStatus` is the single source
 * of truth for whether a usable Book Package now exists on disk.
 */
export async function runAnalyzeForBook(invocation: AnalyzeInvocation): Promise<ParseReport> {
  try {
    await execFileAsync("uv", ["run", "--directory", PARSER_DIR, "books-to-knowledge-graph", ...buildAnalyzeArgv(invocation)], {
      cwd: REPO_ROOT,
    });
  } catch (error) {
    // A non-zero exit is expected for degraded/unsupported books — the report on disk (not the
    // exit code) decides what happens next, so a failed spawn only short-circuits here if the
    // report itself is also missing (a genuine crash, not just an ineligible book).
    const reportExists = await readParseReport(invocation.candidateCompiledRoot, invocation.bookKey).catch(() => null);
    if (reportExists === null) {
      throw new ParserWorkerError(
        `${invocation.bookKey}：analyze 子进程失败且未产生报告：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return reportExists;
  }
  return readParseReport(invocation.candidateCompiledRoot, invocation.bookKey);
}

export type NewBookPackageResult = {
  readonly report: ParseReport;
  readonly book: Awaited<ReturnType<typeof readBookPackageFiles>>;
};

/**
 * Runs `analyze` for a `new_key`/`reuse_identity_rebuild` bookKey and asserts the result is
 * `ready` — V1 never admits a `degraded`/`unsupported` book into a Collection (product-spec
 * §8.1 "入库资格预检"). A non-ready verdict throws with the report's own failure list; the caller
 * (`build-coordinator.ts`) never advances the run's state on this path, so authority is
 * untouched either way.
 */
export async function resolveNewBookPackage(invocation: AnalyzeInvocation): Promise<NewBookPackageResult> {
  const report = await runAnalyzeForBook(invocation);
  if (report.traceabilityStatus !== "ready") {
    throw new ParserWorkerError(
      `${invocation.bookKey}：入库资格预检未通过（${report.traceabilityStatus}` +
        `${report.unsupportedReason ? `，原因 ${report.unsupportedReason}` : ""}）：` +
        (report.eligibilityFailures.length > 0 ? report.eligibilityFailures.join("；") : "无更多细节"),
    );
  }
  const book = await readBookPackageFiles(packageDir(invocation.candidateCompiledRoot, invocation.bookKey));
  return { report, book };
}

// --- reuse_active: copy authority package/curation, never invoke the Parser ---------------------

export type ReuseActiveOptions = {
  readonly workspaceRoot: string;
  readonly bookKey: string;
  readonly candidateCompiledRoot: string;
  readonly candidateCurationRoot: string;
};

/**
 * `reuse_active`: copies the authoritative Book Package and curation for `bookKey` straight into
 * the run's own candidate roots, byte-for-byte, with no Parser invocation at all. Caller
 * (`build-coordinator.ts`) is responsible for having already verified SHA/manifest/toolchain
 * compatibility before calling this — this function performs the copy unconditionally.
 */
export async function reuseAuthorityBookPackage(options: ReuseActiveOptions): Promise<void> {
  const root = resolve(options.workspaceRoot);
  await cp(
    join(root, COMPILED_BOOKS_DIR, options.bookKey),
    join(resolve(options.candidateCompiledRoot), "books", options.bookKey),
    { recursive: true },
  );
  await cp(
    join(root, CURATION_BOOKS_DIR, options.bookKey),
    join(resolve(options.candidateCurationRoot), "books", options.bookKey),
    { recursive: true },
  );
}

// --- Dispatch by assignment mode ------------------------------------------------------------------

export type ResolveBookPackageOptions = {
  readonly mode: BookKeyAssignmentMode;
  readonly sourceAbsolutePath: string;
  readonly bookKey: string;
  readonly workspaceRoot: string;
  readonly candidateCompiledRoot: string;
  readonly candidateCurationRoot: string;
};

export type ResolveBookPackageResult =
  | { readonly mode: "new_key" | "reuse_identity_rebuild"; readonly report: ParseReport }
  | { readonly mode: "reuse_active" };

/** Single dispatch point the coordinator calls once per assigned bookKey, regardless of mode. */
export async function resolveBookPackageForAssignment(
  options: ResolveBookPackageOptions,
): Promise<ResolveBookPackageResult> {
  if (options.mode === "reuse_active") {
    await reuseAuthorityBookPackage(options);
    return { mode: "reuse_active" };
  }
  const { report } = await resolveNewBookPackage({
    sourceAbsolutePath: options.sourceAbsolutePath,
    bookKey: options.bookKey,
    candidateCompiledRoot: options.candidateCompiledRoot,
    workspaceRoot: options.workspaceRoot,
  });
  return { mode: options.mode, report };
}
