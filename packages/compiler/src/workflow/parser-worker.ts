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

export class ParserTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParserTimeoutError";
  }
}

/**
 * Fixed grace added on top of the format's own `parser_timeout_seconds` capability value before
 * the worker sends SIGTERM — never an implicit standalone default (product-spec §8.2 decision
 * 137). This is a narrow stand-in for Task 8's `parser-capabilities` command, which will report
 * every format's full capability set (not just this one timeout field) via structured JSON; this
 * accessor reads the exact same Python-side config value in the meantime, it does not duplicate
 * it as a separate TS constant.
 */
const SHUTDOWN_GRACE_SECONDS = 10;

let cachedPdfParserTimeoutSeconds: number | null = null;

/** Reads `PdfParserConfig.parser_timeout_seconds` straight from the Python config module. */
export async function pdfParserTimeoutSeconds(): Promise<number> {
  if (cachedPdfParserTimeoutSeconds !== null) return cachedPdfParserTimeoutSeconds;
  const { stdout } = await execFileAsync(
    "uv",
    [
      "run",
      "--directory",
      PARSER_DIR,
      "python3",
      "-c",
      "from books_to_kg.config import DEFAULT_PDF_PARSER_CONFIG; print(DEFAULT_PDF_PARSER_CONFIG.parser_timeout_seconds)",
    ],
    { cwd: REPO_ROOT },
  );
  const value = Number.parseInt(stdout.trim(), 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new ParserWorkerError(`无法从 Python 配置读取 parser_timeout_seconds：收到 ${JSON.stringify(stdout)}`);
  }
  cachedPdfParserTimeoutSeconds = value;
  return value;
}

// --- analyze invocation (new_key / reuse_identity_rebuild) --------------------------------------

export type AnalyzeInvocation = {
  readonly sourceAbsolutePath: string;
  readonly bookKey: string;
  /** Candidate Book Package root, e.g. `.work/collections/<runId>/compiled`. */
  readonly candidateCompiledRoot: string;
  readonly workspaceRoot: string;
  /**
   * Test-only: replaces the spawned command/args/timeout wholesale — used to substitute a
   * deliberately-hanging child process so the wall-clock timeout path can be exercised without
   * actually waiting out a real `parser_timeout_seconds` budget. Production call sites never set
   * this; the real `analyze` argv and the real PDF timeout capability are used instead.
   */
  readonly testSpawnOverride?: {
    readonly command: string;
    readonly args: readonly string[];
    readonly timeoutSeconds: number;
  };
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
 *
 * The subprocess carries a wall-clock timeout so a pathological source (a PDF that sends `pypdf`
 * into a very long parse, or any other hang) cannot block a run forever: on expiry Node sends
 * SIGTERM to the child and this function throws `ParserTimeoutError` instead of ever reading a
 * report — no Book Package or authority write happens on this path.
 */
export async function runAnalyzeForBook(invocation: AnalyzeInvocation): Promise<ParseReport> {
  const command = invocation.testSpawnOverride?.command ?? "uv";
  const args =
    invocation.testSpawnOverride?.args ??
    ["run", "--directory", PARSER_DIR, "books-to-knowledge-graph", ...buildAnalyzeArgv(invocation)];
  const timeoutSeconds =
    invocation.testSpawnOverride?.timeoutSeconds ?? (await pdfParserTimeoutSeconds()) + SHUTDOWN_GRACE_SECONDS;

  try {
    await execFileAsync(command, args, {
      cwd: REPO_ROOT,
      timeout: timeoutSeconds * 1000,
      killSignal: "SIGTERM",
    });
  } catch (error) {
    if (error && typeof error === "object" && "killed" in error && (error as { killed?: boolean }).killed) {
      throw new ParserTimeoutError(
        `${invocation.bookKey}：analyze 超过 ${timeoutSeconds} 秒（含 shutdown grace）未完成，子进程已终止（parser_timeout）`,
      );
    }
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

// --- parser-capabilities: per-format descriptor query, used for reuse_active identity checks ----

export type ParserFormatCapability = {
  readonly available: boolean;
  readonly parserProfile: string | null;
  readonly descriptor: Readonly<Record<string, unknown>> & { readonly parserFingerprint?: string } | null;
  readonly blockedReason: string | null;
  readonly parserTimeoutSeconds: number | null;
};

export type ParserCapabilitiesReport = {
  readonly schemaVersion: number;
  readonly formats: Readonly<Record<string, ParserFormatCapability>>;
};

let cachedParserCapabilities: ParserCapabilitiesReport | null = null;

/**
 * Spawns `parser-capabilities --json` once per process and caches the result — this is a pure
 * function of the locked venv (no book-specific input), so re-querying mid-run would only add
 * latency, never new information. See `books_to_kg.capabilities.build_capabilities_report()`.
 */
export async function runParserCapabilities(): Promise<ParserCapabilitiesReport> {
  if (cachedParserCapabilities !== null) return cachedParserCapabilities;
  const { stdout } = await execFileAsync(
    "uv",
    ["run", "--directory", PARSER_DIR, "books-to-knowledge-graph", "parser-capabilities", "--json"],
    { cwd: REPO_ROOT },
  );
  const parsed = JSON.parse(stdout) as ParserCapabilitiesReport;
  cachedParserCapabilities = parsed;
  return parsed;
}

/**
 * The current Parser fingerprint for one `(sourceFormat, parserProfile)` pair, or `null` when
 * that exact pair isn't currently available — an unregistered format, or a `parserProfile` that
 * no longer matches what's actually reported (e.g. a legacy v3 book's `epub-v3-legacy` profile,
 * which no real adapter ever produces). Callers must treat `null` the same as a fingerprint
 * mismatch — never as "unchanged" — so a book whose currentness can't be verified never silently
 * qualifies for `reuse_active` (product-spec §8.2: "capability 缺失时对应书 fail-closed，不退化为 reuse").
 */
export function currentParserFingerprintFor(
  report: ParserCapabilitiesReport,
  sourceFormat: string,
  parserProfile: string,
): string | null {
  const entry = report.formats[sourceFormat];
  if (!entry || !entry.available || entry.descriptor === null || entry.parserProfile !== parserProfile) {
    return null;
  }
  return entry.descriptor.parserFingerprint ?? null;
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
