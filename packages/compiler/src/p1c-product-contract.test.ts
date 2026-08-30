import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const productSpec = readFileSync(new URL("../../../docs/product/product-spec.md", import.meta.url), "utf8");
const copyrightSpec = readFileSync(new URL("../../../docs/product/copyright-and-source-boundaries.md", import.meta.url), "utf8");
const retiredRecurationState = ["awaiting", "recuration_confirmation"].join("_");

describe("P1-C product contract", () => {
  it("names the generic Agent curation and launch boundary", () => {
    for (const term of [
      "curate-book-collection", retiredRecurationState, "recuration-required",
      "不再存在 `quick | standard | deep`", "PromotionAssessment", "eligiblePromotion",
      "proposedNodeRef", "convergenceCandidateRefs", "upstreamOutputCeilings",
      "supportingCandidateRefs", "核心语义覆盖", "不是节点数量配额",
      "open_collection", "curationTransferManifest", "完成后打开页面",
      "Book Knowledge", "Collection synthesis", "可选 focus", "CLI 内不嵌入模型 SDK", "Gate 7",
    ]) expect(productSpec).toContain(term);
  });

  it("keeps private promotion reasoning outside portable content", () => {
    for (const term of [
      "PromotionAssessment", "Boolean value signals", "raw chapter text",
      "hidden chain-of-thought", "does not transfer source text",
    ]) expect(copyrightSpec).toContain(term);
  });
});
