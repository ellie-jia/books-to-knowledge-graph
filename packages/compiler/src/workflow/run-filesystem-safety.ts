import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { assertNoSymlinkAncestors } from "./run-store.js";

const runLocks = new Map<string, Promise<void>>();
const directoryContexts = new WeakMap<FileHandle, { absolutePath: string; rootReal: string }>();
let fdChildTraversalSupported: boolean | undefined;

/** Serializes all compiler-owned filesystem transitions for one workspace/run in this process. */
export async function withRunFilesystemLock<T>(
  workspaceRoot: string,
  runId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const key = `${resolve(workspaceRoot)}\0${runId}`;
  const previous = runLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolvePromise) => { release = resolvePromise; });
  runLocks.set(key, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (runLocks.get(key) === current) runLocks.delete(key);
  }
}

function assertContained(root: string, candidate: string): void {
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    throw new Error(`路径逃出 workspace：${candidate}`);
  }
}

export class RunFilesystemSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunFilesystemSafetyError";
  }
}

/**
 * Node does not expose openat(2). We use /dev/fd/<fd>/<basename> when this runtime supports
 * traversing it. Otherwise callers use a best-effort containment path guarded by the held parent
 * descriptor, ancestor lstat, dev/ino and realpath checks. This is deliberately not described as
 * openat-equivalent race safety.
 */
export function childPathFromDirectoryHandle(handle: FileHandle, basename: string): string {
  if (process.platform !== "darwin") {
    throw new RunFilesystemSafetyError("当前平台无法提供目录句柄相对操作，拒绝使用不安全的绝对路径 fallback");
  }
  if (!basename || basename === "." || basename === ".." || basename.includes("/") || basename.includes("\\")) {
    throw new RunFilesystemSafetyError(`非法目录子项名称：${basename}`);
  }
  return `/dev/fd/${handle.fd}/${basename}`;
}

const DIRECTORY_FLAGS = fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW;

async function openVerifiedChildDirectory(
  workspaceRoot: string,
  parent: FileHandle,
  parentRelativePath: string,
  basename: string,
): Promise<FileHandle> {
  const parentContext = directoryContexts.get(parent);
  if (!parentContext) throw new RunFilesystemSafetyError("未登记的目录句柄，拒绝相对操作");
  const parentAbsolute = parentContext.absolutePath;
  const parentStats = await parent.stat();
  const currentParentStats = await lstat(parentAbsolute);
  if (parentStats.dev !== currentParentStats.dev || parentStats.ino !== currentParentStats.ino) {
    throw new RunFilesystemSafetyError(`目录在操作期间发生替换：${parentRelativePath}`);
  }
  const absoluteChildPath = join(parentAbsolute, basename);
  const rootReal = parentContext.rootReal;
  const childReal = await realpath(absoluteChildPath);
  assertContained(rootReal, childReal);
  const useFdPath = process.platform === "darwin" && await probeFdChildTraversal(parent);
  const childPath = useFdPath ? childPathFromDirectoryHandle(parent, basename) : absoluteChildPath;
  const handle = await open(childPath, DIRECTORY_FLAGS);
  try {
    const stats = await handle.stat();
    if (!stats.isDirectory()) throw new RunFilesystemSafetyError(`路径不是目录：${parentRelativePath}/${basename}`);
    const afterReal = await realpath(absoluteChildPath);
    assertContained(rootReal, afterReal);
    if (afterReal !== childReal) throw new RunFilesystemSafetyError(`目录在操作期间发生替换：${parentRelativePath}/${basename}`);
    const afterParent = await lstat(parentAbsolute);
    if (afterParent.dev !== parentStats.dev || afterParent.ino !== parentStats.ino) {
      throw new RunFilesystemSafetyError(`目录在操作期间发生替换：${parentRelativePath}`);
    }
    directoryContexts.set(handle, { absolutePath: absoluteChildPath, rootReal });
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/**
 * Opens and holds the actual parent directory while a file operation runs. Node has no openat(2)
 * binding: this is best-effort containment, with O_NOFOLLOW on final components plus held-parent,
 * ancestor, dev/ino and realpath checks before and after path-based operations.
 */
export async function openVerifiedDirectory(
  workspaceRoot: string,
  relativePath: string,
  _absolutePath: string,
): Promise<FileHandle> {
  await assertNoSymlinkAncestors(workspaceRoot, relativePath);
  const rootReal = await realpath(resolve(workspaceRoot));
  if (process.platform !== "darwin") {
    throw new RunFilesystemSafetyError("当前平台无法提供目录句柄相对操作，拒绝使用不安全的绝对路径 fallback");
  }
  const parts = relativePath.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === ".." || part.includes("\\"))) {
    throw new RunFilesystemSafetyError(`非法相对目录路径：${relativePath}`);
  }
  let current = await open(resolve(workspaceRoot), DIRECTORY_FLAGS);
  try {
    const rootStats = await current.stat();
    if (!rootStats.isDirectory()) throw new RunFilesystemSafetyError(`workspace 不是目录：${workspaceRoot}`);
    directoryContexts.set(current, { absolutePath: resolve(workspaceRoot), rootReal });
    for (const part of parts) {
      const next = await openVerifiedChildDirectory(workspaceRoot, current, relativePath, part);
      await current.close();
      current = next;
    }
    const finalContext = directoryContexts.get(current);
    if (!finalContext) throw new RunFilesystemSafetyError("未登记的最终目录句柄");
    const finalReal = await realpath(finalContext.absolutePath);
    assertContained(rootReal, finalReal);
    return current;
  } catch (error) {
    await current.close();
    throw error;
  }
}

export { openVerifiedChildDirectory };

/** Returns a child path after proving the held parent still names the original directory. */
export async function verifiedChildOperationPath(handle: FileHandle, basename: string): Promise<string> {
  const context = directoryContexts.get(handle);
  if (!context) throw new RunFilesystemSafetyError("未登记的目录句柄，拒绝相对操作");
  const heldStats = await handle.stat();
  const currentStats = await lstat(context.absolutePath);
  if (heldStats.dev !== currentStats.dev || heldStats.ino !== currentStats.ino) {
    throw new RunFilesystemSafetyError(`目录在操作期间发生替换：${context.absolutePath}`);
  }
  const parentReal = await realpath(context.absolutePath);
  assertContained(context.rootReal, parentReal);
  if (process.platform === "darwin" && await probeFdChildTraversal(handle)) {
    return childPathFromDirectoryHandle(handle, basename);
  }
  return join(context.absolutePath, basename);
}

async function probeFdChildTraversal(handle: FileHandle): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  if (fdChildTraversalSupported !== undefined) return fdChildTraversalSupported;
  try {
    const probe = await open(`/dev/fd/${handle.fd}/.`, DIRECTORY_FLAGS);
    await probe.close();
    fdChildTraversalSupported = true;
  } catch (error) {
    fdChildTraversalSupported = false;
    void error;
  }
  return fdChildTraversalSupported;
}

/** Verifies that a path now resolves inside the workspace after an atomic operation. */
export async function assertRealpathContained(workspaceRoot: string, absolutePath: string): Promise<void> {
  const rootReal = await realpath(resolve(workspaceRoot));
  const targetReal = await realpath(absolutePath);
  assertContained(rootReal, targetReal);
}

export function relativeChild(parentRelativePath: string, child: string): string {
  return join(parentRelativePath, child).split("\\").join("/");
}
