import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { anchorsLockSchema, bookMapSchema, semanticKeySchema, type AnchorsLock, type BookMap } from "@bkg/schema";
import { canonicalJson } from "../canonical-json.js";
import { verifyAnchorIdentityReproducible } from "../validate-book-package.js";
import { withBookWriteLock } from "./book-write-lock.js";
import { computeBookPackageContentFingerprint } from "./book-package-content.js";
import { readBookPackageFiles } from "./load-curation.js";
import { buildCanonicalSourceManifest } from "./source-manifest.js";

const ABSENT = "absent";
const ISOLATED_MIGRATION_STATUSES = new Set(["changed", "ambiguous", "missing"]);
const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

export class LockWorkerError extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
    readonly stderr: string,
  ) {
    super(message);
    this.name = "LockWorkerError";
  }
}

/**
 * Book Map 或上一版 lock 在 worker 计算期间发生了变化：candidate lock 已被丢弃，
 * 现有 anchors.lock.json 保持字节不变。这是 compare-and-swap 失败，可以直接重试。
 */
export class LockConcurrencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LockConcurrencyError";
  }
}

async function readLockBytesOrAbsent(lockPath: string): Promise<string> {
  try {
    return await readFile(lockPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return ABSENT;
    throw error;
  }
}

function fingerprintOfLockBytes(bytes: string): string {
  if (bytes === ABSENT) return ABSENT;
  return `sha256:${createHash("sha256").update(bytes, "utf8").digest("hex")}`;
}

async function readBookMap(
  curationRoot: string,
  bookKey: string,
): Promise<{ readonly bookMap: BookMap; readonly raw: string }> {
  const bookMapPath = join(resolve(curationRoot), "books", bookKey, "book-map.yaml");
  const raw = await readFile(bookMapPath, "utf8");
  return { bookMap: bookMapSchema.parse(parseYaml(raw)), raw };
}

type WorkerInvocation = { readonly exitCode: number; readonly stdout: string; readonly stderr: string };

/** 以参数数组方式拉起 Python worker；stdin 写入后立即关闭，绝不经过 shell。 */
function runLockInternalWorker(args: readonly string[], stdinBytes: string): Promise<WorkerInvocation> {
  return new Promise((resolvePromise, reject) => {
    // `--directory parser` is repository-relative. Pin cwd to this source tree so callers may
    // invoke the Compiler from a workspace package, a test runner, or another host directory.
    const child = spawn("uv", args, { cwd: REPOSITORY_ROOT });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolvePromise({
        exitCode: code ?? -1,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
    child.stdin.write(stdinBytes, "utf8");
    child.stdin.end();
  });
}

export type ComputeAnchorLockCandidateOptions = {
  readonly workspaceRoot: string;
  readonly bookKey: string;
  readonly confirmLabels?: readonly string[];
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  /** Explicit run-local or imported seed package root; never inferred from workspace-global state. */
  readonly compiledRoot: string;
  /** Explicit authority root containing the Book Map used for this candidate computation. */
  readonly bookMapCurationRoot: string;
  /** Collection-local predecessor authority containing the previous lock. */
  readonly previousLockCurationRoot: string;
  /**
   * 仅供测试注入：worker 计算完成、TypeScript 比对前后一致性之前触发一次回调，用来确定性地
   * 模拟"另一个进程在这个窗口修改了 YAML/lock/compiled 内容"的并发场景。生产路径永远不传。
   */
  readonly _testOnlyAfterWorker?: () => Promise<void>;
};

export type AnchorLockCandidate = {
  readonly exitCode: 0 | 1;
  readonly lock: AnchorsLock;
  readonly isolatedLabels: readonly string[];
};

/**
 * 读 compiled Book Package 的三份核心文件，校验段落身份能否重新推出当前 anchors.json，
 * 并返回内容指纹供前后比较。段落身份校验独立于指纹比较：前者定位是哪个 anchor 对不上，
 * 后者只回答"是否发生了变化"。
 */
async function readCompiledPackageState(
  compiledRoot: string,
  bookKey: string,
  bookMap: BookMap,
): Promise<{ readonly contentFingerprint: string }> {
  const packageDir = join(resolve(compiledRoot), "books", bookKey);
  const { manifest, chapters, anchors, paragraphs, rawBytes } = await readBookPackageFiles(packageDir);
  verifyAnchorIdentityReproducible({ manifest, chapters, anchors, paragraphs, bookMap, anchorsLock: {} });
  return { contentFingerprint: computeBookPackageContentFingerprint(rawBytes) };
}

/**
 * Pure candidate computation: runs the Python `lock-internal` worker and the full before/after
 * compare-and-swap validation (Book Map/Resolver fingerprint, compiled content fingerprint,
 * previous lock bytes), but **never writes anything** — not even to a candidate location. The
 * "previous lock" it migrates from and CAS-compares against is always the authoritative
 * `curation/books/<bookKey>/anchors.lock.json`, regardless of where `compiledRoot` points (a
 * workflow candidate compiled root is a legitimate override; the previous-lock reference is not).
 *
 * Callers must already hold the target book's exclusive write lock — see `computeAnchorLockCandidate`
 * for the locked convenience wrapper most callers should use instead of this directly.
 */
async function computeAnchorLockCandidateUnlocked(
  options: ComputeAnchorLockCandidateOptions,
): Promise<AnchorLockCandidate> {
  const workspaceRoot = resolve(options.workspaceRoot);
  const bookKey = options.bookKey;
  semanticKeySchema.parse(bookKey);

  const lockPath = join(resolve(options.previousLockCurationRoot), "books", bookKey, "anchors.lock.json");
  const compiledRoot = resolve(options.compiledRoot);
  const bookMapCurationRoot = resolve(options.bookMapCurationRoot);

  const before = await readBookMap(bookMapCurationRoot, bookKey);
  const resolverFingerprintBefore = await options.getAnchorResolverFingerprint(workspaceRoot);
  const previousLockBytesBefore = await readLockBytesOrAbsent(lockPath);
  const previousLockFingerprintBefore = fingerprintOfLockBytes(previousLockBytesBefore);
  const packageStateBefore = await readCompiledPackageState(compiledRoot, bookKey, before.bookMap);

  const manifestBefore = buildCanonicalSourceManifest(
    bookKey,
    before.bookMap,
    before.raw,
    resolverFingerprintBefore,
  );
  const manifestBytes = canonicalJson(manifestBefore);

  const args = [
    "run",
    "--directory",
    "parser",
    "books-to-knowledge-graph",
    "curate",
    "lock-internal",
    "--book-key",
    bookKey,
    "--compiled-root",
    compiledRoot,
    "--source-manifest-stdin",
  ];
  if (previousLockBytesBefore !== ABSENT) {
    args.push("--previous-lock", lockPath);
  }
  for (const label of options.confirmLabels ?? []) {
    args.push("--confirm", label);
  }

  const worker = await runLockInternalWorker(args, manifestBytes);

  if (worker.exitCode !== 0 && worker.exitCode !== 1) {
    throw new LockWorkerError(
      `${bookKey}：lock-internal 失败（exit ${worker.exitCode}），未修改现有 lock：${worker.stderr.trim()}`,
      worker.exitCode,
      worker.stderr,
    );
  }

  let candidateLock: AnchorsLock;
  try {
    candidateLock = anchorsLockSchema.parse(JSON.parse(worker.stdout));
  } catch (error) {
    throw new LockWorkerError(
      `${bookKey}：lock-internal 输出不是合法的 anchors lock，未修改现有 lock：` +
        `${error instanceof Error ? error.message : String(error)}`,
      worker.exitCode,
      worker.stderr,
    );
  }

  if (options._testOnlyAfterWorker) {
    await options._testOnlyAfterWorker();
  }

  const after = await readBookMap(bookMapCurationRoot, bookKey);
  const resolverFingerprintAfter = await options.getAnchorResolverFingerprint(workspaceRoot);
  const manifestAfter = buildCanonicalSourceManifest(
    bookKey,
    after.bookMap,
    after.raw,
    resolverFingerprintAfter,
  );
  if (canonicalJson(manifestAfter) !== manifestBytes) {
    throw new LockConcurrencyError(
      `${bookKey}：Book Map 或 Resolver fingerprint 在 lock 生成期间发生了变化，candidate lock 已丢弃，请重试`,
    );
  }

  const packageStateAfter = await readCompiledPackageState(compiledRoot, bookKey, after.bookMap);
  if (packageStateAfter.contentFingerprint !== packageStateBefore.contentFingerprint) {
    throw new LockConcurrencyError(
      `${bookKey}：compiled Book Package 在 lock 生成期间发生了变化（内容指纹不一致），` +
        `candidate lock 已丢弃，请重试`,
    );
  }

  const previousLockBytesAfter = await readLockBytesOrAbsent(lockPath);
  if (fingerprintOfLockBytes(previousLockBytesAfter) !== previousLockFingerprintBefore) {
    throw new LockConcurrencyError(
      `${bookKey}：anchors.lock.json 在 lock 生成期间被另一个进程修改，candidate lock 已丢弃，请重试`,
    );
  }

  const isolatedLabels = Object.entries(candidateLock)
    .filter(([, entry]) => ISOLATED_MIGRATION_STATUSES.has(entry.migration.status))
    .map(([label]) => label)
    .sort();

  return { exitCode: isolatedLabels.length > 0 ? 1 : 0, lock: candidateLock, isolatedLabels } as const;
}

/**
 * Locked candidate-only computation: acquires the book's exclusive write lock for the duration of
 * the worker call and CAS validation, then releases it — **without writing anywhere**. This is
 * what P0-F workflow candidate preparation (`workflow/prepare-anchor-locks.ts`) uses; it never
 * touches the authoritative `anchors.lock.json`, successful or not.
 */
export async function computeAnchorLockCandidate(
  options: ComputeAnchorLockCandidateOptions,
): Promise<AnchorLockCandidate> {
  const workspaceRoot = resolve(options.workspaceRoot);
  semanticKeySchema.parse(options.bookKey);
  return withBookWriteLock(workspaceRoot, options.bookKey, "prepare-anchor-lock", () =>
    computeAnchorLockCandidateUnlocked(options),
  );
}
