import { describe, expect, it } from "vitest";
import { countGraphemes, truncateToGraphemeBudget } from "./graphemes.js";

describe("countGraphemes", () => {
  it("counts CJK characters one by one", () => {
    expect(countGraphemes("暂时搁置核心争议")).toBe(8);
  });

  it("counts a combining sequence as one grapheme", () => {
    expect(countGraphemes("é")).toBe(1);
    expect(countGraphemes("é")).toBe(1);
  });

  it("counts an emoji with modifiers as one grapheme", () => {
    expect(countGraphemes("👩🏽‍🚀")).toBe(1);
    expect("👩🏽‍🚀".length).toBeGreaterThan(1);
  });
});

describe("truncateToGraphemeBudget", () => {
  it("returns short text unchanged", () => {
    expect(truncateToGraphemeBudget("很短。", 10)).toBe("很短。");
  });

  it("cuts at the last sentence boundary inside the budget", () => {
    const text = "第一句话。第二句话。第三句话。";
    const result = truncateToGraphemeBudget(text, 12);
    expect(result).toBe("第一句话。第二句话。…");
    expect(countGraphemes(result)).toBeLessThanOrEqual(12);
  });

  it("cuts at the budget when no sentence boundary exists", () => {
    const text = "字".repeat(50);
    const result = truncateToGraphemeBudget(text, 10);
    expect(result).toBe(`${"字".repeat(9)}…`);
    expect(countGraphemes(result)).toBe(10);
  });

  it("never exceeds the budget", () => {
    const text = "很长的一段话。".repeat(30);
    for (const budget of [1, 2, 5, 20, 77]) {
      expect(countGraphemes(truncateToGraphemeBudget(text, budget))).toBeLessThanOrEqual(budget);
    }
  });

  it("handles ascii sentence enders", () => {
    expect(truncateToGraphemeBudget("First one. Second one. Third.", 15)).toBe("First one.…");
  });

  it("rejects a non-positive budget", () => {
    expect(() => truncateToGraphemeBudget("abc", 0)).toThrow(RangeError);
  });
});
