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
  themes: [{ key: "deadlock", title: "僵局处理", sourceRefs: ["deadlock-peripheral-issues"] }],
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
    // 每个 emoji 占 7 个 UTF-16 code unit，但仍是 1 个 grapheme；280 个这样的 emoji
    // 是一段合法长度（280 grapheme）的摘要，用 String.length/z.max() 会被错误拒绝。
    const emoji = "👩🏽‍🚀";
    const exactly280Graphemes = emoji.repeat(280);
    expect(countGraphemes(exactly280Graphemes)).toBe(280);
    expect(exactly280Graphemes.length).toBeGreaterThan(280);
    const ok = { ...bookMap, items: [{ ...bookMap.items[0]!, summary: exactly280Graphemes }] };
    expect(bookMapSchema.safeParse(ok).success).toBe(true);
    const tooLong = { ...bookMap, items: [{ ...bookMap.items[0]!, summary: emoji.repeat(281) }] };
    expect(bookMapSchema.safeParse(tooLong).success).toBe(false);
  });
});
