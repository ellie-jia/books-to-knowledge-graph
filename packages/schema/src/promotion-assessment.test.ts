import { describe, expect, it } from "vitest";
import { promotionAssessmentSchema } from "./promotion-assessment.js";

const SHA = `sha256:${"d".repeat(64)}`;
const base = {
  schemaVersion: 1, candidateRef: "alpha/ch01/core", decision: "create_node", eligiblePromotion: { kind: "create_node" },
  targetNodeRef: null, proposedNodeRef: "alpha/core", proposedNodeContentHash: SHA,
  evidenceSourceRefs: ["alpha/source"], comparedNodeRefs: [], supportingCandidateRefs: [], convergenceCandidateRefs: ["alpha/ch01/core"],
  valueSignals: { standalone: true, actionableOrExplanatory: true, reusableAcrossContexts: true, supportedAcrossChapters: true, supportedAcrossBooks: false },
  reasonCode: "new_reusable_knowledge", rationale: "可复用且有明确来源。",
};

describe("PromotionAssessment", () => {
  it("accepts explicit create mapping and rejects forbidden score/text fields", () => {
    expect(promotionAssessmentSchema.safeParse(base).success).toBe(true);
    expect(promotionAssessmentSchema.safeParse({ ...base, confidence: 0.9 }).success).toBe(false);
    expect(promotionAssessmentSchema.safeParse({ ...base, rawText: "正文" }).success).toBe(false);
  });

  it("allows profile_cap_deferred without final mapping", () => {
    expect(promotionAssessmentSchema.safeParse({ ...base, decision: "keep_in_digest", eligiblePromotion: { kind: "create_node" }, proposedNodeRef: null, proposedNodeContentHash: null, convergenceCandidateRefs: [], reasonCode: "profile_cap_deferred", rationale: "证据足够但本 profile 已达上限。" }).success).toBe(true);
  });
});

