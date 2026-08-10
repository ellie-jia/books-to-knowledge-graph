import { describe, expect, it } from "vitest";
import { pairAssessmentSchema } from "./pair-assessment.js";

const base = { bookKeys: ["alpha", "beta"], evaluatedNodeRefs: ["alpha/a", "beta/b"], evaluatedSourceRefs: ["alpha/s", "beta/s"], acceptedConnectionKeys: ["alpha-beta"], };
describe("PairAssessment", () => {
  it("accepts a finalized accepted pair or an explicit no-connection reason", () => {
    expect(pairAssessmentSchema.safeParse(base).success).toBe(true);
    expect(pairAssessmentSchema.safeParse({ ...base, acceptedConnectionKeys: [], noConnectionReason: "没有足够的共同证据。" }).success).toBe(true);
  });
  it("rejects ambiguous accepted/reason combinations", () => {
    expect(pairAssessmentSchema.safeParse({ ...base, noConnectionReason: "also" }).success).toBe(false);
  });
});

