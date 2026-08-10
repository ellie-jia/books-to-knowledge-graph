import { describe, expect, it } from "vitest";
import { validateBookMapAssessments } from "./validate-book-maps.js";
import type { PromotionAssessment } from "@bkg/schema";

const SHA = `sha256:${"f".repeat(64)}`;
const item: PromotionAssessment = {
  schemaVersion: 1, candidateRef: "alpha/ch01/core", decision: "create_node", eligiblePromotion: { kind: "create_node" }, targetNodeRef: null,
  proposedNodeRef: "alpha/core", proposedNodeContentHash: SHA, evidenceSourceRefs: ["alpha/source"], comparedNodeRefs: [], supportingCandidateRefs: [], convergenceCandidateRefs: ["alpha/ch01/core"],
  valueSignals: { standalone: true, actionableOrExplanatory: true, reusableAcrossContexts: true, supportedAcrossChapters: true, supportedAcrossBooks: false }, reasonCode: "new_reusable_knowledge", rationale: "可复用。",
};
const kept = (candidateRef: string): PromotionAssessment => ({
  ...item,
  candidateRef,
  decision: "keep_in_digest",
  eligiblePromotion: null,
  targetNodeRef: null,
  proposedNodeRef: null,
  proposedNodeContentHash: null,
  evidenceSourceRefs: [],
  convergenceCandidateRefs: [],
  valueSignals: {
    standalone: false,
    actionableOrExplanatory: false,
    reusableAcrossContexts: false,
    supportedAcrossChapters: false,
    supportedAcrossBooks: false,
  },
  reasonCode: "chapter_specific_detail",
  rationale: "只保留在逐章内容中。",
});
describe("Book Map assessment validator", () => {
  it("requires exact one-to-one Digest coverage", () => {
    expect(validateBookMapAssessments({ profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef], coreCandidateRefs: [item.candidateRef], assessments: [item] }).selected).toHaveLength(1);
    expect(() => validateBookMapAssessments({ profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef, "alpha/ch02/other"], coreCandidateRefs: [item.candidateRef], assessments: [item] })).toThrow(/恰好/);
  });

  it("rejects an asymmetric or forged convergence group", () => {
    const member = { ...item, candidateRef: "alpha/ch02/other", proposedNodeRef: "alpha/other", convergenceCandidateRefs: ["alpha/ch02/other"] };
    const asymmetric = { ...item, convergenceCandidateRefs: [item.candidateRef, member.candidateRef] };
    expect(() => validateBookMapAssessments({ profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef, member.candidateRef], coreCandidateRefs: [item.candidateRef, member.candidateRef], assessments: [asymmetric, member] })).toThrow(/对称/);
    expect(() => validateBookMapAssessments({ profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef], coreCandidateRefs: [item.candidateRef], assessments: [{ ...item, convergenceCandidateRefs: [item.candidateRef, "alpha/forged"] }] })).toThrow(/未评估/);
  });

  it("requires every core unit to be selected or explicitly covered by one selected node", () => {
    const detail = kept("alpha/ch01/method");
    expect(() => validateBookMapAssessments({
      profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef, detail.candidateRef],
      coreCandidateRefs: [item.candidateRef, detail.candidateRef], assessments: [item, detail],
    })).toThrow(/核心语义单元/);

    expect(validateBookMapAssessments({
      profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef, detail.candidateRef],
      coreCandidateRefs: [item.candidateRef, detail.candidateRef], assessments: [{ ...item, supportingCandidateRefs: [detail.candidateRef] }, detail],
    }).coveredBySelectedNode.get(detail.candidateRef)).toBe(item.candidateRef);
  });

  it("rejects forged, selected, or ambiguously owned supporting candidates", () => {
    const detail = kept("alpha/ch01/method");
    const otherSelected = { ...item, candidateRef: "alpha/ch02/core", proposedNodeRef: "alpha/other", convergenceCandidateRefs: ["alpha/ch02/core"] };
    const base = { profile: "quick" as const, bookKeys: ["alpha"], digestCandidateRefs: [item.candidateRef, detail.candidateRef], coreCandidateRefs: [item.candidateRef, detail.candidateRef] };
    expect(() => validateBookMapAssessments({ ...base, assessments: [{ ...item, supportingCandidateRefs: ["alpha/forged"] }, detail] })).toThrow(/未评估/);
    expect(() => validateBookMapAssessments({ ...base, assessments: [{ ...item, supportingCandidateRefs: [detail.candidateRef] }, { ...detail, decision: "create_node", eligiblePromotion: { kind: "create_node" }, proposedNodeRef: "alpha/detail", proposedNodeContentHash: SHA, evidenceSourceRefs: ["alpha/source"], convergenceCandidateRefs: [detail.candidateRef], valueSignals: item.valueSignals, reasonCode: "new_reusable_knowledge" }] })).toThrow(/已选/);
    expect(() => validateBookMapAssessments({
      profile: "quick", bookKeys: ["alpha"], digestCandidateRefs: [...base.digestCandidateRefs, otherSelected.candidateRef], coreCandidateRefs: base.coreCandidateRefs,
      assessments: [{ ...item, supportingCandidateRefs: [detail.candidateRef] }, detail, { ...otherSelected, supportingCandidateRefs: [detail.candidateRef] }],
    })).toThrow(/多个节点/);
  });
});
