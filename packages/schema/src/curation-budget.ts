import { z } from "zod";

/**
 * Replaces `curation-profile.ts`'s `quick`/`standard`/`deep` selection (Task 5, ADR 0002): there
 * is now exactly one curation budget, so nothing here is keyed by profile anymore. The values are
 * upper bounds, not quotas, exactly as they were under the profile system — this only removes the
 * selectable axis, it does not change any limit.
 */

const curationBudgetContractShape = {
  maxNodesPerBook: z.number().int().nonnegative(),
  maxCrossBookConnections: z.number().int().nonnegative(),
  maxAuthoredCanvasViews: z.number().int().nonnegative(),
  maxMethodChains: z.number().int().nonnegative(),
  requireConnectionDisposition: z.boolean(),
  chapterDigestCoverageRatio: z.literal(1),
};

export const curationBudgetContractSchema = z.object(curationBudgetContractShape).strict();
export type CurationBudgetContract = z.infer<typeof curationBudgetContractSchema>;

export const CURATION_BUDGET_CONTRACT_VERSION = "3.0.0" as const;

/** The former `deep` profile's values — now the sole budget every Collection book uses. */
export const CURATION_BUDGET: CurationBudgetContract = curationBudgetContractSchema.parse({
  maxNodesPerBook: 100,
  maxCrossBookConnections: 60,
  maxAuthoredCanvasViews: 16,
  maxMethodChains: 6,
  requireConnectionDisposition: true,
  chapterDigestCoverageRatio: 1,
});
