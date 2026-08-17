import { describe, expect, it } from "vitest";
import {
  computeBookMapRetrievalQuality,
  BookMapRetrievalQualityInputLimitError,
  MAX_BOILERPLATE_PEER_EXPANSION,
  removeLiteralValues,
  validateBookMapRetrievalQualityDecision,
} from "./book-map-retrieval-quality.js";
import {
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_SOURCES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_STEPS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_ITEM_BYTES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_SUMMARY_BYTES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE,
  bookMapRetrievalQualityFactsSchema,
} from "@bkg/schema";
import type { BookMap, BookMapRetrievalQualityDecision } from "@bkg/schema";

function item(key: string, overrides: Partial<BookMap["items"][number]> = {}): BookMap["items"][number] {
  return {
    key, type: "method", title: `方法 ${key}`, summary: `把第 ${key} 章的原则转化为可执行动作，并在对话中检验结果。`,
    sourceRefs: [`src-${key}`], provenance: "author_explicit", titleSource: "author_verbatim", ...overrides,
  } as BookMap["items"][number];
}

function map(themes: BookMap["themes"], items: BookMap["items"], overrides: Partial<BookMap> = {}): BookMap {
  return {
    book: "b", short_title: "b", focus_summary: "f", sources: {}, themes, items, relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
    ...overrides,
  } as BookMap;
}

function reviewFixture(): { facts: ReturnType<typeof computeBookMapRetrievalQuality>; items: BookMap["items"] } {
  const items = [
    item("n0", { title: "核心", summary: "核心" }),
    ...Array.from({ length: 11 }, (_, index) => item(`n${index + 1}`, {
      title: `节点${index + 1}`,
      summary: `围绕议题${index + 1}给出独立的判断依据、适用条件与失败信号。`,
    })),
  ];
  return {
    items,
    facts: computeBookMapRetrievalQuality(map([
      { key: "t1", title: "全部", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: items.map((entry) => entry.key) },
    ], items)),
  };
}

describe("computeBookMapRetrievalQuality", () => {
  it("flags one theme that swallows every node", () => {
    const items = Array.from({ length: 12 }, (_, index) => item(`n${index}`));
    const facts = computeBookMapRetrievalQuality(map(
      [{ key: "t1", title: "全部", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: items.map((i) => i.key) }],
      items,
    ));
    expect(facts.status).toBe("review_required");
    expect(facts.largestThemeNodeRatio).toBe(1);
    expect(facts.themeCount).toBe(1);
  });

  it("clusters nodes that differ only by chapter number", () => {
    const items = Array.from({ length: 12 }, (_, index) =>
      item(`n${index}`, { title: `第 ${index + 1} 章的行动清单`, summary: `把第 ${index + 1} 章的原则转化为可执行动作。` }));
    const facts = computeBookMapRetrievalQuality(map(
      [{ key: "t1", title: "全部", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: items.map((i) => i.key) }],
      items,
    ));
    expect(facts.repeatedNodeClusters).toHaveLength(1);
    expect(facts.repeatedNodeClusters[0]!.itemRefs).toHaveLength(12);
  });

  it("flags a punctuation- and whitespace-separated title restatement at the normalized feature threshold", () => {
    const items = [item("n0", { title: "开场锚定报价", summary: "开 场，锚 定 报 价。开场、锚定、报价的做法。" })];
    const facts = computeBookMapRetrievalQuality(map(
      [{ key: "t1", title: "开场", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: ["n0"] }],
      items,
    ));
    expect(facts.lowDistinctivenessSummaryItems[0]!.signalCodes).toContain("title_only_restatement");
  });

  it("accepts a fully covered focused review decision", () => {
    const { facts } = reviewFixture();
    const decision: BookMapRetrievalQualityDecision = {
      bookKey: "b", status: "pass", reviewedThemeRefs: ["t1"], reviewedItemRefs: ["n0"], reasons: ["已检查标记的主题与节点"],
    };
    expect(validateBookMapRetrievalQualityDecision({ facts, flaggedThemeRefs: ["t1"], flaggedItemRefs: ["n0"], decision })).toEqual(decision);
  });

  it.each([
    ["missing item ref", { reviewedItemRefs: [] }, /missing|coverage/i],
    ["duplicate item ref", { reviewedItemRefs: ["n0", "n0"] }, /duplicate/i],
    ["extra theme ref", { reviewedThemeRefs: ["t1", "t2"] }, /extra|coverage/i],
    ["mismatched book key", { bookKey: "other-book" }, /bookKey/i],
    ["illegal decision status", { status: "review_required" }, /status/i],
  ] as const)("rejects %s in a focused review decision", (_label, overrides, message) => {
    const { facts } = reviewFixture();
    const decision = {
      bookKey: "b", status: "recuration_required", reviewedThemeRefs: ["t1"], reviewedItemRefs: ["n0"], reasons: ["需要重策展"],
      ...overrides,
    };
    expect(() => validateBookMapRetrievalQualityDecision({ facts, flaggedThemeRefs: ["t1"], flaggedItemRefs: ["n0"], decision })).toThrow(message);
  });

  it("does not allow recuration_required to proceed with incomplete coverage", () => {
    const { facts } = reviewFixture();
    expect(() => validateBookMapRetrievalQualityDecision({
      facts,
      flaggedThemeRefs: ["t1"],
      flaggedItemRefs: ["n0", "n1"],
      decision: { bookKey: "b", status: "recuration_required", reviewedThemeRefs: ["t1"], reviewedItemRefs: ["n0"], reasons: ["需要重策展"] },
    })).toThrow(/missing|extra|coverage/i);
  });

  it("derives expected refs from facts and rejects empty or altered flagged refs", () => {
    const { facts } = reviewFixture();
    const emptyDecision = { bookKey: "b", status: "pass", reviewedThemeRefs: [], reviewedItemRefs: [], reasons: ["无风险"] };
    expect(() => validateBookMapRetrievalQualityDecision({ facts, flaggedThemeRefs: [], flaggedItemRefs: [], decision: emptyDecision })).toThrow(/facts|flagged|coverage/i);
    expect(() => validateBookMapRetrievalQualityDecision({
      facts, flaggedThemeRefs: ["other-theme"], flaggedItemRefs: ["n0"],
      decision: { ...emptyDecision, reviewedThemeRefs: ["other-theme"], reviewedItemRefs: ["n0"] },
    })).toThrow(/facts|flagged|coverage/i);
  });

  it("rejects an oversized Book Map before retrieval comparisons", () => {
    const items = Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS + 1 }, (_, index) => item(`n${index}`));
    expect(() => computeBookMapRetrievalQuality(map([], items))).toThrow(/maximum|oversized|items/i);
  });

  it("rejects oversized source, step, and ref arrays before byte traversal", () => {
    const oversizedSources = Object.fromEntries(
      Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_SOURCES + 1 }, (_, index) => [
        `src-${index}`, { chapterHint: "chapter", rangeHint: "range", quoteHint: "quote" },
      ]),
    );
    expect(() => computeBookMapRetrievalQuality(map([], [item("n0", { sourceRefs: ["src-0"] })], {
      sources: oversizedSources,
    }))).toThrow(/sources|maximum/i);
    expect(() => computeBookMapRetrievalQuality(map([], [item("n0", {
      steps: Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_STEPS + 1 }, () => "step"),
    })]))).toThrow(/steps|maximum/i);
    expect(() => computeBookMapRetrievalQuality(map([
      {
        key: "t1", title: "主题", summary: "x".repeat(60),
        sourceRefs: Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS + 1 }, (_, index) => `src-${index}`),
        itemRefs: ["n0"],
      },
    ], [item("n0")]))).toThrow(/refs|maximum/i);
  });

  it("rejects oversized summary and item bytes before analysis", () => {
    expect(() => computeBookMapRetrievalQuality(map([], [item("n0", {
      summary: "x".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_SUMMARY_BYTES + 1),
    })]))).toThrow(/summary|bytes/i);
    expect(() => computeBookMapRetrievalQuality(map([], [item("n0", {
      title: "x".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_ITEM_BYTES + 1),
    })]))).toThrow(/item|bytes/i);
  });

  it("rejects oversized analyzer fields with structured limit errors", () => {
    const oversizedKey = "a".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE + 1);
    expect(() => computeBookMapRetrievalQuality(map([], [item(oversizedKey)]))).toThrow(BookMapRetrievalQualityInputLimitError);
    expect(() => computeBookMapRetrievalQuality(map([], [item("n0")], {
      book: "b".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE + 1),
    }))).toThrow(BookMapRetrievalQualityInputLimitError);
    expect(() => computeBookMapRetrievalQuality(map([], [item("n0", { sourceRefs: ["src"] })], {
      sources: { src: { chapterHint: "c".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE + 1), rangeHint: "r", quoteHint: "q" } },
    }))).toThrow(BookMapRetrievalQualityInputLimitError);
  });

  it("rejects a generated normalized signature that exceeds its schema budget", () => {
    const largeSteps = Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_STEPS }, () => "执行".repeat(100));
    const items = [
      item("n0", { title: "长步骤方法", steps: largeSteps }),
      item("n1", { title: "长步骤方法", steps: largeSteps }),
    ];
    expect(() => computeBookMapRetrievalQuality(map([], items))).toThrow(BookMapRetrievalQualityInputLimitError);
  });

  it("rejects oversized semantic refs, aggregate refs, and normalized signatures before validation", () => {
    const { facts } = reviewFixture();
    const oversizedRef = "a".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE + 1);
    const validDecision = { bookKey: "b", status: "pass", reviewedThemeRefs: ["t1"], reviewedItemRefs: ["n0"], reasons: ["已检查"] };
    expect(() => validateBookMapRetrievalQualityDecision({ facts, flaggedThemeRefs: [oversizedRef], flaggedItemRefs: ["n0"], decision: validDecision })).toThrow(BookMapRetrievalQualityInputLimitError);
    expect(() => validateBookMapRetrievalQualityDecision({ facts, flaggedThemeRefs: ["t1"], flaggedItemRefs: ["n0"], decision: { ...validDecision, reviewedItemRefs: [oversizedRef] } })).toThrow(BookMapRetrievalQualityInputLimitError);

    const aggregateRefs = Array.from({
      length: Math.ceil((MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES + 1) / MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE),
    }, () => "a".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE));
    expect(() => validateBookMapRetrievalQualityDecision({ facts, flaggedThemeRefs: aggregateRefs, flaggedItemRefs: [], decision: validDecision })).toThrow(BookMapRetrievalQualityInputLimitError);

    const oversizedFacts = {
      ...facts,
      repeatedNodeClusters: [{ itemRefs: ["n0", "n1"], normalizedSignature: "s".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE + 1), differingFields: [] }],
      flaggedThemeRefs: ["t1"], flaggedItemRefs: ["n0", "n1"],
    };
    expect(() => validateBookMapRetrievalQualityDecision({ facts: oversizedFacts, flaggedThemeRefs: ["t1"], flaggedItemRefs: ["n0", "n1"], decision: { ...validDecision, reviewedItemRefs: ["n0", "n1"] } })).toThrow(BookMapRetrievalQualityInputLimitError);
  });

  it("removes literal values only at token boundaries", () => {
    expect(removeLiteralValues("about b book", ["b"])).toBe("about book");
  });

  it("bounds exact boilerplate group expansion and comparisons at scale", () => {
    const itemCount = 512;
    const summary = "围绕谈判准备给出独立的判断依据、适用条件与失败信号。";
    const items = Array.from({ length: itemCount }, (_, index) => item(`n${index}`, {
      title: `独立节点标题${index}`,
      summary,
    }));
    const diagnostics = { summaryComparisons: 0, candidateRefsConsidered: 0, peerRefsExpanded: 0 };
    const facts = computeBookMapRetrievalQuality(map([
      { key: "t1", title: "主题", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: items.map((entry) => entry.key) },
    ], items), diagnostics);

    expect(facts.status).toBe("review_required");
    expect(diagnostics.summaryComparisons).toBe(0);
    expect(diagnostics.candidateRefsConsidered).toBe(0);
    expect(diagnostics.peerRefsExpanded).toBeLessThanOrEqual(itemCount * MAX_BOILERPLATE_PEER_EXPANSION);
    expect(Math.max(...facts.lowDistinctivenessSummaryItems.map((entry) => entry.similarItemRefs.length))).toBeLessThanOrEqual(MAX_BOILERPLATE_PEER_EXPANSION);
    expect(diagnostics.summaryComparisons).toBeLessThanOrEqual(itemCount * (itemCount - 1));
    expect(bookMapRetrievalQualityFactsSchema.safeParse(facts).success).toBe(true);
  });

  it("rejects 512-item output refs that exceed the shared facts budget", () => {
    const keyPrefix = "k".repeat(1_900);
    const items = Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS }, (_, index) => item(`${keyPrefix}${index}`, {
      title: "相同方法",
      summary: "围绕同一方法给出独立的判断依据、适用条件与失败信号。",
      sourceRefs: ["src"],
    }));
    expect(() => computeBookMapRetrievalQuality(map([], items))).toThrow(BookMapRetrievalQualityInputLimitError);
  });

  it("does not miss three matching peers after distractors in shared postings", () => {
    const targetSummary = "alpha beta gamma delta epsilon zeta eta theta iota kappa";
    const distractorSummary = "alpha distractor-one distractor-two distractor-three distractor-four distractor-five distractor-six distractor-seven distractor-eight distractor-nine";
    const items = [
      item("target", { title: "目标", summary: targetSummary }),
      ...Array.from({ length: 70 }, (_, index) => item(`distractor-${index}`, { title: `干扰${index}`, summary: distractorSummary })),
      ...Array.from({ length: 3 }, (_, index) => item(`matching-${index}`, { title: `匹配${index}`, summary: `${targetSummary} peer-${index}` })),
    ];
    const facts = computeBookMapRetrievalQuality(map([
      { key: "t1", title: "主题", summary: "x".repeat(60), sourceRefs: ["src-target"], itemRefs: items.map((entry) => entry.key) },
    ], items));
    expect(facts.lowDistinctivenessSummaryItems.find((entry) => entry.itemRef === "target")?.signalCodes).toContain("repeated_boilerplate");
  });

  it("flags numeric step variants instead of treating every number as identity noise", () => {
    const items = [2, 3, 4, 5].map((step) => item(`n${step}`, {
      title: `流程节点${step}`,
      summary: `execute the process step ${step} and record the result carefully`,
    }));
    const facts = computeBookMapRetrievalQuality(map([
      { key: "t1", title: "流程", summary: "x".repeat(60), sourceRefs: ["src-n2"], itemRefs: items.map((entry) => entry.key) },
    ], items));
    expect(facts.lowDistinctivenessSummaryItems.map((entry) => entry.itemRef)).toEqual(expect.arrayContaining(["n2", "n3", "n4", "n5"]));
    expect(facts.lowDistinctivenessSummaryItems.find((entry) => entry.itemRef === "n2")?.signalCodes).toContain("repeated_boilerplate");
  });

  it("passes a focused small single-theme book without forcing recuration", () => {
    const items = [
      item("n0", { title: "土壤团粒结构", summary: "描述团粒如何形成孔隙，并说明它对持水与通气的影响机制。" }),
      item("n1", { title: "菌根共生", summary: "说明真菌菌丝如何扩展根系吸收面，以及交换碳与磷的条件与边界。" }),
    ];
    const facts = computeBookMapRetrievalQuality(map(
      [{ key: "t1", title: "土壤", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: ["n0", "n1"] }],
      items,
    ));
    expect(facts.status).toBe("pass");
  });

  it("passes a balanced multi-theme map", () => {
    const items = Array.from({ length: 10 }, (_, index) =>
      item(`n${index}`, { title: `主题${index}`, summary: `围绕议题${index}给出独立的判断依据、适用条件与失败信号。` }));
    const facts = computeBookMapRetrievalQuality(map(
      Array.from({ length: 5 }, (_, index) => ({
        key: `t${index}`, title: `T${index}`, summary: "x".repeat(60),
        sourceRefs: [`src-n${index * 2}`], itemRefs: [`n${index * 2}`, `n${index * 2 + 1}`],
      })),
      items,
    ));
    expect(facts.status).toBe("pass");
    expect(facts.largestThemeNodeRatio).toBeCloseTo(0.2);
  });
});
