import { lstat, mkdir, open } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { join } from "node:path";
import { runIdSchema } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { runDirectoryRelativePath } from "./run-store.js";
import {
  assertRealpathContained,
  openVerifiedChildDirectory,
  openVerifiedDirectory,
  verifiedChildOperationPath,
  withRunFilesystemLock,
} from "./run-filesystem-safety.js";
import {
  assertShownHashValid,
  parseAndVerifyGenerationConfirmationShown,
  type GenerationConfirmationShown,
} from "./generation-confirmation-shown.js";

const MAX_PRESENTATION_BYTES = 1_048_576;

export class PresentationStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PresentationStoreError";
  }
}

export function presentationRelativePath(runId: string, revision: number): string {
  runIdSchema.parse(runId);
  if (!Number.isInteger(revision) || revision < 0 || revision > 9999) {
    throw new PresentationStoreError(`presentation revision 越界：${revision}`);
  }
  return `.work/collections/${runId}/confirmations/generation-presentation-${String(revision).padStart(4, "0")}.json`;
}

export type StoredPresentation = {
  readonly relativePath: string;
  readonly revision: number;
  readonly shownHash: string;
  readonly value: GenerationConfirmationShown;
};

async function assertSafeConfirmationsDirectory(workspaceRoot: string, runId: string) {
  const runRelative = runDirectoryRelativePath(runId);
  const runDirectory = join(workspaceRoot, runRelative);
  const runStats = await lstat(runDirectory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new PresentationStoreError(`run 目录不存在，presentation store 不负责创建：${runRelative}`);
    throw error;
  });
  if (!runStats.isDirectory()) throw new PresentationStoreError(`run 路径不是目录：${runRelative}`);

  const runHandle = await openVerifiedDirectory(workspaceRoot, runRelative, runDirectory);
  const directory = join(runDirectory, "confirmations");
  try {
    const operationPath = await verifiedChildOperationPath(runHandle, "confirmations");
    try {
      const stats = await lstat(operationPath);
      if (stats.isSymbolicLink()) throw new PresentationStoreError(`confirmations 目录是 symlink，拒绝使用：${directory}`);
      if (!stats.isDirectory()) throw new PresentationStoreError(`confirmations 不是目录：${directory}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(operationPath, { mode: 0o700 });
    }
    return { directory, handle: await openVerifiedChildDirectory(workspaceRoot, runHandle, runRelative, "confirmations") };
  } finally {
    await runHandle.close();
  }
}

async function assertRegularFileOrAbsent(absolutePath: string): Promise<boolean> {
  try {
    const stats = await lstat(absolutePath);
    if (stats.isSymbolicLink()) throw new PresentationStoreError(`presentation 文件是 symlink，拒绝读写：${absolutePath}`);
    if (!stats.isFile()) throw new PresentationStoreError(`presentation 路径不是普通文件：${absolutePath}`);
    if (stats.size > MAX_PRESENTATION_BYTES) throw new PresentationStoreError(`presentation 文件超过 ${MAX_PRESENTATION_BYTES} 字节：${stats.size}`);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function readRegularPresentationFile(absolutePath: string): Promise<string> {
  let handle;
  try {
    handle = await open(absolutePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOOP") {
      throw new PresentationStoreError(`presentation 文件是 symlink，拒绝读写：${absolutePath}`);
    }
    throw error;
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) throw new PresentationStoreError(`presentation 路径不是普通文件：${absolutePath}`);
    if (stats.size > MAX_PRESENTATION_BYTES) throw new PresentationStoreError(`presentation 文件超过 ${MAX_PRESENTATION_BYTES} 字节：${stats.size}`);
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

async function writePresentationUnlocked(
  workspaceRoot: string,
  runId: string,
  presentation: GenerationConfirmationShown,
): Promise<StoredPresentation> {
  assertShownHashValid(presentation);
  if (presentation.runId !== runId) throw new PresentationStoreError("presentation.runId 与目标 run 不一致");
  const relativePath = presentationRelativePath(runId, presentation.revision);
  const { directory, handle: parent } = await assertSafeConfirmationsDirectory(workspaceRoot, runId);
  const absolutePath = join(workspaceRoot, relativePath);
  const fileName = relativePath.slice(relativePath.lastIndexOf("/") + 1);
  const operationPath = await verifiedChildOperationPath(parent, fileName);
  const payload = canonicalJsonFile(presentation);
  try {
    let fileHandle;
    try {
      fileHandle = await open(operationPath, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await assertRegularFileOrAbsent(operationPath);
      const existing = await readRegularPresentationFile(operationPath);
      await assertRealpathContained(workspaceRoot, operationPath);
      if (existing !== payload) throw new PresentationStoreError(`presentation revision 已存在且内容不同，不得覆盖：${relativePath}`);
      return { relativePath, revision: presentation.revision, shownHash: presentation.shownHash, value: presentation };
    }
    try {
      await fileHandle.writeFile(payload, "utf8");
      await fileHandle.sync();
    } finally {
      await fileHandle.close();
    }
    await parent.sync();
    await assertRealpathContained(workspaceRoot, directory);
    await assertRealpathContained(workspaceRoot, operationPath);
    return { relativePath, revision: presentation.revision, shownHash: presentation.shownHash, value: presentation };
  } finally {
    await parent.close();
  }
}

export async function writePresentation(
  workspaceRoot: string,
  runId: string,
  presentation: GenerationConfirmationShown,
): Promise<StoredPresentation> {
  return withRunFilesystemLock(workspaceRoot, runId, () => writePresentationUnlocked(workspaceRoot, runId, presentation));
}

export async function readPresentationUnlocked(
  workspaceRoot: string,
  runId: string,
  revision: number,
): Promise<StoredPresentation> {
  const relativePath = presentationRelativePath(runId, revision);
  const { handle: parent } = await assertSafeConfirmationsDirectory(workspaceRoot, runId);
  try {
    const operationPath = await verifiedChildOperationPath(parent, `generation-presentation-${String(revision).padStart(4, "0")}.json`);
    if (!(await assertRegularFileOrAbsent(operationPath))) {
      throw new PresentationStoreError(`run ${runId} 的 presentation revision ${revision} 不存在`);
    }
    const value = parseAndVerifyGenerationConfirmationShown(JSON.parse(await readRegularPresentationFile(operationPath)));
    await assertRealpathContained(workspaceRoot, operationPath);
    if (value.runId !== runId || value.revision !== revision) throw new PresentationStoreError("presentation 的 runId/revision 与请求不一致");
    return { relativePath, revision, shownHash: value.shownHash, value };
  } finally {
    await parent.close();
  }
}

export async function readPresentation(
  workspaceRoot: string,
  runId: string,
  revision: number,
): Promise<StoredPresentation> {
  return withRunFilesystemLock(workspaceRoot, runId, () => readPresentationUnlocked(workspaceRoot, runId, revision));
}
