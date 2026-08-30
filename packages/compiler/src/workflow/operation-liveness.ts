import { z } from "zod";

/**
 * The one liveness signal GC is ever allowed to use for a candidate/in-progress operation —
 * directory age never substitutes for it (plan Task 10, Step 1). Deliberately generic: both a
 * legacy `WorkflowRun` (mapped through its own adapter — see `run-store.ts` callers) and a Plan B
 * rebuild-experiment candidate (Task 9) reduce to this same shape for GC's purposes, without
 * either one growing new persistent fields of its own.
 *
 * `workflowStatus` is intentionally a 4-value abstraction, not the full legacy `WorkflowRun`
 * status union: GC only ever needs to know "still building," "waiting on a human," "done
 * successfully," or "done unsuccessfully" — never which of the 14 concrete states got it there.
 * `disposition` is the one new bit an operation gains under this model, and reuses the existing
 * `failed` status rather than introducing a fifth `workflowStatus` value for "abandoned."
 */
export const operationLivenessSchema = z
  .object({
    operationId: z.string().min(1),
    workflowStatus: z.enum(["building", "needs_input", "completed", "failed"]),
    disposition: z.enum(["active", "abandoned"]),
    leaseExpiresAt: z.string().datetime({ offset: true }).nullable(),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .strict();

export type OperationLiveness = z.infer<typeof operationLivenessSchema>;

export class OperationRecoveryRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OperationRecoveryRequiredError";
  }
}

/**
 * Is this operation currently a GC root? `completed`/`failed` (once not `abandoned`... but a
 * terminal status is never itself "abandoned" — see `markAbandonedAfterRecovery`) are never roots:
 * their build is already durably reachable through `current`/history if it matters, or it never
 * will be. `needs_input` is unconditionally a root — only an explicit resume or abandon may change
 * that, never a retention timer. `building` is a root exactly while its lease has not expired (or
 * never had one — `leaseExpiresAt: null` reads as "no expiry set," matching the plan's default
 * retention policy of keeping everything absent an explicit decision); an operation whose lease
 * expired in the past cannot be silently swept — it must first be recovered or reclassified via
 * `markAbandonedAfterRecovery`, so this throws rather than guessing.
 */
export function isLiveOperation(operation: OperationLiveness, now: () => Date = () => new Date()): boolean {
  if (operation.disposition === "abandoned") return false;
  if (operation.workflowStatus === "completed" || operation.workflowStatus === "failed") return false;
  if (operation.workflowStatus === "needs_input") return true;
  if (operation.leaseExpiresAt === null) return true;
  if (new Date(operation.leaseExpiresAt).getTime() > now().getTime()) return true;
  throw new OperationRecoveryRequiredError(`operation_recovery_required: ${operation.operationId}`);
}

/**
 * The only sanctioned way an expired `building` lease leaves limbo: reclassified as the existing
 * `failed` status plus `disposition: abandoned`, never a new status value. Callers must already
 * have attempted real crash recovery (e.g. `activation/transaction.ts`'s `recoverActivation`) —
 * this function only records the outcome, it does not itself recover anything.
 */
export function markAbandonedAfterRecovery(
  operation: OperationLiveness,
  now: () => Date = () => new Date(),
): OperationLiveness {
  return {
    ...operation,
    workflowStatus: "failed",
    disposition: "abandoned",
    updatedAt: now().toISOString(),
  };
}
