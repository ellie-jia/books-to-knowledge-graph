import { describe, expect, it } from "vitest";
import { QUALITY_FACT_CHECK_IDS } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { validateQualityReview } from "./validate-quality.js";

const SHA = `sha256:${"2".repeat(64)}`;
describe("quality review registry", () => {
  it("binds the review to Compiler-owned facts", () => {
    const byId = Object.fromEntries(QUALITY_FACT_CHECK_IDS.map((id) => [id, { id, applicability: "not_applicable", actualCount: 0, passed: true, evidence: "test" }]));
    const candidateHash = SHA;
    const factsHash = hashCanonical({ byId, candidateHash });
    const facts = { schemaVersion: 1 as const, byId, candidateHash, factsHash } as Parameters<typeof validateQualityReview>[1];
    const review = { schemaVersion: 2, factsHash, notes: [] };
    expect(validateQualityReview(review, facts).factsHash).toBe(factsHash);
  });
});
