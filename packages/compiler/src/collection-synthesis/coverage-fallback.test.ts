import { describe, expect, it } from "vitest";
import {
  assertEveryBaselineNodeReachable,
  assignUnplacedToBookSpecificAreas,
  CoverageFallbackError,
  type ModelSynthesisDraft,
  type PinnedBookForSynthesis,
} from "./coverage-fallback.js";

const KNOWLEDGE_A = `bk_${"a".repeat(64)}`;
const KNOWLEDGE_B = `bk_${"b".repeat(64)}`;

const BOOK_A: PinnedBookForSynthesis = {
  bookSlug: "negotiation-strategy",
  knowledgeId: KNOWLEDGE_A,
  title: "谈判策略",
  itemKeys: ["verify-authority-first", "escalate-when-blocked"],
};
const BOOK_B: PinnedBookForSynthesis = {
  bookSlug: "harvard-course",
  knowledgeId: KNOWLEDGE_B,
  title: "哈佛谈判术",
  itemKeys: ["map-the-decision-chain"],
};

const REF_A1 = { knowledgeId: KNOWLEDGE_A, itemKey: "verify-authority-first" };
const REF_A2 = { knowledgeId: KNOWLEDGE_A, itemKey: "escalate-when-blocked" };
const REF_B1 = { knowledgeId: KNOWLEDGE_B, itemKey: "map-the-decision-chain" };

function emptyDraft(overrides: Partial<ModelSynthesisDraft> = {}): ModelSynthesisDraft {
  return {
    overview: "两本书共同讨论如何在谈判中识别并接触真正有权力做决定的人。",
    themes: [],
    bookRoles: [
      { knowledgeId: KNOWLEDGE_A, role: "x", strengths: "x", boundaries: "x", uniqueMaterial: "x" },
      { knowledgeId: KNOWLEDGE_B, role: "x", strengths: "x", boundaries: "x", uniqueMaterial: "x" },
    ],
    crossBookRelations: [],
    views: [],
    ...overrides,
  };
}

describe("assignUnplacedToBookSpecificAreas", () => {
  it("leaves coverage untouched when the model already placed every baseline node", () => {
    const draft = emptyDraft({
      themes: [{ key: "authority", title: "权限核验", summary: "x", memberRefs: [REF_A1, REF_B1] }],
      views: [{ kind: "topic", key: "authority-topic", title: "x", summary: "x", memberRefs: [REF_A2] }],
    });
    const result = assignUnplacedToBookSpecificAreas(draft, [BOOK_A, BOOK_B]);
    expect(result.coverage.fallbackAssignedRefs).toEqual([]);
    expect(result.coverage.placedRefs).toEqual([REF_A2, REF_A1, REF_B1]);
    expect(result.review.fallbackNotes).toEqual([]);
    expect(result.themes).toHaveLength(1);
  });

  it("assigns an unplaced node to a new book-specific fallback area", () => {
    const draft = emptyDraft({
      themes: [{ key: "authority", title: "权限核验", summary: "x", memberRefs: [REF_A1, REF_B1] }],
    });
    const result = assignUnplacedToBookSpecificAreas(draft, [BOOK_A, BOOK_B]);
    expect(result.coverage.fallbackAssignedRefs).toEqual([REF_A2]);
    const fallbackTheme = result.themes.find((theme) => theme.key === "negotiation-strategy-specific-content");
    expect(fallbackTheme?.title).toBe("《谈判策略》特有内容");
    expect(fallbackTheme?.memberRefs).toEqual([REF_A2]);
    expect(result.review.fallbackNotes).toEqual([{ ref: REF_A2, reason: expect.stringContaining("谈判策略") }]);
  });

  it("merges multiple unplaced nodes from the same book into one fallback area", () => {
    const draft = emptyDraft(); // nothing placed at all
    const result = assignUnplacedToBookSpecificAreas(draft, [BOOK_A, BOOK_B]);
    const fallbackForA = result.themes.find((theme) => theme.key === "negotiation-strategy-specific-content");
    expect(fallbackForA?.memberRefs).toEqual([REF_A2, REF_A1]);
    const fallbackForB = result.themes.find((theme) => theme.key === "harvard-course-specific-content");
    expect(fallbackForB?.memberRefs).toEqual([REF_B1]);
    expect(result.coverage.fallbackAssignedRefs).toEqual([REF_A2, REF_A1, REF_B1]);
  });

  it("reuses a model-authored theme already at the fallback key instead of duplicating it", () => {
    const draft = emptyDraft({
      themes: [
        {
          key: "negotiation-strategy-specific-content",
          title: "模型自己起的标题",
          summary: "模型自己写的摘要",
          memberRefs: [REF_A1],
        },
      ],
    });
    const result = assignUnplacedToBookSpecificAreas(draft, [BOOK_A, BOOK_B]);
    const merged = result.themes.filter((theme) => theme.key === "negotiation-strategy-specific-content");
    expect(merged).toHaveLength(1);
    expect(merged[0]!.title).toBe("模型自己起的标题");
    expect(merged[0]!.memberRefs).toEqual([REF_A2, REF_A1]);
  });

  it("rejects pinned books with a duplicate bookSlug", () => {
    expect(() => assignUnplacedToBookSpecificAreas(emptyDraft(), [BOOK_A, { ...BOOK_B, bookSlug: BOOK_A.bookSlug }])).toThrow(
      CoverageFallbackError,
    );
  });

  it("rejects pinned books with a duplicate knowledgeId", () => {
    expect(() =>
      assignUnplacedToBookSpecificAreas(emptyDraft(), [BOOK_A, { ...BOOK_B, knowledgeId: BOOK_A.knowledgeId }]),
    ).toThrow(CoverageFallbackError);
  });
});

describe("assertEveryBaselineNodeReachable", () => {
  it("passes through a well-formed, fully covered synthesis", () => {
    const draft = emptyDraft({
      themes: [{ key: "authority", title: "权限核验", summary: "x", memberRefs: [REF_A2, REF_A1, REF_B1] }],
    });
    const completed = assignUnplacedToBookSpecificAreas(draft, [BOOK_A, BOOK_B]);
    expect(assertEveryBaselineNodeReachable(completed)).toEqual(completed);
  });

  it("throws if a baseline ref is somehow still unaccounted for", () => {
    const draft = emptyDraft({
      themes: [{ key: "authority", title: "权限核验", summary: "x", memberRefs: [REF_A2, REF_A1, REF_B1] }],
    });
    const completed = assignUnplacedToBookSpecificAreas(draft, [BOOK_A, BOOK_B]);
    const corrupted = { ...completed, coverage: { ...completed.coverage, placedRefs: [REF_A1] } };
    expect(() => assertEveryBaselineNodeReachable(corrupted)).toThrow();
  });
});
