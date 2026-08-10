import { describe, expect, it } from "vitest";
import { qualityReviewSchema } from "./curation-quality-review.js";
const SHA = `sha256:${"1".repeat(64)}`;
describe("curation quality review", () => {
  it("requires every request-bound quality check", () => {
    const value = { schemaVersion: 1, profile: "quick", curationScope: "semantic_recuration", requiredStages: ["quality-review"], requiredQualityChecks: ["profile-caps"], checks: [{ id: "profile-caps", passed: true, actualCount: 1, details: "ok" }], candidateHash: SHA, passed: true };
    expect(qualityReviewSchema.safeParse(value).success).toBe(true);
    expect(qualityReviewSchema.safeParse({ ...value, checks: [] }).success).toBe(false);
  });
});

