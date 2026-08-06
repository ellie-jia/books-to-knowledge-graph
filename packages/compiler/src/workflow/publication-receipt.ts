import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  publicationPrecommitIntentSchema,
  workflowPublicationReceiptSchema,
  WORKFLOW_PUBLICATION_RECEIPT_SCHEMA_VERSION,
  type PublicationPrecommitIntent,
  type PublicationTargetHashEntry,
  type WorkflowChangeSummary,
  type WorkflowOperation,
  type WorkflowPublicationReceipt,
  type WorkflowRun,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { computeCandidateOutputManifestHash, computeWorkflowReceiptTarget } from "../publication/build-candidate.js";
import {
  beginPublicationTransaction,
  commitPublicationTransactionSafely,
  computeTargetContentHash,
  discardPublicationCandidate,
  recoverPublication,
  sealPublicationCandidate,
  type PublicationTransactionHandle,
  type TransactionStepHook,
  type TransactionTarget,
} from "../publication/transaction.js";
import { casAdvanceRun } from "./run-store.js";

/**
 * Publishes a workflow run's candidate together with a durable `workflow-receipt.json` in the
 * *same* transaction, via the self-reference-free sequence: capture pre-publish authority target
 * hashes → begin the transaction (receipt target included from the start) → write every non-
 * receipt candidate file → compute outputManifestHash (build-report.json and the receipt itself
 * don't exist on candidate disk yet, so neither can leak into it) → build the report and
 * publicationFingerprint → hash every non-receipt candidate target (now including build-report) →
 * build and canonicalize the receipt → persist `precommitIntent` via run-store CAS *before* the
 * receipt candidate file is written → write the receipt candidate → seal (exactly once, on the
 * complete target set) → commit. See product-spec.md and this module's tests for why each step is
 * ordered exactly this way.
 */

export class PublicationReceiptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublicationReceiptError";
  }
}

function sortedTargetHashes(entries: readonly PublicationTargetHashEntry[]): PublicationTargetHashEntry[] {
  return [...entries].sort((left, right) => (left.targetId < right.targetId ? -1 : left.targetId > right.targetId ? 1 : 0));
}

/** Re-exported for convenience — the canonical definition lives in build-candidate.ts alongside every other `computeWorkflow*Targets` helper. */
export { computeWorkflowReceiptTarget };

/** Hashes every given target's current content at `root` — `null` entries mean "absent". Sorted by targetId. */
export async function captureTargetContentHashes(
  root: string,
  targets: readonly Pick<TransactionTarget, "id" | "relativePath">[],
): Promise<PublicationTargetHashEntry[]> {
  const entries = await Promise.all(
    targets.map(async (target) => ({ targetId: target.id, hash: await computeTargetContentHash(root, target) })),
  );
  return sortedTargetHashes(entries);
}

export type BuildWorkflowPublicationReceiptParams = {
  readonly runId: string;
  /** Identifies what this publish was trying to accomplish — pass the run's own `changeSetHash`. */
  readonly requestHash: string;
  readonly operation: WorkflowOperation;
  readonly collectionId: string;
  readonly routeKey: string;
  readonly publicationFingerprint: string;
  readonly changeSummary: WorkflowChangeSummary;
  /** Every non-receipt target's committed hash — already captured, e.g. via `captureTargetContentHashes`. */
  readonly nonReceiptTargetHashes: readonly PublicationTargetHashEntry[];
};

/** Builds and schema-validates a receipt. Never includes its own hash — see module docs. */
export function buildWorkflowPublicationReceipt(
  params: BuildWorkflowPublicationReceiptParams,
): WorkflowPublicationReceipt {
  const nonReceiptTargetHashes = sortedTargetHashes(params.nonReceiptTargetHashes);
  return workflowPublicationReceiptSchema.parse({
    schemaVersion: WORKFLOW_PUBLICATION_RECEIPT_SCHEMA_VERSION,
    runId: params.runId,
    requestHash: params.requestHash,
    operation: params.operation,
    collectionId: params.collectionId,
    routeKey: params.routeKey,
    publicationFingerprint: params.publicationFingerprint,
    changeSummary: params.changeSummary,
    nonReceiptTargetHashes,
    authorityTargetSetHash: hashCanonical(nonReceiptTargetHashes),
  });
}

/** Canonical bytes (ready to write as-is) and their hash — the value that becomes `precommitIntent.receiptSha256`. */
export function canonicalizeWorkflowPublicationReceipt(
  receipt: WorkflowPublicationReceipt,
): { readonly bytes: string; readonly sha256: string } {
  return { bytes: canonicalJsonFile(receipt), sha256: hashCanonical(receipt) };
}

export type PublicationResumeDecision =
  | { readonly action: "already_committed" }
  | { readonly action: "safe_to_retry" }
  | { readonly action: "stale"; readonly reason: string };

/**
 * The three-branch resume judgment (product-spec / plan Task 12): does the authority receipt
 * already match what this precommit intended (branch 1)? If not, has every authority target held
 * exactly at its pre-publish snapshot (branch 2 — safe to redo the sequence from scratch), or has
 * something drifted (branch 3 — stale, must not proceed)? A prior run's receipt carrying a
 * different `requestHash` is not itself a conflict; only actual target-hash drift is.
 */
export async function decidePublicationResumeAction(
  workspaceRoot: string,
  intent: PublicationPrecommitIntent,
  receiptTarget: TransactionTarget,
  allTargets: readonly TransactionTarget[],
): Promise<PublicationResumeDecision> {
  const receiptTreeHash = await computeTargetContentHash(workspaceRoot, receiptTarget);
  if (receiptTreeHash !== null) {
    const absolutePath = join(resolve(workspaceRoot), ...receiptTarget.relativePath.split("/"));
    const raw = await readFile(absolutePath, "utf8").catch(() => null);
    const parsed = raw === null ? null : ((): unknown => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    })();
    const result = parsed === null ? null : workflowPublicationReceiptSchema.safeParse(parsed);
    if (result?.success && hashCanonical(result.data) === intent.receiptSha256) {
      return { action: "already_committed" };
    }
  }

  const currentHashes = await captureTargetContentHashes(workspaceRoot, allTargets);
  const currentByTargetId = new Map(currentHashes.map((entry) => [entry.targetId, entry.hash]));
  for (const expected of intent.prePublishAuthorityTargetHashes) {
    const actual = currentByTargetId.get(expected.targetId);
    if (actual === undefined) {
      return { action: "stale", reason: `目标 ${expected.targetId} 不在当前 target 集合中，阻断` };
    }
    if (actual !== expected.hash) {
      return { action: "stale", reason: `目标 ${expected.targetId} 自上次发布快照以来已发生变化，阻断` };
    }
  }
  return { action: "safe_to_retry" };
}

async function emitStep(hook: TransactionStepHook | undefined, label: string): Promise<void> {
  if (hook) await hook(label);
}

export type PublishWorkflowCandidateWithReceiptParams = {
  readonly workspaceRoot: string;
  /** Must be `status: "ready_to_publish"`. */
  readonly run: WorkflowRun;
  readonly runHash: string;
  /** From `computeWorkflowTransactionTargets` (or equivalent) — must include a `build-report` target; must NOT include the receipt target. */
  readonly nonReceiptTargets: readonly TransactionTarget[];
  readonly changeSummary: WorkflowChangeSummary;
  /** Effective route after any Rename; defaults to the run's original targetRouteKey. */
  readonly receiptRouteKey?: string;
  /** Writes every non-receipt candidate file EXCEPT build-report.json (this function writes that one itself, after computing outputManifestHash). */
  readonly writeNonReceiptCandidateFiles: (candidateRoot: string) => Promise<void>;
  /** Given outputManifestHash (excluding build-report.json and the receipt), returns build-report.json's bytes and the publicationFingerprint recorded inside it. */
  readonly buildReport: (outputManifestHash: string) => Promise<{ readonly bytes: string; readonly publicationFingerprint: string }>;
  readonly clock?: () => string;
  readonly onStep?: TransactionStepHook;
};

export type PublishWorkflowCandidateWithReceiptResult =
  | { readonly outcome: "published"; readonly receipt: WorkflowPublicationReceipt; readonly run: WorkflowRun }
  | { readonly outcome: "already_committed"; readonly receipt: WorkflowPublicationReceipt; readonly run: WorkflowRun }
  | { readonly outcome: "stale"; readonly reason: string };

function assertReadyToPublish(run: WorkflowRun): asserts run is Extract<WorkflowRun, { status: "ready_to_publish" }> {
  if (run.status !== "ready_to_publish") {
    throw new PublicationReceiptError(`run 必须处于 ready_to_publish 状态，当前是 ${run.status}`);
  }
}

/**
 * Must be called with the workspace publication lock held exclusively. Always runs
 * `recoverPublication` first (transaction-engine-level recovery of any leftover in-flight
 * transaction, unrelated to which run produced it), then — if this run already has a
 * `precommitIntent` from a prior attempt — resolves the three-branch decision before ever
 * touching a new transaction. `stale` returns without mutating anything; `already_committed`
 * only advances the run-store to `published`; only a fresh run or a `safe_to_retry` resume
 * actually builds and commits a new transaction.
 */
export async function publishWorkflowCandidateWithReceipt(
  params: PublishWorkflowCandidateWithReceiptParams,
): Promise<PublishWorkflowCandidateWithReceiptResult> {
  assertReadyToPublish(params.run);
  // `initialRun` stays exactly as narrowed (ready_to_publish) and is never reassigned — only its
  // static fields are ever spread from. `revision`/`runHash` are tracked as plain values alongside
  // it instead of folding them back into a WorkflowRun-typed variable: `casAdvanceRun` always
  // returns the full WorkflowRun union (whatever status the write moved to), which a variable
  // statically typed as the ready_to_publish member could never soundly hold again.
  const { run: initialRun } = params;
  const { workspaceRoot, nonReceiptTargets, onStep } = params;
  const now = params.clock ?? (() => new Date().toISOString());
  const commitOptions = onStep ? { onStep } : {};

  await recoverPublication(workspaceRoot);

  const receiptTarget = computeWorkflowReceiptTarget(initialRun.targetCollectionId);
  const allTargets = [...nonReceiptTargets, receiptTarget];

  let runHash = params.runHash;
  let revision = initialRun.revision;

  if (initialRun.precommitIntent !== null) {
    const decision = await decidePublicationResumeAction(
      workspaceRoot,
      initialRun.precommitIntent,
      receiptTarget,
      allTargets,
    );
    if (decision.action === "stale") {
      return { outcome: "stale", reason: decision.reason };
    }
    if (decision.action === "already_committed") {
      const { precommitIntent: _droppedIntent, ...withoutIntent } = initialRun;
      const finalized = await casAdvanceRun(workspaceRoot, {
        ...withoutIntent,
        status: "published",
        nextAction: null,
        requestPath: null,
        revision: revision + 1,
        previousHash: runHash,
        updatedAt: now(),
      });
      const receiptBytes = await readFile(
        join(resolve(workspaceRoot), ...receiptTarget.relativePath.split("/")),
        "utf8",
      );
      return {
        outcome: "already_committed",
        receipt: workflowPublicationReceiptSchema.parse(JSON.parse(receiptBytes)),
        run: finalized.run,
      };
    }
    // decision.action === "safe_to_retry": fall through and redo the sequence from scratch,
    // using the exact same revision/runHash starting point captured above (nothing persisted yet).
  }

  const prePublishAuthorityTargetHashes = await captureTargetContentHashes(workspaceRoot, allTargets);

  const handle: PublicationTransactionHandle = await beginPublicationTransaction(workspaceRoot, allTargets);
  let commitStarted = false;
  let committed = false;
  try {
    await params.writeNonReceiptCandidateFiles(handle.candidateRoot);
    const outputManifestHash = await computeCandidateOutputManifestHash(handle.candidateRoot);
    const { bytes: buildReportBytes, publicationFingerprint } = await params.buildReport(outputManifestHash);
    await writeCandidateFileBytes(handle.candidateRoot, "build-report.json", buildReportBytes);

    const nonReceiptTargetHashes = await captureTargetContentHashes(handle.candidateRoot, nonReceiptTargets);
    const receipt = buildWorkflowPublicationReceipt({
      runId: initialRun.runId,
      requestHash: initialRun.changeSetHash,
      operation: initialRun.operation,
      collectionId: initialRun.targetCollectionId,
      routeKey: params.receiptRouteKey ?? initialRun.targetRouteKey,
      publicationFingerprint,
      changeSummary: params.changeSummary,
      nonReceiptTargetHashes,
    });
    const { bytes: receiptBytes, sha256: receiptSha256 } = canonicalizeWorkflowPublicationReceipt(receipt);

    const intent: PublicationPrecommitIntent = publicationPrecommitIntentSchema.parse({
      requestHash: initialRun.changeSetHash,
      nonReceiptTargetHashes,
      authorityTargetSetHash: receipt.authorityTargetSetHash,
      receiptSha256,
      prePublishAuthorityTargetHashes,
    });

    await emitStep(onStep, "precommit_intent_persisting");
    const advanced = await casAdvanceRun(workspaceRoot, {
      ...initialRun,
      revision: revision + 1,
      previousHash: runHash,
      updatedAt: now(),
      precommitIntent: intent,
    });
    runHash = advanced.hash;
    revision += 1;
    await emitStep(onStep, "precommit_intent_persisted");

    await writeCandidateFileBytes(handle.candidateRoot, receiptTarget.relativePath, receiptBytes);
    await emitStep(onStep, "receipt_candidate_written");

    await sealPublicationCandidate(workspaceRoot, handle);
    await emitStep(onStep, "sealed");

    commitStarted = true;
    await commitPublicationTransactionSafely(workspaceRoot, handle, commitOptions);
    committed = true;
    // The transaction itself is durably done (receipt included) — everything from here on is this
    // function's own bookkeeping. A fault here is exactly the "transaction fully committed, but the
    // run-store was never advanced to published" case `decidePublicationResumeAction`'s
    // already_committed branch exists to resolve on the next call, without ever re-publishing.
    await emitStep(onStep, "publish_finalizing");

    const { precommitIntent: _droppedIntent, ...withoutIntent } = initialRun;
    const finalized = await casAdvanceRun(workspaceRoot, {
      ...withoutIntent,
      status: "published",
      nextAction: null,
      requestPath: null,
      revision: revision + 1,
      previousHash: runHash,
      updatedAt: now(),
    });
    return { outcome: "published", receipt, run: finalized.run };
  } finally {
    if (!committed && !commitStarted) {
      await discardPublicationCandidate(workspaceRoot, handle);
    }
  }
}

async function writeCandidateFileBytes(candidateRoot: string, relativePath: string, bytes: string): Promise<void> {
  const target = join(candidateRoot, ...relativePath.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes, "utf8");
}
