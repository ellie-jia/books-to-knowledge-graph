import { z } from "zod";

/** The only profiles supported by the generic curation contract. */
export const curationProfileSchema = z.enum(["quick", "standard", "deep"]);
export type CurationProfile = z.infer<typeof curationProfileSchema>;

const profileContractShape = {
  maxNodesPerBook: z.number().int().nonnegative(),
  maxCrossBookConnections: z.number().int().nonnegative(),
  maxAuthoredCanvasViews: z.number().int().nonnegative(),
  maxMethodChains: z.number().int().nonnegative(),
  requireConnectionDisposition: z.boolean(),
  chapterDigestCoverageRatio: z.literal(1),
};

export const curationProfileContractSchema = z.object(profileContractShape).strict();
export type CurationProfileContract = z.infer<typeof curationProfileContractSchema>;

/**
 * Machine source for profile ceilings. These values are upper bounds, not quotas: an Agent may
 * return fewer nodes, views, relations or chains when the evidence does not justify more.
 */
export const CURATION_PROFILE_CONTRACTS: Readonly<Record<CurationProfile, CurationProfileContract>> = {
  quick: {
    maxNodesPerBook: 20,
    maxCrossBookConnections: 8,
    maxAuthoredCanvasViews: 3,
    maxMethodChains: 1,
    requireConnectionDisposition: true,
    chapterDigestCoverageRatio: 1,
  },
  standard: {
    maxNodesPerBook: 50,
    maxCrossBookConnections: 24,
    maxAuthoredCanvasViews: 8,
    maxMethodChains: 3,
    requireConnectionDisposition: true,
    chapterDigestCoverageRatio: 1,
  },
  deep: {
    maxNodesPerBook: 100,
    maxCrossBookConnections: 60,
    maxAuthoredCanvasViews: 16,
    maxMethodChains: 6,
    requireConnectionDisposition: true,
    chapterDigestCoverageRatio: 1,
  },
};

export const CURATION_PROFILE_CONTRACT_VERSION = "2.0.0" as const;

export function getCurationProfileContract(profile: CurationProfile): CurationProfileContract {
  return CURATION_PROFILE_CONTRACTS[profile];
}
