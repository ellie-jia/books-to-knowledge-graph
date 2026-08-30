import { randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { link, lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { generationDecisionSchema, type GenerationDecision } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { assertShownHashValid } from "./generation-confirmation-shown.js";
import { assertGenerationDecisionMatchesRequest, parseAndVerifyGenerationRequest } from "./generation-request.js";
import { assertNoSymlinkAncestors, readRun, runDirectoryRelativePath } from "./run-store.js";
import {
  assertRealpathContained,
  openVerifiedChildDirectory,
  openVerifiedDirectory,
  verifiedChildOperationPath,
  withRunFilesystemLock,
} from "./run-filesystem-safety.js";
import type { StoredPresentation } from "./presentation-store.js";

/**
 * The only writer of `.work/collections/<runId>/decisions/generation-decision.json`. Neither
 * accepts `--out`, raw identity fields, nor a caller-supplied request hash: both branches
 * re-verify the run-bound `GenerationConfirmationShown` object (already itself bound to the
 * verified request via `requestHash`/`shownHash`) and derive the decision from it exclusively.
 */

export class GenerationDecisionWriterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationDecisionWriterError";
  }
}

const DECISION_FILE_NAME = "generation-decision.json";

function decisionsDirAbsolute(workspaceRoot: string, runId: string): string {
  return resolve(workspaceRoot, runDirectoryRelativePath(runId), "decisions");
}

async function assertContained(runRootAbsolute: string, candidate: string, subject: string): Promise<void> {
  if (candidate !== runRootAbsolute && !candidate.startsWith(`${runRootAbsolute}${sep}`)) {
    throw new GenerationDecisionWriterError(`${subject} 逃出了 run 目录：${candidate}`);
  }
}

/**
 * Writes exactly one immutable decision file. If the target already exists with identical
 * canonical bytes, this is an idempotent success (a repeated `--resume` never fails or
 * overwrites); different bytes at an existing path are rejected outright.
 */
async function writeDecisionFileAtomicallyUnlocked(workspaceRoot: string, runId: string, bytes: string): Promise<void> {
  try {
    await assertNoSymlinkAncestors(workspaceRoot, runDirectoryRelativePath(runId));
  } catch (error) {
    throw new GenerationDecisionWriterError(error instanceof Error ? error.message : String(error));
  }
  const runRootAbsolute = resolve(workspaceRoot, runDirectoryRelativePath(runId));
  let runDirInfo;
  try {
    runDirInfo = await lstat(runRootAbsolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new GenerationDecisionWriterError(`run 目录不存在，拒绝创建缺失的祖先目录：${runRootAbsolute}`);
    }
    throw error;
  }
  if (!runDirInfo.isDirectory()) throw new GenerationDecisionWriterError(`run 路径不是目录：${runRootAbsolute}`);

  const runRelative = runDirectoryRelativePath(runId);
  const decisionsDir = decisionsDirAbsolute(workspaceRoot, runId);
  await assertContained(runRootAbsolute, decisionsDir, "decisions 目录");
  const runHandle = await openVerifiedDirectory(workspaceRoot, runRelative, runRootAbsolute);
  let parent;
  try {
    const decisionsOperationPath = await verifiedChildOperationPath(runHandle, "decisions");
    let decisionsDirInfo;
    try {
      decisionsDirInfo = await lstat(decisionsOperationPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(decisionsOperationPath, { mode: 0o700 });
      decisionsDirInfo = await lstat(decisionsOperationPath);
    }
    if (decisionsDirInfo.isSymbolicLink()) {
      throw new GenerationDecisionWriterError(`decisions 目录是 symlink，拒绝使用：${decisionsDir}`);
    }
    if (!decisionsDirInfo.isDirectory()) {
      throw new GenerationDecisionWriterError(`decisions 不是普通目录：${decisionsDir}`);
    }
    parent = await openVerifiedChildDirectory(workspaceRoot, runHandle, runRelative, "decisions");
  } finally {
    await runHandle.close();
  }
  try {
    const targetPath = join(decisionsDir, DECISION_FILE_NAME);
    const targetOperationPath = await verifiedChildOperationPath(parent, DECISION_FILE_NAME);
    await assertContained(runRootAbsolute, targetPath, "generation-decision.json");

  let existingBytes: string | null = null;
  try {
    const existingHandle = await open(targetOperationPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    try {
      const stats = await existingHandle.stat();
      if (!stats.isFile()) throw new GenerationDecisionWriterError(`generation-decision.json 不是普通文件：${targetPath}`);
      existingBytes = await existingHandle.readFile("utf8");
    } finally {
      await existingHandle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      existingBytes = null;
    } else if ((error as NodeJS.ErrnoException).code === "ELOOP") {
      throw new GenerationDecisionWriterError(`generation-decision.json 是 symlink，拒绝读写：${targetPath}`);
    } else {
      throw error;
    }
  }
  if (existingBytes !== null) {
    if (existingBytes === bytes) return;
    throw new GenerationDecisionWriterError(`generation-decision.json 已存在且内容不同，拒绝覆盖：${targetPath}`);
  }

  const tmpName = `.${DECISION_FILE_NAME}.${randomBytes(6).toString("hex")}.tmp`;
  const tmpOperationPath = await verifiedChildOperationPath(parent, tmpName);
  const handle = await open(tmpOperationPath, "wx", 0o600);
  try {
    await handle.writeFile(bytes, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await link(tmpOperationPath, targetOperationPath);
  } catch (error) {
    await unlink(tmpOperationPath).catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      let raced: string;
      try {
        const racedHandle = await open(targetOperationPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
        try {
          const stats = await racedHandle.stat();
          if (!stats.isFile()) throw new GenerationDecisionWriterError(`generation-decision.json 不是普通文件：${targetPath}`);
          raced = await racedHandle.readFile("utf8");
        } finally {
          await racedHandle.close();
        }
      } catch (readError) {
        if ((readError as NodeJS.ErrnoException).code === "ELOOP") {
          throw new GenerationDecisionWriterError(`generation-decision.json 是 symlink，拒绝读写：${targetPath}`);
        }
        throw readError;
      }
      if (raced === bytes) return;
      throw new GenerationDecisionWriterError(`并发写入产生了不同内容的 generation-decision.json：${targetPath}`);
    }
    throw error;
  }
    await parent.sync();
    await assertRealpathContained(workspaceRoot, decisionsDir);
    await assertRealpathContained(workspaceRoot, targetOperationPath);
    await unlink(tmpOperationPath).catch(() => undefined);
  } finally {
    await parent.close();
  }
}

async function writeDecisionFileAtomically(workspaceRoot: string, runId: string, bytes: string): Promise<void> {
  return writeDecisionFileAtomicallyUnlocked(workspaceRoot, runId, bytes);
}

/** Removes the previous immutable decision before a revision request advances the run. */
async function invalidateGenerationDecisionUnlocked(workspaceRoot: string, runId: string): Promise<void> {
  try {
    await assertNoSymlinkAncestors(workspaceRoot, runDirectoryRelativePath(runId));
  } catch (error) {
    throw new GenerationDecisionWriterError(error instanceof Error ? error.message : String(error));
  }
  const decisionsDir = decisionsDirAbsolute(workspaceRoot, runId);
  const runRelative = runDirectoryRelativePath(runId);
  const runRootAbsolute = resolve(workspaceRoot, runRelative);
  let runHandle;
  let directoryStats;
  try {
    runHandle = await openVerifiedDirectory(workspaceRoot, runRelative, runRootAbsolute);
    const decisionsOperationPath = await verifiedChildOperationPath(runHandle, "decisions");
    directoryStats = await lstat(decisionsOperationPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      if (runHandle) await runHandle.close();
      return;
    }
    throw error;
  }
  if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) {
    await runHandle.close();
    throw new GenerationDecisionWriterError(`decisions 不是普通目录：${decisionsDir}`);
  }
  let parent;
  try {
    parent = await openVerifiedChildDirectory(workspaceRoot, runHandle, runRelative, "decisions");
  } finally {
    await runHandle.close();
  }
  const targetPath = join(decisionsDir, DECISION_FILE_NAME);
  const targetOperationPath = await verifiedChildOperationPath(parent, DECISION_FILE_NAME);
  let targetStats;
  try {
    try {
      targetStats = await lstat(targetOperationPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (targetStats.isSymbolicLink()) throw new GenerationDecisionWriterError(`generation-decision.json 是 symlink，拒绝删除：${targetPath}`);
    if (!targetStats.isFile()) throw new GenerationDecisionWriterError(`generation-decision.json 不是普通文件：${targetPath}`);
    await unlink(targetOperationPath);
    await parent.sync();
    await assertRealpathContained(workspaceRoot, decisionsDir);
  } finally {
    await parent.close();
  }
}

export async function invalidateGenerationDecision(workspaceRoot: string, runId: string): Promise<void> {
  return withRunFilesystemLock(workspaceRoot, runId, () => invalidateGenerationDecisionUnlocked(workspaceRoot, runId));
}

async function verifyShownBoundToRun(
  workspaceRoot: string,
  runId: string,
  presentation: StoredPresentation,
): Promise<Awaited<ReturnType<typeof parseAndVerifyGenerationRequest>>> {
  const shown = presentation.value;
  assertShownHashValid(shown);
  if (shown.runId !== runId) {
    throw new GenerationDecisionWriterError(`shown 对象绑定的 runId（${shown.runId}）与当前 run（${runId}）不一致`);
  }
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_confirmation") {
    throw new GenerationDecisionWriterError(`run 当前状态是 ${run.status}，不是 awaiting_confirmation，不能写入 generation decision`);
  }
  if (shown.shownHash !== run.presentationHash || presentation.shownHash !== run.presentationHash) {
    throw new GenerationDecisionWriterError("presentationHash 与当前 run/presentation 不一致");
  }
  if (shown.revision !== run.presentationRevision || presentation.revision !== run.presentationRevision) {
    throw new GenerationDecisionWriterError("presentationRevision 与当前 run/presentation 不一致");
  }
  if (presentation.relativePath !== run.presentationRelativePath) {
    throw new GenerationDecisionWriterError("presentationRelativePath 与当前 run 不一致");
  }
  const requestRaw = await readFile(resolve(workspaceRoot, run.requestPath), "utf8");
  const request = parseAndVerifyGenerationRequest(requestRaw, run.generationRequestHash, shown.requestHash);
  if (shown.requestHash !== request.requestHash) {
    throw new GenerationDecisionWriterError("shown.requestHash 与已验证的 generation request 不一致");
  }
  if (hashCanonical(shown.chapterTransferManifest) !== hashCanonical(request.chapterTransferManifest)) {
    throw new GenerationDecisionWriterError("shown.chapterTransferManifest 与已验证的 generation request 不一致");
  }
  if (hashCanonical(shown.curationTransferManifest) !== hashCanonical(request.curationTransferManifest)) {
    throw new GenerationDecisionWriterError("shown.curationTransferManifest 与已验证的 generation request 不一致");
  }
  return request;
}

export async function writeLocalDecision(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly presentation: StoredPresentation;
}): Promise<GenerationDecision> {
  return withRunFilesystemLock(options.workspaceRoot, options.runId, async () => {
    const { presentation } = options;
    if (presentation.value.executionMode !== "local") {
      throw new GenerationDecisionWriterError("write-local-decision 需要 executionMode=local 的 shown 对象");
    }
    const request = await verifyShownBoundToRun(options.workspaceRoot, options.runId, presentation);
    const decision = generationDecisionSchema.parse({
    bookKeys: presentation.value.effectiveConfig.bookKeys,
    collectionName: presentation.value.effectiveConfig.collectionName,
    skillName: presentation.value.effectiveConfig.skillName,
    skillOutputPath: presentation.value.effectiveConfig.skillOutputPath,
    purpose: presentation.value.effectiveConfig.purpose,
    depth: presentation.value.effectiveConfig.depth,
    ...(presentation.value.effectiveConfig.focus ? { focus: presentation.value.effectiveConfig.focus } : {}),
    executionMode: "local",
    provider: null,
    remoteContentConsent: null,
    chapterTransferEstimate: null,
    curationTransferEstimate: null,
    requestHash: presentation.value.requestHash,
    presentationHash: presentation.shownHash,
    presentationRevision: presentation.revision,
    });
    assertGenerationDecisionMatchesRequest(request, decision);
    await writeDecisionFileAtomically(options.workspaceRoot, options.runId, canonicalJsonFile(decision));
    return decision;
  });
}

export async function writeRemoteDecision(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly presentation: StoredPresentation;
}): Promise<GenerationDecision> {
  return withRunFilesystemLock(options.workspaceRoot, options.runId, async () => {
    const { presentation } = options;
    if (presentation.value.executionMode !== "remote") {
      throw new GenerationDecisionWriterError("write-remote-decision 需要 executionMode=remote 的 shown 对象");
    }
    const request = await verifyShownBoundToRun(options.workspaceRoot, options.runId, presentation);
    const decision = generationDecisionSchema.parse({
    bookKeys: presentation.value.effectiveConfig.bookKeys,
    collectionName: presentation.value.effectiveConfig.collectionName,
    skillName: presentation.value.effectiveConfig.skillName,
    skillOutputPath: presentation.value.effectiveConfig.skillOutputPath,
    purpose: presentation.value.effectiveConfig.purpose,
    depth: presentation.value.effectiveConfig.depth,
    ...(presentation.value.effectiveConfig.focus ? { focus: presentation.value.effectiveConfig.focus } : {}),
    executionMode: "remote",
    provider: presentation.value.provider,
    remoteContentConsent: true,
    chapterTransferEstimate: presentation.value.chapterTransferEstimate,
    curationTransferEstimate: presentation.value.curationTransferEstimate,
    requestHash: presentation.value.requestHash,
    presentationHash: presentation.shownHash,
    presentationRevision: presentation.revision,
    });
    assertGenerationDecisionMatchesRequest(request, decision);
    await writeDecisionFileAtomically(options.workspaceRoot, options.runId, canonicalJsonFile(decision));
    return decision;
  });
}

export function decisionFileRelativePath(runId: string): string {
  return `${runDirectoryRelativePath(runId)}/decisions/${DECISION_FILE_NAME}`;
}
