import { z } from "zod";
import { sha256Schema, semanticKeySchema } from "./primitives.js";
import { collectionIdSchema, routeKeySchema } from "./runtime.js";
import { runIdSchema, workflowOperationSchema } from "./workflow-run.js";

/**
 * `compiled/collections/<collectionId>/workflow-receipt.json` schema — a durable, transaction-
 * committed record of *which run* produced a publication, promoted atomically with dist/,
 * curation, Skill, and SourceManifest (see `publication-receipt.ts` in the compiler package for
 * the self-reference-free commit sequence that builds and seals one of these). Deliberately
 * contains no full text, no wall-clock timestamp, and never its own hash — that hash is computed
 * by the caller and lives only in the workflow run's `precommitIntent` and the final transaction
 * journal, never inside the receipt itself.
 */
export const WORKFLOW_PUBLICATION_RECEIPT_SCHEMA_VERSION = 1;

// Mirrors workflow-run.ts's own private sortedUniqueArray/compareCodePoints: kept as a local copy
// (not exported/shared) — each schema module in this codebase owns its own tiny ordering
// primitives rather than reaching across files for them (see publication.ts for the same pattern).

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

function strictlySortedUnique<T>(values: readonly T[], key: (value: T) => string): boolean {
  return values.every((value, index) => {
    if (index === 0) return true;
    return compareCodePoints(key(values[index - 1]!), key(value)) < 0;
  });
}

function sortedUniqueArray<T extends z.ZodTypeAny>(
  schema: T,
  key: (value: z.infer<T>) => string,
  minLength = 0,
) {
  return z.array(schema).superRefine((values, ctx) => {
    if (values.length < minLength) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `数组至少需要 ${minLength} 项` });
      return;
    }
    if (!strictlySortedUnique(values, key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "数组必须按 key 稳定排序且不含重复值" });
    }
  });
}

const publicationFingerprintSchema = z.string().regex(/^pub_[a-zA-Z0-9_-]+$/);

/**
 * One transaction target's content-hash at some point in time. `hash: null` means the target was
 * absent (never published, or a tombstone's post-commit state) — used both inside a receipt's
 * `nonReceiptTargetHashes` and inside a workflow run's `precommitIntent` snapshots.
 */
export const workflowTargetHashEntrySchema = z
  .object({
    targetId: z.string().min(1),
    hash: sha256Schema.nullable(),
  })
  .strict();

/**
 * Bookkey-level (never path- or byte-level) summary of what this publish changed — enough for a
 * human or a later run to understand the shape of the change without carrying full text or the
 * per-file detail `ChangeSet` (compiler `workflow/change-set.ts`) already captures elsewhere.
 */
export const workflowChangeSummarySchema = z
  .object({
    modifiedBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
    renamedBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
    addedBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
    removedBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
    rebuildRequiredBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
  })
  .strict();

export const workflowPublicationReceiptSchema = z
  .object({
    schemaVersion: z.literal(WORKFLOW_PUBLICATION_RECEIPT_SCHEMA_VERSION),
    runId: runIdSchema,
    /** Identifies *what this publish was trying to accomplish* — the run's own `changeSetHash`. */
    requestHash: sha256Schema,
    operation: workflowOperationSchema,
    collectionId: collectionIdSchema,
    routeKey: routeKeySchema,
    publicationFingerprint: publicationFingerprintSchema,
    changeSummary: workflowChangeSummarySchema,
    /** Every transaction target's committed hash except `workflow-receipt` itself — see module docs. */
    nonReceiptTargetHashes: sortedUniqueArray(workflowTargetHashEntrySchema, (entry) => entry.targetId, 1),
    /** Canonical hash derived from `nonReceiptTargetHashes` — a single value summarizing the whole set. */
    authorityTargetSetHash: sha256Schema,
  })
  .strict();

export type WorkflowTargetHashEntry = z.infer<typeof workflowTargetHashEntrySchema>;
export type WorkflowChangeSummary = z.infer<typeof workflowChangeSummarySchema>;
export type WorkflowPublicationReceipt = z.infer<typeof workflowPublicationReceiptSchema>;
