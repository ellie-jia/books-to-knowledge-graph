import { describe, expect, it } from "vitest";
import { CURATION_BUDGET, curationBudgetContractSchema } from "./curation-budget.js";

describe("curation budget", () => {
  it("is the single fixed former-deep budget", () => {
    expect(CURATION_BUDGET).toEqual({
      maxNodesPerBook: 100,
      maxCrossBookConnections: 60,
      maxAuthoredCanvasViews: 16,
      maxMethodChains: 6,
      requireConnectionDisposition: true,
      chapterDigestCoverageRatio: 1,
    });
  });

  it("rejects unknown keys and partial chapter coverage", () => {
    expect(curationBudgetContractSchema.safeParse({ ...CURATION_BUDGET, extra: 1 }).success).toBe(false);
    expect(curationBudgetContractSchema.safeParse({ ...CURATION_BUDGET, chapterDigestCoverageRatio: 0 }).success).toBe(false);
  });
});
