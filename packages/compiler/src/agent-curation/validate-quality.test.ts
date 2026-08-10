import { describe, expect, it } from "vitest";
import { requiredQualityChecks, validateQualityReview } from "./validate-quality.js";

const SHA = `sha256:${"2".repeat(64)}`;
describe("quality review registry", () => {
  it("uses reduced checks for legacy guide-only recuration", () => {
    const ids = requiredQualityChecks("view_guides", ["guides", "quality-review"]);
    expect(ids).toEqual(["guide-completeness", "portable-quote-budget", "raw-text-leakage", "forbidden-paths", "prompt-injection-shapes"]);
    const review = { schemaVersion: 1, profile: "quick", curationScope: "view_guides", requiredStages: ["guides", "quality-review"], requiredQualityChecks: ids, checks: ids.map((id) => ({ id, passed: true, actualCount: 0, details: "ok" })), candidateHash: SHA, passed: true };
    expect(validateQualityReview(review, "quick", "view_guides", ["guides", "quality-review"]).passed).toBe(true);
  });
});

