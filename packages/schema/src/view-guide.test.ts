import { describe, expect, it } from "vitest";
import {
  GUIDE_HOW_ITEMS_MAX,
  GUIDE_TOTAL_GRAPHEMES_MAX,
  countViewGuideGraphemes,
  viewGuideCurationSchema,
  viewGuideRuntimeSchema,
} from "./view-guide.js";

const curationGuide = {
  summary: "说明这张视图如何回答问题。",
  conclusion: "按顺序执行这些步骤可以复核结论。",
  steps: [
    {
      key: "diagnose",
      title: "先诊断",
      explanation: "识别当前问题属于哪一类。",
      why: "分类可以避免过早采取错误行动。",
      how: ["检查当前事实", "确认仍缺少什么"],
      nodeKeys: ["book-a/node-a"],
      edgeKeys: [],
      sourceRefs: ["book-a/source-a"],
    },
  ],
  conditions: [{ text: "必须有可确认的事实。", sourceRefs: ["book-a/source-a"] }],
  limitations: [{ text: "这不是对所有情境的保证。", sourceRefs: ["book-a/source-a"] }],
};

describe("view guide schemas", () => {
  it("accepts an authored guide and preserves multilingual prose", () => {
    const result = viewGuideCurationSchema.parse({ ...curationGuide, summary: "用 🧑‍💻 理解这张视图。" });
    expect(result.steps[0]?.how).toEqual(["检查当前事实", "确认仍缺少什么"]);
  });

  it("accepts the projected runtime shape", () => {
    expect(
      viewGuideRuntimeSchema.safeParse({
        summary: curationGuide.summary,
        conclusion: curationGuide.conclusion,
        steps: [{
          key: curationGuide.steps[0]!.key,
          title: curationGuide.steps[0]!.title,
          explanation: curationGuide.steps[0]!.explanation,
          why: curationGuide.steps[0]!.why,
          how: [...curationGuide.steps[0]!.how],
          nodeIds: ["node-1"],
          edgeIds: [],
          sourceKeys: ["book-a/source-a"],
        }],
        conditions: [{ text: curationGuide.conditions[0]!.text, sourceKeys: ["book-a/source-a"] }],
        limitations: [{ text: curationGuide.limitations[0]!.text, sourceKeys: ["book-a/source-a"] }],
      }),
    ).toHaveProperty("success", true);
  });

  it("rejects missing evidence, duplicate keys, unknown fields, and empty prose", () => {
    expect(viewGuideCurationSchema.safeParse({ ...curationGuide, steps: [] }).success).toBe(false);
    expect(
      viewGuideCurationSchema.safeParse({
        ...curationGuide,
        steps: [{ ...curationGuide.steps[0], how: [], sourceRefs: [] }],
      }).success,
    ).toBe(false);
    expect(
      viewGuideCurationSchema.safeParse({
        ...curationGuide,
        steps: [{ ...curationGuide.steps[0], key: "diagnose", nodeKeys: ["book-a/node-a", "book-a/node-a"] }],
      }).success,
    ).toBe(false);
    expect(viewGuideCurationSchema.safeParse({ ...curationGuide, extra: true }).success).toBe(false);
    expect(
      viewGuideCurationSchema.safeParse({
        ...curationGuide,
        conditions: [{ text: "", sourceRefs: ["book-a/source-a"] }],
      }).success,
    ).toBe(false);
  });

  it("enforces array and total prose budgets with grapheme counting", () => {
    const tooManyHow = {
      ...curationGuide,
      steps: [{ ...curationGuide.steps[0], how: Array(GUIDE_HOW_ITEMS_MAX + 1).fill("动作") }],
    };
    expect(viewGuideCurationSchema.safeParse(tooManyHow).success).toBe(false);

    const overBudget = {
      ...curationGuide,
      summary: "🧑‍💻".repeat(GUIDE_TOTAL_GRAPHEMES_MAX),
    };
    expect(countViewGuideGraphemes(overBudget)).toBeGreaterThan(GUIDE_TOTAL_GRAPHEMES_MAX);
    expect(viewGuideCurationSchema.safeParse(overBudget).success).toBe(false);
  });
});
