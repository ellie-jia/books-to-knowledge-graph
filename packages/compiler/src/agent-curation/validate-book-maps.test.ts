import { describe, expect, it } from "vitest";
import { validateBookMapAssessments } from "./validate-book-maps.js";
import type { PromotionAssessment } from "@bkg/schema";

const SHA = `sha256:${"f".repeat(64)}`;
const item: PromotionAssessment = {
  schemaVersion: 1, candidateRef: "alpha/ch01/core", decision: "create_node", eligiblePromotion: { kind: "create_node" }, targetNodeRef: null,
  proposedNodeRef: "alpha/core", proposedNodeContentHash: SHA, evidenceSourceRefs: ["alpha/source"], comparedNodeRefs: [], supportingCandidateRefs: [], convergenceCandidateRefs: ["alpha/ch01/core"],
  valueSignals: { standalone: true, actionableOrExplanatory: true, reusableAcrossContexts: true, supportedAcrossChapters: true, supportedAcrossBooks: false }, reasonCode: "new_reusable_knowledge", rationale: "可复用。",
};
describe("Book Map assessment validator", () => {
  it("requires exact one-to-one Digest coverage", () => {
    expect(validateBookMapAssessments({ profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef], assessments: [item] }).selected).toHaveLength(1);
    expect(() => validateBookMapAssessments({ profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef, "alpha/ch02/other"], assessments: [item] })).toThrow(/恰好/);
  });

  it("rejects an asymmetric or forged convergence group", () => {
    const member = { ...item, candidateRef: "alpha/ch02/other", proposedNodeRef: "alpha/other", convergenceCandidateRefs: ["alpha/ch02/other"] };
    const asymmetric = { ...item, convergenceCandidateRefs: [item.candidateRef, member.candidateRef] };
    expect(() => validateBookMapAssessments({ profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef, member.candidateRef], assessments: [asymmetric, member] })).toThrow(/对称/);
    expect(() => validateBookMapAssessments({ profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef], assessments: [{ ...item, convergenceCandidateRefs: [item.candidateRef, "alpha/forged"] }] })).toThrow(/未评估/);
  });
});
