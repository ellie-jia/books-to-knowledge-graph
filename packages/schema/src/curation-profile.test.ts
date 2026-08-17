import { describe, expect, it } from "vitest";
import {
  CURATION_PROFILE_CONTRACTS,
  curationProfileContractSchema,
  curationProfileSchema,
} from "./curation-profile.js";

describe("curation profiles", () => {
  it("exposes exactly the three generic profiles and their fixed caps", () => {
    expect(curationProfileSchema.options).toEqual(["quick", "standard", "deep"]);
    expect(CURATION_PROFILE_CONTRACTS).toEqual({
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
    });
  });

  it("rejects unknown keys, invalid caps and partial chapter coverage", () => {
    expect(curationProfileContractSchema.safeParse({ ...CURATION_PROFILE_CONTRACTS.quick, extra: 1 }).success).toBe(false);
    expect(curationProfileContractSchema.safeParse({ ...CURATION_PROFILE_CONTRACTS.quick, maxNodesPerBook: -1 }).success).toBe(false);
    expect(curationProfileContractSchema.safeParse({ ...CURATION_PROFILE_CONTRACTS.quick, chapterDigestCoverageRatio: 0 }).success).toBe(false);
    expect(curationProfileSchema.safeParse("full-graph").success).toBe(false);
  });
});
