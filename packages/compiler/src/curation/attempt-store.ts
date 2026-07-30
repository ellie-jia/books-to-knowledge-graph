import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { canonicalJsonFile } from "../canonical-json.js";

export class AttemptStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttemptStoreError";
  }
}

const MAX_ATTEMPTS = 3;
const ATTEMPT_DIR_PATTERN = /^attempt-(\d{2})$/;

function sha256OfBytes(bytes: string): string {
  return `sha256:${createHash("sha256").update(bytes, "utf8").digest("hex")}`;
}

function attemptDirName(attempt: number): string {
  return `attempt-${String(attempt).padStart(2, "0")}`;
}

export function attemptsRootFor(workspaceRoot: string, collectionId: string): string {
  return resolve(workspaceRoot, ".work/collections", collectionId, "gate-1-attempts");
}

async function listExistingAttempts(attemptsRoot: string): Promise<readonly number[]> {
  let entries: string[];
  try {
    entries = await readdir(attemptsRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries
    .map((name) => ATTEMPT_DIR_PATTERN.exec(name))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => Number(match[1]!))
    .sort((a, b) => a - b);
}

/** 下一个可用的尝试编号：已提交次数 + 1。超过上限时返回一个仍然 > MAX_ATTEMPTS 的值，交由调用方拒绝。 */
export async function nextAttemptNumber(workspaceRoot: string, collectionId: string): Promise<number> {
  const existing = await listExistingAttempts(attemptsRootFor(workspaceRoot, collectionId));
  return existing.length + 1;
}

export type CommitInfo = {
  readonly attempt: number;
  readonly reason: string;
  /**
   * 下一步会怎么做：attempt 1-2 描述修改策展的具体计划；attempt 3（最后一轮）
   * 因为不再有下一次重试，描述的是向用户提出的升级建议（例如替换其中一本书）。
   * 与 `reason`（这次为什么失败）互补，不能省略——不写下一步就提交，等于允许
   * 无计划地反复重试。
   */
  readonly strategyChange: string;
  readonly curationFingerprint: string;
  readonly gateEvaluatorFingerprint: string;
  readonly assessmentSha256: string;
  readonly reportSha256: string;
};

export type CommitSemanticAttemptOptions = {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly attempt: number;
  readonly reason: string;
  readonly strategyChange: string;
  readonly assessmentYamlBytes: string;
  readonly reportJsonBytes: string;
  readonly curationFingerprint: string;
  readonly gateEvaluatorFingerprint: string;
  /** 仅供测试注入：写完三个文件、rename 之前触发一次故障，验证没有半成品目录可见。 */
  readonly _testOnlyBeforeRename?: () => Promise<void>;
};

async function writeFileFsync(path: string, contents: string): Promise<void> {
  const handle = await open(path, "w");
  try {
    await handle.writeFile(contents, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * 权威的尝试存储：每次显式语义提交都是一次不可变、原子的目录创建。
 * 目录 rename 本身就是原子事务——不存在会与 report 内容漂移的单独 ledger 文件。
 */
export async function commitSemanticAttempt(options: CommitSemanticAttemptOptions): Promise<CommitInfo> {
  if (!Number.isInteger(options.attempt) || options.attempt < 1 || options.attempt > MAX_ATTEMPTS) {
    throw new AttemptStoreError(`attempt 必须是 1-${MAX_ATTEMPTS} 之间的整数，收到 ${options.attempt}`);
  }
  if (!options.strategyChange.trim()) {
    throw new AttemptStoreError("strategyChange 不能为空：必须说明下一步计划或向用户提出的升级建议");
  }

  const attemptsRoot = attemptsRootFor(options.workspaceRoot, options.collectionId);
  const existing = await listExistingAttempts(attemptsRoot);
  const nextAvailable = existing.length + 1;

  const commit: CommitInfo = {
    attempt: options.attempt,
    reason: options.reason,
    strategyChange: options.strategyChange,
    curationFingerprint: options.curationFingerprint,
    gateEvaluatorFingerprint: options.gateEvaluatorFingerprint,
    assessmentSha256: sha256OfBytes(options.assessmentYamlBytes),
    reportSha256: sha256OfBytes(options.reportJsonBytes),
  };

  const targetDir = join(attemptsRoot, attemptDirName(options.attempt));

  if (existing.includes(options.attempt)) {
    const existingCommit = JSON.parse(await readFile(join(targetDir, "commit.json"), "utf8")) as CommitInfo;
    const identical =
      existingCommit.assessmentSha256 === commit.assessmentSha256 &&
      existingCommit.reportSha256 === commit.reportSha256 &&
      existingCommit.reason === commit.reason &&
      existingCommit.strategyChange === commit.strategyChange &&
      existingCommit.curationFingerprint === commit.curationFingerprint &&
      existingCommit.gateEvaluatorFingerprint === commit.gateEvaluatorFingerprint;
    if (!identical) {
      throw new AttemptStoreError(
        `${attemptDirName(options.attempt)} 已存在且内容不同；已提交的尝试目录不可变，不能覆盖`,
      );
    }
    return existingCommit;
  }

  if (options.attempt !== nextAvailable) {
    throw new AttemptStoreError(
      `assessment.attempt 必须等于下一个可用的尝试编号（${nextAvailable}），收到 ${options.attempt}`,
    );
  }

  await mkdir(attemptsRoot, { recursive: true });
  const stagingDir = await mkdtemp(join(attemptsRoot, `.${attemptDirName(options.attempt)}-`));
  try {
    await writeFileFsync(join(stagingDir, "assessment.yaml"), options.assessmentYamlBytes);
    await writeFileFsync(join(stagingDir, "report.json"), options.reportJsonBytes);
    await writeFileFsync(join(stagingDir, "commit.json"), canonicalJsonFile(commit));
    if (options._testOnlyBeforeRename) await options._testOnlyBeforeRename();
    await rename(stagingDir, targetDir);
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true });
    throw error;
  }

  return commit;
}
