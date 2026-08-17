import { describe, expect, it } from "vitest";
import { MAX_CONNECTION_RETRIEVAL_UTF8_BYTES, bookMapSchema, scopedThemeKey } from "@bkg/schema";
import { deriveThemeDocuments } from "./theme-documents.js";

const summary = "这是一个足够长的主题摘要，用来说明主题边界与实际使用条件。它保留原始语义并服务于稳定检索。";

function bookMap(book: string, themes: readonly { key: string; title: string; itemRefs: readonly string[] }[]) {
  return bookMapSchema.parse({
    book,
    short_title: book,
    focus_summary: `${book} 的焦点摘要只描述策展范围与使用边界。`,
    sources: { source: { chapterHint: "chapter", rangeHint: "range", quoteHint: `${book} quote hint` } },
    themes: themes.map((theme) => ({ ...theme, summary, sourceRefs: ["source"] })),
    items: themes.flatMap((theme) => theme.itemRefs.map((key) => ({
      key,
      type: "method",
      title: `${key} title`,
      summary: `${key} summary。`,
      sourceRefs: ["source"],
      provenance: "author_explicit",
      titleSource: "curated_label",
      steps: [`${key} step`],
      when_to_use: `${key} when`,
      limitations: `${key} limitation`,
    }))),
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  });
}

describe("deriveThemeDocuments", () => {
  it("creates exactly one deterministic, scoped document per theme and keeps items in their own theme", () => {
    const maps = [
      bookMap("alpha", [
        { key: "shared", title: "Alpha shared", itemRefs: ["alpha-one"] },
        { key: "only-alpha", title: "Alpha only", itemRefs: ["alpha-two"] },
      ]),
      bookMap("beta", [
        { key: "shared", title: "Beta shared", itemRefs: ["beta-one"] },
      ]),
    ];

    const first = deriveThemeDocuments(maps);
    const second = deriveThemeDocuments([...maps].reverse());
    expect(first).toHaveLength(3);
    expect(new Set(first.map((document) => scopedThemeKey(document.themeRef))).size).toBe(first.length);
    expect(first.map((document) => document.documentHash)).toEqual(second.map((document) => document.documentHash));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.map((document) => document.itemRefs)).toEqual([
      ["alpha/alpha-two"],
      ["alpha/alpha-one"],
      ["beta/beta-one"],
    ]);

    for (const document of first) {
      expect(document.searchText).not.toContain("quote hint");
      expect(document.searchText).not.toContain("正文");
    }
  });

  it("does not multiply documents when a theme participates in multiple book pairs", () => {
    const maps = [
      bookMap("alpha", [{ key: "shared", title: "Shared", itemRefs: ["a"] }]),
      bookMap("beta", [{ key: "shared", title: "Shared", itemRefs: ["b"] }]),
      bookMap("gamma", [{ key: "shared", title: "Shared", itemRefs: ["c"] }]),
    ];
    const documents = deriveThemeDocuments(maps);
    expect(documents).toHaveLength(3);
    expect(new Set(documents.map((document) => scopedThemeKey(document.themeRef))).size).toBe(documents.length);
    expect(JSON.stringify(documents).length).toBeLessThan(3 * 2_000);
  });

  it("rejects a derived search document that exceeds the shared stage UTF-8 budget", () => {
    const oversized = bookMap("alpha", [{ key: "theme", title: "Theme", itemRefs: ["item"] }]);
    (oversized as { focus_summary: string }).focus_summary = "界".repeat(Math.floor(MAX_CONNECTION_RETRIEVAL_UTF8_BYTES / 3) + 1);
    expect(() => deriveThemeDocuments([oversized])).toThrow(/UTF-8|bytes|budget/i);
  });
});
