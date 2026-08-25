import { describe, expect, it } from "vitest";
import { hashCanonical } from "../fingerprint.js";
import {
  assertPromotionFinalizationReceiptBindings,
  buildLegacyZeroDigestFinalizationReceipt,
  buildPromotionFinalizationReceipt,
  promotionFinalizationReceiptSchema,
  projectPromotionDigests,
} from "./finalize-promotions.js";
import type { BookMap, ChapterDigestCuration, PromotionAssessmentFile } from "@bkg/schema";

const SHA = `sha256:${"f".repeat(64)}` as const;

function bindReceiptToProjection(
  receipt: ReturnType<typeof buildPromotionFinalizationReceipt>,
  projectedDigests: readonly ChapterDigestCuration[],
) {
  const { receiptHash: _hash, ...content } = receipt;
  const projectedContent = { ...content, digestSetHash: hashCanonical(projectedDigests) };
  return promotionFinalizationReceiptSchema.parse({
    ...projectedContent,
    receiptHash: hashCanonical(projectedContent),
  });
}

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

    const preliminaryReceipt = buildPromotionFinalizationReceipt(assessments, bookMap, [digest]);
    const projected = projectPromotionDigests("alpha", [digest], preliminaryReceipt.mappings);
    const receipt = bindReceiptToProjection(preliminaryReceipt, projected);
    expect(() => assertPromotionFinalizationReceiptBindings(receipt, assessments, bookMap, [digest], projected)).not.toThrow();
    expect(() => assertPromotionFinalizationReceiptBindings(
      receipt,
      { ...assessments, assessments: [] },
      bookMap,
      [digest],
      projected,
    )).toThrow(/与当前策展产物不一致/);
    expect(() => assertPromotionFinalizationReceiptBindings(
      receipt,
      assessments,
      { ...bookMap, focus_summary: "被替换的 Book Map" },
      [digest],
      projected,
    )).toThrow(/与当前策展产物不一致/);
    expect(() => assertPromotionFinalizationReceiptBindings(
      receipt,
      assessments,
      bookMap,
      [{ ...digest, summary: { ...digest.summary, text: "被替换的 Digest" } }],
      projected,
    )).toThrow(/与当前策展产物不一致/);
    const tamperedMappingContent = {
      ...receipt,
      mappings: receipt.mappings.map((mapping, index) => index === 0
        ? { ...mapping, status: "kept_in_digest" as const, finalNodeRef: null }
        : mapping),
    };
    const { receiptHash: _mappingHash, ...tamperedMappingBody } = tamperedMappingContent;
    const tamperedMappingReceipt = promotionFinalizationReceiptSchema.parse({
      ...tamperedMappingBody,
      receiptHash: hashCanonical(tamperedMappingBody),
    });
    expect(() => assertPromotionFinalizationReceiptBindings(
      tamperedMappingReceipt,
      assessments,
      bookMap,
      [digest],
      projected,
    )).toThrow(/语义投影与当前策展产物不一致/);

    const tamperedTransitionContent = {
      ...receipt,
      identityTransitions: receipt.identityTransitions.map((transition, index) => index === 0
        ? { ...transition, nodeContentHash: hashCanonical({ tampered: true }) }
        : transition),
    };
    const { receiptHash: _transitionHash, ...tamperedTransitionBody } = tamperedTransitionContent;
    const tamperedTransitionReceipt = promotionFinalizationReceiptSchema.parse({
      ...tamperedTransitionBody,
      receiptHash: hashCanonical(tamperedTransitionBody),
    });
    expect(() => assertPromotionFinalizationReceiptBindings(
      tamperedTransitionReceipt,
      assessments,
      bookMap,
      [digest],
      projected,
    )).toThrow(/语义投影与当前策展产物不一致/);
    const synchronizedTamperedProjection = projected.map((entry) => ({
      ...entry,
      summary: { ...entry.summary, text: "同步篡改后的投影内容。" },
    }));
    const synchronizedTamperedReceipt = bindReceiptToProjection(preliminaryReceipt, synchronizedTamperedProjection);
    expect(() => assertPromotionFinalizationReceiptBindings(
      synchronizedTamperedReceipt,
      assessments,
      bookMap,
      [digest],
      synchronizedTamperedProjection,
    )).toThrow(/Digest 投影与原始策展产物不一致/);
    expect(receipt.identityTransitions).toHaveLength(1);
    expect(receipt.mappings.find((mapping) => mapping.candidateRef.endsWith("core-concept"))).toMatchObject({ finalNodeRef: "alpha/core-node", status: "active" });
    expect(projected[0]?.concepts[0]?.promotedNodeRefs).toEqual(["core-node"]);
    expect(projected[0]?.methods[0]?.promotedNodeRefs).toEqual(["core-node"]);
  });

  it("builds and revalidates a canonical zero-Digest legacy receipt", () => {
    const bookMap: BookMap = {
      book: "legacy", short_title: "Legacy", focus_summary: "既有正式节点。",
      sources: { "source-one": { chapterHint: "第一章", rangeHint: "p001", quoteHint: "证据" } },
      themes: [{ key: "core", title: "核心", summary: "这个主题代表早于 ChapterDigest 合同发布的正式知识。它允许迁移保留既有节点身份。", sourceRefs: ["source-one"], itemRefs: ["core-node"] }],
      items: [{ key: "core-node", type: "claim", title: "既有节点", summary: "在零 Digest 迁移中保留既有正式节点。", sourceRefs: ["source-one"], provenance: "author_explicit", titleSource: "curated_label" }],
      relations: [], retiredKeys: { items: [], relations: [], sources: [] },
    };
    const assessments: PromotionAssessmentFile = {
      schemaVersion: 1,
      bookKey: "legacy",
      digestSetHash: hashCanonical([]),
      assessments: [],
    };
    const receipt = buildLegacyZeroDigestFinalizationReceipt(assessments, bookMap);
    expect(receipt.mappings).toEqual([]);
    expect(receipt.identityTransitions).toMatchObject([{ itemKey: "core-node", status: "active" }]);
    expect(() => assertPromotionFinalizationReceiptBindings(receipt, assessments, bookMap, [], [])).not.toThrow();
    expect(() => assertPromotionFinalizationReceiptBindings(
      receipt,
      assessments,
      { ...bookMap, items: [{ ...bookMap.items[0]!, summary: "被替换的正式节点。" }] },
      [],
      [],
    )).toThrow(/与当前策展产物不一致/);
  });
});
