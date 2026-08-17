import { O_NOFOLLOW, O_RDONLY } from "node:constants";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export type SnapshotFile = {
  readonly root: "dist" | "local-sources";
  readonly path: string;
  readonly size: number;
  /** SHA-256 of the bytes that are served from the finalized snapshot. */
  readonly sha256: string;
  /** SHA-256 of the source bytes read while holding the publication lock. */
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

export type VerifiedSnapshot = {
  readonly snapshotPath: string;
  readonly manifest: SnapshotManifest;
  /** Immutable in-memory bytes keyed as `<root>/<path>`; serving never re-reads workspace files. */
  readonly files: ReadonlyMap<string, Buffer>;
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
  /** In-memory files whose served bytes are projections of a source file read under the lock. */
  readonly virtualFiles?: Readonly<Record<string, { readonly bytes: Uint8Array; readonly sourceSha256: string }>>;
  /** Testable TTL for an owner-marked partial directory. */
  readonly partialTtlMs?: number;
  /** Test clock; production callers use Date.now. */
  readonly now?: () => number;
};

type OwnerMarker = {
  readonly schemaVersion: 1;
  readonly sessionId: string;
  readonly pid: number;
  readonly createdAt: string;
  readonly expiresAt: number;
};

export type SnapshotClosureErrorCode = "snapshot_closure_failed" | "snapshot_enospc" | "snapshot_cleanup_failed";

export class SnapshotClosureError extends Error {
  readonly code: SnapshotClosureErrorCode;
  readonly phase: "validate" | "scavenge" | "copy" | "finalize" | "cleanup";
  readonly details: Readonly<Record<string, string>>;

  constructor(
    message: string,
    options?: {
      readonly cause?: unknown;
      readonly code?: SnapshotClosureErrorCode;
      readonly phase?: SnapshotClosureError["phase"];
      readonly details?: Readonly<Record<string, string>>;
    },
  ) {
    super(message, options);
    this.name = "SnapshotClosureError";
    this.code = options?.code ?? "snapshot_closure_failed";
    this.phase = options?.phase ?? "validate";
    this.details = options?.details ?? {};
  }
}

const DEFAULT_PARTIAL_TTL_MS = 24 * 60 * 60 * 1000;
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/;
const PARTIAL_NAME = /^\.([A-Za-z0-9_-]+)\.partial$/;

function sha256(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function compareCodePoints(left: string, right: string): number {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftPoint = left.codePointAt(leftIndex)!;
    const rightPoint = right.codePointAt(rightIndex)!;
    if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }
  return leftIndex === left.length ? (rightIndex === right.length ? 0 : -1) : 1;
}

function safeRelative(path: string): string {
  if (
    path.length === 0 ||
    path.includes("\\") ||
    path.startsWith("/") ||
    path.includes("\0") ||
    path.split("/").some((part) => part.length === 0 || part === "." || part === "..")
  ) {
    throw new SnapshotClosureError(`snapshot 路径不安全：${path}`);
  }
  return path;
}

function assertSafeSessionId(sessionId: string): void {
  if (!SAFE_SESSION_ID.test(sessionId) || sessionId.startsWith(".")) {
    throw new SnapshotClosureError("sessionId 不安全");
  }
}

async function assertDirectory(root: string, label: string): Promise<void> {
  let info;
  try {
    info = await lstat(root);
  } catch (error) {
    throw new SnapshotClosureError(`snapshot 根目录缺失：${label}`, { cause: error });
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new SnapshotClosureError(`snapshot 根目录不是安全目录：${label}`);
  }
}

async function ensureDirectoryChain(root: string, segments: readonly string[]): Promise<string> {
  await assertDirectory(root, "workspaceRoot");
  let current = resolve(root);
  for (const segment of segments) {
    current = join(current, segment);
    let info = await lstat(current).catch(() => null);
    if (!info) {
      await mkdir(current, { mode: 0o700 });
      info = await lstat(current);
    }
    if (info.isSymbolicLink() || !info.isDirectory()) throw new SnapshotClosureError(`snapshot 目录链不安全：${segments.join("/")}`);
  }
  return current;
}

async function assertNoSymlinkAncestors(root: string, relativePath: string, label: string): Promise<string> {
  await assertDirectory(root, label);
  let current = resolve(root);
  for (const segment of relativePath.split("/")) {
    current = join(current, segment);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      throw new SnapshotClosureError(`snapshot source 缺失：${label}/${relativePath}`, { cause: error });
    }
    if (info.isSymbolicLink()) {
      throw new SnapshotClosureError(`snapshot source 是 symlink：${label}/${relativePath}`);
    }
    if (segment !== relativePath.split("/").at(-1) && !info.isDirectory()) {
      throw new SnapshotClosureError(`snapshot source 祖先不是目录：${label}/${relativePath}`);
    }
  }
  return current;
}

type FileIdentity = {
  readonly dev: number;
  readonly ino: number;
  readonly size: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
};

function sameFileStat(left: FileIdentity, right: FileIdentity): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  );
}

async function copyFile(
  sourceRoot: string,
  targetRoot: string,
  path: string,
  root: SnapshotFile["root"],
  virtualFile?: { readonly bytes: Uint8Array; readonly sourceSha256: string },
): Promise<SnapshotFile> {
  safeRelative(path);
  if (virtualFile) {
    if (!isSha256(virtualFile.sourceSha256)) throw new SnapshotClosureError(`virtual snapshot source hash 不安全：${root}/${path}`);
    const sourceBytes = Buffer.from(virtualFile.bytes);
    return copyBytes(targetRoot, path, root, sourceBytes, virtualFile.sourceSha256);
  }
  const source = await assertNoSymlinkAncestors(sourceRoot, path, root);
  let sourceHandle;
  try {
    sourceHandle = await open(source, O_RDONLY | O_NOFOLLOW);
    const before = await sourceHandle.stat();
    if (!before.isFile()) throw new SnapshotClosureError(`snapshot source 不是普通文件：${root}/${path}`);
    const sourceBytes = await sourceHandle.readFile();
    const after = await sourceHandle.stat();
    if (!sameFileStat(before, after)) {
      throw new SnapshotClosureError(`snapshot source 在复制期间发生变化：${root}/${path}`);
    }
    const pathAfterRead = await lstat(source);
    if (pathAfterRead.isSymbolicLink() || !sameFileStat(before, pathAfterRead)) {
      throw new SnapshotClosureError(`snapshot source 在复制期间发生变化：${root}/${path}`);
    }

    return copyBytes(targetRoot, path, root, sourceBytes, sha256(sourceBytes));
  } catch (error) {
    if (error instanceof SnapshotClosureError) throw error;
    const code = (error as NodeJS.ErrnoException).code === "ENOSPC" ? "snapshot_enospc" : "snapshot_closure_failed";
    throw new SnapshotClosureError(`snapshot copy failed：${root}/${path}`, { cause: error, code, phase: "copy" });
  } finally {
    await sourceHandle?.close().catch(() => {});
  }
}

async function copyBytes(
  targetRoot: string,
  path: string,
  root: SnapshotFile["root"],
  sourceBytes: Buffer,
  sourceSha256: string,
): Promise<SnapshotFile> {
  const target = join(targetRoot, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const targetHandle = await open(target, "wx", 0o600);
  try {
    await targetHandle.writeFile(sourceBytes);
    await targetHandle.sync();
  } finally {
    await targetHandle.close();
  }
  const servedBytes = await readFile(target);
  if (servedBytes.length !== sourceBytes.length || !servedBytes.equals(sourceBytes)) {
    throw new SnapshotClosureError(`snapshot copied bytes 不一致：${root}/${path}`, { phase: "copy" });
  }
  return {
    root,
    path,
    size: servedBytes.byteLength,
    sha256: sha256(servedBytes),
    sourceSha256,
  };
}

function ownerMarkerFor(sessionId: string, now: number, ttlMs: number): OwnerMarker {
  return {
    schemaVersion: 1,
    sessionId,
    pid: process.pid,
    createdAt: new Date(now).toISOString(),
    expiresAt: now + ttlMs,
  };
}

async function readOwnerMarker(path: string): Promise<OwnerMarker | null> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink() || !info.isFile()) return null;
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as { schemaVersion?: unknown }).schemaVersion !== 1 ||
      typeof (parsed as { sessionId?: unknown }).sessionId !== "string" ||
      typeof (parsed as { pid?: unknown }).pid !== "number" ||
      !Number.isSafeInteger((parsed as { pid: number }).pid) ||
      (parsed as { pid: number }).pid <= 0 ||
      typeof (parsed as { createdAt?: unknown }).createdAt !== "string" ||
      typeof (parsed as { expiresAt?: unknown }).expiresAt !== "number" ||
      !Number.isFinite((parsed as { expiresAt: number }).expiresAt) ||
      !Number.isFinite(Date.parse((parsed as { createdAt: string }).createdAt))
    ) return null;
    return parsed as OwnerMarker;
  } catch {
    return null;
  }
}

async function assertContainedDirectChild(parent: string, child: string): Promise<void> {
  const [parentReal, childReal] = await Promise.all([realpath(parent), realpath(child)]);
  const childRelative = relative(parentReal, childReal);
  if (!childRelative || isAbsolute(childRelative) || childRelative.includes("\0") || childRelative.split(sep).length !== 1) {
    throw new SnapshotClosureError("snapshot cleanup 路径不在 direct-child containment 内", {
      phase: "scavenge",
      details: { parent: parentReal, child: childReal },
    });
  }
}

function processIsDead(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

async function removeOwnedPartial(partial: string, sessionId: string, now: number, ttlMs: number): Promise<void> {
  let info;
  try {
    info = await lstat(partial);
  } catch {
    return;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) return;
  await assertContainedDirectChild(dirname(partial), partial);
  const marker = await readOwnerMarker(join(partial, "owner.json"));
  if (
    !marker ||
    marker.sessionId !== sessionId ||
    marker.expiresAt > now ||
    now - Date.parse(marker.createdAt) < ttlMs ||
    !processIsDead(marker.pid)
  ) return;
  await rm(partial, { recursive: true, force: true });
}

async function scavengePartials(parent: string, now: number, ttlMs: number): Promise<void> {
  const entries = await readdir(parent, { withFileTypes: true });
  for (const entry of entries) {
    const match = PARTIAL_NAME.exec(entry.name);
    if (!match) continue;
    const partial = join(parent, entry.name);
    const info = await lstat(partial).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isDirectory()) continue;
    try {
      await assertContainedDirectChild(parent, partial);
    } catch (error) {
      if (error instanceof SnapshotClosureError) continue;
      throw error;
    }
    const marker = await readOwnerMarker(join(partial, "owner.json"));
    if (!marker || marker.sessionId !== match[1]) continue;
    if (marker.expiresAt > now || now - Date.parse(marker.createdAt) < ttlMs || !processIsDead(marker.pid)) continue;
    try {
      await rm(partial, { recursive: true, force: true });
    } catch (error) {
      throw new SnapshotClosureError(`snapshot partial scavenging failed：${entry.name}`, {
        cause: error,
        code: "snapshot_cleanup_failed",
        phase: "scavenge",
        details: { path: partial, sessionId: marker.sessionId },
      });
    }
  }
}

async function removeOwnPartial(partial: string, sessionId: string): Promise<void> {
  const expectedName = `.${sessionId}.partial`;
  if ((partial.split(sep).at(-1) ?? "") !== expectedName) {
    throw new SnapshotClosureError("snapshot partial owner path 不匹配", { phase: "cleanup" });
  }
  const info = await lstat(partial).catch(() => null);
  if (!info) return;
  if (info.isSymbolicLink() || !info.isDirectory()) throw new SnapshotClosureError("snapshot partial cleanup target 不安全", { phase: "cleanup" });
  await assertContainedDirectChild(dirname(partial), partial);
  await rm(partial, { recursive: true, force: true });
}

async function fsyncPath(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function writeDurableFile(path: string, bytes: string): Promise<void> {
  const temporaryPath = `${path}.${randomUUID().replaceAll("-", "")}.tmp`;
  const handle = await open(temporaryPath, "wx", 0o600);
  try {
    await handle.writeFile(bytes, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(temporaryPath, path);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

function validateDeclarations(options: SnapshotClosureOptions): void {
  if (!isAbsolute(options.workspaceRoot)) throw new SnapshotClosureError("workspaceRoot 必须是绝对路径");
  const seen = new Set<string>();
  for (const [root, paths] of [["dist", options.distFiles], ["local-sources", options.localSourceFiles]] as const) {
    for (const path of paths) {
      safeRelative(path);
      const key = `${root}\0${path}`;
      if (seen.has(key)) throw new SnapshotClosureError(`snapshot 路径重复：${root}/${path}`);
      seen.add(key);
    }
  }
  for (const [key, value] of Object.entries(options.virtualFiles ?? {})) {
    const separator = key.indexOf("/");
    const root = key.slice(0, separator);
    const path = key.slice(separator + 1);
    if ((root !== "dist" && root !== "local-sources") || separator <= 0) {
      throw new SnapshotClosureError(`virtual snapshot 路径不安全：${key}`);
    }
    safeRelative(path);
    if (!isSha256(value.sourceSha256)) throw new SnapshotClosureError(`virtual snapshot source hash 不安全：${key}`);
    if (!seen.has(`${root}\0${path}`)) throw new SnapshotClosureError(`virtual snapshot 未声明：${key}`);
  }
  if (seen.size === 0) throw new SnapshotClosureError("snapshot 闭包为空");
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value);
}

function parseSnapshotManifest(value: unknown, snapshotId: string): SnapshotManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SnapshotClosureError("snapshot manifest 不是对象");
  }
  const manifest = value as Record<string, unknown>;
  const expectedKeys = new Set([
    "schemaVersion",
    "sessionId",
    "runId",
    "routeKey",
    "publicationFingerprint",
    "actionHash",
    "outputManifestHash",
    "collectionBookKeys",
    "files",
  ]);
  if (Object.keys(manifest).some((key) => !expectedKeys.has(key)) || expectedKeys.size !== Object.keys(manifest).length) {
    throw new SnapshotClosureError("snapshot manifest 字段不符合合同");
  }
  if (manifest.schemaVersion !== 1 || manifest.sessionId !== snapshotId || typeof manifest.runId !== "string" || typeof manifest.routeKey !== "string" || typeof manifest.publicationFingerprint !== "string" || !isSha256(manifest.actionHash) || !isSha256(manifest.outputManifestHash) || !Array.isArray(manifest.collectionBookKeys) || manifest.collectionBookKeys.some((key) => typeof key !== "string") || !Array.isArray(manifest.files)) {
    throw new SnapshotClosureError("snapshot manifest 绑定字段不符合合同");
  }
  assertSafeSessionId(snapshotId);
  const files: SnapshotFile[] = [];
  let previousKey = "";
  for (const item of manifest.files) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) throw new SnapshotClosureError("snapshot manifest file 条目不符合合同");
    const record = item as Record<string, unknown>;
    if (Object.keys(record).length !== 5 || typeof record.root !== "string" || (record.root !== "dist" && record.root !== "local-sources") || typeof record.path !== "string" || typeof record.size !== "number" || !Number.isSafeInteger(record.size) || record.size < 0 || !isSha256(record.sha256) || !isSha256(record.sourceSha256)) {
      throw new SnapshotClosureError("snapshot manifest file 条目不符合合同");
    }
    const path = safeRelative(record.path);
    const key = `${record.root}/${path}`;
    if (previousKey !== "" && compareCodePoints(previousKey, key) >= 0) throw new SnapshotClosureError("snapshot manifest files 必须排序且唯一");
    previousKey = key;
    files.push({ root: record.root, path, size: record.size, sha256: record.sha256, sourceSha256: record.sourceSha256 });
  }
  if (files.length === 0) throw new SnapshotClosureError("snapshot manifest 闭包为空");
  return {
    schemaVersion: 1,
    sessionId: snapshotId,
    runId: manifest.runId,
    routeKey: manifest.routeKey,
    publicationFingerprint: manifest.publicationFingerprint,
    actionHash: manifest.actionHash,
    outputManifestHash: manifest.outputManifestHash,
    collectionBookKeys: [...manifest.collectionBookKeys],
    files,
  };
}

export async function loadVerifiedSnapshot(snapshotPath: string): Promise<VerifiedSnapshot> {
  if (!isAbsolute(snapshotPath)) throw new SnapshotClosureError("snapshotPath 必须是绝对路径");
  const normalizedPath = resolve(snapshotPath);
  const rootInfo = await lstat(normalizedPath).catch(() => null);
  if (!rootInfo || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new SnapshotClosureError("snapshot 根目录不安全");
  const snapshotId = normalizedPath.split("/").at(-1) ?? "";
  assertSafeSessionId(snapshotId);
  const manifestPath = await assertNoSymlinkAncestors(normalizedPath, "snapshot-manifest.json", "snapshot");
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new SnapshotClosureError("snapshot manifest 缺失或不是合法 JSON", { cause: error });
  }
  const manifest = parseSnapshotManifest(parsed, snapshotId);
  const bytes = new Map<string, Buffer>();
  for (const file of manifest.files) {
    const relative = `${file.root}/${file.path}`;
    const absolute = await assertNoSymlinkAncestors(normalizedPath, relative, "snapshot");
    const actual = await readFile(absolute);
    const info = await lstat(absolute);
    if (!info.isFile() || actual.byteLength !== file.size || sha256(actual) !== file.sha256) {
      throw new SnapshotClosureError(`snapshot file hash 不匹配：${relative}`);
    }
    bytes.set(relative, Buffer.from(actual));
  }
  return { snapshotPath: normalizedPath, manifest, files: bytes };
}

export async function createSnapshotClosure(
  options: SnapshotClosureOptions,
): Promise<{ readonly snapshotPath: string; readonly manifest: SnapshotManifest }> {
  validateDeclarations(options);
  const sessionId = options.sessionId ?? randomUUID().replaceAll("-", "");
  assertSafeSessionId(sessionId);
  const now = options.now ?? Date.now;
  const ttlMs = options.partialTtlMs ?? DEFAULT_PARTIAL_TTL_MS;
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new SnapshotClosureError("partialTtlMs 不安全");
  const workspaceRoot = resolve(options.workspaceRoot);
  const parent = await ensureDirectoryChain(workspaceRoot, [".work", "serve-snapshots"]);

  const partial = join(parent, `.${sessionId}.partial`);
  const snapshotPath = join(parent, sessionId);
  const existingFinal = await lstat(snapshotPath).catch(() => null);
  if (existingFinal) throw new SnapshotClosureError(`snapshot session 已存在：${sessionId}`);
  try {
    await scavengePartials(parent, now(), ttlMs);
  } catch (error) {
    if (error instanceof SnapshotClosureError) throw error;
    throw new SnapshotClosureError("snapshot partial scavenging failed", {
      cause: error,
      code: "snapshot_cleanup_failed",
      phase: "scavenge",
      details: { parent },
    });
  }
  await removeOwnedPartial(partial, sessionId, now(), ttlMs).catch((error: unknown) => {
    if (error instanceof SnapshotClosureError && error.phase === "scavenge") throw error;
    throw new SnapshotClosureError(`snapshot partial cleanup failed：${sessionId}`, {
      cause: error,
      code: "snapshot_cleanup_failed",
      phase: "cleanup",
      details: { path: partial, sessionId },
    });
  });
  if (await lstat(partial).catch(() => null)) {
    throw new SnapshotClosureError(`snapshot partial 已存在且不可安全清理：${sessionId}`);
  }
  await mkdir(partial, { recursive: false, mode: 0o700 });

  try {
    const owner = ownerMarkerFor(sessionId, now(), ttlMs);
    await writeDurableFile(join(partial, "owner.json"), JSON.stringify(owner));
    const files: SnapshotFile[] = [];
    for (const path of [...options.distFiles].sort(compareCodePoints)) {
      files.push(await copyFile(join(workspaceRoot, "dist"), join(partial, "dist"), path, "dist", options.virtualFiles?.[`dist/${path}`]));
    }
    for (const path of [...options.localSourceFiles].sort(compareCodePoints)) {
      files.push(await copyFile(join(workspaceRoot, "local-sources"), join(partial, "local-sources"), path, "local-sources", options.virtualFiles?.[`local-sources/${path}`]));
    }
    files.sort((left, right) => compareCodePoints(`${left.root}/${left.path}`, `${right.root}/${right.path}`));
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
    await writeDurableFile(join(partial, "snapshot-manifest.json"), `${JSON.stringify(manifest)}\n`);
    await fsyncPath(partial);
    await rm(join(partial, "owner.json"), { force: false });
    await fsyncPath(partial);
    await rename(partial, snapshotPath);
    await fsyncPath(parent);
    return { snapshotPath, manifest };
  } catch (error) {
    let cleanupError: unknown;
    try {
      await removeOwnPartial(partial, sessionId);
    } catch (cleanupFailure) {
      cleanupError = cleanupFailure;
    }
    if (cleanupError) {
      throw new SnapshotClosureError("snapshot cleanup failed; refusing to report a usable snapshot", {
        cause: error,
        code: "snapshot_cleanup_failed",
        phase: "cleanup",
        details: { sessionId, cleanupError: cleanupError instanceof Error ? cleanupError.message : String(cleanupError) },
      });
    }
    if (error instanceof SnapshotClosureError) throw error;
    const code = (error as NodeJS.ErrnoException).code === "ENOSPC" ? "snapshot_enospc" : "snapshot_closure_failed";
    throw new SnapshotClosureError(code === "snapshot_enospc" ? "snapshot creation failed: ENOSPC" : "snapshot creation failed", {
      cause: error,
      code,
      phase: "finalize",
      details: { sessionId },
    });
  }
}

/** Remove only a finalized snapshot whose manifest proves ownership of its session id. */
export async function removeOwnedSnapshot(snapshotPath: string, workspaceRoot: string): Promise<void> {
  if (!isAbsolute(snapshotPath) || !isAbsolute(workspaceRoot)) throw new SnapshotClosureError("snapshot cleanup path 必须是绝对路径", { phase: "cleanup" });
  const parent = resolve(workspaceRoot, ".work", "serve-snapshots");
  const normalizedSnapshot = resolve(snapshotPath);
  const sessionId = normalizedSnapshot.split(sep).at(-1) ?? "";
  assertSafeSessionId(sessionId);
  const info = await lstat(normalizedSnapshot).catch(() => null);
  if (!info) return;
  if (info.isSymbolicLink() || !info.isDirectory()) throw new SnapshotClosureError("final snapshot cleanup target 不安全", { phase: "cleanup" });
  await assertContainedDirectChild(parent, normalizedSnapshot);
  const manifestPath = await assertNoSymlinkAncestors(normalizedSnapshot, "snapshot-manifest.json", "snapshot cleanup");
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new SnapshotClosureError("final snapshot manifest 无法用于 ownership 校验", { cause: error, phase: "cleanup" });
  }
  const manifest = parseSnapshotManifest(parsed, sessionId);
  if (manifest.sessionId !== sessionId) throw new SnapshotClosureError("final snapshot ownership 不匹配", { phase: "cleanup" });
  await rm(normalizedSnapshot, { recursive: true, force: true });
  await fsyncPath(parent).catch((error) => {
    throw new SnapshotClosureError("final snapshot parent fsync failed", { cause: error, code: "snapshot_cleanup_failed", phase: "cleanup" });
  });
}
