import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  HandoffFromParent,
  WorkflowInputSnapshot,
  WorkflowRun,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { captureSourceSnapshot } from "../source-resolution/source-snapshot.js";
import {
  classifyChanges,
  computeChangeSetHash,
  type ChangeSet,
  type CurrentSourceFile,
  type PreviousSourceFile,
} from "./change-set.js";
import { seedCandidateFromActiveBuild } from "../collection-storage/active-collection.js";
import { locateCollection, readActiveSourceInventory } from "./locate-collection.js";
import { casAdvanceRun, createRun, generateRunId, readRun, runExists } from "./run-store.js";
import { computeConditionalOutcome, persistConditionalOutcome } from "./update-coordinator.js";

/**
 * Idempotent, crash-safe parent/child handoff state machine: a `build` run that hits a Skill
 * owned by another (or its own) Collection and whose Agent chooses `Update/Fold-in owner` never
 * becomes an `update` run in place — it transitions through a persistent `handoff_pending` ->
 * `handed_off` sequence while a brand new `update` run, bound to the owner's UUID/route, is
 * created and (once the parent is safely terminal) activated. See product-spec.md §8.1 "同名
 * Skill 处理" and this repo's P0-F plan Task 15.
 */

export class HandoffError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HandoffError";
  }
}

function nowIso(clock?: () => string): string {
  return (clock ?? (() => new Date().toISOString()))();
}

async function writeJsonFile(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, `${JSON.stringify(value)}\n`, "utf8");
}

/** `null` unless `run` is already in the parent side of a handoff (`handoff_pending`/`handed_off`). */
function parentHandoff(run: WorkflowRun): HandoffFromParent | null {
  if (run.status === "handoff_pending" || run.status === "handed_off") return run.handoff;
  return null;
}

/**
 * Every `WorkflowRun` variant shares these fields with the same name and type (`runIdentityShape`
 * + `decisionsShape` in `@bkg/schema`'s workflow-run.ts). TypeScript's rest-destructuring across a
 * discriminated union doesn't preserve precise per-field types when the remainder is later
 * re-spread into a different variant, so state-transition helpers below read the common fields
 * through this single, non-union-typed picker instead of `{ ...omit, override }`.
 */
function baseFields(run: WorkflowRun) {
  return {
    schemaVersion: run.schemaVersion,
    runId: run.runId,
    operation: run.operation,
    revision: run.revision,
    previousHash: run.previousHash,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    targetCollectionId: run.targetCollectionId,
    targetRouteKey: run.targetRouteKey,
    predecessor: run.predecessor ?? null,
    candidateRoot: run.candidateRoot,
    inputSnapshot: run.inputSnapshot,
    changeSetHash: run.changeSetHash,
    curationScope: run.curationScope,
    guideRecurationAuthoritySnapshotHash: run.guideRecurationAuthoritySnapshotHash,
    bookKeyAssignment: run.bookKeyAssignment,
    removalDecision: run.removalDecision,
    skillConflictChoice: run.skillConflictChoice,
    generationDecision: run.generationDecision,
  };
}

/**
 * Binds a parent and its child together: both `handoffFromParentSchema.handoffRequestHash` and
 * `handoffFromChildSchema.handoffRequestHash` must equal this exact value, so activation can
 * verify the pairing wasn't corrupted or mismatched to some other run.
 */
export function computeHandoffRequestHash(input: {
  readonly ownerCollectionId: string;
  readonly ownerRouteKey: string;
  readonly parentRunId: string;
  readonly childRunId: string;
}): string {
  return hashCanonical(input);
}

function dedupePreservingOrder(expressions: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const expression of expressions) {
    if (seen.has(expression)) continue;
    seen.add(expression);
    result.push(expression);
  }
  return result;
}

type FoldInComputation = {
  readonly inputSnapshot: WorkflowInputSnapshot;
  readonly changeSet: ChangeSet;
  readonly changeSetHash: string;
};

/**
 * Expands `unionExpressions` fresh from the filesystem and classifies it against the owner's
 * authoritative manifest. Cross-checks every path the owner already has on record against this
 * fresh scan: a disagreement means the owner Collection's own files drifted on disk without going
 * through its own `update` — that must be reconciled directly on the owner, not silently absorbed
 * by an unrelated build's fold-in.
 */
async function computeFoldIn(
  workspaceRoot: string,
  ownerManifest: ReturnType<typeof readActiveSourceInventory>,
  unionExpressions: readonly string[],
): Promise<FoldInComputation> {
  const freshSnapshot = await captureSourceSnapshot(unionExpressions, { workspaceRoot });
  const eligibleFiles = freshSnapshot.files.filter((file) => file.eligible);

  const freshByPath = new Map(eligibleFiles.map((file) => [file.relativePath, file] as const));
  for (const ownerFile of ownerManifest.files) {
    const fresh = freshByPath.get(ownerFile.relativePath);
    if (fresh && fresh.sha256 !== ownerFile.sha256) {
      throw new HandoffError(
        `Fold-in 联合输入中 ${ownerFile.relativePath} 的哈希与 owner 权威记录不一致；` +
          "请先对 owner Collection 单独执行 update 以消除漂移，再重试 Fold-in",
      );
    }
  }

  const previous: readonly PreviousSourceFile[] = ownerManifest.files.map((file) => ({
    relativePath: file.relativePath,
    sha256: file.sha256,
    bookKey: file.bookKey,
  }));
  const current: readonly CurrentSourceFile[] = eligibleFiles.map((file) => ({
    relativePath: file.relativePath,
    sha256: file.sha256,
  }));
  const changeSet = classifyChanges(previous, current);
  const changeSetHash = computeChangeSetHash(changeSet);

  const bookKeyByPath = new Map<string, string>();
  for (const entry of changeSet.unchanged) bookKeyByPath.set(entry.path, entry.bookKey);
  for (const entry of changeSet.modified) bookKeyByPath.set(entry.path, entry.bookKey);
  for (const entry of changeSet.renamed) bookKeyByPath.set(entry.currentPath, entry.bookKey);
  for (const entry of changeSet.rebuildRequired) bookKeyByPath.set(entry.currentPath, entry.bookKey);

  const inputSnapshot: WorkflowInputSnapshot = {
    sourceInputs: [...unionExpressions],
    files: eligibleFiles.map((file) => ({
      relativePath: file.relativePath,
      sha256: file.sha256,
      size: file.size,
      mtimeMs: file.mtimeMs,
      bookKey: bookKeyByPath.get(file.relativePath) ?? null,
    })),
  };

  return { inputSnapshot, changeSet, changeSetHash };
}

// --- Step A: parent -> handoff_pending (pre-allocates childRunId + handoffRequestHash) ----------

export type BeginHandoffParams = {
  readonly workspaceRoot: string;
  /** Must be `awaiting_skill_conflict_choice` on a fresh call; `handoff_pending`/`handed_off` are accepted idempotently. */
  readonly parentRun: WorkflowRun;
  readonly parentHash: string;
  readonly ownerCollectionId: string;
  readonly ownerRouteKey: string;
  readonly clock?: () => string;
};

export async function beginHandoff(
  params: BeginHandoffParams,
): Promise<{ readonly run: WorkflowRun; readonly hash: string; readonly handoff: HandoffFromParent }> {
  const { workspaceRoot, parentRun, parentHash } = params;
  const existing = parentHandoff(parentRun);
  if (existing) {
    return { run: parentRun, hash: parentHash, handoff: existing };
  }
  if (parentRun.status !== "awaiting_skill_conflict_choice") {
    throw new HandoffError(`beginHandoff 只能从 awaiting_skill_conflict_choice 状态发起，当前是 ${parentRun.status}`);
  }

  const childRunId = generateRunId();
  const handoffRequestHash = computeHandoffRequestHash({
    ownerCollectionId: params.ownerCollectionId,
    ownerRouteKey: params.ownerRouteKey,
    parentRunId: parentRun.runId,
    childRunId,
  });
  const handoff: HandoffFromParent = {
    direction: "from_parent",
    ownerCollectionId: params.ownerCollectionId,
    ownerRouteKey: params.ownerRouteKey,
    childRunId,
    handoffRequestHash,
  };

  const advanced = await casAdvanceRun(workspaceRoot, {
    ...baseFields(parentRun),
    status: "handoff_pending",
    nextAction: "finalize_handoff",
    requestPath: null,
    revision: parentRun.revision + 1,
    previousHash: parentHash,
    updatedAt: nowIso(params.clock),
    handoff,
  });
  return { run: advanced.run, hash: advanced.hash, handoff };
}

// --- Step B: create the child update run, bound to the owner's UUID/route -----------------------

export type CreateHandoffChildParams = {
  readonly workspaceRoot: string;
  /** Must carry a `from_parent` handoff record (`handoff_pending` or `handed_off`). */
  readonly parentRun: WorkflowRun;
  readonly clock?: () => string;
};

/**
 * Idempotent: if `handoff.childRunId` already exists, re-derives the same fold-in union fresh and
 * asserts it still matches the existing child's recorded `changeSetHash` before returning it —
 * never creates a second run for the same parent.
 */
export async function createHandoffChild(
  params: CreateHandoffChildParams,
): Promise<{ readonly run: WorkflowRun; readonly hash: string }> {
  const { workspaceRoot, parentRun } = params;
  const handoff = parentHandoff(parentRun);
  if (!handoff) {
    throw new HandoffError("createHandoffChild 需要一个携带 from_parent handoff 记录的 parent run（handoff_pending 或 handed_off）");
  }

  const owner = await locateCollection(workspaceRoot, handoff.ownerCollectionId);
  if (owner.routeKey !== handoff.ownerRouteKey) {
    throw new HandoffError("handoff owner route 与 verified active Collection 不一致");
  }
  const ownerManifest = readActiveSourceInventory(owner);
  const unionExpressions = dedupePreservingOrder([...ownerManifest.sourceInputs, ...parentRun.inputSnapshot.sourceInputs]);
  const foldIn = await computeFoldIn(workspaceRoot, ownerManifest, unionExpressions);

  if (await runExists(workspaceRoot, handoff.childRunId)) {
    const existing = await readRun(workspaceRoot, handoff.childRunId);
    if (existing.run.changeSetHash !== foldIn.changeSetHash) {
      throw new HandoffError(
        `child run ${handoff.childRunId} 已存在，但重算的 Fold-in union hash 与其记录不一致——` +
          "owner 权威状态自 handoff 创建后发生了漂移",
      );
    }
    return existing;
  }

  const requestPath = `.work/collections/${handoff.childRunId}/handoff-activation-request.json`;
  await writeJsonFile(join(resolve(workspaceRoot), requestPath), {
    parentRunId: parentRun.runId,
    ownerCollectionId: handoff.ownerCollectionId,
    ownerRouteKey: handoff.ownerRouteKey,
  });

  // update-coordinator.ts's recomputeAndVerifyChangeSet (called by every one of its resolve*
  // functions, unconditionally) reads this same context file for every "update"-operation run —
  // a handoff child is exactly that, but is never created via update-coordinator.ts's own
  // prepareUpdate (the only other place this file is written), so it must be written here too, or
  // the child crashes on its very first resolve* call with an ENOENT. A handoff child never carries
  // an explicit --rebuild request of its own (that flag only exists on a direct prepareUpdate
  // call) — its "rebuild" classification, if any, only ever comes from descriptor_drift
  // (toolchain-detected, not user-requested), so an empty list here is always correct, never a
  // stand-in for a real value this constructor doesn't have.
  await writeJsonFile(join(resolve(workspaceRoot), `.work/collections/${handoff.childRunId}/rebuild-book-keys.json`), {
    rebuildBookKeys: [],
  });
  await writeJsonFile(join(resolve(workspaceRoot), `.work/collections/${handoff.childRunId}/curation-profile.json`), {
    profile: owner.collection.curationProfile,
  });

  const createdAt = nowIso(params.clock);
  const childRun: WorkflowRun = {
    // Handoff children are constructed directly here; v5 is the persisted review-state contract.
    schemaVersion: 5,
    runId: handoff.childRunId,
    operation: "update",
    revision: 0,
    previousHash: null,
    createdAt,
    updatedAt: createdAt,
    targetCollectionId: handoff.ownerCollectionId,
    targetRouteKey: handoff.ownerRouteKey,
    predecessor: { buildId: owner.active.build.buildId, manifestHash: owner.active.build.manifestHash },
    candidateRoot: `.work/collections/${handoff.childRunId}/compiled`,
    inputSnapshot: foldIn.inputSnapshot,
    changeSetHash: foldIn.changeSetHash,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    status: "awaiting_handoff_activation",
    nextAction: "activate_handoff",
    requestPath,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
    handoff: {
      direction: "from_child",
      parentRunId: parentRun.runId,
      ownerCollectionId: handoff.ownerCollectionId,
      ownerRouteKey: handoff.ownerRouteKey,
      handoffRequestHash: handoff.handoffRequestHash,
    },
  };
  const childRoot = join(resolve(workspaceRoot), ".work/collections", handoff.childRunId);
  await seedCandidateFromActiveBuild({
    workspaceRoot,
    context: owner.active,
    candidateCompiledRoot: join(childRoot, "compiled"),
    candidateCurationRoot: join(childRoot, "curation"),
  });
  return createRun(workspaceRoot, childRun);
}

// --- Step C: parent -> handed_off (terminal; parent can never publish from here) ------------------

export type CompleteHandoffParams = {
  readonly workspaceRoot: string;
  readonly parentRun: WorkflowRun;
  readonly parentHash: string;
  readonly clock?: () => string;
};

export async function completeHandoff(
  params: CompleteHandoffParams,
): Promise<{ readonly run: WorkflowRun; readonly hash: string }> {
  const { workspaceRoot, parentRun, parentHash } = params;
  if (parentRun.status === "handed_off") return { run: parentRun, hash: parentHash };
  if (parentRun.status !== "handoff_pending") {
    throw new HandoffError(`completeHandoff 需要 handoff_pending 状态的 parent run，当前是 ${parentRun.status}`);
  }
  return casAdvanceRun(workspaceRoot, {
    ...baseFields(parentRun),
    status: "handed_off",
    nextAction: null,
    requestPath: null,
    revision: parentRun.revision + 1,
    previousHash: parentHash,
    updatedAt: nowIso(params.clock),
    handoff: parentRun.handoff,
  });
}

// --- Top-level orchestrator: A -> B -> C, each step idempotent and re-entrant -------------------

export type RunBuildToUpdateHandoffParams = {
  readonly workspaceRoot: string;
  readonly parentRun: WorkflowRun;
  readonly parentHash: string;
  readonly ownerCollectionId: string;
  readonly ownerRouteKey: string;
  readonly clock?: () => string;
};

export async function runBuildToUpdateHandoff(
  params: RunBuildToUpdateHandoffParams,
): Promise<{ readonly parentRun: WorkflowRun; readonly childRun: WorkflowRun }> {
  const clockOption = params.clock ? { clock: params.clock } : {};
  const begun = await beginHandoff(params);
  const childCreated = await createHandoffChild({ workspaceRoot: params.workspaceRoot, parentRun: begun.run, ...clockOption });
  const completed = await completeHandoff({
    workspaceRoot: params.workspaceRoot,
    parentRun: begun.run,
    parentHash: begun.hash,
    ...clockOption,
  });
  return { parentRun: completed.run, childRun: childCreated.run };
}

// --- Step D: child validates parent, then leaves awaiting_handoff_activation ---------------------

export type ActivateHandoffChildParams = {
  readonly workspaceRoot: string;
  readonly childRunId: string;
  /** Only reached when the fold-in has neither `removed` nor `added` entries — see `computeConditionalOutcome`. */
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly clock?: () => string;
};

export type ActivateHandoffChildResult =
  | { readonly outcome: "activated"; readonly run: WorkflowRun }
  | { readonly outcome: "already_active"; readonly run: WorkflowRun }
  | { readonly outcome: "stale"; readonly run: WorkflowRun };

/**
 * Re-validates the parent binding and re-derives the fold-in union fresh (owner authority may
 * have moved since the child was created) before leaving `awaiting_handoff_activation`. A
 * `changeSetHash` mismatch against what the child already carries is genuine drift, not a bug —
 * it transitions the child straight to `stale` rather than silently proceeding on a plan that no
 * longer matches reality.
 */
export async function activateHandoffChild(params: ActivateHandoffChildParams): Promise<ActivateHandoffChildResult> {
  const { workspaceRoot, childRunId } = params;
  const { run: childRun, hash: childHash } = await readRun(workspaceRoot, childRunId);
  if (childRun.status !== "awaiting_handoff_activation") {
    return { outcome: "already_active", run: childRun };
  }
  const handoff = childRun.handoff;
  const { run: parentRun } = await readRun(workspaceRoot, handoff.parentRunId);
  if (parentRun.status !== "handed_off") {
    throw new HandoffError(`parent run ${handoff.parentRunId} 尚未完成 handoff（当前状态 ${parentRun.status}），child 暂不能激活`);
  }
  if (parentRun.handoff.childRunId !== childRunId || parentRun.handoff.handoffRequestHash !== handoff.handoffRequestHash) {
    throw new HandoffError(`child run ${childRunId} 与 parent run ${handoff.parentRunId} 的 handoff 绑定不一致`);
  }

  const owner = await locateCollection(workspaceRoot, handoff.ownerCollectionId);
  if (owner.routeKey !== handoff.ownerRouteKey) {
    throw new HandoffError("handoff owner route 与 verified active Collection 不一致");
  }
  const ownerManifest = readActiveSourceInventory(owner);
  const foldIn = await computeFoldIn(workspaceRoot, ownerManifest, childRun.inputSnapshot.sourceInputs);

  if (foldIn.changeSetHash !== childRun.changeSetHash) {
    const staled = await casAdvanceRun(workspaceRoot, {
      ...baseFields(childRun),
      status: "stale",
      nextAction: null,
      requestPath: null,
      revision: childRun.revision + 1,
      previousHash: childHash,
      updatedAt: nowIso(params.clock),
      staleReason: {
        code: "owner_authority_drift",
        message: "owner Collection 的权威 source manifest 自 handoff 创建以来发生了变化",
      },
    });
    return { outcome: "stale", run: staled.run };
  }

  // A legitimate fold-in doesn't always add a new source: the union might turn out to be a pure
  // removal (an owner file disappeared from disk), a pure modified/rebuild-required/renamed set,
  // or even a no-op — never just the "added" case this function used to assume was the only
  // possibility. Route through the same removed -> book-keys -> (Skill-choice or confirmation)
  // priority order prepareUpdate's own tail already applies (product-spec §11.1), so a fold-in
  // child behaves exactly like any other update run reaching this same fork.
  if (foldIn.changeSet.removed.length > 0) {
    const pendingRemovals = [...foldIn.changeSet.removed]
      .map((entry) => ({ relativePath: entry.path, bookKey: entry.bookKey }))
      .sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));
    const requestPath = `.work/collections/${childRunId}/removal-request.json`;
    await writeJsonFile(join(resolve(workspaceRoot), requestPath), { pendingRemovals });
    const advanced = await casAdvanceRun(workspaceRoot, {
      ...baseFields(childRun),
      status: "awaiting_removal_confirmation",
      nextAction: "confirm_removals",
      requestPath,
      revision: childRun.revision + 1,
      previousHash: childHash,
      updatedAt: nowIso(params.clock),
      pendingRemovals,
    });
    return { outcome: "activated", run: advanced.run };
  }

  if (foldIn.changeSet.added.length > 0) {
    const pendingBookKeys = [...foldIn.changeSet.added]
      .map((entry) => ({ relativePath: entry.path, sourceSha256: entry.sha256 }))
      .sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));

    const requestPath = `.work/collections/${childRunId}/book-key-request.json`;
    await writeJsonFile(join(resolve(workspaceRoot), requestPath), { pendingBookKeys });

    const advanced = await casAdvanceRun(workspaceRoot, {
      ...baseFields(childRun),
      status: "awaiting_book_keys",
      nextAction: "assign_book_keys",
      requestPath,
      revision: childRun.revision + 1,
      previousHash: childHash,
      updatedAt: nowIso(params.clock),
      pendingBookKeys,
    });
    return { outcome: "activated", run: advanced.run };
  }

  // Neither removed nor added: a modified/rebuild-required/renamed/no-change fold-in. This is
  // exactly the fork every other resolve* step in update-coordinator.ts reaches once removal and
  // book-keys are settled — reuse its own conditional-analyze + Skill-conflict-assessment +
  // generation-request logic rather than re-deriving it here, where it could silently drift.
  const located = owner;
  const outcome = await computeConditionalOutcome({
    workspaceRoot,
    runId: childRunId,
    candidateRoot: childRun.candidateRoot,
    inputSnapshot: childRun.inputSnapshot,
    changeSet: foldIn.changeSet,
    located,
    bookKeyAssignment: null,
    getAnchorResolverFingerprint: params.getAnchorResolverFingerprint,
  });
  const persisted = await persistConditionalOutcome(workspaceRoot, childRun, childHash, outcome, {}, params.clock);
  return { outcome: "activated", run: persisted.run };
}
