import { describe, expect, it } from "vitest";
import { orderPromotionAssessments } from "./promotion-order.js";
import type { PromotionAssessment } from "@bkg/schema";

const SHA = `sha256:${"e".repeat(64)}`;
function assessment(candidateRef: string, supportedAcrossBooks: boolean): PromotionAssessment {
  return {
    schemaVersion: 1, candidateRef, decision: "create_node", eligiblePromotion: { kind: "create_node" }, targetNodeRef: null,
    proposedNodeRef: `${candidateRef.split("/")[0]}/node`, proposedNodeContentHash: SHA,
    evidenceSourceRefs: [`${candidateRef.split("/")[0]}/source`], comparedNodeRefs: [], supportingCandidateRefs: [], convergenceCandidateRefs: [candidateRef],
    valueSignals: { standalone: true, actionableOrExplanatory: true, reusableAcrossContexts: true, supportedAcrossChapters: true, supportedAcrossBooks },
    reasonCode: "new_reusable_knowledge", rationale: "有来源依据。",
  };
}
describe("promotion ordering", () => {
  it("orders cross-book supported candidates deterministically", () => {
    const ordered = orderPromotionAssessments([assessment("alpha/z", false), assessment("alpha/a", true)], "quick");
    expect(ordered.map((item) => item.candidateRef)).toEqual(["alpha/a", "alpha/z"]);
  });
});

