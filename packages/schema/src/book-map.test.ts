import { describe, expect, it } from "vitest";
import { countGraphemes } from "./graphemes.js";
import { bookMapSchema } from "./book-map.js";

const bookMap = {
  book: "fixture-alpha",
  focus_summary: "示例书 A 的关注点。",
  sources: {
    "deadlock-peripheral-issues": {
      chapterHint: "Fixture Alpha 第一章",
      rangeHint: "p001-p002",
      quoteHint: "外围问题先行推进。",
    },
  },
  themes: [
    {
      key: "deadlock",
      title: "僵局处理",
      sourceRefs: ["deadlock-peripheral-issues"],
      itemRefs: ["suspend-core-dispute"],
    },
  ],
  items: [
    {
      key: "suspend-core-dispute",
      type: "method",
      title: "暂时搁置核心争议",
      summary: "核心问题无法推进时，先处理外围问题。",
      sourceRefs: ["deadlock-peripheral-issues"],
      provenance: "author_explicit",
      titleSource: "curated_label",
    },
  ],
  relations: [],
  retiredKeys: { items: [], relations: [], sources: [] },
};

describe("bookMapSchema", () => {
  it("accepts a minimal book map", () => {
    expect(bookMapSchema.parse(bookMap)).toBeTruthy();
  });

  it("rejects an item referencing an undeclared source label", () => {
    const bad = {
      ...bookMap,
      items: [{ ...bookMap.items[0]!, sourceRefs: ["not-declared"] }],
    };
    const result = bookMapSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("未声明的 source label");
    }
  });

  it("rejects a relation whose endpoint is not an item key", () => {
    const bad = {
      ...bookMap,
      relations: [
        {
          key: "suspend-before-peripheral",
          from: "suspend-core-dispute",
          to: "missing-item",
          type: "followed_by",
          explanation: "先搁置，再推进。",
          provenance: "agent_curated",
        },
      ],
    };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a quoteHint longer than 100 graphemes", () => {
    const bad = {
      ...bookMap,
      sources: {
        "deadlock-peripheral-issues": {
          ...bookMap.sources["deadlock-peripheral-issues"]!,
          quoteHint: "字".repeat(101),
        },
      },
    };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate item keys", () => {
    const bad = { ...bookMap, items: [bookMap.items[0]!, bookMap.items[0]!] };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects ordinal item keys", () => {
    const bad = { ...bookMap, items: [{ ...bookMap.items[0]!, key: "A1" }] };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an item key that also appears in retiredKeys", () => {
    const bad = {
      ...bookMap,
      retiredKeys: { items: ["suspend-core-dispute"], relations: [], sources: [] },
    };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("counts item summary length by grapheme, not UTF-16 code units", () => {
    // 每个 emoji 占 7 个 UTF-16 code unit，但仍是 1 个 grapheme。摘要必须以一句真实的话开头
    // 才能同时满足新的句子数约束，再用 emoji 补齐到目标 grapheme 数验证计数不按 UTF-16 计。
    const emoji = "👩🏽‍🚀";
    const sentence = "核心问题无法推进时先处理外围问题。";
    const sentenceGraphemes = countGraphemes(sentence);
    const paddedTo280 = sentence + emoji.repeat(280 - sentenceGraphemes);
    expect(countGraphemes(paddedTo280)).toBe(280);
    expect(paddedTo280.length).toBeGreaterThan(280);
    const ok = { ...bookMap, items: [{ ...bookMap.items[0]!, summary: paddedTo280 }] };
    expect(bookMapSchema.safeParse(ok).success).toBe(true);
    const tooLong = {
      ...bookMap,
      items: [
        { ...bookMap.items[0]!, summary: sentence + emoji.repeat(281 - sentenceGraphemes) },
      ],
    };
    expect(bookMapSchema.safeParse(tooLong).success).toBe(false);
  });

  it("rejects a summary with three sentences", () => {
    const bad = {
      ...bookMap,
      items: [{ ...bookMap.items[0]!, summary: "第一句。第二句。第三句。" }],
    };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a summary with no sentence content", () => {
    const bad = { ...bookMap, items: [{ ...bookMap.items[0]!, summary: "。！？" }] };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts a two-sentence summary", () => {
    const ok = {
      ...bookMap,
      items: [
        { ...bookMap.items[0]!, summary: "核心问题无法推进时先处理外围问题。恢复后再回到核心议题。" },
      ],
    };
    expect(bookMapSchema.safeParse(ok).success).toBe(true);
  });

  it("rejects an item with provenance ai_synthesis", () => {
    const bad = { ...bookMap, items: [{ ...bookMap.items[0]!, provenance: "ai_synthesis" }] };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a theme with empty itemRefs", () => {
    const bad = { ...bookMap, themes: [{ ...bookMap.themes[0]!, itemRefs: [] }] };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a theme referencing an unknown item key", () => {
    const bad = {
      ...bookMap,
      themes: [{ ...bookMap.themes[0]!, itemRefs: ["not-an-item"] }],
    };
    const result = bookMapSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes("不存在的 item key"))).toBe(
        true,
      );
    }
  });

  it("rejects duplicate theme keys", () => {
    const bad = { ...bookMap, themes: [bookMap.themes[0]!, bookMap.themes[0]!] };
    const result = bookMapSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes("theme key 重复"))).toBe(
        true,
      );
    }
  });

  it("rejects an item that belongs to zero themes", () => {
    const bad = {
      ...bookMap,
      items: [
        ...bookMap.items,
        {
          key: "second-item",
          type: "condition" as const,
          title: "第二个节点",
          summary: "用于验证分组约束的第二个节点。",
          sourceRefs: ["deadlock-peripheral-issues"],
          provenance: "author_explicit" as const,
          titleSource: "curated_label" as const,
        },
      ],
    };
    const result = bookMapSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) => issue.message.includes("恰好属于一个分组")),
      ).toBe(true);
    }
  });

  it("rejects an item that belongs to two themes", () => {
    const bad = {
      ...bookMap,
      themes: [
        bookMap.themes[0]!,
        {
          key: "duplicate-group",
          title: "重复分组",
          sourceRefs: ["deadlock-peripheral-issues"],
          itemRefs: ["suspend-core-dispute"],
        },
      ],
    };
    const result = bookMapSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) => issue.message.includes("恰好属于一个分组")),
      ).toBe(true);
    }
  });
});
