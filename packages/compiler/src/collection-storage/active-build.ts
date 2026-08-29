import { lstat, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { collectionCurrentPointerSchema } from "@bkg/schema";
import { collectionCurrentRelativePath } from "../activation/transaction.js";
import { SealedBuildCorruptionError, verifySealedBuild, type VerifiedSealedBuild } from "./sealed-build.js";

export class ActiveBuildCorruptionError extends SealedBuildCorruptionError {
  constructor(message: string) {
    super(message);
    this.name = "ActiveBuildCorruptionError";
  }
}

async function assertNoSymlinkComponents(workspaceRoot: string, target: string): Promise<void> {
  const root = resolve(workspaceRoot);
  const rel = relative(root, resolve(target));
  if (rel.startsWith("..")) throw new ActiveBuildCorruptionError(`current.json 路径逃出 workspace：${target}`);
  let current = root;
  for (const component of rel.split(/[\\/]/).filter(Boolean)) {
    current = join(current, component);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) return;
    if (info.isSymbolicLink()) throw new ActiveBuildCorruptionError(`current.json 路径包含 symlink：${current}`);
  }
}

/** Returns null only when current.json itself is absent; every other malformed state fails closed. */
export async function verifyActiveBuild(
  workspaceRoot: string,
  expected: { readonly collectionId: string; readonly routeKey: string },
): Promise<VerifiedSealedBuild | null> {
  const currentPath = join(resolve(workspaceRoot), collectionCurrentRelativePath(expected.routeKey));
  await assertNoSymlinkComponents(workspaceRoot, currentPath);
  const info = await lstat(currentPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info) return null;
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new ActiveBuildCorruptionError(`current.json 必须是 regular non-symlink file：${currentPath}`);
  }

  let pointer;
  try {
    pointer = collectionCurrentPointerSchema.parse(JSON.parse(await readFile(currentPath, "utf8")) as unknown);
  } catch (error) {
    throw new ActiveBuildCorruptionError(
      `current.json 非法：${currentPath}：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (pointer.collectionId !== expected.collectionId || pointer.routeKey !== expected.routeKey) {
    throw new ActiveBuildCorruptionError(
      `current.json identity 不匹配：pointer=${pointer.collectionId}/${pointer.routeKey}，` +
        `expected=${expected.collectionId}/${expected.routeKey}`,
    );
  }
  try {
    return await verifySealedBuild({
      workspaceRoot,
      collectionId: pointer.collectionId,
      routeKey: pointer.routeKey,
      buildId: pointer.buildId,
      expectedManifestHash: pointer.manifestHash,
    });
  } catch (error) {
    if (error instanceof ActiveBuildCorruptionError) throw error;
    throw new ActiveBuildCorruptionError(error instanceof Error ? error.message : String(error));
  }
}
