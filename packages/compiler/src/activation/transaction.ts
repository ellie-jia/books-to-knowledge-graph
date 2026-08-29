import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import {
  ACTIVATION_TRANSACTION_SCHEMA_VERSION,
  collectionCurrentPointerSchema,
  type CollectionCurrentPointer,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { assertNoTargetOverlaps, assertSafeRelativePath as assertSafeRelativePathRaw } from "../skill/manifest.js";

export class ActivationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActivationError";
  }
}

const ACTIVATION_DIR = ".work/activation";
const OPERATIONS_DIR = `${ACTIVATION_DIR}/operations`;
const ACTIVE_POINTER_PATH = `${ACTIVATION_DIR}/ACTIVE.json`;

/**
 * Every Collection build activates its route roster, deployable Web data, local-only source
 * mirror, and installed Skill together. `remove` is an explicit transactional retirement (used
 * by rename for the old Skill): it has backup/rollback/recovery semantics, not an unjournaled
 * post-commit deletion. Legacy identity/manifest/report file kinds belonged to the shared mutable
 * `curation/`/`compiled/` authority this mechanism replaces and are intentionally absent.
 */
export type ActivationTargetKind =
  | "collection-current"
  | "collection-routes"
  | "dist"
  | "local-sources"
  | "skill"
  | "remove";

/** Caller-supplied target description; re-validated in full before any use, never trusted as-is. */
export type ActivationTarget = {
  readonly id: string;
  readonly kind: ActivationTargetKind;
  readonly relativePath: string;
};

export type JournalTargetState = "pending" | "backup_intent" | "backed_up" | "promote_intent" | "promoted";

export type JournalTarget = {
  readonly id: string;
  readonly kind: ActivationTargetKind;
  readonly relativePath: string;
  readonly state: JournalTargetState;
  readonly destinationExisted: boolean;
  readonly oldTreeHash: string | null;
  readonly newTreeHash: string;
};

export type ActivationJournal = {
  readonly schemaVersion: number;
  readonly operationId: string;
  readonly status: "active" | "cleanup_intent";
  readonly targets: readonly JournalTarget[];
};

export type ActivationHandle = {
  readonly operationId: string;
  readonly candidateRoot: string;
  readonly targets: readonly ActivationTarget[];
};

/**
 * Called after every durable step (each journal fsync, marker write, or backup deletion) with a
 * stable label. Exists purely for tests: a fault-injection test can throw from it to simulate
 * "the process died right here," and a real-crash test can print the label to stdout so the
 * parent process knows precisely when to send `SIGKILL`. Production callers never pass one.
 */
export type ActivationStepHook = (label: string) => void | Promise<void>;

async function emitStep(hook: ActivationStepHook | undefined, label: string): Promise<void> {
  if (hook) await hook(label);
}

const ABSENT_TREE_HASH = hashCanonicalLocal({ kind: "absent" });

function hashCanonicalLocal(value: unknown): string {
  // Deliberately independent of packages/compiler/src/fingerprint.ts's canonicalJson: this file
  // must not create a dependency cycle risk with ../activation/* importers. Same construction
  // (sorted-key JSON, sha256), verified by tests.
  return `sha256:${createHash("sha256").update(canonicalStringify(value), "utf8").digest("hex")}`;
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalStringify(record[key])}`)
    .join(",")}}`;
}

function sha256Bytes(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function newOperationId(): string {
  return `op_${Date.now().toString(36)}${randomBytes(6).toString("hex")}`;
}

function operationDir(workspaceRoot: string, id: string): string {
  return join(resolve(workspaceRoot), OPERATIONS_DIR, id);
}

async function fsyncPath(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** Writes `path` durably: sibling temp file, file fsync, rename, parent-directory fsync. */
async function writeFileDurable(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${randomBytes(8).toString("hex")}`;
  await writeFile(tmp, contents, "utf8");
  await fsyncPath(tmp);
  await rename(tmp, path);
  await fsyncPath(dirname(path));
}

async function readJournal(journalPath: string): Promise<ActivationJournal> {
  let raw: string;
  try {
    raw = await readFile(journalPath, "utf8");
  } catch {
    throw new ActivationError(`journal 无法读取，阻断：${journalPath}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ActivationError(`journal 无法解析，阻断：${journalPath}`);
  }
  return validateJournalShape(parsed, journalPath);
}

const HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const TARGET_STATES: readonly JournalTargetState[] = [
  "pending",
  "backup_intent",
  "backed_up",
  "promote_intent",
  "promoted",
];
const TARGET_KINDS: readonly ActivationTargetKind[] = [
  "collection-current",
  "collection-routes",
  "dist",
  "local-sources",
  "skill",
  "remove",
];

/**
 * Re-validates every byte of a journal loaded from disk as hostile input: unknown target id,
 * absolute path, `.git` path, `..`, malformed hash, duplicate/overlapping targets all block the
 * whole activation without touching any target. A crash can only ever produce a well-formed
 * journal this process itself wrote; anything else is either corruption or tampering, and both
 * get the same fail-closed treatment.
 */
function validateJournalShape(value: unknown, journalPath: string): ActivationJournal {
  if (typeof value !== "object" || value === null) {
    throw new ActivationError(`journal 内容不是对象，阻断：${journalPath}`);
  }
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== ACTIVATION_TRANSACTION_SCHEMA_VERSION) {
    throw new ActivationError(`journal schemaVersion 不匹配，阻断：${journalPath}`);
  }
  if (typeof record.operationId !== "string" || !/^op_[a-z0-9]+$/.test(record.operationId)) {
    throw new ActivationError(`journal operationId 非法，阻断：${journalPath}`);
  }
  if (record.status !== "active" && record.status !== "cleanup_intent") {
    throw new ActivationError(`journal status 非法，阻断：${journalPath}`);
  }
  if (!Array.isArray(record.targets)) {
    throw new ActivationError(`journal targets 不是数组，阻断：${journalPath}`);
  }

  const seenIds = new Set<string>();
  const targets: JournalTarget[] = record.targets.map((rawTarget, index) => {
    if (typeof rawTarget !== "object" || rawTarget === null) {
      throw new ActivationError(`journal targets[${index}] 不是对象，阻断：${journalPath}`);
    }
    const target = rawTarget as Record<string, unknown>;
    if (typeof target.id !== "string" || target.id.length === 0) {
      throw new ActivationError(`journal targets[${index}].id 非法，阻断：${journalPath}`);
    }
    if (seenIds.has(target.id)) {
      throw new ActivationError(`journal 存在重复 target id，阻断：${target.id}`);
    }
    seenIds.add(target.id);
    if (typeof target.kind !== "string" || !TARGET_KINDS.includes(target.kind as ActivationTargetKind)) {
      throw new ActivationError(`journal targets[${index}].kind 非法，阻断：${journalPath}`);
    }
    if (typeof target.relativePath !== "string") {
      throw new ActivationError(`journal targets[${index}].relativePath 非法，阻断：${journalPath}`);
    }
    assertValidTargetPath(target.relativePath, `journal targets[${index}]`);
    if (typeof target.state !== "string" || !TARGET_STATES.includes(target.state as JournalTargetState)) {
      throw new ActivationError(`journal targets[${index}].state 非法，阻断：${journalPath}`);
    }
    if (typeof target.destinationExisted !== "boolean") {
      throw new ActivationError(`journal targets[${index}].destinationExisted 非法，阻断：${journalPath}`);
    }
    if (target.oldTreeHash !== null && (typeof target.oldTreeHash !== "string" || !HASH_PATTERN.test(target.oldTreeHash))) {
      throw new ActivationError(`journal targets[${index}].oldTreeHash 非法，阻断：${journalPath}`);
    }
    if (typeof target.newTreeHash !== "string" || !HASH_PATTERN.test(target.newTreeHash)) {
      throw new ActivationError(`journal targets[${index}].newTreeHash 非法，阻断：${journalPath}`);
    }
    if (target.kind === "remove" ? target.newTreeHash !== ABSENT_TREE_HASH : target.newTreeHash === ABSENT_TREE_HASH) {
      throw new ActivationError(`journal targets[${index}] 的 kind 与 newTreeHash 不一致，阻断：${journalPath}`);
    }
    return {
      id: target.id,
      kind: target.kind as ActivationTargetKind,
      relativePath: target.relativePath,
      state: target.state as JournalTargetState,
      destinationExisted: target.destinationExisted,
      oldTreeHash: target.oldTreeHash,
      newTreeHash: target.newTreeHash,
    };
  });

  assertNoOverlaps(targets);

  return {
    schemaVersion: record.schemaVersion,
    operationId: record.operationId,
    status: record.status,
    targets,
  };
}

function assertNoOverlaps(targets: readonly { readonly id: string; readonly relativePath: string }[]): void {
  try {
    assertNoTargetOverlaps(targets.map((target) => ({ logicalId: target.id, relativePath: target.relativePath })));
  } catch (error) {
    throw new ActivationError(error instanceof Error ? error.message : String(error));
  }
}

function assertValidTargetPath(relativePath: string, subject: string): void {
  try {
    assertSafeRelativePathRaw(relativePath, subject);
  } catch (error) {
    throw new ActivationError(error instanceof Error ? error.message : String(error));
  }
  const segments = relativePath.split("/");
  if (segments.includes(".git") || segments[0] === ".work") {
    throw new ActivationError(`${subject} 不得指向 .git 或 .work：${relativePath}`);
  }
}

/** Directory-kind targets expect a directory leaf; `collection-current` expects a file leaf. */
const DIRECTORY_TARGET_KINDS: ReadonlySet<ActivationTargetKind> = new Set([
  "collection-routes",
  "dist",
  "local-sources",
  "skill",
  "remove",
]);

/**
 * Re-implements `skill/manifest.ts::validateTargetAncestors` for an activation target rather than
 * reusing it directly: that helper assumes every leaf is a Skill directory, but `collection-current`
 * is a single file, and an existing file leaf must not be rejected as "must be a directory".
 */
async function validateTargetAncestorsForKind(
  workspaceRoot: string,
  target: Pick<ActivationTarget, "relativePath" | "kind">,
): Promise<void> {
  const expectDirectory = DIRECTORY_TARGET_KINDS.has(target.kind);
  const components = target.relativePath.split("/");
  let current = resolve(workspaceRoot);

  for (const [index, component] of ["", ...components].entries()) {
    if (component) current = join(current, component);
    const isLeaf = index === components.length; // "" contributed the first (root) iteration
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) continue;
    if (info.isSymbolicLink()) {
      throw new ActivationError(`目标路径的现有祖先不得是 symbolic link：${current}`);
    }
    if (isLeaf) {
      if (expectDirectory ? !info.isDirectory() : !info.isFile()) {
        throw new ActivationError(
          `目标 ${target.relativePath} 现有内容类型与期望不符（期望${expectDirectory ? "目录" : "文件"}）：${current}`,
        );
      }
    } else if (!info.isDirectory()) {
      throw new ActivationError(`目标路径的现有祖先必须是目录：${current}`);
    }
  }
}

/** Recursively hashes a file or directory's full content, rejecting symlinks anywhere inside. */
async function computeTreeHash(absolutePath: string): Promise<string> {
  const stat = await lstat(absolutePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return ABSENT_TREE_HASH;
  if (stat.isSymbolicLink()) {
    throw new ActivationError(`activation 目标不得是 symbolic link：${absolutePath}`);
  }
  if (stat.isFile()) {
    return hashCanonicalLocal({ kind: "file", sha256: sha256Bytes(await readFile(absolutePath)) });
  }
  if (!stat.isDirectory()) {
    throw new ActivationError(`activation 目标必须是文件或目录：${absolutePath}`);
  }

  const files: { path: string; sha256: string }[] = [];
  async function walk(dir: string, relative: string): Promise<void> {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    for (const entry of entries) {
      const absoluteChild = join(dir, entry.name);
      const relativeChild = relative ? `${relative}/${entry.name}` : entry.name;
      const childStat = await lstat(absoluteChild);
      if (childStat.isSymbolicLink()) {
        throw new ActivationError(`activation 目标包含 symbolic link：${absoluteChild}`);
      }
      if (childStat.isDirectory()) {
        await walk(absoluteChild, relativeChild);
      } else if (childStat.isFile()) {
        files.push({ path: relativeChild, sha256: sha256Bytes(await readFile(absoluteChild)) });
      } else {
        throw new ActivationError(`activation 目标包含非常规文件：${absoluteChild}`);
      }
    }
  }
  await walk(absolutePath, "");
  return hashCanonicalLocal({ kind: "dir", files });
}

/** fsyncs every file, then every directory bottom-up, so the sealed hash reflects durable bytes. */
async function fsyncTreeBottomUp(absolutePath: string): Promise<void> {
  const stat = await lstat(absolutePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (stat?.isSymbolicLink()) {
    throw new ActivationError(`activation candidate 不得包含 symbolic link：${absolutePath}`);
  }
  if (!stat || stat.isFile()) {
    if (stat) await fsyncPath(absolutePath);
    return;
  }
  const entries = await readdir(absolutePath, { withFileTypes: true });
  for (const entry of entries) {
    const child = join(absolutePath, entry.name);
    if (entry.isSymbolicLink()) {
      throw new ActivationError(`activation candidate 不得包含 symbolic link：${child}`);
    }
    if (entry.isDirectory()) await fsyncTreeBottomUp(child);
    else await fsyncPath(child);
  }
  await fsyncPath(absolutePath);
}

async function renameDurable(source: string, destination: string): Promise<void> {
  try {
    await rename(source, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EXDEV") {
      throw new ActivationError(`activation rename 跨设备（EXDEV），阻断：${source} → ${destination}`);
    }
    throw error;
  }
  await fsyncPath(dirname(source));
  await fsyncPath(dirname(destination));
}

function candidatePathFor(handle: { readonly candidateRoot: string }, target: { readonly relativePath: string }): string {
  return join(handle.candidateRoot, ...target.relativePath.split("/"));
}

async function assertCandidateContained(candidateRoot: string, target: ActivationTarget): Promise<void> {
  const canonicalRoot = await realpath(candidateRoot);
  let current = candidateRoot;
  for (const segment of target.relativePath.split("/")) {
    current = join(current, segment);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) break;
    if (info.isSymbolicLink()) {
      throw new ActivationError(`activation candidate 路径不得包含 symbolic link：${current}`);
    }
  }
  const candidatePath = candidatePathFor({ candidateRoot }, target);
  const canonicalCandidate = await realpath(candidatePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (canonicalCandidate) {
    const offset = relative(canonicalRoot, canonicalCandidate);
    if (offset === ".." || offset.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || resolve(canonicalCandidate) === resolve(canonicalRoot)) {
      throw new ActivationError(`activation candidate 越出 operation 目录：${candidatePath}`);
    }
  }
}

async function assertCandidateRootOwned(workspaceRoot: string, opDir: string, candidateRoot: string): Promise<void> {
  const expected = join(opDir, "candidate");
  if (resolve(candidateRoot) !== resolve(expected)) {
    throw new ActivationError(`activation candidateRoot 与 operation 不匹配：${candidateRoot}`);
  }
  let current = resolve(workspaceRoot);
  for (const segment of relative(current, expected).split("/")) {
    current = join(current, segment);
    const ancestor = await lstat(current);
    if (ancestor.isSymbolicLink()) {
      throw new ActivationError(`activation 内部路径不得包含 symbolic link：${current}`);
    }
  }
  const info = await lstat(expected);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new ActivationError(`activation candidateRoot 必须是 operation 内的真实目录，不得是 symbolic link：${expected}`);
  }
  const canonicalOperation = await realpath(opDir);
  const canonicalCandidate = await realpath(expected);
  const canonicalWorkspace = await realpath(resolve(workspaceRoot));
  const operationOffset = relative(canonicalWorkspace, canonicalOperation);
  if (operationOffset === ".." || operationOffset.startsWith("../") || operationOffset === "") {
    throw new ActivationError(`activation operation 越出 workspace：${opDir}`);
  }
  const offset = relative(canonicalOperation, canonicalCandidate);
  if (offset === ".." || offset.startsWith("../") || offset === "") {
    throw new ActivationError(`activation candidateRoot 越出 operation：${candidateRoot}`);
  }
}

function backupPathFor(opDir: string, target: { readonly relativePath: string }): string {
  return join(opDir, "backup", ...target.relativePath.split("/"));
}

function destinationPathFor(workspaceRoot: string, target: { readonly relativePath: string }): string {
  return join(resolve(workspaceRoot), ...target.relativePath.split("/"));
}

async function validateTargets(workspaceRoot: string, targets: readonly ActivationTarget[]): Promise<void> {
  if (targets.length === 0) throw new ActivationError("activation 必须至少有一个目标");
  const seenIds = new Set<string>();
  for (const target of targets) {
    if (seenIds.has(target.id)) throw new ActivationError(`重复的 target id：${target.id}`);
    seenIds.add(target.id);
    assertValidTargetPath(target.relativePath, `目标 ${target.id}`);
    await validateTargetAncestorsForKind(workspaceRoot, target);
  }
  assertNoOverlaps(targets);
}

/**
 * Creates the private (`0700`) candidate directory for a new activation. The caller writes
 * candidate file bytes under `handle.candidateRoot/<target.relativePath>` for every target, then
 * calls `sealActivationCandidate`. Nothing outside the operation directory is touched yet.
 */
export async function beginActivation(
  workspaceRoot: string,
  targets: readonly ActivationTarget[],
): Promise<ActivationHandle> {
  await validateTargets(workspaceRoot, targets);
  const id = newOperationId();
  const opDir = operationDir(workspaceRoot, id);
  await mkdir(opDir, { recursive: true, mode: 0o700 });
  const candidateRoot = join(opDir, "candidate");
  await mkdir(candidateRoot, { recursive: true, mode: 0o700 });
  return { operationId: id, candidateRoot, targets };
}

/**
 * Durably seals the candidate: fsyncs every candidate file and directory bottom-up, computes each
 * target's `newTreeHash` from what is now durable on disk (never from bytes the caller merely
 * believes it wrote), snapshots each destination's current `oldTreeHash`/`destinationExisted`,
 * and writes the journal (`status: "active"`, every target `pending`) durably. Only after this
 * returns is `runActivation` allowed to run.
 */
export async function sealActivationCandidate(
  workspaceRoot: string,
  handle: ActivationHandle,
): Promise<ActivationJournal> {
  const opDir = operationDir(workspaceRoot, handle.operationId);
  await assertCandidateRootOwned(workspaceRoot, opDir, handle.candidateRoot);
  const targets: JournalTarget[] = [];
  for (const target of handle.targets) {
    await assertCandidateContained(handle.candidateRoot, target);
    const candidatePath = candidatePathFor(handle, target);
    if (target.kind !== "remove") await fsyncTreeBottomUp(candidatePath);
    const newTreeHash = await computeTreeHash(candidatePath);
    if (target.kind === "remove") {
      if (newTreeHash !== ABSENT_TREE_HASH) {
        throw new ActivationError(`删除目标不得写入候选内容：${target.id}`);
      }
    } else if (newTreeHash === ABSENT_TREE_HASH) {
      throw new ActivationError(`候选目标未写入任何内容：${target.id}`);
    }
    const destinationPath = destinationPathFor(workspaceRoot, target);
    const destinationStat = await lstat(destinationPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    const destinationExisted = destinationStat !== null;
    const oldTreeHash = destinationExisted ? await computeTreeHash(destinationPath) : null;
    targets.push({
      id: target.id,
      kind: target.kind,
      relativePath: target.relativePath,
      state: "pending",
      destinationExisted,
      oldTreeHash,
      newTreeHash,
    });
  }

  const journal: ActivationJournal = {
    schemaVersion: ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    operationId: handle.operationId,
    status: "active",
    targets,
  };
  await writeFileDurable(join(opDir, "journal.json"), canonicalJsonFile(journal));
  return journal;
}

async function writeJournal(opDir: string, journal: ActivationJournal): Promise<void> {
  await writeFileDurable(join(opDir, "journal.json"), canonicalJsonFile(journal));
}

function withTargetState(journal: ActivationJournal, targetId: string, state: JournalTargetState): ActivationJournal {
  return {
    ...journal,
    targets: journal.targets.map((target) => (target.id === targetId ? { ...target, state } : target)),
  };
}

async function treeHashIfPresent(path: string): Promise<string | null> {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (isEnoent(error)) return null;
    throw error;
  });
  return info === null ? null : computeTreeHash(path);
}

/**
 * Computes one target's current content hash at an arbitrary root — `null` if absent. Uses the
 * exact same hash function `sealActivationCandidate`/`recoverActivation` use internally, so a
 * hash computed here is always directly comparable to one found in a journal or COMMITTED marker.
 */
export async function computeTargetContentHash(
  root: string,
  target: Pick<ActivationTarget, "relativePath">,
): Promise<string | null> {
  return treeHashIfPresent(join(resolve(root), ...target.relativePath.split("/")));
}

function requireTreeHash(targetId: string, location: string, actual: string | null, expected: string | null): void {
  if (actual === expected) return;
  throw new ActivationError(
    `目标 ${targetId} 的 ${location} hash 无法唯一判断 activation 状态：期望 ${String(expected)}，实际 ${String(actual)}`,
  );
}

/** Idempotent: performs `dest → backup` only if it has not already happened. */
async function ensureBackedUp(workspaceRoot: string, opDir: string, target: JournalTarget): Promise<void> {
  if (!target.destinationExisted) return;
  const destinationPath = destinationPathFor(workspaceRoot, target);
  const backupPath = backupPathFor(opDir, target);
  const [destinationHash, backupHash] = await Promise.all([
    treeHashIfPresent(destinationPath),
    treeHashIfPresent(backupPath),
  ]);
  if (destinationHash === null) {
    requireTreeHash(target.id, "backup", backupHash, target.oldTreeHash);
    return; // already moved to backup (disk ahead of journal)
  }
  requireTreeHash(target.id, "destination", destinationHash, target.oldTreeHash);
  requireTreeHash(target.id, "backup", backupHash, null);
  await mkdir(dirname(backupPath), { recursive: true });
  await renameDurable(destinationPath, backupPath);
}

/** Idempotent: performs `candidate → dest` only if it has not already happened. */
async function ensurePromoted(
  workspaceRoot: string,
  opDir: string,
  handle: { readonly candidateRoot: string },
  target: JournalTarget,
  onStep: ActivationStepHook | undefined,
): Promise<void> {
  const candidatePath = candidatePathFor(handle, target);
  const destinationPath = destinationPathFor(workspaceRoot, target);
  const [candidateHash, destinationHash] = await Promise.all([
    treeHashIfPresent(candidatePath),
    treeHashIfPresent(destinationPath),
  ]);
  if (target.kind === "remove") {
    requireTreeHash(target.id, "candidate", candidateHash, null);
    requireTreeHash(target.id, "destination", destinationHash, null);
    return;
  }
  if (candidateHash === null) {
    requireTreeHash(target.id, "destination", destinationHash, target.newTreeHash);
    return; // already promoted (disk ahead of journal)
  }
  requireTreeHash(target.id, "candidate", candidateHash, target.newTreeHash);
  requireTreeHash(target.id, "destination", destinationHash, null);
  await assertCandidateContained(handle.candidateRoot, target);
  await validateTargetAncestorsForKind(workspaceRoot, target);
  await mkdir(dirname(destinationPath), { recursive: true });
  await renameDurable(candidatePath, destinationPath);
  await emitStep(onStep, `target:${target.id}:renamed_before_verify`);
  const promotedHash = await treeHashIfPresent(destinationPath);
  if (promotedHash !== target.newTreeHash) {
    // Quarantine the rejected bytes inside this operation before surfacing the mismatch so normal
    // failure recovery can put the backed-up live target back. Node has no directory-fd/openat2 API, so
    // this does not claim protection from a same-UID attacker continuously swapping path entries
    // (ABA) between syscalls; the supported threat model is crashes/corruption and non-malicious
    // concurrency under the workspace lock. Every observable mismatch remains fail-closed.
    if ((await treeHashIfPresent(candidatePath)) === null && promotedHash !== null) {
      const rejectedPath = join(opDir, "rejected", ...target.relativePath.split("/"));
      await mkdir(dirname(rejectedPath), { recursive: true });
      await renameDurable(destinationPath, rejectedPath);
    }
    throw new ActivationError(
      `目标 ${target.id} rename 后 hash 不匹配：期望 ${target.newTreeHash}，实际 ${String(promotedHash)}`,
    );
  }
}

async function promoteOneTarget(
  workspaceRoot: string,
  opDir: string,
  handle: { readonly candidateRoot: string },
  journal: ActivationJournal,
  targetId: string,
  onStep: ActivationStepHook | undefined,
): Promise<ActivationJournal> {
  let current = journal;
  const target = () => current.targets.find((candidate) => candidate.id === targetId)!;

  if (target().state === "pending") {
    current = withTargetState(current, targetId, "backup_intent");
    await writeJournal(opDir, current);
    await emitStep(onStep, `target:${targetId}:backup_intent`);
  }
  if (target().state === "backup_intent") {
    await ensureBackedUp(workspaceRoot, opDir, target());
    await emitStep(onStep, `target:${targetId}:backup_rename`);
    current = withTargetState(current, targetId, "backed_up");
    await writeJournal(opDir, current);
    await emitStep(onStep, `target:${targetId}:backed_up`);
  }
  if (target().state === "backed_up") {
    current = withTargetState(current, targetId, "promote_intent");
    await writeJournal(opDir, current);
    await emitStep(onStep, `target:${targetId}:promote_intent`);
  }
  if (target().state === "promote_intent") {
    await ensurePromoted(workspaceRoot, opDir, handle, target(), onStep);
    await emitStep(onStep, `target:${targetId}:promote_rename`);
    current = withTargetState(current, targetId, "promoted");
    await writeJournal(opDir, current);
    await emitStep(onStep, `target:${targetId}:promoted`);
  }
  return current;
}

async function writeCommittedMarker(opDir: string, journal: ActivationJournal): Promise<void> {
  const marker = {
    schemaVersion: ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    operationId: journal.operationId,
    newTreeHashes: Object.fromEntries(journal.targets.map((target) => [target.id, target.newTreeHash])),
  };
  await writeFileDurable(join(opDir, "COMMITTED"), canonicalJsonFile(marker));
}

async function writeCleanupCompleteMarker(opDir: string, operationIdValue: string): Promise<void> {
  await writeFileDurable(
    join(opDir, "CLEANUP_COMPLETE"),
    canonicalJsonFile({ schemaVersion: ACTIVATION_TRANSACTION_SCHEMA_VERSION, operationId: operationIdValue }),
  );
}

async function writeActivePointer(workspaceRoot: string, id: string): Promise<void> {
  await writeFileDurable(join(resolve(workspaceRoot), ACTIVE_POINTER_PATH), canonicalJsonFile({ operationId: id }));
}

async function readActivePointer(workspaceRoot: string): Promise<string | null> {
  const path = join(resolve(workspaceRoot), ACTIVE_POINTER_PATH);
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ActivationError(`ACTIVE.json 无法解析，阻断：${path}`);
  }
  const id = (parsed as { operationId?: unknown } | null)?.operationId;
  if (typeof id !== "string" || !/^op_[a-z0-9]+$/.test(id)) {
    throw new ActivationError(`ACTIVE.json 的 operationId 非法，阻断：${path}`);
  }
  return id;
}

async function clearActivePointer(workspaceRoot: string): Promise<void> {
  const path = join(resolve(workspaceRoot), ACTIVE_POINTER_PATH);
  await rm(path, { force: true });
  await fsyncPath(dirname(path));
}

async function runCleanup(
  workspaceRoot: string,
  handle: { readonly operationId: string },
  onStep: ActivationStepHook | undefined,
): Promise<void> {
  const opDir = operationDir(workspaceRoot, handle.operationId);
  let journal = await readJournal(join(opDir, "journal.json"));
  if (journal.status !== "cleanup_intent") {
    journal = { ...journal, status: "cleanup_intent" };
    await writeJournal(opDir, journal);
    await emitStep(onStep, "cleanup_intent");
  }
  for (const target of journal.targets) {
    const backupPath = backupPathFor(opDir, target);
    const exists = (await lstat(backupPath).catch(() => null)) !== null;
    if (exists) {
      await rm(backupPath, { recursive: true, force: true });
      await fsyncPath(dirname(backupPath));
    }
    await emitStep(onStep, `backup_deleted:${target.id}`);
  }
  const hasCleanupComplete = (await lstat(join(opDir, "CLEANUP_COMPLETE")).catch(() => null)) !== null;
  if (!hasCleanupComplete) {
    await writeCleanupCompleteMarker(opDir, handle.operationId);
    await emitStep(onStep, "cleanup_complete");
  }
  await clearActivePointer(workspaceRoot);
  await emitStep(onStep, "active_pointer_cleared");
  await rm(opDir, { recursive: true, force: true });
  await fsyncPath(dirname(opDir));
  await emitStep(onStep, "operation_dir_removed");
}

/**
 * Promotes every target in order (`pending → … → promoted`, each step journaled and fsynced),
 * writes the `COMMITTED` marker — the point after which recovery never rolls back — then runs
 * cleanup (delete backups, `CLEANUP_COMPLETE`, drop `ACTIVE.json`, remove the operation
 * directory). These are low-level transaction primitives; an ordinary activation caller must
 * hold the workspace activation lock continuously across `recoverActivation`, roster snapshot,
 * `beginActivation`, sealing, and this call. The broker lock is process-scoped and released by the
 * OS on crash, so a competing process fails busy before it can overwrite `ACTIVE.json` or mutate
 * any target. Direct activation enforces that ownership boundary.
 */
export async function runActivation(
  workspaceRoot: string,
  handle: ActivationHandle,
  options: { readonly onStep?: ActivationStepHook } = {},
): Promise<void> {
  const opDir = operationDir(workspaceRoot, handle.operationId);
  let journal = await readJournal(join(opDir, "journal.json"));
  if (journal.operationId !== handle.operationId) {
    throw new ActivationError(`activation handle 与 journal operationId 不匹配：${handle.operationId}`);
  }
  const boundHandle: ActivationHandle = {
    operationId: journal.operationId,
    candidateRoot: join(opDir, "candidate"),
    targets: journal.targets.map(({ id, kind, relativePath }) => ({ id, kind, relativePath })),
  };
  await assertCandidateRootOwned(workspaceRoot, opDir, boundHandle.candidateRoot);

  await writeActivePointer(workspaceRoot, handle.operationId);
  await emitStep(options.onStep, "active_pointer_written");

  for (const target of journal.targets) {
    journal = await promoteOneTarget(workspaceRoot, opDir, boundHandle, journal, target.id, options.onStep);
  }

  await writeCommittedMarker(opDir, journal);
  await emitStep(options.onStep, "committed");
  await runCleanup(workspaceRoot, boundHandle, options.onStep);
}

/**
 * Normal I/O exceptions still unwind JavaScript, unlike SIGKILL. Recovers automatically after a
 * failed `runActivation`: before COMMITTED this restores the previous version and rethrows the
 * original failure; after COMMITTED it finishes the new version and succeeds. Recovery failures
 * preserve the active operation and expose both errors for diagnosis.
 */
export async function runActivationSafely(
  workspaceRoot: string,
  handle: ActivationHandle,
  options: { readonly onStep?: ActivationStepHook } = {},
): Promise<void> {
  let committedWasDurable = false;
  const onStep: ActivationStepHook = async (label) => {
    if (label === "committed") committedWasDurable = true;
    await options.onStep?.(label);
  };
  try {
    await runActivation(workspaceRoot, handle, { onStep });
    return;
  } catch (activationError) {
    let activeId: string | null;
    try {
      activeId = await readActivePointer(workspaceRoot);
    } catch (activePointerError) {
      throw new AggregateError(
        [activationError, activePointerError],
        `activation ${handle.operationId} 失败且 ACTIVE 无法诊断；已保留 journal 与 candidate`,
        { cause: activePointerError },
      );
    }
    if (activeId === null) {
      if (committedWasDurable) {
        try {
          await recoverActivation(workspaceRoot);
        } catch (recoveryError) {
          throw new AggregateError(
            [activationError, recoveryError],
            `已提交 activation ${handle.operationId} 的最终清理未完成；已保留可诊断证据`,
            { cause: recoveryError },
          );
        }
        return;
      }
      await discardActivationCandidate(workspaceRoot, handle);
      throw activationError;
    }
    try {
      await recoverActivation(workspaceRoot);
    } catch (recoveryError) {
      throw new AggregateError(
        [activationError, recoveryError],
        `activation ${handle.operationId} 失败且自动恢复未完成；已保留 ACTIVE、journal 与 backup`,
        { cause: recoveryError },
      );
    }
    if (committedWasDurable) return;
    throw activationError;
  }
}

/**
 * Discards a sealed or unsealed candidate that will never be committed (e.g. build validation
 * failed). Safe because `ACTIVE.json` is never written before this point — nothing outside the
 * operation directory has been touched.
 */
export async function discardActivationCandidate(
  workspaceRoot: string,
  handle: { readonly operationId: string },
): Promise<void> {
  const activeId = await readActivePointer(workspaceRoot);
  if (activeId !== null) {
    throw new ActivationError(`ACTIVE 事务存在（${activeId}），不得 discard ${handle.operationId}；必须通过 recovery 处理`);
  }
  await rm(operationDir(workspaceRoot, handle.operationId), { recursive: true, force: true });
}

async function rollbackOneTarget(workspaceRoot: string, opDir: string, target: JournalTarget): Promise<void> {
  const candidatePath = backupCandidatePath(opDir, target);
  const destinationPath = destinationPathFor(workspaceRoot, target);
  const backupPath = backupPathFor(opDir, target);
  const rejectedPath = join(opDir, "rejected", ...target.relativePath.split("/"));

  const [candidateHash, destinationHash, backupHash, rejectedHash] = await Promise.all([
    treeHashIfPresent(candidatePath),
    treeHashIfPresent(destinationPath),
    treeHashIfPresent(backupPath),
    treeHashIfPresent(rejectedPath),
  ]);

  if (target.kind === "remove") {
    requireTreeHash(target.id, "candidate", candidateHash, null);
    if (destinationHash !== null) {
      requireTreeHash(target.id, "destination", destinationHash, target.oldTreeHash);
      requireTreeHash(target.id, "backup", backupHash, null);
      return;
    }
    if (target.destinationExisted) {
      requireTreeHash(target.id, "backup", backupHash, target.oldTreeHash);
      await mkdir(dirname(destinationPath), { recursive: true });
      await renameDurable(backupPath, destinationPath);
    } else {
      requireTreeHash(target.id, "backup", backupHash, null);
    }
    return;
  }

  if (candidateHash === null && destinationHash === null) {
    if (rejectedHash !== null && target.destinationExisted && backupHash === target.oldTreeHash) {
      await mkdir(dirname(destinationPath), { recursive: true });
      await renameDurable(backupPath, destinationPath);
      return;
    }
    if (rejectedHash !== null && !target.destinationExisted && backupHash === null) return;
    throw new ActivationError(`目标 ${target.id} 的 candidate 与 destination 都不存在，无法安全判断状态，阻断恢复`);
  }

  if (destinationHash !== null) {
    // Either untouched (destination still holds the pre-activation tree, backup_intent never
    // ran) or fully promoted (destination holds the new candidate tree). Disambiguate by hash.
    // When old/new bytes are identical, hash alone cannot distinguish those states. The still-
    // present candidate plus absent backup is the unique untouched shape; recognize it before
    // the generic promoted branch, which correctly expects the candidate slot to be empty.
    if (
      target.destinationExisted &&
      destinationHash === target.oldTreeHash &&
      candidateHash === target.newTreeHash &&
      backupHash === null
    ) {
      return;
    }
    if (destinationHash === target.newTreeHash) {
      requireTreeHash(target.id, "candidate", candidateHash, null);
      // Promoted: move the wrongly-promoted new tree back to its candidate slot.
      await mkdir(dirname(candidatePath), { recursive: true });
      await renameDurable(destinationPath, candidatePath);
    } else if (target.destinationExisted && destinationHash === target.oldTreeHash) {
      requireTreeHash(target.id, "candidate", candidateHash, target.newTreeHash);
      requireTreeHash(target.id, "backup", backupHash, null);
      // Untouched: nothing to unwind for this target.
      return;
    } else {
      throw new ActivationError(
        `目标 ${target.id} 的 destination hash 既不是 oldTreeHash 也不是 newTreeHash，无法唯一判断，阻断恢复`,
      );
    }
  } else {
    requireTreeHash(target.id, "candidate", candidateHash, target.newTreeHash);
  }

  if (target.destinationExisted) {
    requireTreeHash(target.id, "backup", backupHash, target.oldTreeHash);
    await mkdir(dirname(destinationPath), { recursive: true });
    await renameDurable(backupPath, destinationPath);
  } else {
    requireTreeHash(target.id, "backup", backupHash, null);
  }
}

async function assertCommittedTargets(workspaceRoot: string, opDir: string, journal: ActivationJournal): Promise<void> {
  for (const target of journal.targets) {
    const destinationHash = await treeHashIfPresent(destinationPathFor(workspaceRoot, target));
    const candidateHash = await treeHashIfPresent(backupCandidatePath(opDir, target));
    requireTreeHash(
      target.id,
      "committed destination",
      destinationHash,
      target.kind === "remove" ? null : target.newTreeHash,
    );
    requireTreeHash(target.id, "committed candidate", candidateHash, null);
  }
}

function backupCandidatePath(opDir: string, target: { readonly relativePath: string }): string {
  return join(opDir, "candidate", ...target.relativePath.split("/"));
}

export type RecoveryResult =
  | { readonly action: "none" }
  | { readonly action: "rolled_back"; readonly operationId: string }
  | { readonly action: "committed_resumed"; readonly operationId: string }
  | { readonly action: "cleaned_orphan"; readonly operationId: string };

/**
 * Must run first thing before any new activation begins. Reads `ACTIVE.json` as the sole
 * discovery entry point: no `ACTIVE.json` means no in-flight activation, except a leftover
 * directory with a legitimate `CLEANUP_COMPLETE` marker, which is a safe-to-delete orphan. Every
 * other unrecognized leftover blocks recovery with the evidence intact rather than guessing.
 */
export async function recoverActivation(
  workspaceRoot: string,
  options: { readonly onStep?: ActivationStepHook } = {},
): Promise<RecoveryResult> {
  const activeId = await readActivePointer(workspaceRoot);
  if (activeId === null) {
    await cleanOrphanOperationDirs(workspaceRoot);
    return { action: "none" };
  }

  const opDir = operationDir(workspaceRoot, activeId);
  const journalPath = join(opDir, "journal.json");
  const journalExists = (await lstat(journalPath).catch(() => null)) !== null;
  if (!journalExists) {
    throw new ActivationError(`ACTIVE.json 指向的 activation 缺少 journal，阻断恢复：${opDir}`);
  }
  const journal = await readJournal(journalPath);

  const committedPath = join(opDir, "COMMITTED");
  const committedRaw = await readFile(committedPath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });

  if (committedRaw !== null) {
    const committed = parseCommittedMarker(committedRaw, committedPath);
    if (committed.operationId !== activeId) {
      throw new ActivationError(`COMMITTED marker 的 operationId 与 ACTIVE 不一致，阻断：${committedPath}`);
    }
    for (const target of journal.targets) {
      if (committed.newTreeHashes[target.id] !== target.newTreeHash) {
        throw new ActivationError(`COMMITTED marker 与 journal 的 newTreeHash 不一致，阻断：${target.id}`);
      }
    }
    // Must resume through the same state-conditional steps runActivation used — calling the
    // low-level rename helpers unconditionally would re-run backup/promote on a target whose
    // journal state already reads "promoted", clobbering an already-cleaned backup.
    let resumedJournal = journal;
    for (const target of journal.targets) {
      resumedJournal = await promoteOneTarget(
        workspaceRoot,
        opDir,
        { candidateRoot: join(opDir, "candidate") },
        resumedJournal,
        target.id,
        options.onStep,
      );
    }
    await assertCommittedTargets(workspaceRoot, opDir, resumedJournal);
    await runCleanup(workspaceRoot, { operationId: activeId }, options.onStep);
    return { action: "committed_resumed", operationId: activeId };
  }

  for (const target of [...journal.targets].reverse()) {
    await rollbackOneTarget(workspaceRoot, opDir, target);
  }
  await clearActivePointer(workspaceRoot);
  await rm(opDir, { recursive: true, force: true });
  await fsyncPath(dirname(opDir));
  return { action: "rolled_back", operationId: activeId };
}

function parseCommittedMarker(raw: string, path: string): { operationId: string; newTreeHashes: Record<string, string> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ActivationError(`COMMITTED marker 无法解析，阻断：${path}`);
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.operationId !== "string" || typeof record.newTreeHashes !== "object" || record.newTreeHashes === null) {
    throw new ActivationError(`COMMITTED marker 结构非法，阻断：${path}`);
  }
  return { operationId: record.operationId, newTreeHashes: record.newTreeHashes as Record<string, string> };
}

/**
 * `ACTIVE.json` absent but an operation directory remains: only a directory with a legitimate
 * `CLEANUP_COMPLETE` marker is a safe-to-delete orphan (crash happened after `ACTIVE.json` was
 * already removed but before the directory itself was). Anything else is unexplained and must
 * block with the evidence intact — it is never safe to guess at rollback here, since without
 * `ACTIVE.json` there is no `COMMITTED` cross-check available either.
 */
async function cleanOrphanOperationDirs(workspaceRoot: string): Promise<void> {
  const operationsRoot = join(resolve(workspaceRoot), OPERATIONS_DIR);
  const entries = await readdir(operationsRoot, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      throw new ActivationError(`operations/ 下出现非目录残留，阻断：${entry.name}`);
    }
    const opDir = join(operationsRoot, entry.name);
    const cleanupCompletePath = join(opDir, "CLEANUP_COMPLETE");
    const raw = await readFile(cleanupCompletePath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (raw === null) {
      throw new ActivationError(`operations/${entry.name} 既不是 ACTIVE activation 也没有合法 CLEANUP_COMPLETE，阻断，保留证据以便诊断`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ActivationError(`operations/${entry.name} 的 CLEANUP_COMPLETE 无法解析，阻断`);
    }
    const record = parsed as { operationId?: unknown };
    if (record.operationId !== entry.name) {
      throw new ActivationError(`operations/${entry.name} 的 CLEANUP_COMPLETE operationId 不匹配，阻断`);
    }
    await rm(opDir, { recursive: true, force: true });
    await fsyncPath(operationsRoot);
  }
}

/** Diagnostic-only: never a substitute for the caller ensuring only one activation runs at a time. */
export async function assertNoActiveActivation(workspaceRoot: string): Promise<void> {
  const activeId = await readActivePointer(workspaceRoot);
  if (activeId !== null) {
    throw new ActivationError(`activation_in_progress: 一个 activation 正在进行（${activeId}）`);
  }
}

/** `collections/<routeKey>/current.json` — the one mutable pointer an activation ever switches. */
export function collectionCurrentRelativePath(routeKey: string): string {
  return `collections/${routeKey}/current.json`;
}

/** Reads and validates a Collection's current build pointer; `null` if it has never activated. */
export async function readCurrent(workspaceRoot: string, routeKey: string): Promise<CollectionCurrentPointer | null> {
  const path = join(resolve(workspaceRoot), collectionCurrentRelativePath(routeKey));
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ActivationError(`current.json 不是合法 JSON，阻断：${path}：${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    return collectionCurrentPointerSchema.parse(parsed);
  } catch (error) {
    throw new ActivationError(`current.json 结构非法，阻断：${path}：${error instanceof Error ? error.message : String(error)}`);
  }
}
