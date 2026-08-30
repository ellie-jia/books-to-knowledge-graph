import { z } from "zod";
import { bookKnowledgeIdSchema, semanticKeySchema } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";

/**
 * The Plan B Collection-local identity ledger (ADR 0007). Deliberately much smaller than the
 * legacy `identity-ledger.ts`: Book Knowledge objects are content-addressed and need no ledger at
 * all (a duplicate `itemKey` is a schema violation, not a ledger concern), so the only remaining
 * job here is a flat tombstone guard over a Collection's own *runtime and synthesis* keys — reject
 * a key that was retired from reappearing, full stop. No per-scope (items/relations/sources)
 * split, no schema versioning, no manifest-hash-per-key bookkeeping: those all existed in the
 * legacy ledger to support promotion provenance this simpler contract doesn't have.
 *
 * The first accepted Plan B candidate calls `initializePlanBIdentityLedger` directly — it never
 * loads or is compared against the legacy ledger (ADR 0007). Every later ordinary Plan B build
 * calls `advancePlanBIdentityLedger` against the *current* Plan B ledger.
 */

export const planBIdentityBindingSchema = z
  .object({
    knowledgeId: bookKnowledgeIdSchema,
    itemKey: semanticKeySchema,
  })
  .strict();

export type PlanBIdentityBinding = z.infer<typeof planBIdentityBindingSchema>;

export const PLAN_B_IDENTITY_LEDGER_SCHEMA_VERSION = 1;

/** Validates a ledger read back from a sealed build's authority tree (see `learning-build.ts`). */
export const planBIdentityLedgerSchema = z
  .object({
    schemaVersion: z.literal(PLAN_B_IDENTITY_LEDGER_SCHEMA_VERSION),
    previousLedgerId: z.string().nullable(),
    retiredKeys: z.array(z.string()),
    activeBindings: z.record(z.string(), planBIdentityBindingSchema),
  })
  .strict();

export type PlanBIdentityLedger = z.infer<typeof planBIdentityLedgerSchema>;

export class PlanBIdentityLedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanBIdentityLedgerError";
  }
}

/** Content id for one ledger snapshot — how a later ledger names the predecessor it advanced from. */
export function planBIdentityLedgerId(ledger: PlanBIdentityLedger): string {
  return hashCanonical(ledger);
}

/**
 * Starts Plan B identity history from the accepted rebuild-experiment candidate's complete active
 * runtime identity set. No predecessor, no retired entries — the legacy ledger's history ends here
 * and is never merged in (ADR 0007).
 */
export function initializePlanBIdentityLedger(
  activeBindings: Readonly<Record<string, PlanBIdentityBinding>>,
): PlanBIdentityLedger {
  return {
    schemaVersion: PLAN_B_IDENTITY_LEDGER_SCHEMA_VERSION,
    previousLedgerId: null,
    retiredKeys: [],
    activeBindings,
  };
}

/**
 * Advances the ledger for one later ordinary Plan B build. A key present in the new candidate that
 * was already retired is rejected outright — a retired key must never silently point at a new
 * concept. A previously active key absent from the candidate becomes retired. A previously active
 * key that stays present, even bound to a *different* immutable `{ knowledgeId, itemKey }`, simply
 * carries forward as active: that is an auditable advance (the old and new bindings both remain
 * readable from their respective build manifests), not a ledger failure.
 */
export function advancePlanBIdentityLedger(
  previous: PlanBIdentityLedger,
  candidateActiveBindings: Readonly<Record<string, PlanBIdentityBinding>>,
): PlanBIdentityLedger {
  const retiredSoFar = new Set(previous.retiredKeys);
  for (const key of Object.keys(candidateActiveBindings)) {
    if (retiredSoFar.has(key)) {
      throw new PlanBIdentityLedgerError(`retired_identity_key_reused: ${key}`);
    }
  }

  const vanished = Object.keys(previous.activeBindings).filter((key) => !(key in candidateActiveBindings));
  const retiredKeys = [...new Set([...previous.retiredKeys, ...vanished])].sort();

  return {
    schemaVersion: PLAN_B_IDENTITY_LEDGER_SCHEMA_VERSION,
    previousLedgerId: planBIdentityLedgerId(previous),
    retiredKeys,
    activeBindings: candidateActiveBindings,
  };
}
