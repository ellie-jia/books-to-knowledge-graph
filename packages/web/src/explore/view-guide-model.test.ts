import { describe, expect, it } from "vitest";
import type { BookRuntime, KnowledgeNode, SourceSpan, ViewGuideRuntime } from "@bkg/schema";
import { buildViewGuideEvidenceModel } from "./view-guide-model.js";

const book = {
  key: "book-a", title: "第一本书", displayIndex: 1, colorToken: "book-1",
} as BookRuntime;
const node: KnowledgeNode = {
  id: "n_a", type: "claim", title: "观点 A", summary: "概要 A", bookKey: "book-a", sourceKeys: ["book-a/chapter 1"], provenance: "author_explicit", titleSource: "author_term",
};
const source: SourceSpan = {
  key: "book-a/chapter 1", bookKey: "book-a", chapterKey: "ch01", anchorIds: ["pa_abc123"], quote: "原文摘录", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_a"],
};
const guide = {
  summary: "总结", conclusion: "结论", steps: [{ key: "step-a", title: "步骤", explanation: "解释", why: "为什么", how: ["怎么做"], nodeIds: ["n_a"], edgeIds: [], sourceKeys: ["book-a/chapter 1"] }], conditions: [{ text: "条件", sourceKeys: ["book-a/chapter 1"] }], limitations: [{ text: "限制", sourceKeys: ["book-a/chapter 1"] }],
} as ViewGuideRuntime;

describe("buildViewGuideEvidenceModel", () => {
  it("resolves book, chapter, quote, and encoded source identity", () => {
    const model = buildViewGuideEvidenceModel(guide, { routeKey: "fixture--a13f2c", nodesById: new Map([[node.id, node]]), sourcesByKey: new Map([[source.key, source]]), booksByKey: new Map([[book.key, book]]) });
    expect(model.steps[0]!.sources[0]).toEqual({
      key: "book-a/chapter 1", bookKey: "book-a", bookTitle: "第一本书", chapterKey: "ch01", chapterLabel: "第一章", quote: "原文摘录", href: "/collections/fixture--a13f2c/sources?book=book-a&chapter=ch01&source=book-a%2Fchapter+1",
    });
    expect(model.steps[0]!.nodes[0]!.book?.title).toBe("第一本书");
  });

  it("fails at the data boundary for missing references", () => {
    expect(() => buildViewGuideEvidenceModel(guide, { routeKey: "fixture--a13f2c", nodesById: new Map(), sourcesByKey: new Map([[source.key, source]]), booksByKey: new Map([[book.key, book]]) })).toThrow(/缺少节点/);
    expect(() => buildViewGuideEvidenceModel(guide, { routeKey: "fixture--a13f2c", nodesById: new Map([[node.id, node]]), sourcesByKey: new Map(), booksByKey: new Map([[book.key, book]]) })).toThrow(/来源不存在/);
  });
});
