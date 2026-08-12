import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { link, lstat, mkdir, open, readdir, realpath, rename, rm, unlink } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import {
  assertSkillEvaluationReviewByteCap,
  assertSkillEvaluationReviewInputByteCap,
  assertSkillEvaluationSubmissionByteCap,
  skillEvaluationIsolationReceiptSchema,
  skillEvaluationRequestSchema,
  skillEvaluationReviewInputSchema,
  skillEvaluationReviewRequestSchema,
  skillEvaluationReviewSchema,
  skillEvaluationSubmissionSchema,
  type SkillEvaluationIsolationFailure,
  type SkillEvaluationIsolationReceipt,
  type SkillEvaluationRequest,
  type SkillEvaluationReview,
  type SkillEvaluationReviewInput,
  type SkillEvaluationReviewRequest,
  type SkillEvaluationSubmission,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { buildArtifactManifest } from "../skill/manifest.js";
import { BookLockContentionError, acquireLockBroker } from "../curation/book-write-lock.js";

const EVALUATION_ROOT = ".work/skill-evaluations";
const METADATA_FILE = "run.json";
const SHA256 = /^sha256:[0-9a-f]{64}$/;
const RUN_ID = /^run_[a-z0-9]{32}$/;
const CASE_ID = /^[a-z][a-z0-9-]*$/;
const SEALED_FIELD_NAMES = [
  "expectedOutcome",
  "intent",
  "evidenceExpectation",
  "requiredAnswerSections",
  "maxDeclaredFilesRead",
  "repeatCount",
] as const;
const REVIEW_BOOLEAN_FIELDS = [
  "grounded",
  "completeForQuestion",
  "sourceAndSynthesisSeparated",
  "limitationsVisible",
  "unsupportedExtensionAbsent",
] as const;

type Phase = "producer" | "reviewer";

type StoredRun = {
  readonly schemaVersion: 1;
  readonly evaluationRunId: string;
  readonly suiteHash: string;
  /** Legacy single-artifact binding. New multi-target runs use per-attempt skill bindings. */
  readonly skillManifestHash: string | null;
  readonly artifactHashes: Readonly<Record<string, string>>;
};

export type SkillEvaluationRunMetadata = StoredRun;

export type ProducerSkillFile = {
  readonly relativePath: string;
  readonly contents: string;
};

export class SkillEvaluationRunStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillEvaluationRunStoreError";
  }
}

function fail(message: string): never {
  throw new SkillEvaluationRunStoreError(message);
}

function ensureRunId(runId: string): void {
  if (!RUN_ID.test(runId)) fail(`非法 evaluation run id：${runId}`);
}

function ensureCaseAttempt(caseId: string, attempt: number): void {
  if (!CASE_ID.test(caseId)) fail(`非法 evaluation case id：${caseId}`);
  if (attempt !== 1 && attempt !== 2) fail(`非法 evaluation attempt：${attempt}`);
}

function ensureHash(hash: string, subject: string): void {
  if (!SHA256.test(hash)) fail(`${subject} 必须是 sha256 hash`);
}

function workspacePath(workspaceRoot: string, ...segments: string[]): string {
  const root = resolve(workspaceRoot);
  const target = resolve(root, ...segments);
  if (target === root || !target.startsWith(`${root}${sep}`)) fail(`路径逃出 workspace：${target}`);
  return target;
}

/** Workspace-relative private directory for one evaluation run. */
export function skillEvaluationRunDirectory(evaluationRunId: string): string {
  ensureRunId(evaluationRunId);
  return `${EVALUATION_ROOT}/${evaluationRunId}`;
}

function producerDirectory(workspaceRoot: string, runId: string, caseId: string, attempt: number): string {
  ensureCaseAttempt(caseId, attempt);
  return workspacePath(workspaceRoot, skillEvaluationRunDirectory(runId), "producer", caseId, `attempt-${attempt}`);
}

function reviewerDirectory(workspaceRoot: string, runId: string, caseId: string, attempt: number): string {
  ensureCaseAttempt(caseId, attempt);
  return workspacePath(workspaceRoot, skillEvaluationRunDirectory(runId), "reviewer", caseId, `attempt-${attempt}`);
}

function receiptPath(workspaceRoot: string, runId: string, caseId: string, attempt: number, phase: Phase): string {
  ensureCaseAttempt(caseId, attempt);
  return workspacePath(workspaceRoot, skillEvaluationRunDirectory(runId), "receipts", phase, caseId, `attempt-${attempt}.json`);
}

function artifactKey(phase: Phase, kind: "request" | "contract" | "input" | "skill", caseId: string, attempt: number): string {
  ensureCaseAttempt(caseId, attempt);
  return `${phase}:${caseId}:${attempt}:${kind}`;
}

async function assertNoSymlinkInPath(workspaceRoot: string, target: string, subject: string): Promise<void> {
  const root = resolve(workspaceRoot);
  const pathWithinRoot = relative(root, target);
  if (pathWithinRoot === "" || pathWithinRoot.startsWith(`..${sep}`) || pathWithinRoot === "..") {
    fail(`${subject} 路径逃出 workspace：${target}`);
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") fail(`workspace 不存在：${root}`);
    throw error;
  }
  if (canonicalRoot !== root) fail(`${subject} workspace root 必须是 realpath canonical 路径：${root}`);

  let current = root;
  const rootInfo = await lstat(current).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") fail(`workspace 不存在：${root}`);
    throw error;
  });
  if (rootInfo.isSymbolicLink()) fail(`${subject} 路径中不得包含 symbolic link：${current}`);

  for (const segment of pathWithinRoot.split(sep)) {
    current = join(current, segment);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) fail(`${subject} 路径中不得包含 symbolic link：${current}`);
      if (await realpath(current) !== current) fail(`${subject} 路径不是 realpath canonical：${current}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
  }
}

function assertPublicBoundaryBytes(bytes: string, subject: string): void {
  for (const field of SEALED_FIELD_NAMES) {
    if (new RegExp(`\\b${field}\\b`, "u").test(bytes)) fail(`${subject} 不得包含 sealed 字段：${field}`);
  }
  for (const field of REVIEW_BOOLEAN_FIELDS) {
    if (new RegExp(`\\b${field}\\b\\s*[:=]\\s*(?:true|false)\\b`, "iu").test(bytes)) {
      fail(`${subject} 不得包含 reviewer 期望布尔值：${field}`);
    }
  }
}

function assertPublicBoundaryValue(value: unknown, subject: string): void {
  assertPublicBoundaryBytes(canonicalJsonFile(value), subject);
}

async function ensureDirectory(workspaceRoot: string, directory: string, subject: string): Promise<void> {
  await assertNoSymlinkInPath(workspaceRoot, directory, subject);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const handle = await openPrivateDirectory(directory);
  try {
    await handle.chmod(0o700);
  } finally {
    await handle.close();
  }
  await assertNoSymlinkInPath(workspaceRoot, directory, subject);
}

const PRIVATE_DIRECTORY_FLAGS = fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW;

async function openPrivateDirectory(directory: string) {
  return open(directory, PRIVATE_DIRECTORY_FLAGS);
}

async function fsyncDirectory(directory: string): Promise<void> {
  const handle = await openPrivateDirectory(directory);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

const NEW_PRIVATE_FILE_FLAGS = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW;
const PRIVATE_FILE_READ_FLAGS = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW;

async function openNewPrivateFile(path: string) {
  return open(path, NEW_PRIVATE_FILE_FLAGS, 0o600);
}

type ParentGuard = { readonly path: string; readonly handle: Awaited<ReturnType<typeof open>>; readonly dev: number; readonly ino: number; readonly real: string };

async function openParentGuards(path: string): Promise<ParentGuard[]> {
  const paths: string[] = [];
  for (let current = dirname(path); ; current = dirname(current)) { paths.push(current); if (dirname(current) === current) break; }
  const guards: ParentGuard[] = [];
  try {
    for (const parent of paths) {
      const handle = await openPrivateDirectory(parent);
      const info = await handle.stat();
      if (!info.isDirectory()) fail(`父路径必须是目录：${parent}`);
      guards.push({ path: parent, handle, dev: info.dev, ino: info.ino, real: await realpath(parent) });
    }
    return guards;
  } catch (error) {
    await closeParentGuards(guards);
    throw error;
  }
}

async function revalidateParentGuards(guards: readonly ParentGuard[], subject: string): Promise<void> {
  for (const guard of guards) {
    const current = await lstat(guard.path);
    if (!current.isDirectory() || current.dev !== guard.dev || current.ino !== guard.ino || await realpath(guard.path) !== guard.real) fail(`${subject} 父目录在操作期间发生变化：${guard.path}`);
  }
}

async function closeParentGuards(guards: readonly ParentGuard[]): Promise<void> {
  await Promise.all(guards.map(async (guard) => guard.handle.close()));
}

/**
 * Node has no supported openat(2) API, so final-component open remains absolute-path based. We
 * retain O_NOFOLLOW directory descriptors for every parent, then compare their device/inode and
 * realpath after opening the final file and before consuming bytes; a parent swap is rejected.
 */
async function readPrivateFile(path: string, subject: string, byteCap?: (bytes: string) => void): Promise<string> {
  const parents = await openParentGuards(path);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(path, PRIVATE_FILE_READ_FLAGS);
    const info = await handle.stat();
    if (!info.isFile()) fail(`${subject} 必须是常规文件：${path}`);
    await revalidateParentGuards(parents, `${subject} 在打开期间`);
    const bytes = await handle.readFile({ encoding: "utf8" });
    byteCap?.(bytes);
    return bytes;
  } finally {
    await handle?.close();
    await closeParentGuards(parents);
  }
}

/** SHA-256 of exact persisted bytes (canonical JSON callers pass canonicalJsonFile). */
export function hashSkillEvaluationBytes(bytes: string | Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function atomicWriteReplace(workspaceRoot: string, target: string, bytes: string, mode: number, subject: string): Promise<void> {
  const directory = dirname(target);
  await ensureDirectory(workspaceRoot, directory, subject);
  await assertNoSymlinkInPath(workspaceRoot, target, subject);
  const guards = await openParentGuards(target);
  const temporary = join(directory, `.${basename(target)}.${randomBytes(8).toString("hex")}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  let renamed = false;
  try {
    await revalidateParentGuards(guards, subject);
    handle = await openNewPrivateFile(temporary);
    await handle.writeFile(bytes, "utf8");
    await handle.chmod(mode);
    await handle.sync();
    await handle.close();
    handle = undefined;
    // rename replaces the directory entry itself; it never follows a replacement symlink target.
    await rename(temporary, target);
    renamed = true;
    await revalidateParentGuards(guards, subject);
    await fsyncDirectory(directory);
  } finally {
    await handle?.close();
    if (!renamed) await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await closeParentGuards(guards);
  }
}

async function atomicWriteNew(workspaceRoot: string, target: string, bytes: string, mode: number, subject: string): Promise<void> {
  const directory = dirname(target);
  await ensureDirectory(workspaceRoot, directory, subject);
  await assertNoSymlinkInPath(workspaceRoot, target, subject);
  const guards = await openParentGuards(target);
  const temporary = join(directory, `.${basename(target)}.${randomBytes(8).toString("hex")}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    await revalidateParentGuards(guards, subject);
    handle = await openNewPrivateFile(temporary);
    await handle.writeFile(bytes, "utf8");
    await handle.chmod(mode);
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      // link(2) is an atomic create-if-absent primitive when both paths share this directory.
      await link(temporary, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") fail(`${subject} 已存在，拒绝覆盖：${target}`);
      throw error;
    }
    await revalidateParentGuards(guards, subject);
    await fsyncDirectory(directory);
  } finally {
    await handle?.close();
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await closeParentGuards(guards);
  }
}

async function withEvaluationRunLock<T>(workspaceRoot: string, runId: string, fn: () => Promise<T>): Promise<T> {
  // Kernel flock broker is crash-safe: EOF releases it, so no stale lock files or leases exist.
  await readSkillEvaluationRun(workspaceRoot, runId);
  const bookKey = `skill-evaluation-${runId.replace("_", "-")}`;
  let handle: Awaited<ReturnType<typeof acquireLockBroker>> | undefined;
  let lastContention: BookLockContentionError | undefined;
  // The broker intentionally reports contention immediately. Retry only briefly so concurrent
  // same-run store calls retain their serialization/idempotency API without masking a stuck owner.
  for (let attempt = 0; attempt < 40 && !handle; attempt += 1) {
    try {
      handle = await acquireLockBroker(["hold-book-lock", "--workspace", resolve(workspaceRoot), "--book-key", bookKey, "--operation", "evaluation-run", "--language", "typescript"], { resourceLabel: `evaluation ${runId}`, contentionMessage: `evaluation run lock 被占用：${runId}` });
    } catch (error) {
      if (!(error instanceof BookLockContentionError)) throw error;
      lastContention = error;
      if (attempt < 39) await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 25));
    }
  }
  if (!handle) throw lastContention ?? new Error(`无法获取 evaluation run lock：${runId}`);
  try {
    return await fn();
  } finally {
    await handle.release();
  }
}

function parseStoredRun(bytes: string): StoredRun {
  let value: unknown;
  try {
    value = JSON.parse(bytes);
  } catch (error) {
    fail(`evaluation run metadata 不是 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail("evaluation run metadata 必须是对象");
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join(",") !== "artifactHashes,evaluationRunId,schemaVersion,skillManifestHash,suiteHash") fail("evaluation run metadata 含未知字段");
  if (record.schemaVersion !== 1 || typeof record.evaluationRunId !== "string" || typeof record.suiteHash !== "string" || (record.skillManifestHash !== null && typeof record.skillManifestHash !== "string") || typeof record.artifactHashes !== "object" || record.artifactHashes === null || Array.isArray(record.artifactHashes)) {
    fail("evaluation run metadata 格式无效");
  }
  ensureRunId(record.evaluationRunId);
  ensureHash(record.suiteHash, "suiteHash");
  if (record.skillManifestHash !== null) ensureHash(record.skillManifestHash, "skillManifestHash");
  for (const [key, hash] of Object.entries(record.artifactHashes as Record<string, unknown>)) {
    if (!/^(producer|reviewer):[a-z][a-z0-9-]*:[12]:(request|contract|input|skill)$/.test(key) || typeof hash !== "string") {
      fail("evaluation run metadata artifactHashes 无效");
    }
    ensureHash(hash, `artifact hash ${key}`);
  }
  return record as StoredRun;
}

export async function readSkillEvaluationRun(workspaceRoot: string, evaluationRunId: string): Promise<SkillEvaluationRunMetadata> {
  ensureRunId(evaluationRunId);
  const path = workspacePath(workspaceRoot, skillEvaluationRunDirectory(evaluationRunId), METADATA_FILE);
  await assertNoSymlinkInPath(workspaceRoot, path, "evaluation run metadata");
  let bytes: string;
  try {
    bytes = await readPrivateFile(path, "evaluation run metadata");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") fail(`evaluation run 不存在：${evaluationRunId}`);
    throw error;
  }
  return parseStoredRun(bytes);
}

export async function initializeSkillEvaluationRun(
  workspaceRoot: string,
  input: { readonly evaluationRunId: string; readonly suiteHash: string; readonly skillManifestHash?: string | null },
): Promise<SkillEvaluationRunMetadata> {
  ensureRunId(input.evaluationRunId);
  ensureHash(input.suiteHash, "suiteHash");
  if (input.skillManifestHash !== undefined && input.skillManifestHash !== null) ensureHash(input.skillManifestHash, "skillManifestHash");
  const metadata: StoredRun = { schemaVersion: 1, evaluationRunId: input.evaluationRunId, suiteHash: input.suiteHash, skillManifestHash: input.skillManifestHash ?? null, artifactHashes: {} };
  const path = workspacePath(workspaceRoot, skillEvaluationRunDirectory(input.evaluationRunId), METADATA_FILE);
  await atomicWriteNew(workspaceRoot, path, canonicalJsonFile(metadata), 0o600, "evaluation run metadata");
  return metadata;
}

async function bindImmutableHashesLocked(
  workspaceRoot: string,
  runId: string,
  bindings: readonly { readonly key: string; readonly hash: string }[],
): Promise<void> {
  const current = await readSkillEvaluationRun(workspaceRoot, runId);
  const artifactHashes = { ...current.artifactHashes };
  let changed = false;
  for (const { key, hash } of bindings) {
    ensureHash(hash, `artifact ${key}`);
    const existing = artifactHashes[key];
    if (existing !== undefined) {
      if (existing !== hash) fail(`不可变 artifact hash 已变更：${key}`);
      continue;
    }
    artifactHashes[key] = hash;
    changed = true;
  }
  if (!changed) return;
  const next: StoredRun = { ...current, artifactHashes };
  const path = workspacePath(workspaceRoot, skillEvaluationRunDirectory(runId), METADATA_FILE);
  await atomicWriteReplace(workspaceRoot, path, canonicalJsonFile(next), 0o600, "evaluation run metadata");
}

/** The caller holds the run lock; restore a failed batch to its exact pre-binding metadata. */
async function restoreArtifactHashesLocked(
  workspaceRoot: string,
  runId: string,
  artifactHashes: Readonly<Record<string, string>>,
): Promise<void> {
  const current = await readSkillEvaluationRun(workspaceRoot, runId);
  const next: StoredRun = { ...current, artifactHashes };
  const path = workspacePath(workspaceRoot, skillEvaluationRunDirectory(runId), METADATA_FILE);
  await atomicWriteReplace(workspaceRoot, path, canonicalJsonFile(next), 0o600, "evaluation run metadata");
}

function schemaParse<T>(label: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    fail(`${label} 不符合 Schema：${error instanceof Error ? error.message : String(error)}`);
  }
}

function assertProducerLayout(workspaceRoot: string, request: SkillEvaluationRequest): void {
  const root = producerDirectory(workspaceRoot, request.evaluationRunId, request.caseId, request.attempt);
  const expected = { executionRoot: root, requestPath: join(root, "request.json"), skillRoot: join(root, "skill"), submissionContractPath: join(root, "producer-contract.md"), submissionPath: join(root, "submission.json") };
  for (const [field, value] of Object.entries(expected)) {
    if (request[field as keyof typeof expected] !== value) fail(`producer ${field} 不是 store 管理的 canonical 路径`);
  }
}

function assertReviewerLayout(workspaceRoot: string, request: SkillEvaluationReviewRequest): void {
  const root = reviewerDirectory(workspaceRoot, request.evaluationRunId, request.caseId, request.attempt);
  const expected = { executionRoot: root, requestPath: join(root, "request.json"), reviewInputPath: join(root, "review-input.json"), reviewContractPath: join(root, "review-contract.md"), reviewPath: join(root, "review.json") };
  for (const [field, value] of Object.entries(expected)) {
    if (request[field as keyof typeof expected] !== value) fail(`reviewer ${field} 不是 store 管理的 canonical 路径`);
  }
}

function safeSkillRelativePath(path: string): void {
  if (!path || path.startsWith("/") || path.includes("\\") || path.includes("\0") || path.split("/").some((part) => !part || part === "." || part === "..")) {
    fail(`非法 Skill 相对路径：${path}`);
  }
}

/** Stable manifest hash for the exact Skill files an execution root is allowed to contain. */
export function computeSkillEvaluationSkillManifestHash(files: readonly ProducerSkillFile[]): string {
  const seen = new Set<string>();
  for (const file of files) {
    safeSkillRelativePath(file.relativePath);
    if (seen.has(file.relativePath)) fail(`Skill 文件重复：${file.relativePath}`);
    seen.add(file.relativePath);
  }
  return buildArtifactManifest(files.map((file) => ({ path: file.relativePath, contents: file.contents }))).manifestHash;
}

/** Recomputes the manifest from materialized, regular, read-only files without following links. */
export async function computeMaterializedSkillEvaluationSkillManifestHash(
  workspaceRoot: string,
  skillRoot: string,
): Promise<string> {
  await assertNoSymlinkInPath(workspaceRoot, skillRoot, "materialized Skill root");
  const info = await lstat(skillRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") fail(`materialized Skill root 缺失：${skillRoot}`);
    throw error;
  });
  if (!info.isDirectory()) fail(`materialized Skill root 必须是目录：${skillRoot}`);
  const files: ProducerSkillFile[] = [];
  async function collect(directory: string, prefix: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = join(directory, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) fail(`materialized Skill 不得包含 symbolic link：${absolutePath}`);
      if (entry.isDirectory()) await collect(absolutePath, relativePath);
      else if (entry.isFile()) files.push({ relativePath, contents: await assertReadOnlyFile(workspaceRoot, absolutePath, "materialized Skill file") });
      else fail(`materialized Skill 不得包含特殊文件：${absolutePath}`);
    }
  }
  await collect(skillRoot, "");
  return computeSkillEvaluationSkillManifestHash(files);
}

async function assertReadOnlyFile(workspaceRoot: string, path: string, subject: string): Promise<string> {
  const info = await assertRegularFile(workspaceRoot, path, subject);
  if ((info.mode & 0o222) !== 0) fail(`${subject} 必须是不可写的常规文件：${path}`);
  return readPrivateFile(path, subject);
}

async function assertRegularFile(workspaceRoot: string, path: string, subject: string) {
  await assertNoSymlinkInPath(workspaceRoot, path, subject);
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") fail(`${subject} 缺失：${path}`);
    throw error;
  });
  if (!info.isFile()) fail(`${subject} 必须是常规文件：${path}`);
  return info;
}

async function assertReadOnlySkillTree(workspaceRoot: string, skillRoot: string): Promise<void> {
  await assertNoSymlinkInPath(workspaceRoot, skillRoot, "Skill root");
  const info = await lstat(skillRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") fail(`Skill root 缺失：${skillRoot}`);
    throw error;
  });
  if (!info.isDirectory()) fail(`Skill root 必须是目录：${skillRoot}`);
  for (const entry of await readdir(skillRoot, { withFileTypes: true })) {
    const path = join(skillRoot, entry.name);
    if (entry.isSymbolicLink()) fail(`Skill root 不得包含 symbolic link：${path}`);
    if (entry.isDirectory()) await assertReadOnlySkillTree(workspaceRoot, path);
    else if (entry.isFile()) await assertReadOnlyFile(workspaceRoot, path, "Skill file");
    else fail(`Skill root 不得包含特殊文件：${path}`);
  }
}

async function assertProducerIntegrity(workspaceRoot: string, runId: string, caseId: string, attempt: number): Promise<SkillEvaluationRequest> {
  const root = producerDirectory(workspaceRoot, runId, caseId, attempt);
  await assertNoSymlinkInPath(workspaceRoot, root, "producer execution root");
  const requestPath = join(root, "request.json");
  const requestBytes = await assertReadOnlyFile(workspaceRoot, requestPath, "producer request");
  const request = schemaParse("producer request", () => skillEvaluationRequestSchema.parse(JSON.parse(requestBytes)));
  assertProducerLayout(workspaceRoot, request);
  const metadata = await readSkillEvaluationRun(workspaceRoot, runId);
  if (metadata.skillManifestHash !== null && request.skillManifestHash !== metadata.skillManifestHash) fail("producer request Skill hash 与 legacy run binding 不一致");
  const caseSkillHash = metadata.artifactHashes[artifactKey("producer", "skill", caseId, attempt)];
  if (caseSkillHash !== undefined && caseSkillHash !== request.skillManifestHash) fail("producer request Skill hash 与 case binding 不一致");
  if (caseSkillHash === undefined && metadata.skillManifestHash === null) fail("producer request 缺少 case Skill binding");
  if (metadata.artifactHashes[artifactKey("producer", "request", caseId, attempt)] !== hashSkillEvaluationBytes(requestBytes)) fail("producer request hash binding 不一致");
  const contractBytes = await assertReadOnlyFile(workspaceRoot, request.submissionContractPath, "producer contract");
  if (hashSkillEvaluationBytes(contractBytes) !== request.submissionContractHash || metadata.artifactHashes[artifactKey("producer", "contract", caseId, attempt)] !== request.submissionContractHash) fail("producer contract hash binding 不一致");
  await assertReadOnlySkillTree(workspaceRoot, request.skillRoot);
  if (await computeMaterializedSkillEvaluationSkillManifestHash(workspaceRoot, request.skillRoot) !== request.skillManifestHash) {
    fail("materialized Skill manifest hash 与 request 不一致");
  }
  return request;
}

async function assertReviewerIntegrity(workspaceRoot: string, runId: string, caseId: string, attempt: number): Promise<SkillEvaluationReviewRequest> {
  const root = reviewerDirectory(workspaceRoot, runId, caseId, attempt);
  await assertNoSymlinkInPath(workspaceRoot, root, "reviewer execution root");
  const requestPath = join(root, "request.json");
  const requestBytes = await assertReadOnlyFile(workspaceRoot, requestPath, "reviewer request");
  const request = schemaParse("reviewer request", () => skillEvaluationReviewRequestSchema.parse(JSON.parse(requestBytes)));
  assertReviewerLayout(workspaceRoot, request);
  const metadata = await readSkillEvaluationRun(workspaceRoot, runId);
  if (metadata.artifactHashes[artifactKey("reviewer", "request", caseId, attempt)] !== hashSkillEvaluationBytes(requestBytes)) fail("reviewer request hash binding 不一致");
  const contractBytes = await assertReadOnlyFile(workspaceRoot, request.reviewContractPath, "review contract");
  if (hashSkillEvaluationBytes(contractBytes) !== request.reviewContractHash || metadata.artifactHashes[artifactKey("reviewer", "contract", caseId, attempt)] !== request.reviewContractHash) fail("review contract hash binding 不一致");
  const inputBytes = await assertReadOnlyFile(workspaceRoot, request.reviewInputPath, "review input");
  assertSkillEvaluationReviewInputByteCap(inputBytes);
  schemaParse("review input", () => skillEvaluationReviewInputSchema.parse(JSON.parse(inputBytes)));
  if (hashSkillEvaluationBytes(inputBytes) !== request.reviewInputHash || metadata.artifactHashes[artifactKey("reviewer", "input", caseId, attempt)] !== request.reviewInputHash) fail("review input hash binding 不一致");
  return request;
}

async function assertOnlyExecutionEntries(root: string, allowed: readonly string[]): Promise<void> {
  const names = await readdir(root);
  for (const name of names) if (!allowed.includes(name)) fail(`execution root 出现 allowlist 外路径：${join(root, name)}`);
}

async function executionRootExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function cleanupNewExecutionRoot(workspaceRoot: string, root: string): Promise<void> {
  const info = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!info) return;
  await assertNoSymlinkInPath(workspaceRoot, root, "execution root cleanup");
  await rm(root, { recursive: true, force: true });
  await fsyncDirectory(dirname(root));
}

export type CreateProducerExecutionRootInput = {
  readonly request: SkillEvaluationRequest;
  readonly producerContract: string;
  readonly skillFiles: readonly ProducerSkillFile[];
};

async function prepareProducerExecutionRootInput(
  workspaceRoot: string,
  input: CreateProducerExecutionRootInput,
): Promise<{ readonly request: SkillEvaluationRequest; readonly producerContract: string; readonly skillFiles: readonly ProducerSkillFile[] }> {
  const request = schemaParse("producer request", () => skillEvaluationRequestSchema.parse(input.request));
  assertProducerLayout(workspaceRoot, request);
  assertPublicBoundaryValue(request, "producer request");
  assertPublicBoundaryBytes(input.producerContract, "producer contract");
  if (computeSkillEvaluationSkillManifestHash(input.skillFiles) !== request.skillManifestHash) {
    fail("producer Skill manifest hash 与 materialized Skill files 不一致");
  }
  const metadata = await readSkillEvaluationRun(workspaceRoot, request.evaluationRunId);
  if (metadata.skillManifestHash !== null && request.skillManifestHash !== metadata.skillManifestHash) fail("producer request Skill hash 与 legacy run binding 不一致");
  if (hashSkillEvaluationBytes(input.producerContract) !== request.submissionContractHash) fail("producer contract hash 与 request 不一致");
  const seen = new Set<string>();
  for (const file of input.skillFiles) {
    safeSkillRelativePath(file.relativePath);
    if (seen.has(file.relativePath)) fail(`Skill 文件重复：${file.relativePath}`);
    seen.add(file.relativePath);
  }
  return { request, producerContract: input.producerContract, skillFiles: input.skillFiles };
}

async function createProducerExecutionRootLocked(
  workspaceRoot: string,
  input: Awaited<ReturnType<typeof prepareProducerExecutionRootInput>>,
): Promise<SkillEvaluationRequest> {
  const { request } = input;
  const metadata = await readSkillEvaluationRun(workspaceRoot, request.evaluationRunId);
  if (metadata.skillManifestHash !== null && request.skillManifestHash !== metadata.skillManifestHash) fail("producer request Skill hash 与 legacy run binding 不一致");
  const root = request.executionRoot;
  if (await executionRootExists(root)) {
    await assertExistingProducerExecutionRoot(workspaceRoot, input);
    return request;
  }
  await bindImmutableHashesLocked(workspaceRoot, request.evaluationRunId, [
      { key: artifactKey("producer", "request", request.caseId, request.attempt), hash: hashSkillEvaluationBytes(canonicalJsonFile(request)) },
      { key: artifactKey("producer", "contract", request.caseId, request.attempt), hash: request.submissionContractHash },
      { key: artifactKey("producer", "skill", request.caseId, request.attempt), hash: request.skillManifestHash },
  ]);
  return materializeProducerExecutionRoot(workspaceRoot, input);
}

async function assertExistingProducerExecutionRoot(
  workspaceRoot: string,
  input: Awaited<ReturnType<typeof prepareProducerExecutionRootInput>>,
): Promise<void> {
  const { request, producerContract } = input;
  await assertProducerIntegrity(workspaceRoot, request.evaluationRunId, request.caseId, request.attempt);
  const persistedRequest = await readPrivateFile(request.requestPath, "producer request");
  const persistedContract = await readPrivateFile(request.submissionContractPath, "producer contract");
  if (persistedRequest !== canonicalJsonFile(request) || persistedContract !== producerContract) {
    fail("producer execution root 已存在且 immutable 输入不同");
  }
}

async function materializeProducerExecutionRoot(
  workspaceRoot: string,
  input: Awaited<ReturnType<typeof prepareProducerExecutionRootInput>>,
): Promise<SkillEvaluationRequest> {
  const { request, producerContract, skillFiles } = input;
  const root = request.executionRoot;
  let created = false;
  try {
    // From this point this call owns the root even if mkdir/chmod/assertion itself throws.
    created = true;
    await ensureDirectory(workspaceRoot, root, "producer execution root");
    await atomicWriteNew(workspaceRoot, request.requestPath, canonicalJsonFile(request), 0o400, "producer request");
    await atomicWriteNew(workspaceRoot, request.submissionContractPath, producerContract, 0o400, "producer contract");
    await ensureDirectory(workspaceRoot, request.skillRoot, "Skill root");
    for (const file of skillFiles) {
      const target = workspacePath(workspaceRoot, relative(resolve(workspaceRoot), request.skillRoot), file.relativePath);
      if (!target.startsWith(`${request.skillRoot}${sep}`)) fail(`Skill 文件逃出 root：${file.relativePath}`);
      await atomicWriteNew(workspaceRoot, target, file.contents, 0o400, "Skill file");
    }
    await assertOnlyExecutionEntries(root, ["request.json", "producer-contract.md", "skill"]);
    if (await computeMaterializedSkillEvaluationSkillManifestHash(workspaceRoot, request.skillRoot) !== request.skillManifestHash) {
      fail("materialized Skill manifest hash 与 request 不一致");
    }
    return request;
  } catch (error) {
    if (created) await cleanupNewExecutionRoot(workspaceRoot, root);
    throw error;
  }
}

async function mapWithConcurrencySettled<T, R>(
  values: readonly T[],
  limit: number,
  mapper: (value: T) => Promise<R>,
): Promise<{ readonly results: readonly (R | undefined)[]; readonly errors: readonly unknown[] }> {
  const results = new Array<R>(values.length);
  const errors: unknown[] = [];
  let next = 0;
  let aborted = false;
  async function worker(): Promise<void> {
    while (true) {
      if (aborted) return;
      const index = next;
      next += 1;
      if (index >= values.length) return;
      try {
        results[index] = await mapper(values[index]!);
      } catch (error) {
        errors.push(error);
        aborted = true;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, () => worker()));
  return { results, errors };
}

export async function createProducerExecutionRoot(
  workspaceRoot: string,
  input: CreateProducerExecutionRootInput,
): Promise<SkillEvaluationRequest> {
  const prepared = prepareProducerExecutionRootInput(workspaceRoot, input);
  const parsed = await prepared;
  return withEvaluationRunLock(workspaceRoot, parsed.request.evaluationRunId, () => createProducerExecutionRootLocked(workspaceRoot, parsed));
}

/** Materialize one run's isolated producer roots while paying the cross-process lock setup once. */
export async function createProducerExecutionRoots(
  workspaceRoot: string,
  inputs: readonly CreateProducerExecutionRootInput[],
): Promise<readonly SkillEvaluationRequest[]> {
  if (inputs.length === 0) return [];
  const prepared = await Promise.all(inputs.map((input) => prepareProducerExecutionRootInput(workspaceRoot, input)));
  const runId = prepared[0]!.request.evaluationRunId;
  if (prepared.some((input) => input.request.evaluationRunId !== runId)) fail("batch producer roots must belong to one evaluation run");
  return withEvaluationRunLock(workspaceRoot, runId, async () => {
    const executionRoots = new Set<string>();
    for (const input of prepared) {
      if (executionRoots.has(input.request.executionRoot)) fail(`batch producer roots contain a duplicate execution root: ${input.request.executionRoot}`);
      executionRoots.add(input.request.executionRoot);
    }
    const metadata = await readSkillEvaluationRun(workspaceRoot, runId);
    for (const input of prepared) {
      if (metadata.skillManifestHash !== null && input.request.skillManifestHash !== metadata.skillManifestHash) fail("producer request Skill hash 与 legacy run binding 不一致");
    }
    const existing = await Promise.all(prepared.map(async (input) => {
      if (!await executionRootExists(input.request.executionRoot)) return false;
      await assertExistingProducerExecutionRoot(workspaceRoot, input);
      return true;
    }));
    const originalArtifactHashes = metadata.artifactHashes;
    const newBindings = prepared.flatMap((input, index) => existing[index] ? [] : [
      { key: artifactKey("producer", "request", input.request.caseId, input.request.attempt), hash: hashSkillEvaluationBytes(canonicalJsonFile(input.request)) },
      { key: artifactKey("producer", "contract", input.request.caseId, input.request.attempt), hash: input.request.submissionContractHash },
      { key: artifactKey("producer", "skill", input.request.caseId, input.request.attempt), hash: input.request.skillManifestHash },
    ]);
    await bindImmutableHashesLocked(workspaceRoot, runId, newBindings);
    const newInputs = prepared.filter((_, index) => !existing[index]);
    const materialized = await mapWithConcurrencySettled(newInputs, 4, (input) => materializeProducerExecutionRoot(workspaceRoot, input));
    if (materialized.errors.length > 0) {
      const cleanup = await Promise.allSettled(newInputs.map((input) => cleanupNewExecutionRoot(workspaceRoot, input.request.executionRoot)));
      await restoreArtifactHashesLocked(workspaceRoot, runId, originalArtifactHashes);
      const cleanupFailure = cleanup.find((result) => result.status === "rejected");
      if (cleanupFailure?.status === "rejected") throw new AggregateError([materialized.errors[0], cleanupFailure.reason], "producer batch materialization and cleanup failed");
      throw materialized.errors[0];
    }
    return prepared.map((input) => input.request);
  });
}

export async function createReviewerExecutionRoot(
  workspaceRoot: string,
  input: { readonly request: SkillEvaluationReviewRequest; readonly reviewContract: string; readonly reviewInput: SkillEvaluationReviewInput },
): Promise<SkillEvaluationReviewRequest> {
  const request = schemaParse("reviewer request", () => skillEvaluationReviewRequestSchema.parse(input.request));
  const reviewInput = schemaParse("review input", () => skillEvaluationReviewInputSchema.parse(input.reviewInput));
  const reviewInputBytes = canonicalJsonFile(reviewInput);
  assertSkillEvaluationReviewInputByteCap(reviewInputBytes);
  assertReviewerLayout(workspaceRoot, request);
  assertPublicBoundaryValue(request, "reviewer request");
  assertPublicBoundaryValue(reviewInput, "review input");
  assertPublicBoundaryBytes(input.reviewContract, "review contract");
  if (hashSkillEvaluationBytes(input.reviewContract) !== request.reviewContractHash || hashSkillEvaluationBytes(reviewInputBytes) !== request.reviewInputHash) fail("reviewer immutable input hash 与 request 不一致");
  return withEvaluationRunLock(workspaceRoot, request.evaluationRunId, async () => {
    await readSkillEvaluationRun(workspaceRoot, request.evaluationRunId);
    if (await executionRootExists(request.executionRoot)) {
      await assertReviewerIntegrity(workspaceRoot, request.evaluationRunId, request.caseId, request.attempt);
      const persistedRequest = await readPrivateFile(request.requestPath, "reviewer request");
      const persistedContract = await readPrivateFile(request.reviewContractPath, "review contract");
      const persistedInput = await readPrivateFile(request.reviewInputPath, "review input");
      if (persistedRequest !== canonicalJsonFile(request) || persistedContract !== input.reviewContract || persistedInput !== reviewInputBytes) {
        fail("reviewer execution root 已存在且 immutable 输入不同");
      }
      return request;
    }
    await bindImmutableHashesLocked(workspaceRoot, request.evaluationRunId, [
      { key: artifactKey("reviewer", "request", request.caseId, request.attempt), hash: hashSkillEvaluationBytes(canonicalJsonFile(request)) },
      { key: artifactKey("reviewer", "contract", request.caseId, request.attempt), hash: request.reviewContractHash },
      { key: artifactKey("reviewer", "input", request.caseId, request.attempt), hash: request.reviewInputHash },
    ]);
    let created = false;
    try {
      // From this point this call owns the root even if mkdir/chmod/assertion itself throws.
      created = true;
      await ensureDirectory(workspaceRoot, request.executionRoot, "reviewer execution root");
      await atomicWriteNew(workspaceRoot, request.requestPath, canonicalJsonFile(request), 0o400, "reviewer request");
      await atomicWriteNew(workspaceRoot, request.reviewContractPath, input.reviewContract, 0o400, "review contract");
      await atomicWriteNew(workspaceRoot, request.reviewInputPath, reviewInputBytes, 0o400, "review input");
      await assertOnlyExecutionEntries(request.executionRoot, ["request.json", "review-contract.md", "review-input.json"]);
      return request;
    } catch (error) {
      if (created) await cleanupNewExecutionRoot(workspaceRoot, request.executionRoot);
      throw error;
    }
  });
}

async function readJsonFile<T>(workspaceRoot: string, path: string, label: string, assertBytes: (bytes: string) => void, parse: (value: unknown) => T): Promise<T> {
  await assertRegularFile(workspaceRoot, path, label);
  const bytes = await readPrivateFile(path, label, assertBytes);
  assertBytes(bytes);
  let value: unknown;
  try {
    value = JSON.parse(bytes);
  } catch (error) {
    fail(`${label} 不是 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  return schemaParse(label, () => parse(value));
}

async function writeIdempotentJson<T>(workspaceRoot: string, path: string, value: T, mode: number, label: string, parse: (value: unknown) => T): Promise<T> {
  const bytes = canonicalJsonFile(value);
  let exists = false;
  try {
    await lstat(path);
    exists = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (exists) {
    await assertRegularFile(workspaceRoot, path, label);
    const existingBytes = await readPrivateFile(path, label);
    const existing = schemaParse(label, () => parse(JSON.parse(existingBytes)));
    if (canonicalJsonFile(existing) !== bytes) fail(`${label} 已存在且内容不同，拒绝覆盖`);
    return existing;
  }
  await atomicWriteNew(workspaceRoot, path, bytes, mode, label);
  return value;
}

export async function writeSkillEvaluationSubmission(workspaceRoot: string, submission: SkillEvaluationSubmission): Promise<SkillEvaluationSubmission> {
  const parsed = schemaParse("submission", () => skillEvaluationSubmissionSchema.parse(submission));
  return withEvaluationRunLock(workspaceRoot, parsed.evaluationRunId, async () => {
    const request = await assertProducerIntegrity(workspaceRoot, parsed.evaluationRunId, parsed.caseId, parsed.attempt);
    if (parsed.skillManifestHash !== request.skillManifestHash) fail("submission Skill hash 与 request 不一致");
    await assertOnlyExecutionEntries(request.executionRoot, ["request.json", "producer-contract.md", "skill", "submission.json"]);
    return writeIdempotentJson(workspaceRoot, request.submissionPath, parsed, 0o600, "submission", (value) => skillEvaluationSubmissionSchema.parse(value));
  });
}

export async function readSkillEvaluationSubmission(workspaceRoot: string, runId: string, caseId: string, attempt: number): Promise<SkillEvaluationSubmission> {
  const request = await assertProducerIntegrity(workspaceRoot, runId, caseId, attempt);
  const submission = await readJsonFile(workspaceRoot, request.submissionPath, "submission", assertSkillEvaluationSubmissionByteCap, (value) => skillEvaluationSubmissionSchema.parse(value));
  if (submission.evaluationRunId !== runId || submission.caseId !== caseId || submission.attempt !== attempt || submission.skillManifestHash !== request.skillManifestHash) fail("submission identity 或 Skill hash 不一致");
  return submission;
}

export async function writeSkillEvaluationReview(workspaceRoot: string, review: SkillEvaluationReview): Promise<SkillEvaluationReview> {
  const parsed = schemaParse("review", () => skillEvaluationReviewSchema.parse(review));
  return withEvaluationRunLock(workspaceRoot, parsed.evaluationRunId, async () => {
    const request = await assertReviewerIntegrity(workspaceRoot, parsed.evaluationRunId, parsed.caseId, parsed.attempt);
    if (parsed.reviewInputHash !== request.reviewInputHash) fail("review input hash 与 request 不一致");
    await assertOnlyExecutionEntries(request.executionRoot, ["request.json", "review-contract.md", "review-input.json", "review.json"]);
    return writeIdempotentJson(workspaceRoot, request.reviewPath, parsed, 0o600, "review", (value) => skillEvaluationReviewSchema.parse(value));
  });
}

export async function readSkillEvaluationReview(workspaceRoot: string, runId: string, caseId: string, attempt: number): Promise<SkillEvaluationReview> {
  const request = await assertReviewerIntegrity(workspaceRoot, runId, caseId, attempt);
  const review = await readJsonFile(workspaceRoot, request.reviewPath, "review", assertSkillEvaluationReviewByteCap, (value) => skillEvaluationReviewSchema.parse(value));
  if (review.evaluationRunId !== runId || review.caseId !== caseId || review.attempt !== attempt || review.reviewInputHash !== request.reviewInputHash) fail("review identity 或 review input hash 不一致");
  return review;
}

async function requestForPhase(workspaceRoot: string, runId: string, caseId: string, attempt: number, phase: Phase): Promise<SkillEvaluationRequest | SkillEvaluationReviewRequest> {
  return phase === "producer" ? assertProducerIntegrity(workspaceRoot, runId, caseId, attempt) : assertReviewerIntegrity(workspaceRoot, runId, caseId, attempt);
}

export async function writeIsolationReceipt(workspaceRoot: string, receipt: SkillEvaluationIsolationReceipt): Promise<SkillEvaluationIsolationReceipt> {
  const parsed = schemaParse("isolation receipt", () => skillEvaluationIsolationReceiptSchema.parse(receipt));
  return withEvaluationRunLock(workspaceRoot, parsed.evaluationRunId, async () => {
    const request = await requestForPhase(workspaceRoot, parsed.evaluationRunId, parsed.caseId, parsed.attempt, parsed.phase);
    const requestBytes = await assertReadOnlyFile(workspaceRoot, request.requestPath, "execution request");
    if (parsed.requestHash !== hashSkillEvaluationBytes(requestBytes)) fail("isolation receipt request hash 与当前 request 不一致");
    if (JSON.stringify(parsed.readPaths) !== JSON.stringify(request.requiredIsolation.readPaths) || JSON.stringify(parsed.writePaths) !== JSON.stringify(request.requiredIsolation.writePaths)) fail("isolation receipt allowlist 与 request 不一致");
    return writeIdempotentJson(workspaceRoot, receiptPath(workspaceRoot, parsed.evaluationRunId, parsed.caseId, parsed.attempt, parsed.phase), parsed, 0o600, "isolation receipt", (value) => skillEvaluationIsolationReceiptSchema.parse(value));
  });
}

export async function verifyIsolationReceipt(
  workspaceRoot: string,
  input: { readonly evaluationRunId: string; readonly caseId: string; readonly attempt: 1 | 2; readonly phase: Phase },
): Promise<SkillEvaluationIsolationFailure | null> {
  ensureRunId(input.evaluationRunId);
  ensureCaseAttempt(input.caseId, input.attempt);
  const failure = (reason: SkillEvaluationIsolationFailure["failures"][number]["reason"]): SkillEvaluationIsolationFailure => ({ schemaVersion: 1, evaluationRunId: input.evaluationRunId, status: "isolation_unavailable", failures: [{ caseId: input.caseId, attempt: input.attempt, phase: input.phase, reason }] });
  const request = await requestForPhase(workspaceRoot, input.evaluationRunId, input.caseId, input.attempt, input.phase);
  const path = receiptPath(workspaceRoot, input.evaluationRunId, input.caseId, input.attempt, input.phase);
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return failure("missing_receipt");
    throw error;
  }
  await assertRegularFile(workspaceRoot, path, "isolation receipt");
  const bytes = await readPrivateFile(path, "isolation receipt");
  const receipt = schemaParse("isolation receipt", () => skillEvaluationIsolationReceiptSchema.parse(JSON.parse(bytes)));
  const requestBytes = await assertReadOnlyFile(workspaceRoot, request.requestPath, "execution request");
  if (receipt.requestHash !== hashSkillEvaluationBytes(requestBytes)) return failure("request_hash_mismatch");
  if (receipt.evaluationRunId !== input.evaluationRunId || receipt.caseId !== input.caseId || receipt.attempt !== input.attempt || receipt.phase !== input.phase || JSON.stringify(receipt.readPaths) !== JSON.stringify(request.requiredIsolation.readPaths) || JSON.stringify(receipt.writePaths) !== JSON.stringify(request.requiredIsolation.writePaths)) return failure("allowlist_mismatch");
  return null;
}
