import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { anchorsLockSchema, type AnchorsLock } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import {
  computeAnchorLockCandidate,
  type AnchorLockCandidate,
} from "../curation/lock-book.js";
import { hashCanonical } from "../fingerprint.js";

/**
 * Stages anchor lock candidates for build/update workflow runs — never writes the authoritative
 * `curation/books/<bookKey>/anchors.lock.json`. Only `lockBook()` (curation/lock-book.ts, used by
 * the manual P0-C `curate lock-book` command) writes there; this module always writes under the
 * run's own candidate curation root. See product-spec.md §11.
 */

export class PrepareAnchorLocksError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrepareAnchorLocksError";
  }
}

const ISOLATED_MIGRATION_STATUSES = new Set(["changed", "ambiguous", "missing"]);

function isolatedLabelsOf(lock: AnchorsLock): readonly string[] {
  return Object.entries(lock)
    .filter(([, entry]) => ISOLATED_MIGRATION_STATUSES.has(entry.migration.status))
    .map(([label]) => label)
    .sort();
}

/**
 * Which change-set bucket (see `workflow/change-set.ts`) a book fell into, translated to what its
 * candidate lock needs: `reuse_unchanged` copies the authoritative lock byte-for-byte with no
 * Parser/worker involvement (`unchanged`/`renamed`); `migrate` re-runs the worker against the
 * candidate Book Package and the authoritative previous lock (`modified`/`rebuild-required`);
 * `create` runs the worker with no previous lock at all (`added`, first version).
 */
export type BookLockPlanKind = "reuse_unchanged" | "migrate" | "create";

export type PrepareBookLockRequest = {
  readonly bookKey: string;
  readonly plan: BookLockPlanKind;
};

export type PreparedBookLock = {
  readonly bookKey: string;
  readonly plan: BookLockPlanKind;
  readonly lock: AnchorsLock;
  readonly isolatedLabels: readonly string[];
  /** `changed`/`ambiguous`/`missing` labels are never auto-promoted to confirmed — see product-spec §8.6. */
  readonly requiresAgentReview: boolean;
  /** Hash of the authoritative lock this candidate was computed against; `null` means it was absent. */
  readonly authorityLockHashAtPrepareTime: string | null;
};

export type PrepareAnchorLocksOptions = {
  readonly workspaceRoot: string;
  /** Candidate Book Package root, e.g. `.work/collections/<runId>/compiled`. */
  readonly candidateCompiledRoot: string;
  /** Candidate curation root, e.g. `.work/collections/<runId>/curation`. */
  readonly candidateCurationRoot: string;
  /** Explicit predecessor authority root; ordinary workflows pass the verified sealed build root. */
  readonly predecessorAuthorityRoot?: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
};

function authorityLockPath(options: PrepareAnchorLocksOptions, bookKey: string): string {
  return join(resolve(options.predecessorAuthorityRoot ?? options.candidateCurationRoot), "books", bookKey, "anchors.lock.json");
}

async function readAuthoritativeLockBytes(options: PrepareAnchorLocksOptions, bookKey: string): Promise<string | null> {
  try {
    return await readFile(authorityLockPath(options, bookKey), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function readAuthoritativeLock(options: PrepareAnchorLocksOptions, bookKey: string): Promise<AnchorsLock | null> {
  const raw = await readAuthoritativeLockBytes(options, bookKey);
  return raw === null ? null : anchorsLockSchema.parse(JSON.parse(raw));
}

/** `null` means the authoritative lock is currently absent — a real, comparable state, not "unknown". */
export function computeAuthorityLockHash(lock: AnchorsLock | null): string | null {
  return lock === null ? null : hashCanonical(lock);
}

export async function readAuthorityLockHash(options: PrepareAnchorLocksOptions, bookKey: string): Promise<string | null> {
  return computeAuthorityLockHash(await readAuthoritativeLock(options, bookKey));
}

/**
 * A run resuming after being interrupted must re-validate that the authoritative lock it staged a
 * candidate against is still the same lock — otherwise the staged candidate no longer reflects
 * reality and must not be silently reused. Called before promoting/reusing a prepared candidate on
 * resume, not during the initial prepare itself.
 */
export async function assertAuthorityLockUnchangedSince(
  options: PrepareAnchorLocksOptions,
  bookKey: string,
  expectedHash: string | null,
): Promise<void> {
  const actual = await readAuthorityLockHash(options, bookKey);
  if (actual !== expectedHash) {
    throw new PrepareAnchorLocksError(
      `${bookKey}：权威 anchors.lock.json 自上次 prepare 后发生了变化` +
        `（期望 ${expectedHash ?? "absent"}，实际 ${actual ?? "absent"}），候选已过期，需要重新 prepare`,
    );
  }
}

/** Same-directory temp file, fsync, rename — mirrors run-store.ts's atomic write primitive. */
async function atomicWriteCandidateLockBytes(candidateCurationRoot: string, bookKey: string, bytes: string): Promise<void> {
  const targetPath = join(resolve(candidateCurationRoot), "books", bookKey, "anchors.lock.json");
  const dir = dirname(targetPath);
  await mkdir(dir, { recursive: true });
  const tmpPath = join(dir, `.${basename(targetPath)}.${randomBytes(6).toString("hex")}.tmp`);
  const handle = await open(tmpPath, "w");
  try {
    await handle.writeFile(bytes, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmpPath, targetPath);
}

async function atomicWriteCandidateLock(candidateCurationRoot: string, bookKey: string, lock: AnchorsLock): Promise<void> {
  await atomicWriteCandidateLockBytes(candidateCurationRoot, bookKey, canonicalJsonFile(lock));
}

async function planReuseUnchanged(
  options: PrepareAnchorLocksOptions,
  bookKey: string,
): Promise<{ readonly lock: AnchorsLock; readonly rawBytes: string; readonly authorityHash: string | null }> {
  const rawBytes = await readAuthoritativeLockBytes(options, bookKey);
  if (rawBytes === null) {
    throw new PrepareAnchorLocksError(
      `${bookKey}：reuse_unchanged 要求权威 anchors.lock.json 已存在，但当前缺失`,
    );
  }
  const lock = anchorsLockSchema.parse(JSON.parse(rawBytes));
  return { lock, rawBytes, authorityHash: computeAuthorityLockHash(lock) };
}

async function planMigrateOrCreate(
  options: PrepareAnchorLocksOptions,
  bookKey: string,
  plan: "migrate" | "create",
): Promise<{ readonly candidate: AnchorLockCandidate; readonly authorityHash: string | null }> {
  const authorityHash = await readAuthorityLockHash(options, bookKey);
  const candidate = await computeAnchorLockCandidate({
    workspaceRoot: options.workspaceRoot,
    bookKey,
    getAnchorResolverFingerprint: options.getAnchorResolverFingerprint,
    compiledRoot: options.candidateCompiledRoot,
    previousLockCurationRoot: options.predecessorAuthorityRoot ?? options.candidateCurationRoot,
    // A first-version Book Map is Agent-authored in the run-local candidate tree and must not be
    // copied into authority before the publication transaction. Existing-book migration continues
    // to read the authoritative Book Map that the candidate is updating.
    bookMapCurationRoot: plan === "create"
      ? options.candidateCurationRoot
      : (options.predecessorAuthorityRoot ?? options.candidateCurationRoot),
  });
  return { candidate, authorityHash };
}

/**
 * Stages one book's candidate anchor lock under `candidateCurationRoot`. Never touches
 * `curation/books/<bookKey>/anchors.lock.json` — success or failure, the authoritative file is
 * always untouched; only the caller's later publication transaction (Task 9-11) may promote a
 * candidate to authority.
 */
export async function prepareBookLock(
  options: PrepareAnchorLocksOptions,
  request: PrepareBookLockRequest,
): Promise<PreparedBookLock> {
  if (request.plan === "reuse_unchanged") {
    const { lock, rawBytes, authorityHash } = await planReuseUnchanged(options, request.bookKey);
    // 逐字节复用：直接搬运权威文件的原始字节，不经过 parse → re-serialize，避免任何理论上的
    // 重新规范化风险；"byte-identical" 是产品合同的字面要求，不是"逻辑等价"。
    await atomicWriteCandidateLockBytes(options.candidateCurationRoot, request.bookKey, rawBytes);
    const isolatedLabels = isolatedLabelsOf(lock);
    return {
      bookKey: request.bookKey,
      plan: request.plan,
      lock,
      isolatedLabels,
      requiresAgentReview: isolatedLabels.length > 0,
      authorityLockHashAtPrepareTime: authorityHash,
    };
  }

  const { candidate, authorityHash } = await planMigrateOrCreate(options, request.bookKey, request.plan);
  await atomicWriteCandidateLock(options.candidateCurationRoot, request.bookKey, candidate.lock);
  return {
    bookKey: request.bookKey,
    plan: request.plan,
    lock: candidate.lock,
    isolatedLabels: candidate.isolatedLabels,
    requiresAgentReview: candidate.isolatedLabels.length > 0,
    authorityLockHashAtPrepareTime: authorityHash,
  };
}

/** Prepares every requested book's candidate lock; a later request's failure never undoes an earlier one's candidate write. */
export async function prepareAnchorLocks(
  options: PrepareAnchorLocksOptions,
  requests: readonly PrepareBookLockRequest[],
): Promise<readonly PreparedBookLock[]> {
  const results: PreparedBookLock[] = [];
  for (const request of requests) {
    results.push(await prepareBookLock(options, request));
  }
  return results;
}
