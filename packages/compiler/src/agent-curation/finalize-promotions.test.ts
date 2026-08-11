import { describe, expect, it } from "vitest";
import { hashCanonical } from "../fingerprint.js";
import { buildPromotionFinalizationReceipt, projectPromotionDigests } from "./finalize-promotions.js";
import type { BookMap, ChapterDigestCuration, PromotionAssessmentFile } from "@bkg/schema";

const SHA = `sha256:${"f".repeat(64)}` as const;

describe("promotion finalization coverage projection", () => {
  it("projects a selected node into its supporting core unit without duplicating identity", () => {
    const digest: ChapterDigestCuration = {
      schemaVersion: 1, bookKey: "alpha", chapterKey: "ch01",
      summary: { text: "本章解释核心方法。", sourceRefs: ["source-one"] },
      concepts: [{ key: "core-concept", term: "核心概念", definition: "解释概念。", sourceRefs: ["source-one"], promotedNodeRefs: [] }],
      methods: [{ key: "core-method", title: "核心方法", whenToUse: "需要行动时。", how: ["执行方法。"], whyItWorks: "能够解决问题。", sourceRefs: ["source-one"], limitations: [], promotedNodeRefs: [] }],
      mechanisms: [], conditions: [], limitations: [], zeroPromotionReason: "尚未完成节点投影。",
    };
    const bookMap: BookMap = {
      book: "alpha", short_title: "Alpha", focus_summary: "核心方法。",
      sources: { "source-one": { chapterHint: "第一章", rangeHint: "p001", quoteHint: "证据" } },
      themes: [{ key: "core", title: "核心", summary: "这个主题把核心节点组织成一个可复用的测试框架。它用于验证 promotion finalization 会保留主题语义并维护来源边界。", sourceRefs: ["source-one"], itemRefs: ["core-node"] }],
      items: [{ key: "core-node", type: "method", title: "核心方法", summary: "概念与方法组成同一套可复用知识。", sourceRefs: ["source-one"], provenance: "author_explicit", titleSource: "curated_label" }],
      relations: [], retiredKeys: { items: [], relations: [], sources: [] },
    };
    const assessments: PromotionAssessmentFile = {
      schemaVersion: 1, bookKey: "alpha", digestSetHash: hashCanonical([digest]), assessments: [
        {
          schemaVersion: 1, candidateRef: "alpha/ch01/core-method", decision: "create_node", eligiblePromotion: { kind: "create_node" },
          targetNodeRef: null, proposedNodeRef: "alpha/core-node", proposedNodeContentHash: SHA, evidenceSourceRefs: ["alpha/source-one"], comparedNodeRefs: [],
          supportingCandidateRefs: ["alpha/ch01/core-concept"], convergenceCandidateRefs: ["alpha/ch01/core-method"],
          valueSignals: { standalone: true, actionableOrExplanatory: true, reusableAcrossContexts: true, supportedAcrossChapters: false, supportedAcrossBooks: false },
          reasonCode: "new_reusable_knowledge", rationale: "方法节点同时表达其核心概念。",
        },
        {
          schemaVersion: 1, candidateRef: "alpha/ch01/core-concept", decision: "keep_in_digest", eligiblePromotion: null,
          targetNodeRef: null, proposedNodeRef: null, proposedNodeContentHash: null, evidenceSourceRefs: [], comparedNodeRefs: ["alpha/core-node"],
          supportingCandidateRefs: [], convergenceCandidateRefs: [],
          valueSignals: { standalone: false, actionableOrExplanatory: true, reusableAcrossContexts: true, supportedAcrossChapters: false, supportedAcrossBooks: false },
          reasonCode: "duplicate_without_new_value", rationale: "概念由核心方法节点完整表达。",
        },
      ],
    };

    const receipt = buildPromotionFinalizationReceipt(assessments, bookMap, [digest]);
    expect(receipt.identityTransitions).toHaveLength(1);
    expect(receipt.mappings.find((mapping) => mapping.candidateRef.endsWith("core-concept"))).toMatchObject({ finalNodeRef: "alpha/core-node", status: "active" });
    const projected = projectPromotionDigests("alpha", [digest], receipt.mappings);
    expect(projected[0]?.concepts[0]?.promotedNodeRefs).toEqual(["core-node"]);
    expect(projected[0]?.methods[0]?.promotedNodeRefs).toEqual(["core-node"]);
  });
});
