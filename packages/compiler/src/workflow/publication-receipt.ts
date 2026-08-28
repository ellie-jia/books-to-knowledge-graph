import {
  workflowPublicationReceiptSchema,
  WORKFLOW_PUBLICATION_RECEIPT_SCHEMA_VERSION,
  type WorkflowChangeSummary,
  type WorkflowOperation,
  type WorkflowPublicationReceipt,
  type WorkflowTargetHashEntry,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { computeWorkflowReceiptTarget } from "../publication/build-candidate.js";
import { computeTargetContentHash, type TransactionTarget } from "../publication/transaction.js";

/**
 * Receipt-building helpers still used by the (Task 8-owned) `publication/overlay.ts`. This module
 * used to also drive `ready_to_publish` -> `published` (`publishWorkflowCandidateWithReceipt`,
 * `decidePublicationResumeAction`) — direct activation (`workflow/direct-activation.ts`) replaced
 * that whole mechanism, so those, and the run-store CAS/precommit-intent machinery they used, were
 * removed here.
 */

export class PublicationReceiptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublicationReceiptError";
  }
}

function sortedTargetHashes(entries: readonly WorkflowTargetHashEntry[]): WorkflowTargetHashEntry[] {
  return [...entries].sort((left, right) => (left.targetId < right.targetId ? -1 : left.targetId > right.targetId ? 1 : 0));
}

/** Re-exported for convenience — the canonical definition lives in build-candidate.ts alongside every other `computeWorkflow*Targets` helper. */
export { computeWorkflowReceiptTarget };

/** Hashes every given target's current content at `root` — `null` entries mean "absent". Sorted by targetId. */
export async function captureTargetContentHashes(
  root: string,
  targets: readonly Pick<TransactionTarget, "id" | "relativePath">[],
): Promise<WorkflowTargetHashEntry[]> {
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
  readonly nonReceiptTargetHashes: readonly WorkflowTargetHashEntry[];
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
