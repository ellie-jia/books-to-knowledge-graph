import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { PUBLICATION_TRANSACTION_SCHEMA_VERSION, PUBLICATION_TRANSACTION_SCHEMA_VERSIONS } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import {
  APPROVED_SKILL_ROOTS,
  assertNoTargetOverlaps,
  assertSafeRelativePath as assertSafeRelativePathRaw,
} from "../skill/manifest.js";

export class TransactionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransactionError";
  }
}

const RELEASES_DIR = ".work/releases";
const TRANSACTIONS_DIR = `${RELEASES_DIR}/transactions`;
const ACTIVE_POINTER_PATH = `${RELEASES_DIR}/ACTIVE.json`;

export type TransactionTargetKind =
  | "dist"
  | "local-sources"
  | "skill"
  | "book-identity"
  | "collection-identity"
  | "source-manifest"
  | "build-report"
  // Workflow (P0-F) directory targets: an entire book/Collection curation directory (book-map.yaml,
  // anchors.lock.json, and identity.lock.json together, or the Collection equivalent) moves as one
  // non-overlapping unit — the workflow never also declares the old `book-identity`/
  // `collection-identity` *file* targets nested inside these, since a parent and its own child
  // could never both be independent rename targets without one racing to clobber the other.
  | "compiled-book"
  | "book-curation"
  | "collection-curation"
  // Tombstone: the target has no candidate leaf at all and `newTreeHash` is `null` — its whole
  // purpose is to make an obsolete directory disappear, still through the same backup/promote/
  // recovery machinery as every other target. Restricted by `assertTombstoneAllowlisted` to the
  // two cases the product spec allows (a superseded Collection curation directory or Skill
  // directory left behind by a rename) — never a general-purpose path-deletion capability, and
  // never `compiled/books/<bookKey>` or `curation/books/<bookKey>`.
  | "obsolete-directory"
  // v2 only (see PUBLICATION_TRANSACTION_SCHEMA_VERSIONS): the durable workflow publication
  // receipt, `compiled/collections/<collectionId>/workflow-receipt.json` — a single file, promoted
  // in the very same transaction as everything else it attests to. `validateJournalShape` rejects
  // this kind on a v1 journal even though the string itself is a recognized TransactionTargetKind.
  | "workflow-receipt";

/** Caller-supplied target description; re-validated in full before any use, never trusted as-is. */
export type TransactionTarget = {
  readonly id: string;
  readonly kind: TransactionTargetKind;
  readonly relativePath: string;
};

export type JournalTargetState = "pending" | "backup_intent" | "backed_up" | "promote_intent" | "promoted";

export type JournalTarget = {
  readonly id: string;
  readonly kind: TransactionTargetKind;
  readonly relativePath: string;
  readonly state: JournalTargetState;
  readonly destinationExisted: boolean;
  readonly oldTreeHash: string | null;
  /** `null` exactly when `kind` is `"obsolete-directory"`: the target's promoted state is absence. */
  readonly newTreeHash: string | null;
};

export type PublicationJournal = {
  readonly schemaVersion: number;
  readonly transactionId: string;
  readonly status: "active" | "cleanup_intent";
  readonly targets: readonly JournalTarget[];
};

export type PublicationTransactionHandle = {
  readonly transactionId: string;
  readonly candidateRoot: string;
  readonly targets: readonly TransactionTarget[];
};

/**
 * Called after every durable step (each journal fsync, marker write, or backup deletion) with a
 * stable label. Exists purely for tests: a fault-injection test can throw from it to simulate
 * "the process died right here," and a real-crash test can print the label to stdout so the
 * parent process knows precisely when to send `SIGKILL`. Production callers never pass one.
 */
export type TransactionStepHook = (label: string) => void | Promise<void>;

async function emitStep(hook: TransactionStepHook | undefined, label: string): Promise<void> {
  if (hook) await hook(label);
}

const ABSENT_TREE_HASH = hashCanonicalLocal({ kind: "absent" });

function hashCanonicalLocal(value: unknown): string {
  // Deliberately independent of packages/compiler/src/fingerprint.ts's canonicalJson: that
  // module lives one level up and this file must not create a dependency cycle risk with
  // ../publication/* importers. Same construction (sorted-key JSON, sha256), verified by tests.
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

function transactionId(): string {
  return `txn_${Date.now().toString(36)}${randomBytes(6).toString("hex")}`;
}

function transactionDir(workspaceRoot: string, id: string): string {
  return join(resolve(workspaceRoot), TRANSACTIONS_DIR, id);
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

async function readJournal(journalPath: string): Promise<PublicationJournal> {
  let raw: string;
  try {
    raw = await readFile(journalPath, "utf8");
  } catch {
    throw new TransactionError(`journal 无法读取，阻断：${journalPath}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TransactionError(`journal 无法解析，阻断：${journalPath}`);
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
const TARGET_KINDS: readonly TransactionTargetKind[] = [
  "dist",
  "local-sources",
  "skill",
  "book-identity",
  "collection-identity",
  "source-manifest",
  "build-report",
  "compiled-book",
  "book-curation",
  "collection-curation",
  "obsolete-directory",
  "workflow-receipt",
];

/** Kinds introduced after journal schemaVersion 1 — rejected on a v1 journal even though the string is recognized. */
const TARGET_KINDS_INTRODUCED_IN_V2: ReadonlySet<TransactionTargetKind> = new Set(["workflow-receipt"]);

/**
 * Re-validates every byte of a journal loaded from disk as hostile input: unknown target id,
 * absolute path, `.git` path, `..`, malformed hash, duplicate/overlapping targets all block the
 * whole transaction without touching any target. A crash can only ever produce a well-formed
 * journal this process itself wrote; anything else is either corruption or tampering, and both
 * get the same fail-closed treatment.
 */
function validateJournalShape(value: unknown, journalPath: string): PublicationJournal {
  if (typeof value !== "object" || value === null) {
    throw new TransactionError(`journal 内容不是对象，阻断：${journalPath}`);
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.schemaVersion !== "number" ||
    !(PUBLICATION_TRANSACTION_SCHEMA_VERSIONS as readonly number[]).includes(record.schemaVersion)
  ) {
    throw new TransactionError(`journal schemaVersion 不匹配，阻断：${journalPath}`);
  }
  const schemaVersion = record.schemaVersion;
  if (typeof record.transactionId !== "string" || !/^txn_[a-z0-9]+$/.test(record.transactionId)) {
    throw new TransactionError(`journal transactionId 非法，阻断：${journalPath}`);
  }
  if (record.status !== "active" && record.status !== "cleanup_intent") {
    throw new TransactionError(`journal status 非法，阻断：${journalPath}`);
  }
  if (!Array.isArray(record.targets)) {
    throw new TransactionError(`journal targets 不是数组，阻断：${journalPath}`);
  }

  const seenIds = new Set<string>();
  const targets: JournalTarget[] = record.targets.map((rawTarget, index) => {
    if (typeof rawTarget !== "object" || rawTarget === null) {
      throw new TransactionError(`journal targets[${index}] 不是对象，阻断：${journalPath}`);
    }
    const target = rawTarget as Record<string, unknown>;
    if (typeof target.id !== "string" || target.id.length === 0) {
      throw new TransactionError(`journal targets[${index}].id 非法，阻断：${journalPath}`);
    }
    if (seenIds.has(target.id)) {
      throw new TransactionError(`journal 存在重复 target id，阻断：${target.id}`);
    }
    seenIds.add(target.id);
    if (typeof target.kind !== "string" || !TARGET_KINDS.includes(target.kind as TransactionTargetKind)) {
      throw new TransactionError(`journal targets[${index}].kind 非法，阻断：${journalPath}`);
    }
    if (schemaVersion === 1 && TARGET_KINDS_INTRODUCED_IN_V2.has(target.kind as TransactionTargetKind)) {
      throw new TransactionError(
        `journal targets[${index}].kind（${target.kind}）在 schemaVersion 1 中不受支持，阻断：${journalPath}`,
      );
    }
    if (typeof target.relativePath !== "string") {
      throw new TransactionError(`journal targets[${index}].relativePath 非法，阻断：${journalPath}`);
    }
    assertValidTargetPath(target.relativePath, `journal targets[${index}]`);
    if (typeof target.state !== "string" || !TARGET_STATES.includes(target.state as JournalTargetState)) {
      throw new TransactionError(`journal targets[${index}].state 非法，阻断：${journalPath}`);
    }
    if (typeof target.destinationExisted !== "boolean") {
      throw new TransactionError(`journal targets[${index}].destinationExisted 非法，阻断：${journalPath}`);
    }
    if (target.oldTreeHash !== null && (typeof target.oldTreeHash !== "string" || !HASH_PATTERN.test(target.oldTreeHash))) {
      throw new TransactionError(`journal targets[${index}].oldTreeHash 非法，阻断：${journalPath}`);
    }
    if (target.newTreeHash !== null && (typeof target.newTreeHash !== "string" || !HASH_PATTERN.test(target.newTreeHash))) {
      throw new TransactionError(`journal targets[${index}].newTreeHash 非法，阻断：${journalPath}`);
    }
    if ((target.kind === "obsolete-directory") !== (target.newTreeHash === null)) {
      throw new TransactionError(`journal targets[${index}] 的 newTreeHash 与 kind 不一致，阻断：${journalPath}`);
    }
    return {
      id: target.id,
      kind: target.kind as TransactionTargetKind,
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
    transactionId: record.transactionId,
    status: record.status,
    targets,
  };
}

function assertNoOverlaps(targets: readonly { readonly id: string; readonly relativePath: string }[]): void {
  try {
    assertNoTargetOverlaps(targets.map((target) => ({ logicalId: target.id, relativePath: target.relativePath })));
  } catch (error) {
    throw new TransactionError(error instanceof Error ? error.message : String(error));
  }
}

function assertValidTargetPath(relativePath: string, subject: string): void {
  try {
    assertSafeRelativePathRaw(relativePath, subject);
  } catch (error) {
    throw new TransactionError(error instanceof Error ? error.message : String(error));
  }
  const segments = relativePath.split("/");
  if (segments.includes(".git") || segments[0] === ".work") {
    throw new TransactionError(`${subject} 不得指向 .git 或 .work：${relativePath}`);
  }
}

/**
 * `obsolete-directory` is not a general-purpose path-deletion capability: it may only tombstone a
 * Collection curation directory that a rename has already superseded (`curation/collections/
 * <routeKey>/`), or a Skill directory left behind by a rename (a leaf directly under one of
 * `APPROVED_SKILL_ROOTS`). `compiled/books/<bookKey>` and `curation/books/<bookKey>` are rejected
 * even though the first pattern's shape could otherwise match `curation/books/<bookKey>` — a Book
 * Package is never deleted in P0-F, confirmed-removed books remain active orphans.
 */
function assertTombstoneAllowlisted(relativePath: string): void {
  const segments = relativePath.split("/");
  if (segments[0] === "compiled" && segments[1] === "books") {
    throw new TransactionError(`compiled/books/<bookKey> 不得生成 obsolete-directory tombstone：${relativePath}`);
  }
  if (segments[0] === "curation" && segments[1] === "books") {
    throw new TransactionError(`curation/books/<bookKey> 不得生成 obsolete-directory tombstone：${relativePath}`);
  }
  const isObsoleteCollectionCuration =
    segments.length === 3 &&
    segments[0] === "curation" &&
    segments[1] === "collections" &&
    (segments[2] ?? "").length > 0;
  const isObsoleteSkillDirectory = APPROVED_SKILL_ROOTS.some((root) => {
    const rootSegments = root.split("/");
    return (
      segments.length === rootSegments.length + 1 &&
      rootSegments.every((segment, index) => segments[index] === segment) &&
      (segments.at(-1) ?? "").length > 0
    );
  });
  if (!isObsoleteCollectionCuration && !isObsoleteSkillDirectory) {
    throw new TransactionError(
      `obsolete-directory tombstone 只允许旧 Collection curation 目录或旧 Skill 目录：${relativePath}`,
    );
  }
}

/** Directory-kind targets expect a directory leaf; the rest (identity/manifest/report files) expect a file leaf. */
const DIRECTORY_TARGET_KINDS: ReadonlySet<TransactionTargetKind> = new Set([
  "dist",
  "local-sources",
  "skill",
  "compiled-book",
  "book-curation",
  "collection-curation",
  "obsolete-directory",
]);

/**
 * Re-implements `skill/manifest.ts::validateTargetAncestors` for a transaction target rather than
 * reusing it directly: that helper assumes every leaf is a Skill directory, but half of this
 * module's target kinds (`build-report`, `*-identity`, `source-manifest`) are single files, and an
 * existing file leaf must not be rejected as "must be a directory".
 */
async function validateTargetAncestorsForKind(
  workspaceRoot: string,
  target: Pick<TransactionTarget, "relativePath" | "kind">,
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
      throw new TransactionError(`目标路径的现有祖先不得是 symbolic link：${current}`);
    }
    if (isLeaf) {
      if (expectDirectory ? !info.isDirectory() : !info.isFile()) {
        throw new TransactionError(
          `目标 ${target.relativePath} 现有内容类型与期望不符（期望${expectDirectory ? "目录" : "文件"}）：${current}`,
        );
      }
    } else if (!info.isDirectory()) {
      throw new TransactionError(`目标路径的现有祖先必须是目录：${current}`);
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
    throw new TransactionError(`事务目标不得是 symbolic link：${absolutePath}`);
  }
  if (stat.isFile()) {
    return hashCanonicalLocal({ kind: "file", sha256: sha256Bytes(await readFile(absolutePath)) });
  }
  if (!stat.isDirectory()) {
    throw new TransactionError(`事务目标必须是文件或目录：${absolutePath}`);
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
        throw new TransactionError(`事务目标包含 symbolic link：${absoluteChild}`);
      }
      if (childStat.isDirectory()) {
        await walk(absoluteChild, relativeChild);
      } else if (childStat.isFile()) {
        files.push({ path: relativeChild, sha256: sha256Bytes(await readFile(absoluteChild)) });
      } else {
        throw new TransactionError(`事务目标包含非常规文件：${absoluteChild}`);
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
  if (!stat || stat.isFile()) {
    if (stat) await fsyncPath(absolutePath);
    return;
  }
  const entries = await readdir(absolutePath, { withFileTypes: true });
  for (const entry of entries) {
    const child = join(absolutePath, entry.name);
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
      throw new TransactionError(`事务 rename 跨设备（EXDEV），阻断：${source} → ${destination}`);
    }
    throw error;
  }
  await fsyncPath(dirname(source));
  await fsyncPath(dirname(destination));
}

function candidatePathFor(handle: { readonly candidateRoot: string }, target: { readonly relativePath: string }): string {
  return join(handle.candidateRoot, ...target.relativePath.split("/"));
}

function backupPathFor(txnDir: string, target: { readonly relativePath: string }): string {
  return join(txnDir, "backup", ...target.relativePath.split("/"));
}

function destinationPathFor(workspaceRoot: string, target: { readonly relativePath: string }): string {
  return join(resolve(workspaceRoot), ...target.relativePath.split("/"));
}

async function validateTargets(workspaceRoot: string, targets: readonly TransactionTarget[]): Promise<void> {
  if (targets.length === 0) throw new TransactionError("事务必须至少有一个目标");
  const seenIds = new Set<string>();
  for (const target of targets) {
    if (seenIds.has(target.id)) throw new TransactionError(`重复的 target id：${target.id}`);
    seenIds.add(target.id);
    assertValidTargetPath(target.relativePath, `目标 ${target.id}`);
    if (target.kind === "obsolete-directory") assertTombstoneAllowlisted(target.relativePath);
    await validateTargetAncestorsForKind(workspaceRoot, target);
  }
  assertNoOverlaps(targets);
}

/**
 * Creates the private (`0700`) candidate directory for a new transaction. The caller writes
 * candidate file bytes under `handle.candidateRoot/<target.relativePath>` for every target, then
 * calls `sealPublicationCandidate`. Nothing outside the transaction directory is touched yet.
 */
export async function beginPublicationTransaction(
  workspaceRoot: string,
  targets: readonly TransactionTarget[],
): Promise<PublicationTransactionHandle> {
  await validateTargets(workspaceRoot, targets);
  const id = transactionId();
  const txnDir = transactionDir(workspaceRoot, id);
  await mkdir(txnDir, { recursive: true, mode: 0o700 });
  const candidateRoot = join(txnDir, "candidate");
  await mkdir(candidateRoot, { recursive: true, mode: 0o700 });
  return { transactionId: id, candidateRoot, targets };
}

/**
 * Durably seals the candidate: fsyncs every candidate file and directory bottom-up, computes each
 * target's `newTreeHash` from what is now durable on disk (never from bytes the caller merely
 * believes it wrote), snapshots each destination's current `oldTreeHash`/`destinationExisted`,
 * and writes the journal (`status: "active"`, every target `pending`) durably. Only after this
 * returns is `commitPublicationTransaction` allowed to run.
 */
export async function sealPublicationCandidate(
  workspaceRoot: string,
  handle: PublicationTransactionHandle,
): Promise<PublicationJournal> {
  const txnDir = transactionDir(workspaceRoot, handle.transactionId);
  const targets: JournalTarget[] = [];
  for (const target of handle.targets) {
    const candidatePath = candidatePathFor(handle, target);
    await fsyncTreeBottomUp(candidatePath);
    const isTombstone = target.kind === "obsolete-directory";
    const computedNewTreeHash = await computeTreeHash(candidatePath);
    if (computedNewTreeHash === ABSENT_TREE_HASH && !isTombstone) {
      throw new TransactionError(`候选目标未写入任何内容：${target.id}`);
    }
    if (computedNewTreeHash !== ABSENT_TREE_HASH && isTombstone) {
      throw new TransactionError(`obsolete-directory 目标不得写入候选内容：${target.id}`);
    }
    const newTreeHash = isTombstone ? null : computedNewTreeHash;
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

  const journal: PublicationJournal = {
    schemaVersion: PUBLICATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: handle.transactionId,
    status: "active",
    targets,
  };
  await writeFileDurable(join(txnDir, "journal.json"), canonicalJsonFile(journal));
  return journal;
}

async function writeJournal(txnDir: string, journal: PublicationJournal): Promise<void> {
  await writeFileDurable(join(txnDir, "journal.json"), canonicalJsonFile(journal));
}

function withTargetState(
  journal: PublicationJournal,
  targetId: string,
  state: JournalTargetState,
): PublicationJournal {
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
 * Computes one target's current content hash at an arbitrary root — `null` if absent. Exported for
 * the workflow publish-with-receipt sequence (`workflow/publication-receipt.ts`), which must
 * snapshot target hashes at two points outside the normal seal flow: the authority tree right
 * after acquiring the lock (before any candidate exists), and the assembled candidate tree just
 * before sealing (for the receipt's own `nonReceiptTargetHashes`). Uses the exact same hash
 * function `sealPublicationCandidate`/`recoverPublication` use internally, so a hash computed here
 * is always directly comparable to one found in a journal or COMMITTED marker.
 */
export async function computeTargetContentHash(
  root: string,
  target: Pick<TransactionTarget, "relativePath">,
): Promise<string | null> {
  return treeHashIfPresent(join(resolve(root), ...target.relativePath.split("/")));
}

function requireTreeHash(
  targetId: string,
  location: string,
  actual: string | null,
  expected: string | null,
): void {
  if (actual === expected) return;
  throw new TransactionError(
    `目标 ${targetId} 的 ${location} hash 无法唯一判断事务状态：期望 ${String(expected)}，实际 ${String(actual)}`,
  );
}

/** Idempotent: performs `dest → backup` only if it has not already happened. */
async function ensureBackedUp(workspaceRoot: string, txnDir: string, target: JournalTarget): Promise<void> {
  if (!target.destinationExisted) return;
  const destinationPath = destinationPathFor(workspaceRoot, target);
  const backupPath = backupPathFor(txnDir, target);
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
  handle: { readonly candidateRoot: string },
  target: JournalTarget,
): Promise<void> {
  const candidatePath = candidatePathFor(handle, target);
  const destinationPath = destinationPathFor(workspaceRoot, target);
  const [candidateHash, destinationHash] = await Promise.all([
    treeHashIfPresent(candidatePath),
    treeHashIfPresent(destinationPath),
  ]);
  if (candidateHash === null) {
    requireTreeHash(target.id, "destination", destinationHash, target.newTreeHash);
    return; // already promoted (disk ahead of journal)
  }
  requireTreeHash(target.id, "candidate", candidateHash, target.newTreeHash);
  requireTreeHash(target.id, "destination", destinationHash, null);
  await mkdir(dirname(destinationPath), { recursive: true });
  await renameDurable(candidatePath, destinationPath);
}

async function promoteOneTarget(
  workspaceRoot: string,
  txnDir: string,
  handle: { readonly candidateRoot: string },
  journal: PublicationJournal,
  targetId: string,
  onStep: TransactionStepHook | undefined,
): Promise<PublicationJournal> {
  let current = journal;
  const target = () => current.targets.find((candidate) => candidate.id === targetId)!;

  if (target().state === "pending") {
    current = withTargetState(current, targetId, "backup_intent");
    await writeJournal(txnDir, current);
    await emitStep(onStep, `target:${targetId}:backup_intent`);
  }
  if (target().state === "backup_intent") {
    await ensureBackedUp(workspaceRoot, txnDir, target());
    await emitStep(onStep, `target:${targetId}:backup_rename`);
    current = withTargetState(current, targetId, "backed_up");
    await writeJournal(txnDir, current);
    await emitStep(onStep, `target:${targetId}:backed_up`);
  }
  if (target().state === "backed_up") {
    current = withTargetState(current, targetId, "promote_intent");
    await writeJournal(txnDir, current);
    await emitStep(onStep, `target:${targetId}:promote_intent`);
  }
  if (target().state === "promote_intent") {
    await ensurePromoted(workspaceRoot, handle, target());
    await emitStep(onStep, `target:${targetId}:promote_rename`);
    current = withTargetState(current, targetId, "promoted");
    await writeJournal(txnDir, current);
    await emitStep(onStep, `target:${targetId}:promoted`);
  }
  return current;
}

async function writeCommittedMarker(txnDir: string, journal: PublicationJournal): Promise<void> {
  const marker = {
    schemaVersion: PUBLICATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: journal.transactionId,
    newTreeHashes: Object.fromEntries(journal.targets.map((target) => [target.id, target.newTreeHash])),
  };
  await writeFileDurable(join(txnDir, "COMMITTED"), canonicalJsonFile(marker));
}

async function writeCleanupCompleteMarker(txnDir: string, transactionIdValue: string): Promise<void> {
  await writeFileDurable(
    join(txnDir, "CLEANUP_COMPLETE"),
    canonicalJsonFile({ schemaVersion: PUBLICATION_TRANSACTION_SCHEMA_VERSION, transactionId: transactionIdValue }),
  );
}

async function writeActivePointer(workspaceRoot: string, id: string): Promise<void> {
  await writeFileDurable(
    join(resolve(workspaceRoot), ACTIVE_POINTER_PATH),
    canonicalJsonFile({ transactionId: id }),
  );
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
    throw new TransactionError(`ACTIVE.json 无法解析，阻断：${path}`);
  }
  const id = (parsed as { transactionId?: unknown } | null)?.transactionId;
  if (typeof id !== "string" || !/^txn_[a-z0-9]+$/.test(id)) {
    throw new TransactionError(`ACTIVE.json 的 transactionId 非法，阻断：${path}`);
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
  handle: { readonly transactionId: string },
  onStep: TransactionStepHook | undefined,
): Promise<void> {
  const txnDir = transactionDir(workspaceRoot, handle.transactionId);
  let journal = await readJournal(join(txnDir, "journal.json"));
  if (journal.status !== "cleanup_intent") {
    journal = { ...journal, status: "cleanup_intent" };
    await writeJournal(txnDir, journal);
    await emitStep(onStep, "cleanup_intent");
  }
  for (const target of journal.targets) {
    const backupPath = backupPathFor(txnDir, target);
    const exists = (await lstat(backupPath).catch(() => null)) !== null;
    if (exists) {
      await rm(backupPath, { recursive: true, force: true });
      await fsyncPath(dirname(backupPath));
    }
    await emitStep(onStep, `backup_deleted:${target.id}`);
  }
  const hasCleanupComplete = (await lstat(join(txnDir, "CLEANUP_COMPLETE")).catch(() => null)) !== null;
  if (!hasCleanupComplete) {
    await writeCleanupCompleteMarker(txnDir, handle.transactionId);
    await emitStep(onStep, "cleanup_complete");
  }
  await clearActivePointer(workspaceRoot);
  await emitStep(onStep, "active_pointer_cleared");
  await rm(txnDir, { recursive: true, force: true });
  await fsyncPath(dirname(txnDir));
  await emitStep(onStep, "transaction_dir_removed");
}

/**
 * Promotes every target in order (`pending → … → promoted`, each step journaled and fsynced),
 * writes the `COMMITTED` marker — the point after which recovery never rolls back — then runs
 * cleanup (delete backups, `CLEANUP_COMPLETE`, drop `ACTIVE.json`, remove the transaction
 * directory). Must be called with the workspace publication lock held exclusively; the caller is
 * responsible for having already run `recoverPublication` in this same locked session.
 */
export async function commitPublicationTransaction(
  workspaceRoot: string,
  handle: PublicationTransactionHandle,
  options: { readonly onStep?: TransactionStepHook } = {},
): Promise<void> {
  const txnDir = transactionDir(workspaceRoot, handle.transactionId);
  let journal = await readJournal(join(txnDir, "journal.json"));

  await writeActivePointer(workspaceRoot, handle.transactionId);
  await emitStep(options.onStep, "active_pointer_written");

  for (const target of journal.targets) {
    journal = await promoteOneTarget(workspaceRoot, txnDir, handle, journal, target.id, options.onStep);
  }

  await writeCommittedMarker(txnDir, journal);
  await emitStep(options.onStep, "committed");
  await runCleanup(workspaceRoot, handle, options.onStep);
}

/**
 * Normal I/O exceptions still unwind JavaScript, unlike SIGKILL. Recover while the caller keeps
 * the exclusive publication lock: before COMMITTED this restores the previous version and
 * rethrows the original failure; after COMMITTED it finishes the new version and succeeds.
 * Recovery failures preserve the active transaction and expose both errors for diagnosis.
 */
export async function commitPublicationTransactionSafely(
  workspaceRoot: string,
  handle: PublicationTransactionHandle,
  options: { readonly onStep?: TransactionStepHook } = {},
): Promise<void> {
  let committedWasDurable = false;
  const onStep: TransactionStepHook = async (label) => {
    if (label === "committed") committedWasDurable = true;
    await options.onStep?.(label);
  };
  try {
    await commitPublicationTransaction(workspaceRoot, handle, { onStep });
    return;
  } catch (commitError) {
    let activeId: string | null;
    try {
      activeId = await readActivePointer(workspaceRoot);
    } catch (activePointerError) {
      throw new AggregateError(
        [commitError, activePointerError],
        `发布事务 ${handle.transactionId} 失败且 ACTIVE 无法诊断；已保留 journal 与 candidate`,
        { cause: activePointerError },
      );
    }
    if (activeId === null) {
      if (committedWasDurable) {
        try {
          await recoverPublication(workspaceRoot);
        } catch (recoveryError) {
          throw new AggregateError(
            [commitError, recoveryError],
            `已提交事务 ${handle.transactionId} 的最终清理未完成；已保留可诊断证据`,
            { cause: recoveryError },
          );
        }
        return;
      }
      await discardPublicationCandidate(workspaceRoot, handle);
      throw commitError;
    }
    try {
      await recoverPublication(workspaceRoot);
    } catch (recoveryError) {
      throw new AggregateError(
        [commitError, recoveryError],
        `发布事务 ${handle.transactionId} 失败且自动恢复未完成；已保留 ACTIVE、journal 与 backup`,
        { cause: recoveryError },
      );
    }
    if (committedWasDurable) return;
    throw commitError;
  }
}

/**
 * Discards a sealed or unsealed candidate that will never be committed (e.g. the release gate
 * decided `blocked`). Safe because `ACTIVE.json` is never written before this point — nothing
 * outside the transaction directory has been touched.
 */
export async function discardPublicationCandidate(
  workspaceRoot: string,
  handle: { readonly transactionId: string },
): Promise<void> {
  const activeId = await readActivePointer(workspaceRoot);
  if (activeId !== null) {
    throw new TransactionError(
      `ACTIVE 事务存在（${activeId}），不得 discard ${handle.transactionId}；必须通过 recovery 处理`,
    );
  }
  await rm(transactionDir(workspaceRoot, handle.transactionId), { recursive: true, force: true });
}

async function rollbackOneTarget(workspaceRoot: string, txnDir: string, target: JournalTarget): Promise<void> {
  const candidatePath = backupCandidatePath(txnDir, target);
  const destinationPath = destinationPathFor(workspaceRoot, target);
  const backupPath = backupPathFor(txnDir, target);

  const [initialCandidateHash, destinationHash, backupHash] = await Promise.all([
    treeHashIfPresent(candidatePath),
    treeHashIfPresent(destinationPath),
    treeHashIfPresent(backupPath),
  ]);
  let candidateHash = initialCandidateHash;

  // A tombstone target never has a candidate leaf (by construction — its whole purpose is
  // deletion), so "candidate and destination both absent" is its normal mid-flight state
  // (backed up but not yet promotion-confirmed), not the unexplainable state this guard exists
  // to catch for every other kind, where a real candidate must always be present pre-promotion.
  if (target.newTreeHash !== null && candidateHash === null && destinationHash === null) {
    throw new TransactionError(
      `目标 ${target.id} 的 candidate 与 destination 都不存在，无法安全判断状态，阻断恢复`,
    );
  }

  if (destinationHash !== null) {
    // Either untouched (destination still holds the pre-transaction tree, backup_intent never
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
      candidateHash = target.newTreeHash;
    } else if (target.destinationExisted && destinationHash === target.oldTreeHash) {
      requireTreeHash(target.id, "candidate", candidateHash, target.newTreeHash);
      requireTreeHash(target.id, "backup", backupHash, null);
      // Untouched: nothing to unwind for this target.
      return;
    } else {
      throw new TransactionError(
        `目标 ${target.id} 的 destination hash 既不是 oldTreeHash 也不是 newTreeHash，无法唯一判断，阻断恢复`,
      );
    }
  }

  if (target.destinationExisted) {
    requireTreeHash(target.id, "candidate", candidateHash, target.newTreeHash);
    requireTreeHash(target.id, "backup", backupHash, target.oldTreeHash);
    await mkdir(dirname(destinationPath), { recursive: true });
    await renameDurable(backupPath, destinationPath);
  } else {
    requireTreeHash(target.id, "candidate", candidateHash, target.newTreeHash);
    requireTreeHash(target.id, "backup", backupHash, null);
  }
}

async function assertCommittedTargets(workspaceRoot: string, txnDir: string, journal: PublicationJournal): Promise<void> {
  for (const target of journal.targets) {
    const destinationHash = await treeHashIfPresent(destinationPathFor(workspaceRoot, target));
    const candidateHash = await treeHashIfPresent(backupCandidatePath(txnDir, target));
    requireTreeHash(target.id, "committed destination", destinationHash, target.newTreeHash);
    requireTreeHash(target.id, "committed candidate", candidateHash, null);
  }
}

function backupCandidatePath(txnDir: string, target: { readonly relativePath: string }): string {
  return join(txnDir, "candidate", ...target.relativePath.split("/"));
}

export type RecoveryResult =
  | { readonly action: "none" }
  | { readonly action: "rolled_back"; readonly transactionId: string }
  | { readonly action: "committed_resumed"; readonly transactionId: string }
  | { readonly action: "cleaned_orphan"; readonly transactionId: string };

/**
 * Must run first thing after acquiring the exclusive publication lock, before any new
 * transaction begins. Reads `ACTIVE.json` as the sole discovery entry point: no `ACTIVE.json`
 * means no in-flight transaction, except a leftover directory with a legitimate
 * `CLEANUP_COMPLETE` marker, which is a safe-to-delete orphan. Every other unrecognized leftover
 * blocks recovery with the evidence intact rather than guessing.
 */
export async function recoverPublication(
  workspaceRoot: string,
  options: { readonly onStep?: TransactionStepHook } = {},
): Promise<RecoveryResult> {
  const activeId = await readActivePointer(workspaceRoot);
  if (activeId === null) {
    await cleanOrphanTransactionDirs(workspaceRoot);
    return { action: "none" };
  }

  const txnDir = transactionDir(workspaceRoot, activeId);
  const journalPath = join(txnDir, "journal.json");
  const journalExists = (await lstat(journalPath).catch(() => null)) !== null;
  if (!journalExists) {
    throw new TransactionError(`ACTIVE.json 指向的事务缺少 journal，阻断恢复：${txnDir}`);
  }
  const journal = await readJournal(journalPath);

  const committedPath = join(txnDir, "COMMITTED");
  const committedRaw = await readFile(committedPath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });

  if (committedRaw !== null) {
    const committed = parseCommittedMarker(committedRaw, committedPath);
    if (committed.transactionId !== activeId) {
      throw new TransactionError(`COMMITTED marker 的 transactionId 与 ACTIVE 不一致，阻断：${committedPath}`);
    }
    for (const target of journal.targets) {
      if (committed.newTreeHashes[target.id] !== target.newTreeHash) {
        throw new TransactionError(`COMMITTED marker 与 journal 的 newTreeHash 不一致，阻断：${target.id}`);
      }
    }
    // Must resume through the same state-conditional steps commitPublicationTransaction used —
    // calling the low-level rename helpers unconditionally would re-run backup/promote on a
    // target whose journal state already reads "promoted", clobbering an already-cleaned backup.
    let resumedJournal = journal;
    for (const target of journal.targets) {
      resumedJournal = await promoteOneTarget(
        workspaceRoot,
        txnDir,
        { candidateRoot: join(txnDir, "candidate") },
        resumedJournal,
        target.id,
        options.onStep,
      );
    }
    await assertCommittedTargets(workspaceRoot, txnDir, resumedJournal);
    await runCleanup(workspaceRoot, { transactionId: activeId }, options.onStep);
    return { action: "committed_resumed", transactionId: activeId };
  }

  for (const target of [...journal.targets].reverse()) {
    await rollbackOneTarget(workspaceRoot, txnDir, target);
  }
  await clearActivePointer(workspaceRoot);
  await rm(txnDir, { recursive: true, force: true });
  await fsyncPath(dirname(txnDir));
  return { action: "rolled_back", transactionId: activeId };
}

function parseCommittedMarker(
  raw: string,
  path: string,
): { transactionId: string; newTreeHashes: Record<string, string | null> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TransactionError(`COMMITTED marker 无法解析，阻断：${path}`);
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.transactionId !== "string" || typeof record.newTreeHashes !== "object" || record.newTreeHashes === null) {
    throw new TransactionError(`COMMITTED marker 结构非法，阻断：${path}`);
  }
  return { transactionId: record.transactionId, newTreeHashes: record.newTreeHashes as Record<string, string | null> };
}

/**
 * `ACTIVE.json` absent but a transaction directory remains: only a directory with a legitimate
 * `CLEANUP_COMPLETE` marker is a safe-to-delete orphan (crash happened after `ACTIVE.json` was
 * already removed but before the directory itself was). Anything else is unexplained and must
 * block with the evidence intact — it is never safe to guess at rollback here, since without
 * `ACTIVE.json` there is no `COMMITTED` cross-check available either.
 */
async function cleanOrphanTransactionDirs(workspaceRoot: string): Promise<void> {
  const transactionsRoot = join(resolve(workspaceRoot), TRANSACTIONS_DIR);
  const entries = await readdir(transactionsRoot, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      throw new TransactionError(`transactions/ 下出现非目录残留，阻断：${entry.name}`);
    }
    const txnDir = join(transactionsRoot, entry.name);
    const cleanupCompletePath = join(txnDir, "CLEANUP_COMPLETE");
    const raw = await readFile(cleanupCompletePath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (raw === null) {
      throw new TransactionError(
        `transactions/${entry.name} 既不是 ACTIVE 事务也没有合法 CLEANUP_COMPLETE，阻断，保留证据以便诊断`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new TransactionError(`transactions/${entry.name} 的 CLEANUP_COMPLETE 无法解析，阻断`);
    }
    const record = parsed as { transactionId?: unknown };
    if (record.transactionId !== entry.name) {
      throw new TransactionError(`transactions/${entry.name} 的 CLEANUP_COMPLETE transactionId 不匹配，阻断`);
    }
    await rm(txnDir, { recursive: true, force: true });
    await fsyncPath(transactionsRoot);
  }
}

/** Diagnostic-only: never a substitute for holding the publication lock across a read or write. */
export async function assertNoActivePublication(workspaceRoot: string): Promise<void> {
  const activeId = await readActivePointer(workspaceRoot);
  if (activeId !== null) {
    throw new TransactionError(`publication_in_progress: 一个发布事务正在进行（${activeId}）`);
  }
}
