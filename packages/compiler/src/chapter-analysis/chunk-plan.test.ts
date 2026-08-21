import { describe, expect, it } from "vitest";
import type { AnchorRecord, ChaptersFile, ParagraphRecord } from "@bkg/schema";
import { buildChapterChunkPlan, type ChunkPlanBook } from "./chunk-plan.js";
import { ChapterInputOversizeError } from "./types.js";

const HEX_DIGITS = "0123456789abcdef";
function sha(seed: string): string {
  const digit = HEX_DIGITS[seed.charCodeAt(0) % HEX_DIGITS.length]!;
  return `sha256:${digit.repeat(64)}`;
}

type ParagraphSpec = { readonly anchorId: string; readonly text: string };
type ChapterSpec = { readonly chapterKey: string; readonly order: number; readonly paragraphs: readonly ParagraphSpec[] };

function makeBook(bookKey: string, chapterSpecs: readonly ChapterSpec[]): ChunkPlanBook {
  const chapters: ChaptersFile["chapters"] = chapterSpecs.map((chapter) => ({
    chapterKey: chapter.chapterKey,
    title: chapter.chapterKey,
    order: chapter.order,
    anchorIds: chapter.paragraphs.map((p) => p.anchorId),
  }));
  const paragraphs: ParagraphRecord[] = chapterSpecs.flatMap((chapter) =>
    chapter.paragraphs.map((paragraph, index) => ({
      anchorId: paragraph.anchorId,
      chapterKey: chapter.chapterKey,
      order: index + 1,
      text: paragraph.text,
    })),
  );
  const anchors: AnchorRecord[] = chapterSpecs.flatMap((chapter) =>
    chapter.paragraphs.map((paragraph, index) => ({
      anchorId: paragraph.anchorId,
      documentRef: `text/${chapter.chapterKey}.xhtml`,
      sourcePosition: { kind: "epub", href: `text/${chapter.chapterKey}.xhtml`, fragment: null },
      textHash: sha(paragraph.text),
      occurrenceIndexAmongSameHash: 0,
      previousHash: null,
      nextHash: null,
      chapterKey: chapter.chapterKey,
      paragraphOrder: index + 1,
    })),
  );
  return {
    manifest: { bookKey },
    chapters: { bookKey, chapters },
    paragraphs,
    anchors: { anchors },
  };
}

function paragraphsOf(n: number, textAt: (index: number) => string = () => "占位段落。"): ParagraphSpec[] {
  return Array.from({ length: n }, (_, index) => ({ anchorId: `pa_${String(index + 1).padStart(6, "0")}`, text: textAt(index) }));
}

describe("buildChapterChunkPlan", () => {
  it("plans a short chapter into a single chunk", () => {
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs: paragraphsOf(3) }]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]).toMatchObject({ chapterKey: "ch01", ordinal: 1, chunkKey: "ch01--001", paragraphCount: 3 });
    expect(plan.textUnitContract).toBe("unicode-scalar-v1");
  });

  it("accepts an exactly 12,000-scalar ASCII paragraph as its own well-formed chunk", () => {
    const book = makeBook("advantage", [
      { chapterKey: "ch01", order: 1, paragraphs: [{ anchorId: "pa_000001", text: "x".repeat(12_000) }] },
    ]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]!.unicodeScalarCount).toBe(12_000);
    expect(plan.chunks[0]!.utf8ByteCount).toBe(12_000);
  });

  it("accepts an exactly 9,000-scalar / 36,000-byte supplementary-plane paragraph", () => {
    const text = "\u{1F600}".repeat(9_000);
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs: [{ anchorId: "pa_000001", text }] }]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]!.unicodeScalarCount).toBe(9_000);
    expect(plan.chunks[0]!.utf8ByteCount).toBe(36_000);
  });

  it("keeps exactly 96 small paragraphs in one chunk", () => {
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs: paragraphsOf(96) }]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]!.paragraphCount).toBe(96);
  });

  it("starts a new chunk exactly at the 97th paragraph", () => {
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs: paragraphsOf(97) }]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks).toHaveLength(2);
    expect(plan.chunks[0]!.paragraphCount).toBe(96);
    expect(plan.chunks[0]!.chunkKey).toBe("ch01--001");
    expect(plan.chunks[1]!.paragraphCount).toBe(1);
    expect(plan.chunks[1]!.chunkKey).toBe("ch01--002");
  });

  it("splits into multiple chunks once the target scalar budget is exceeded", () => {
    // 20 paragraphs of 1,000 ASCII scalars each: five fit under the 12,000 target,
    // the sixth pushes over, so this must fall into at least two chunks.
    const paragraphs = paragraphsOf(20, () => "x".repeat(1_000));
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs }]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks.length).toBeGreaterThan(1);
    for (const chunk of plan.chunks) {
      expect(chunk.unicodeScalarCount).toBeLessThanOrEqual(plan.targetUnicodeScalars);
    }
    // ordinals are sequential per chapter starting at 1
    expect(plan.chunks.map((chunk) => chunk.ordinal)).toEqual(plan.chunks.map((_, index) => index + 1));
  });

  it("handles Chinese text with the same scalar-based accounting as ASCII", () => {
    const text = "这是一段用于测试的中文文字。".repeat(50);
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs: [{ anchorId: "pa_000001", text }] }]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]!.unicodeScalarCount).toBe(Array.from(text).length);
  });

  it("keeps an emoji ZWJ family sequence intact inside one chunk", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}";
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs: [{ anchorId: "pa_000001", text: family }] }]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]!.unicodeScalarCount).toBe(7);
    expect(plan.chunks[0]!.paragraphAnchorIds).toEqual(["pa_000001"]);
  });

  it("produces byte-identical plans (deterministic ordering) across repeated builds", () => {
    const paragraphs = paragraphsOf(150, (index) => `第${index}段正文内容。`.repeat(20));
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs }]);
    const first = buildChapterChunkPlan(book);
    const second = buildChapterChunkPlan(book);
    expect(second).toEqual(first);
    expect(second.chunkPlanHash).toBe(first.chunkPlanHash);
  });

  it("keeps two chapters with repeated (duplicate) paragraph text hashes distinct", () => {
    const sharedText = "两章共用的样板文字，例如免责声明。";
    const book = makeBook("advantage", [
      { chapterKey: "ch01", order: 1, paragraphs: [{ anchorId: "pa_000001", text: sharedText }] },
      { chapterKey: "ch02", order: 2, paragraphs: [{ anchorId: "pa_000002", text: sharedText }] },
    ]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks).toHaveLength(2);
    expect(plan.chunks[0]!.chapterKey).toBe("ch01");
    expect(plan.chunks[1]!.chapterKey).toBe("ch02");
    expect(plan.chunks[0]!.paragraphAnchorIds).toEqual(["pa_000001"]);
    expect(plan.chunks[1]!.paragraphAnchorIds).toEqual(["pa_000002"]);
  });

  it("sets previousAnchorId/nextAnchorId to adjacent chunk boundaries and null at chapter edges", () => {
    const paragraphs = paragraphsOf(97);
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs }]);
    const plan = buildChapterChunkPlan(book);
    expect(plan.chunks[0]!.previousAnchorId).toBeNull();
    expect(plan.chunks[0]!.nextAnchorId).toBe("pa_000097");
    expect(plan.chunks[1]!.previousAnchorId).toBe("pa_000096");
    expect(plan.chunks[1]!.nextAnchorId).toBeNull();
  });

  it("every accepted input anchor appears in exactly one chunk, and the plan carries no paragraph text", () => {
    const distinctiveText = "本段文字含有独特标记ZZZMARKERZZZ用于泄漏检测。";
    const paragraphs = paragraphsOf(150, (index) => (index === 42 ? distinctiveText : `第${index}段。`.repeat(30)));
    const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs }]);
    const plan = buildChapterChunkPlan(book);

    const allAnchorIds = plan.chunks.flatMap((chunk) => chunk.paragraphAnchorIds);
    expect(new Set(allAnchorIds).size).toBe(allAnchorIds.length);
    expect(allAnchorIds.sort()).toEqual(paragraphs.map((p) => p.anchorId).sort());

    expect(JSON.stringify(plan)).not.toContain("ZZZMARKERZZZ");
    expect(JSON.stringify(plan)).not.toContain(distinctiveText);
  });

  describe("defense-in-depth: handcrafted candidates that bypass Zod entirely", () => {
    it("rejects a 12,001-scalar ASCII paragraph with the typed oversize error", () => {
      const book = makeBook("advantage", [
        { chapterKey: "ch01", order: 1, paragraphs: [{ anchorId: "pa_000001", text: "x".repeat(12_001) }] },
      ]);
      let caught: unknown;
      try {
        buildChapterChunkPlan(book);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ChapterInputOversizeError);
      const error = caught as ChapterInputOversizeError;
      expect(error.code).toBe("chapter_input_oversize");
      expect(error.bookKey).toBe("advantage");
      expect(error.chapterKey).toBe("ch01");
      expect(error.anchorId).toBe("pa_000001");
      expect(error.measured).toBe(12_001);
      expect(error.limit).toBe(12_000);
      expect(error.unit).toBe("unicode_scalars");
    });

    it("rejects a handcrafted lone UTF-16 surrogate instead of silently miscounting it", () => {
      const book = makeBook("advantage", [
        { chapterKey: "ch01", order: 1, paragraphs: [{ anchorId: "pa_000001", text: "\uD800" }] },
      ]);
      expect(() => buildChapterChunkPlan(book)).toThrow();
    });

    it("rejects a paragraph at 36,001 UTF-8 bytes even while staying below the 12,000 scalar cap", () => {
      const text = `${"\u{1F600}".repeat(9_000)}x`; // 9,001 scalars, 36,001 bytes
      const book = makeBook("advantage", [{ chapterKey: "ch01", order: 1, paragraphs: [{ anchorId: "pa_000001", text }] }]);
      let caught: unknown;
      try {
        buildChapterChunkPlan(book);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ChapterInputOversizeError);
      const error = caught as ChapterInputOversizeError;
      expect(error.measured).toBe(36_001);
      expect(error.limit).toBe(36_000);
      expect(error.unit).toBe("utf8_bytes");
    });

    it("never emits a partial plan when a later chapter is oversize — the whole call throws", () => {
      const book = makeBook("advantage", [
        { chapterKey: "ch01", order: 1, paragraphs: paragraphsOf(3) },
        { chapterKey: "ch02", order: 2, paragraphs: [{ anchorId: "pa_bad001", text: "x".repeat(12_001) }] },
      ]);
      expect(() => buildChapterChunkPlan(book)).toThrow(ChapterInputOversizeError);
    });
  });
});
