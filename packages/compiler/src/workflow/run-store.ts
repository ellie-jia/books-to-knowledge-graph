import { randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, rename } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { TERMINAL_WORKFLOW_STATUSES, WORKFLOW_RUN_SCHEMA_VERSION, workflowRunSchema, type WorkflowRun } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";

/**
 * Sole read/write entry point for `.work/collections/<runId>/workflow-run.json`. Coordinators
 * (later tasks) never touch this file directly — they call `createRun`/`readRun`/`casAdvanceRun`
 * so Zod validation, canonical serialization, the revision/previousHash CAS chain, and terminal-
 * state protection are enforced in exactly one place. See product-spec.md §8.1.
 */

export class RunStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunStoreError";
  }
}

/** The on-disk run doesn't match the caller's expected previous revision/hash — stale read, retry. */
export class RunConcurrencyError extends RunStoreError {
  constructor(message: string) {
    super(message);
    this.name = "RunConcurrencyError";
  }
}

/** The on-disk run is already in a terminal status; no further write is ever accepted. */
export class RunTerminalError extends RunStoreError {
  constructor(message: string) {
    super(message);
    this.name = "RunTerminalError";
  }
}

/** Missing run, symlinked run path, corrupted JSON, or an unsupported schemaVersion. */
export class RunCorruptedError extends RunStoreError {
  constructor(message: string) {
    super(message);
    this.name = "RunCorruptedError";
  }
}

const COLLECTIONS_RUN_ROOT = ".work/collections";
const WORKFLOW_RUN_FILE_NAME = "workflow-run.json";

/** `run_` + 128 bits of crypto-random hex — see workflowRunSchema's runIdSchema for the format. */
export function generateRunId(): string {
  return `run_${randomBytes(16).toString("hex")}`;
}

/** Workspace-relative run directory, e.g. `.work/collections/run_...`. */
export function runDirectoryRelativePath(runId: string): string {
  return `${COLLECTIONS_RUN_ROOT}/${runId}`;
}

/** Workspace-relative path to the run's canonical state file. */
export function runFileRelativePath(runId: string): string {
  return `${runDirectoryRelativePath(runId)}/${WORKFLOW_RUN_FILE_NAME}`;
}

/** Deterministic hash of a run record — also the value the *next* revision's `previousHash` must equal. */
export function computeRunHash(run: WorkflowRun): string {
  return hashCanonical(run);
}

async function assertNoSymlinkInPath(workspaceRoot: string, relativePath: string, subject: string): Promise<void> {
  let current = resolve(workspaceRoot);
  for (const segment of relativePath.split("/")) {
    current = join(current, segment);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (info.isSymbolicLink()) {
      throw new RunCorruptedError(`${subject} 路径中不得包含 symbolic link：${current}`);
    }
  }
}

async function fsyncPath(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Same-directory temp file, fsync, rename, then fsync the parent directory. */
async function atomicWriteRunFile(absoluteTargetPath: string, bytes: string): Promise<void> {
  const dir = dirname(absoluteTargetPath);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmpPath = join(dir, `.${basename(absoluteTargetPath)}.${randomBytes(6).toString("hex")}.tmp`);
  const handle = await open(tmpPath, "w", 0o600);
  try {
    await handle.writeFile(bytes, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmpPath, absoluteTargetPath);
  await fsyncPath(dir);
}

function parseRunBytes(bytes: string, subject: string): WorkflowRun {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes);
  } catch (error) {
    throw new RunCorruptedError(
      `${subject} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("schemaVersion" in parsed) ||
    (parsed as { schemaVersion: unknown }).schemaVersion !== WORKFLOW_RUN_SCHEMA_VERSION
  ) {
    throw new RunCorruptedError(`${subject} 的 schemaVersion 不受支持`);
  }
  const result = workflowRunSchema.safeParse(parsed);
  if (!result.success) {
    throw new RunCorruptedError(`${subject} 不符合 workflow-run schema：${result.error.message}`);
  }
  return result.data;
}

/** Reads and fully validates a run, or returns `undefined` if it doesn't exist yet. */
async function readRunOrAbsent(
  workspaceRoot: string,
  runId: string,
): Promise<{ readonly run: WorkflowRun; readonly hash: string } | undefined> {
  const relativePath = runFileRelativePath(runId);
  await assertNoSymlinkInPath(workspaceRoot, relativePath, "workflow-run.json");
  const absolutePath = join(resolve(workspaceRoot), relativePath);
  let bytes: string;
  try {
    bytes = await readFile(absolutePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const run = parseRunBytes(bytes, relativePath);
  return { run, hash: computeRunHash(run) };
}

/**
 * Reads an existing run. Throws `RunCorruptedError` if it doesn't exist — callers that need to
 * tell "absent" apart from "corrupted" should use the lower-level check via `runExists` first,
 * but every real resume path expects the run to already exist.
 */
export async function readRun(
  workspaceRoot: string,
  runId: string,
): Promise<{ readonly run: WorkflowRun; readonly hash: string }> {
  const found = await readRunOrAbsent(workspaceRoot, runId);
  if (!found) throw new RunCorruptedError(`run 不存在：${runFileRelativePath(runId)}`);
  return found;
}

export async function runExists(workspaceRoot: string, runId: string): Promise<boolean> {
  return (await readRunOrAbsent(workspaceRoot, runId)) !== undefined;
}

/**
 * Persists the very first revision of a new run. `run.revision` must be `0` and
 * `run.previousHash` must be `null` — this is just the base case of the same CAS chain
 * `casAdvanceRun` continues, so it's rejected the same way a bad CAS token would be.
 */
export async function createRun(
  workspaceRoot: string,
  run: WorkflowRun,
): Promise<{ readonly run: WorkflowRun; readonly hash: string }> {
  if (run.revision !== 0 || run.previousHash !== null) {
    throw new RunConcurrencyError("首次创建的 run 必须是 revision=0 且 previousHash=null");
  }
  const validated = workflowRunSchema.parse(run);
  const relativePath = runFileRelativePath(validated.runId);
  await assertNoSymlinkInPath(workspaceRoot, runDirectoryRelativePath(validated.runId), "run 目录");
  const existing = await readRunOrAbsent(workspaceRoot, validated.runId);
  if (existing) {
    throw new RunConcurrencyError(`run 已存在，不能重复创建：${runFileRelativePath(validated.runId)}`);
  }
  const absolutePath = join(resolve(workspaceRoot), relativePath);
  await atomicWriteRunFile(absolutePath, canonicalJsonFile(validated));
  return { run: validated, hash: computeRunHash(validated) };
}

/**
 * Advances an existing run by exactly one revision under optimistic concurrency control.
 *
 * `nextRun.previousHash` must equal the hash of the run currently on disk, and
 * `nextRun.revision` must equal `currentRevision + 1`; otherwise this throws
 * `RunConcurrencyError` and the caller must re-read and retry. If the run currently on disk is
 * already in a terminal status, this always throws `RunTerminalError` — terminal runs never
 * accept another write, regardless of hash/revision.
 */
/** Fields fixed for the entire lifetime of a run — no legitimate coordinator transition ever changes any of these across a CAS advance. */
const IMMUTABLE_IDENTITY_FIELDS = [
  "schemaVersion",
  "targetCollectionId",
  "targetRouteKey",
  "candidateRoot",
  "createdAt",
] as const satisfies readonly (keyof WorkflowRun)[];

/** Decisions accumulate monotonically: once a stage resolves and sets one of these, no later revision may change or clear it. */
const MONOTONIC_DECISION_FIELDS = [
  "bookKeyAssignment",
  "removalDecision",
  "skillConflictChoice",
  "generationDecision",
] as const satisfies readonly (keyof WorkflowRun)[];

function assertIdentityAndDecisionsUnchanged(current: WorkflowRun, nextRun: WorkflowRun): void {
  for (const field of IMMUTABLE_IDENTITY_FIELDS) {
    if (!Object.is(current[field], nextRun[field]) && hashCanonical(current[field]) !== hashCanonical(nextRun[field])) {
      throw new RunStoreError(`run ${nextRun.runId} 的 ${field} 不可变更（曾经=${JSON.stringify(current[field])}，现在=${JSON.stringify(nextRun[field])}）`);
    }
  }
  for (const field of MONOTONIC_DECISION_FIELDS) {
    const previous = current[field];
    if (previous === null) continue;
    if (hashCanonical(previous) !== hashCanonical(nextRun[field])) {
      throw new RunStoreError(
        `run ${nextRun.runId} 的 ${field} 一旦被设置就不可再变更或清空——决定必须单调累积，不能改写已经消费过的选择`,
      );
    }
  }
}

export async function casAdvanceRun(
  workspaceRoot: string,
  nextRun: WorkflowRun,
): Promise<{ readonly run: WorkflowRun; readonly hash: string }> {
  const current = await readRun(workspaceRoot, nextRun.runId);
  if (TERMINAL_WORKFLOW_STATUSES.has(current.run.status)) {
    throw new RunTerminalError(`run 已处于终态 ${current.run.status}，不接受任何后续写入`);
  }
  if (nextRun.previousHash !== current.hash || nextRun.revision !== current.run.revision + 1) {
    throw new RunConcurrencyError(
      `run ${nextRun.runId} 并发冲突：期望 previousHash=${current.hash}、revision=${current.run.revision + 1}，` +
        `实际 previousHash=${String(nextRun.previousHash)}、revision=${nextRun.revision}`,
    );
  }
  if (nextRun.operation !== current.run.operation) {
    throw new RunStoreError(`run ${nextRun.runId} 的 operation 不可变更`);
  }
  assertIdentityAndDecisionsUnchanged(current.run, nextRun);
  const validated = workflowRunSchema.parse(nextRun);
  const absolutePath = join(resolve(workspaceRoot), runFileRelativePath(validated.runId));
  await atomicWriteRunFile(absolutePath, canonicalJsonFile(validated));
  return { run: validated, hash: computeRunHash(validated) };
}
