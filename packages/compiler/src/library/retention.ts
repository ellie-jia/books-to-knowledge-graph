import {
  isLiveOperation,
  type OperationLiveness,
} from "../workflow/operation-liveness.js";

/**
 * What one retained Collection build contributes to GC's root set. Legacy builds naturally
 * produce empty `bookKnowledgeIds`/`collectionSynthesisIds` (they never reference the semantic
 * library at all); Plan B builds populate all three arrays. Deliberately a plain descriptor, not
 * something this module derives itself from a `VerifiedSealedBuild` — the real-filesystem
 * derivation (reading a build's own authority tree) lives in `gc.ts`, which is the one place that
 * needs to touch disk; this module stays pure and equally testable for either build kind.
 */
export type RetainedBuildDescriptor = {
  readonly collectionId: string;
  readonly buildId: string;
  readonly packageIds: readonly string[];
  readonly bookKnowledgeIds: readonly string[];
  readonly collectionSynthesisIds: readonly string[];
};

export type RetentionRoots = {
  readonly buildIds: ReadonlySet<string>;
  readonly packageIds: ReadonlySet<string>;
  readonly bookKnowledgeIds: ReadonlySet<string>;
  readonly collectionSynthesisIds: ReadonlySet<string>;
  readonly liveOperationIds: ReadonlySet<string>;
};

/**
 * The complete root set mark-sweep must never collect through. `retainedBuilds` should already be
 * every build not explicitly pruned (plan default: keep everything) — see `selectPrunableBuilds`
 * for the one sanctioned way a build leaves this list. `operations` covers both live candidates
 * (a sealed-but-unaccepted Plan B build, Task 9) and resumable legacy `WorkflowRun`s mapped through
 * `isLiveOperation` — an operation that is not currently live contributes nothing here, but this
 * function never deletes anything itself; a caller still decides what an operation's own liveness
 * implies for whatever build it is building.
 */
export function computeRetentionRoots(
  retainedBuilds: readonly RetainedBuildDescriptor[],
  operations: readonly OperationLiveness[],
  now: () => Date = () => new Date(),
): RetentionRoots {
  return {
    buildIds: new Set(retainedBuilds.map((build) => build.buildId)),
    packageIds: new Set(retainedBuilds.flatMap((build) => build.packageIds)),
    bookKnowledgeIds: new Set(retainedBuilds.flatMap((build) => build.bookKnowledgeIds)),
    collectionSynthesisIds: new Set(retainedBuilds.flatMap((build) => build.collectionSynthesisIds)),
    liveOperationIds: new Set(operations.filter((operation) => isLiveOperation(operation, now)).map((operation) => operation.operationId)),
  };
}

export type BuildRetentionCandidate = {
  readonly collectionId: string;
  readonly buildId: string;
  readonly isCurrent: boolean;
};

export class BuildRetentionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BuildRetentionError";
  }
}

/**
 * The one place a build may leave the default "keep everything" root set. Refuses the current
 * build, any explicitly pinned build, and any build a live operation is still targeting — pruning
 * requires an *explicit* choice (`requestedPruneBuildIds`) precisely because the default policy is
 * to keep everything; this never infers a build is safe to prune from its absence anywhere else.
 */
export function selectPrunableBuilds(
  candidates: readonly BuildRetentionCandidate[],
  requestedPruneBuildIds: ReadonlySet<string>,
  pinnedBuildIds: ReadonlySet<string> = new Set(),
  inProgressBuildIds: ReadonlySet<string> = new Set(),
): readonly string[] {
  const prunable: string[] = [];
  for (const candidate of candidates) {
    if (!requestedPruneBuildIds.has(candidate.buildId)) continue;
    if (candidate.isCurrent) {
      throw new BuildRetentionError(`cannot prune the current build: ${candidate.buildId}`);
    }
    if (pinnedBuildIds.has(candidate.buildId)) {
      throw new BuildRetentionError(`cannot prune a pinned build: ${candidate.buildId}`);
    }
    if (inProgressBuildIds.has(candidate.buildId)) {
      throw new BuildRetentionError(`cannot prune a build a live operation is still targeting: ${candidate.buildId}`);
    }
    prunable.push(candidate.buildId);
  }
  return prunable;
}
