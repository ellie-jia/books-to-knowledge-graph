import { randomBytes } from "node:crypto";
import { link, lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { generationDecisionSchema, type GenerationDecision } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { assertShownHashValid, type GenerationConfirmationShown } from "./generation-confirmation-shown.js";
import { assertGenerationDecisionMatchesRequest, parseAndVerifyGenerationRequest } from "./generation-request.js";
import { readRun, runDirectoryRelativePath } from "./run-store.js";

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

async function assertNotSymlink(absolutePath: string, subject: string): Promise<void> {
  try {
    const info = await lstat(absolutePath);
    if (info.isSymbolicLink()) {
      throw new GenerationDecisionWriterError(`${subject} 不得是 symbolic link：${absolutePath}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

async function fsyncDir(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Writes exactly one immutable decision file. If the target already exists with identical
 * canonical bytes, this is an idempotent success (a repeated `--resume` never fails or
 * overwrites); different bytes at an existing path are rejected outright.
 */
async function writeDecisionFileAtomically(workspaceRoot: string, runId: string, bytes: string): Promise<void> {
  const runRootAbsolute = resolve(workspaceRoot, runDirectoryRelativePath(runId));
  await assertNotSymlink(runRootAbsolute, "run 目录");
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

  const decisionsDir = decisionsDirAbsolute(workspaceRoot, runId);
  await assertContained(runRootAbsolute, decisionsDir, "decisions 目录");
  await assertNotSymlink(decisionsDir, "decisions 目录");
  let decisionsDirInfo;
  try {
    decisionsDirInfo = await lstat(decisionsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await mkdir(decisionsDir);
    decisionsDirInfo = await lstat(decisionsDir);
  }
  if (!decisionsDirInfo.isDirectory()) {
    throw new GenerationDecisionWriterError(`decisions 不是普通目录：${decisionsDir}`);
  }

  const targetPath = join(decisionsDir, DECISION_FILE_NAME);
  await assertContained(runRootAbsolute, targetPath, "generation-decision.json");
  await assertNotSymlink(targetPath, "generation-decision.json");

  let existingBytes: string | null = null;
  try {
    existingBytes = await readFile(targetPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (existingBytes !== null) {
    if (existingBytes === bytes) return;
    throw new GenerationDecisionWriterError(`generation-decision.json 已存在且内容不同，拒绝覆盖：${targetPath}`);
  }

  const tmpPath = join(decisionsDir, `.${DECISION_FILE_NAME}.${randomBytes(6).toString("hex")}.tmp`);
  const handle = await open(tmpPath, "wx", 0o600);
  try {
    await handle.writeFile(bytes, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await link(tmpPath, targetPath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      const raced = await readFile(targetPath, "utf8");
      if (raced === bytes) return;
      throw new GenerationDecisionWriterError(`并发写入产生了不同内容的 generation-decision.json：${targetPath}`);
    }
    throw error;
  }
  await fsyncDir(decisionsDir);
  await unlink(tmpPath).catch(() => undefined);
}

async function verifyShownBoundToRun(
  workspaceRoot: string,
  runId: string,
  shown: GenerationConfirmationShown,
): Promise<Awaited<ReturnType<typeof parseAndVerifyGenerationRequest>>> {
  assertShownHashValid(shown);
  if (shown.runId !== runId) {
    throw new GenerationDecisionWriterError(`shown 对象绑定的 runId（${shown.runId}）与当前 run（${runId}）不一致`);
  }
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_confirmation") {
    throw new GenerationDecisionWriterError(`run 当前状态是 ${run.status}，不是 awaiting_confirmation，不能写入 generation decision`);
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
  readonly shown: GenerationConfirmationShown;
}): Promise<GenerationDecision> {
  if (options.shown.executionMode !== "local") {
    throw new GenerationDecisionWriterError("write-local-decision 需要 executionMode=local 的 shown 对象");
  }
  const request = await verifyShownBoundToRun(options.workspaceRoot, options.runId, options.shown);

  const decision = generationDecisionSchema.parse({
    bookKeys: options.shown.effectiveConfig.bookKeys,
    collectionName: options.shown.effectiveConfig.collectionName,
    skillName: options.shown.effectiveConfig.skillName,
    skillOutputPath: options.shown.effectiveConfig.skillOutputPath,
    purpose: options.shown.effectiveConfig.purpose,
    depth: options.shown.effectiveConfig.depth,
    executionMode: "local",
    provider: null,
    remoteContentConsent: null,
    chapterTransferEstimate: null,
    curationTransferEstimate: null,
    requestHash: options.shown.requestHash,
  });
  assertGenerationDecisionMatchesRequest(request, decision);
  await writeDecisionFileAtomically(options.workspaceRoot, options.runId, canonicalJsonFile(decision));
  return decision;
}

export async function writeRemoteDecision(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly shown: GenerationConfirmationShown;
}): Promise<GenerationDecision> {
  if (options.shown.executionMode !== "remote") {
    throw new GenerationDecisionWriterError("write-remote-decision 需要 executionMode=remote 的 shown 对象");
  }
  const request = await verifyShownBoundToRun(options.workspaceRoot, options.runId, options.shown);

  const decision = generationDecisionSchema.parse({
    bookKeys: options.shown.effectiveConfig.bookKeys,
    collectionName: options.shown.effectiveConfig.collectionName,
    skillName: options.shown.effectiveConfig.skillName,
    skillOutputPath: options.shown.effectiveConfig.skillOutputPath,
    purpose: options.shown.effectiveConfig.purpose,
    depth: options.shown.effectiveConfig.depth,
    executionMode: "remote",
    provider: options.shown.provider,
    remoteContentConsent: true,
    chapterTransferEstimate: options.shown.chapterTransferEstimate,
    curationTransferEstimate: options.shown.curationTransferEstimate,
    requestHash: options.shown.requestHash,
  });
  assertGenerationDecisionMatchesRequest(request, decision);
  await writeDecisionFileAtomically(options.workspaceRoot, options.runId, canonicalJsonFile(decision));
  return decision;
}

export function decisionFileRelativePath(runId: string): string {
  return `${runDirectoryRelativePath(runId)}/decisions/${DECISION_FILE_NAME}`;
}
