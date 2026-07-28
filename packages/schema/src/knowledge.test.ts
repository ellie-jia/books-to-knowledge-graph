import { describe, expect, it } from "vitest";
import { countGraphemes } from "./graphemes.js";
import { knowledgeNodeSchema, knowledgeEdgeSchema } from "./knowledge.js";

const bookNode = {
  id: "n_f3a821",
  type: "method",
  title: "暂时搁置核心争议",
  summary: "核心问题无法推进时，暂时处理较容易达成一致的外围问题。",
  bookKey: "fixture-alpha",
  sourceKeys: ["fixture-alpha/deadlock-peripheral-issues"],
  provenance: "author_explicit",
  titleSource: "curated_label",
};

const synthesisNode = {
  id: "n_syn_210a",
  type: "claim",
  title: "组合解决路径",
  summary: "先恢复推进，再重构争议问题。",
  bookKey: null,
  sourceKeys: [],
  provenance: "ai_synthesis",
  titleSource: "curated_label",
  supportedBy: ["n_f3a821", "n_8ac109"],
};

describe("knowledgeNodeSchema", () => {
  it("accepts a book node", () => {
    expect(knowledgeNodeSchema.parse(bookNode)).toBeTruthy();
  });

  it("accepts an ai_synthesis node with null bookKey and two supports", () => {
    expect(knowledgeNodeSchema.parse(synthesisNode)).toBeTruthy();
  });

  it("rejects ai_synthesis with a bookKey", () => {
    const bad = { ...synthesisNode, bookKey: "fixture-alpha" };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects ai_synthesis supported by fewer than two nodes", () => {
    const bad = { ...synthesisNode, supportedBy: ["n_f3a821"] };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a book node with null bookKey", () => {
    const bad = { ...bookNode, bookKey: null };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects summary longer than 280 characters", () => {
    const bad = { ...bookNode, summary: "长".repeat(281) };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });

  it("counts summary length by grapheme, not UTF-16 code units", () => {
    // 每个 emoji 占 7 个 UTF-16 code unit，但仍是 1 个 grapheme；280 个这样的 emoji
    // 是一段合法长度（280 grapheme）的摘要，用 String.length/z.max() 会被错误拒绝。
    const emoji = "👩🏽‍🚀";
    const exactly280Graphemes = emoji.repeat(280);
    expect(countGraphemes(exactly280Graphemes)).toBe(280);
    expect(exactly280Graphemes.length).toBeGreaterThan(280);
    expect(
      knowledgeNodeSchema.safeParse({ ...bookNode, summary: exactly280Graphemes }).success,
    ).toBe(true);
    expect(
      knowledgeNodeSchema.safeParse({ ...bookNode, summary: emoji.repeat(281) }).success,
    ).toBe(false);
  });

  it("rejects agent_curated node provenance", () => {
    const bad = { ...bookNode, provenance: "agent_curated" };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });
});

const crossBookEdge = {
  id: "e_14bc02",
  from: "n_f3a821",
  to: "n_8ac109",
  type: "complementary_combination",
  explanation:
    "前者通过调整节奏让谈判恢复推进，后者提供推进后重新定义争议的方法；组合使用可以避免恢复谈判后再次回到原有僵局。",
  evidenceSourceKeys: [
    "fixture-alpha/deadlock-peripheral-issues",
    "fixture-beta/reframe-position-as-interest",
  ],
  provenance: "agent_curated",
  crossBook: true,
};

describe("knowledgeEdgeSchema", () => {
  it("accepts a cross-book edge", () => {
    expect(knowledgeEdgeSchema.parse(crossBookEdge)).toBeTruthy();
  });

  it("rejects a cross-book edge with author_explicit provenance", () => {
    const bad = { ...crossBookEdge, provenance: "author_explicit" };
    expect(knowledgeEdgeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a cross-book edge with fewer than two evidence sources", () => {
    const bad = { ...crossBookEdge, evidenceSourceKeys: ["fixture-alpha/x"] };
    expect(knowledgeEdgeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a cross-book explanation longer than 500 graphemes", () => {
    const bad = { ...crossBookEdge, explanation: "字".repeat(501) };
    expect(knowledgeEdgeSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts an intra-book structural edge with author_explicit", () => {
    const intra = {
      id: "e_9a01bc",
      from: "n_f3a821",
      to: "n_24f810",
      type: "followed_by",
      explanation: "先搁置核心争议，再从外围问题恢复推进。",
      evidenceSourceKeys: ["fixture-alpha/deadlock-peripheral-issues"],
      provenance: "author_explicit",
      crossBook: false,
    };
    expect(knowledgeEdgeSchema.parse(intra)).toBeTruthy();
  });
});
