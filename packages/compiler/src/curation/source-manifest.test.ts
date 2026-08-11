import { createHash } from "node:crypto";
import { bookMapSchema } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { hashCanonical } from "../fingerprint.js";
import { buildCanonicalSourceManifest } from "./source-manifest.js";

function sha256(bytes: string): string {
  return `sha256:${createHash("sha256").update(bytes, "utf8").digest("hex")}`;
}

const RAW_BOOK_MAP = {
  book: "book-a",
  short_title: "Book A",
  focus_summary: "测试用占位摘要。",
  sources: {
    "zeta-source": { chapterHint: "第二章", rangeHint: "p010-p010", quoteHint: "第二个提示" },
    "alpha-source": { chapterHint: "第一章", rangeHint: "p001-p001", quoteHint: "第一个提示" },
  },
  themes: [
    { key: "main-theme", title: "主题", summary: "该主题汇集用于验证来源清单、来源闭包和运行时投影的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。", sourceRefs: ["alpha-source", "zeta-source"], itemRefs: ["item-a", "item-z"] },
  ],
  items: [
    {
      key: "item-a",
      type: "claim",
      title: "节点甲",
      summary: "占位节点摘要。",
      sourceRefs: ["alpha-source"],
      provenance: "author_explicit",
      titleSource: "curated_label",
    },
    {
      key: "item-z",
      type: "claim",
      title: "节点乙",
      summary: "占位节点摘要。",
      sourceRefs: ["zeta-source"],
      provenance: "author_explicit",
      titleSource: "curated_label",
    },
  ],
  relations: [],
  retiredKeys: { items: [], relations: [], sources: [] },
};

const BOOK_MAP = bookMapSchema.parse(RAW_BOOK_MAP);
const RESOLVER_FINGERPRINT = "resolver_deadbeef0000";

describe("buildCanonicalSourceManifest", () => {
  it("sorts sources by label regardless of declaration order", () => {
    const manifest = buildCanonicalSourceManifest("book-a", BOOK_MAP, "raw bytes", RESOLVER_FINGERPRINT);
    expect(manifest.sources.map((s) => s.label)).toEqual(["alpha-source", "zeta-source"]);
  });

  it("passes bookKey and anchorResolverFingerprint through verbatim", () => {
    const manifest = buildCanonicalSourceManifest("book-a", BOOK_MAP, "raw bytes", RESOLVER_FINGERPRINT);
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.bookKey).toBe("book-a");
    expect(manifest.anchorResolverFingerprint).toBe(RESOLVER_FINGERPRINT);
  });

  it("includes exactly label/chapterHint/rangeHint/quoteHint per source, nothing else", () => {
    const manifest = buildCanonicalSourceManifest("book-a", BOOK_MAP, "raw bytes", RESOLVER_FINGERPRINT);
    expect(manifest.sources).toEqual([
      { label: "alpha-source", chapterHint: "第一章", rangeHint: "p001-p001", quoteHint: "第一个提示" },
      { label: "zeta-source", chapterHint: "第二章", rangeHint: "p010-p010", quoteHint: "第二个提示" },
    ]);
    for (const source of manifest.sources) {
      expect(Object.keys(source).sort()).toEqual(["chapterHint", "label", "quoteHint", "rangeHint"]);
    }
  });

  it("computes bookMapFingerprint as the canonical hash of the parsed Book Map", () => {
    const manifest = buildCanonicalSourceManifest("book-a", BOOK_MAP, "raw bytes", RESOLVER_FINGERPRINT);
    expect(manifest.bookMapFingerprint).toBe(hashCanonical(BOOK_MAP));
    expect(manifest.bookMapFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("computes bookMapFileSha256 as the sha256 of the exact raw bytes passed in", () => {
    const rawBytes = "book: book-a\n# 任意原始 YAML 字节\n";
    const manifest = buildCanonicalSourceManifest("book-a", BOOK_MAP, rawBytes, RESOLVER_FINGERPRINT);
    expect(manifest.bookMapFileSha256).toBe(sha256(rawBytes));
  });

  it("keeps bookMapFingerprint and bookMapFileSha256 independent: identical parsed content with different raw bytes changes only the file hash", () => {
    const manifestOne = buildCanonicalSourceManifest(
      "book-a",
      BOOK_MAP,
      "book: book-a\n# 第一种原始字节形式\n",
      RESOLVER_FINGERPRINT,
    );
    const manifestTwo = buildCanonicalSourceManifest(
      "book-a",
      BOOK_MAP,
      "book: book-a\n# 完全不同的注释与换行方式\n\n\n",
      RESOLVER_FINGERPRINT,
    );
    expect(manifestOne.bookMapFingerprint).toBe(manifestTwo.bookMapFingerprint);
    expect(manifestOne.bookMapFileSha256).not.toBe(manifestTwo.bookMapFileSha256);
  });

  it("changes bookMapFingerprint when the parsed Book Map content changes", () => {
    const changedBookMap = bookMapSchema.parse({
      ...RAW_BOOK_MAP,
      focus_summary: "一段完全不同的占位摘要，用来改变解析后的内容。",
    });
    const manifestOne = buildCanonicalSourceManifest("book-a", BOOK_MAP, "raw bytes", RESOLVER_FINGERPRINT);
    const manifestTwo = buildCanonicalSourceManifest("book-a", changedBookMap, "raw bytes", RESOLVER_FINGERPRINT);
    expect(manifestOne.bookMapFingerprint).not.toBe(manifestTwo.bookMapFingerprint);
  });

  it("never includes the full paragraph text, only the budgeted quoteHint excerpt already declared in the Book Map", () => {
    const manifest = buildCanonicalSourceManifest("book-a", BOOK_MAP, "raw bytes", RESOLVER_FINGERPRINT);
    const serialized = JSON.stringify(manifest);
    expect(serialized).toContain("第一个提示");
    expect(serialized).not.toContain("focus_summary");
    expect(serialized).not.toContain("测试用占位摘要");
  });

  it("produces a single-entry sources array for a Book Map declaring exactly one source", () => {
    const singleSourceBookMap = bookMapSchema.parse({
      book: "book-a",
      short_title: "Book A",
      focus_summary: "占位摘要。",
      sources: { "only-source": { chapterHint: "第一章", rangeHint: "p001-p001", quoteHint: "唯一提示" } },
      themes: [{ key: "main-theme", title: "主题", summary: "该主题汇集用于验证来源清单、来源闭包和运行时投影的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。", sourceRefs: ["only-source"], itemRefs: ["item-a"] }],
      items: [
        {
          key: "item-a",
          type: "claim",
          title: "节点甲",
          summary: "占位节点摘要。",
          sourceRefs: ["only-source"],
          provenance: "author_explicit",
          titleSource: "curated_label",
        },
      ],
      relations: [],
      retiredKeys: { items: [], relations: [], sources: [] },
    });
    const manifest = buildCanonicalSourceManifest("book-a", singleSourceBookMap, "raw bytes", RESOLVER_FINGERPRINT);
    expect(manifest.sources).toEqual([
      { label: "only-source", chapterHint: "第一章", rangeHint: "p001-p001", quoteHint: "唯一提示" },
    ]);
  });

  it("is deterministic across repeated calls with identical inputs", () => {
    const manifestOne = buildCanonicalSourceManifest("book-a", BOOK_MAP, "raw bytes", RESOLVER_FINGERPRINT);
    const manifestTwo = buildCanonicalSourceManifest("book-a", BOOK_MAP, "raw bytes", RESOLVER_FINGERPRINT);
    expect(manifestOne).toEqual(manifestTwo);
  });
});
