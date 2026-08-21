import { describe, expect, it } from "vitest";
import { qualityReviewSchema } from "./curation-quality-review.js";
const SHA = `sha256:${"1".repeat(64)}`;
describe("curation quality review", () => {
  it("accepts sparse, sorted notes and rejects the legacy authority shape", () => {
    const value = { schemaVersion: 2, profile: "quick", factsHash: SHA, notes: [{ id: "profile-caps", details: "ok" }] };
    expect(qualityReviewSchema.safeParse(value).success).toBe(true);
    expect(qualityReviewSchema.safeParse({ ...value, passed: true }).success).toBe(false);
    expect(qualityReviewSchema.safeParse({ ...value, notes: [value.notes[0], value.notes[0]] }).success).toBe(false);
  });
});
