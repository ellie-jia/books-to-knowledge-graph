import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export type SnapshotFile = {
  readonly root: "dist" | "local-sources";
  readonly path: string;
  readonly size: number;
  readonly sourceSha256: string;
};

export type SnapshotManifest = {
  readonly schemaVersion: 1;
  readonly sessionId: string;
  readonly runId: string;
  readonly routeKey: string;
  readonly publicationFingerprint: string;
  readonly actionHash: string;
  readonly outputManifestHash: string;
  readonly collectionBookKeys: readonly string[];
  readonly files: readonly SnapshotFile[];
};

export type SnapshotClosureOptions = {
  readonly workspaceRoot: string;
  readonly sessionId?: string;
  readonly runId: string;
  readonly routeKey: string;
  readonly publicationFingerprint: string;
  readonly actionHash: string;
  readonly outputManifestHash: string;
  readonly collectionBookKeys: readonly string[];
  readonly distFiles: readonly string[];
  readonly localSourceFiles: readonly string[];
};

export class SnapshotClosureError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "SnapshotClosureError";
  }
}

function sha256(bytes: Uint8Array): string {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}

function safeRelative(path: string): string {
  if (!path || path.includes("\\") || path.startsWith("/") || path.includes("\0") || path.split("/").some((part) => part === "." || part === ".." || part === "")) {
    throw new SnapshotClosureError("snapshot 路径不安全：" + path);
  }
  return path;
}

async function copyFile(sourceRoot: string, targetRoot: string, path: string, root: SnapshotFile["root"]): Promise<SnapshotFile> {
  safeRelative(path);
  let source = resolve(sourceRoot);
  for (const part of path.split("/")) {
    source = join(source, part);
    const info = await lstat(source).catch(() => null);
    if (!info || info.isSymbolicLink()) throw new SnapshotClosureError("snapshot source 缺失或是 symlink：" + root + "/" + path);
  }
  const before = await lstat(source);
  if (!before.isFile()) throw new SnapshotClosureError("snapshot source 不是普通文件：" + root + "/" + path);
  const bytes = await readFile(source);
  const after = await lstat(source);
  if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
    throw new SnapshotClosureError("snapshot source 在复制期间发生变化：" + root + "/" + path);
  }
  const target = join(targetRoot, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  try {
    await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
  } catch (error) {
    throw new SnapshotClosureError("snapshot copy failed：" + root + "/" + path, { cause: error });
  }
  return { root, path, size: bytes.byteLength, sourceSha256: sha256(bytes) };
}

export async function createSnapshotClosure(options: SnapshotClosureOptions): Promise<{ readonly snapshotPath: string; readonly manifest: SnapshotManifest }> {
  const sessionId = options.sessionId ?? randomUUID().replaceAll("-", "");
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId) || sessionId.startsWith(".")) throw new SnapshotClosureError("sessionId 不安全");
  const parent = join(resolve(options.workspaceRoot), ".work/serve-snapshots");
  const partial = join(parent, "." + sessionId + ".partial");
  const snapshotPath = join(parent, sessionId);
  await mkdir(partial, { recursive: true, mode: 0o700 });
  try {
    await writeFile(join(partial, "owner.json"), JSON.stringify({ schemaVersion: 1, sessionId, pid: process.pid, createdAt: new Date().toISOString() }), { flag: "wx", mode: 0o600 });
    const files: SnapshotFile[] = [];
    for (const path of options.distFiles) files.push(await copyFile(join(options.workspaceRoot, "dist"), join(partial, "dist"), path, "dist"));
    for (const path of options.localSourceFiles) files.push(await copyFile(join(options.workspaceRoot, "local-sources"), join(partial, "local-sources"), path, "local-sources"));
    if (files.length === 0) throw new SnapshotClosureError("snapshot 闭包为空");
    const manifest: SnapshotManifest = {
      schemaVersion: 1,
      sessionId,
      runId: options.runId,
      routeKey: options.routeKey,
      publicationFingerprint: options.publicationFingerprint,
      actionHash: options.actionHash,
      outputManifestHash: options.outputManifestHash,
      collectionBookKeys: [...options.collectionBookKeys],
      files,
    };
    await writeFile(join(partial, "snapshot-manifest.json"), JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
    await rename(partial, snapshotPath);
    return { snapshotPath, manifest };
  } catch (error) {
    await rm(partial, { recursive: true, force: true }).catch(() => {});
    if (error instanceof SnapshotClosureError) throw error;
    throw new SnapshotClosureError("snapshot creation failed", { cause: error });
  }
}
