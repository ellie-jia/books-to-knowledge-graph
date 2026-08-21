import type { NoChangeResult, WorkflowChangeSummary, WorkflowPublicationReceipt, WorkflowRun } from "@bkg/schema";
import { withPublicationWriteLock, type PublicationWriteContext } from "../publication/publication-lock.js";
import { recoverPublication, type TransactionStepHook, type TransactionTarget } from "../publication/transaction.js";
import { publishWorkflowCandidateWithReceipt } from "./publication-receipt.js";
import { casAdvanceRun, readRun } from "./run-store.js";

/**
 * Drives a `ready_to_publish` run to a terminal outcome exactly once, holding the exclusive
 * publication lock from acquisition through recovery, receipt reconciliation, the publish-with-
 * receipt sequence (Task 12), and the run's own terminal CAS — a single unbroken locked session.
 * Never calls `runPublish()` (which would acquire its own lock); callers that need the real
 * candidate-building pipeline call `runPublicationOverlayUnderLock` (Task 11, itself lock-agnostic)
 * from inside `writeNonReceiptCandidateFiles`, using the `lockContext` this function hands it.
 */

export class FinalizeRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinalizeRunError";
  }
}

/** Thrown by a caller-supplied `writeNonReceiptCandidateFiles`/`buildReport` to signal the release gate blocked this publish (product-spec's existing blocked/degraded contract) — never thrown by this module itself. */
export class ReleaseBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReleaseBlockedError";
  }
}

function assertReadyToPublish(run: WorkflowRun): asserts run is Extract<WorkflowRun, { status: "ready_to_publish" }> {
  if (run.status !== "ready_to_publish") {
    throw new FinalizeRunError(`run 必须处于 ready_to_publish 状态，当前是 ${run.status}`);
  }
}

export type FinalizeWorkflowRunParams = {
  readonly workspaceRoot: string;
  readonly runId: string;
  /** From `computeWorkflowTransactionTargets` (or equivalent) — must include a `build-report` target; must NOT include the receipt target. */
  readonly nonReceiptTargets?: readonly TransactionTarget[];
  readonly changeSummary?: WorkflowChangeSummary;
  /** Effective route after any Rename; omitted when the run keeps its original route. */
  readonly receiptRouteKey?: string;
  /** Production workflow hook: discovers the complete topology only after publication lock acquisition. */
  readonly prepareLockedPublication?: (
    run: Extract<WorkflowRun, { status: "ready_to_publish" }>,
    lockContext: PublicationWriteContext,
  ) => Promise<{
    readonly nonReceiptTargets: readonly TransactionTarget[];
    readonly changeSummary: WorkflowChangeSummary;
    readonly receiptRouteKey?: string;
    readonly bookKeys: readonly string[];
  }>;
  /**
   * Called once, only on a fresh attempt (never on a resume — a run already carrying a
   * `precommitIntent` has already passed this check once and must not be asked again). Return a
   * `NoChangeResult` when there is genuinely nothing to publish; `null` to proceed with a real
   * publish. A `no_changes` outcome never creates a receipt, never opens a publication
   * transaction, and never touches authority or the Web build.
   */
  readonly checkNoChanges: (run: WorkflowRun) => Promise<NoChangeResult | null>;
  /** Final authority-CAS check executed under the publication lock after recovery and before any candidate/intent write. Return a reason to advance the run to `stale`. */
  readonly checkFresh?: (run: WorkflowRun) => Promise<string | null>;
  /** Writes every non-receipt candidate file except build-report.json. Receives the same lockContext this function acquired, for a real implementation's own per-book locking. */
  readonly writeNonReceiptCandidateFiles: (candidateRoot: string, lockContext: PublicationWriteContext) => Promise<void>;
  /** Given outputManifestHash, returns build-report.json's bytes and the publicationFingerprint recorded inside it. Throw ReleaseBlockedError if the release gate blocks this publish. */
  readonly buildReport: (outputManifestHash: string) => Promise<{ readonly bytes: string; readonly publicationFingerprint: string }>;
  readonly clock?: () => string;
  readonly onStep?: TransactionStepHook;
};

export type FinalizeWorkflowRunResult =
  | { readonly outcome: "published"; readonly run: WorkflowRun; readonly receipt: WorkflowPublicationReceipt }
  | { readonly outcome: "already_committed"; readonly run: WorkflowRun; readonly receipt: WorkflowPublicationReceipt }
  | { readonly outcome: "no_changes"; readonly run: WorkflowRun }
  | { readonly outcome: "blocked"; readonly run: WorkflowRun }
  | { readonly outcome: "stale"; readonly run: WorkflowRun };

export async function finalizeWorkflowRun(params: FinalizeWorkflowRunParams): Promise<FinalizeWorkflowRunResult> {
  const { workspaceRoot, runId } = params;
  return withPublicationWriteLock(workspaceRoot, async (lockContext) => {
    const { run: initialRun, hash: initialHash } = await readRun(workspaceRoot, runId);
    assertReadyToPublish(initialRun);
    const now = params.clock ?? (() => new Date().toISOString());

    // Lock acquired -> recovery, unconditionally and first, before any other decision.
    await recoverPublication(workspaceRoot);

    if (initialRun.precommitIntent === null && params.checkFresh) {
      const staleReason = await params.checkFresh(initialRun);
      if (staleReason) {
        const { precommitIntent: _droppedIntent, ...withoutIntent } = initialRun;
        const finalized = await casAdvanceRun(workspaceRoot, {
          ...withoutIntent,
          status: "stale",
          nextAction: null,
          requestPath: null,
          revision: initialRun.revision + 1,
          previousHash: initialHash,
          updatedAt: now(),
          staleReason: { code: "authority_drift", message: staleReason },
        });
        return { outcome: "stale", run: finalized.run };
      }
    }

    // A run resuming with an existing precommitIntent has already passed this check on the
    // attempt that created that intent — asking again could contradict a receipt already
    // durably promised, so only a genuinely fresh attempt may still decide "nothing to publish".
    if (initialRun.precommitIntent === null) {
      const noChangeResult = await params.checkNoChanges(initialRun);
      if (noChangeResult) {
        const { precommitIntent: _droppedIntent, ...withoutIntent } = initialRun;
        const finalized = await casAdvanceRun(workspaceRoot, {
          ...withoutIntent,
          status: "no_changes",
          nextAction: null,
          requestPath: null,
          revision: initialRun.revision + 1,
          previousHash: initialHash,
          updatedAt: now(),
          noChangeResult,
        });
        return { outcome: "no_changes", run: finalized.run };
      }
    }

    let publishResult;
    try {
      if (!params.prepareLockedPublication && (!params.nonReceiptTargets || !params.changeSummary)) {
        throw new FinalizeRunError("publication targets and change summary must be prepared under the publication lock");
      }
      const prepared = params.prepareLockedPublication
        ? await params.prepareLockedPublication(initialRun, lockContext)
        : {
            nonReceiptTargets: params.nonReceiptTargets!,
            changeSummary: params.changeSummary!,
            ...(params.receiptRouteKey ? { receiptRouteKey: params.receiptRouteKey } : {}),
            bookKeys: [] as readonly string[],
          };
      const publish = () => publishWorkflowCandidateWithReceipt({
          workspaceRoot,
          run: initialRun,
          runHash: initialHash,
          nonReceiptTargets: prepared.nonReceiptTargets,
          changeSummary: prepared.changeSummary,
          ...(prepared.receiptRouteKey ? { receiptRouteKey: prepared.receiptRouteKey } : {}),
          writeNonReceiptCandidateFiles: (candidateRoot) => params.writeNonReceiptCandidateFiles(candidateRoot, lockContext),
          buildReport: params.buildReport,
          ...(params.clock ? { clock: params.clock } : {}),
          ...(params.onStep ? { onStep: params.onStep } : {}),
      });
      publishResult = await lockContext.withSortedBookLocks(prepared.bookKeys, publish);
    } catch (error) {
      if (!(error instanceof ReleaseBlockedError)) throw error;
      // Blocked is always detected inside writeNonReceiptCandidateFiles/buildReport, both called
      // strictly before this attempt's own precommitIntent CAS — initialRun/initialHash are still
      // exactly current (nothing about this run has been written yet in this locked session).
      const { precommitIntent: _droppedIntent, ...withoutIntent } = initialRun;
      const finalized = await casAdvanceRun(workspaceRoot, {
        ...withoutIntent,
        status: "blocked",
        nextAction: null,
        requestPath: null,
        revision: initialRun.revision + 1,
        previousHash: initialHash,
        updatedAt: now(),
        blockedReason: { code: "release_gate_blocked", message: error.message },
      });
      return { outcome: "blocked", run: finalized.run };
    }

    if (publishResult.outcome === "stale") {
      // Same reasoning as the blocked branch: a "stale" verdict is returned before this attempt
      // ever CASes anything (decidePublicationResumeAction runs before any fresh transaction).
      const { precommitIntent: _droppedIntent, ...withoutIntent } = initialRun;
      const finalized = await casAdvanceRun(workspaceRoot, {
        ...withoutIntent,
        status: "stale",
        nextAction: null,
        requestPath: null,
        revision: initialRun.revision + 1,
        previousHash: initialHash,
        updatedAt: now(),
        staleReason: { code: "authority_drift", message: publishResult.reason },
      });
      return { outcome: "stale", run: finalized.run };
    }

    return publishResult;
  });
}
