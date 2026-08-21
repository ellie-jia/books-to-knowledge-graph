import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  anchorsFileSchema,
  anchorsLockSchema,
  bookManifestSchema,
  chaptersFileSchema,
  paragraphRecordSchema,
} from "./index.js";

const GOLDEN = "fixtures/book-package/contract";
const FRACTIONAL_EXPONENT_GOLDEN = "fixtures/book-package/fractional-exponent";

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(join(GOLDEN, name), "utf8"));
}

describe("python book package satisfies the typescript contract", () => {
  it("manifest parses", () => {
    const manifest = bookManifestSchema.parse(readJson("manifest.json"));
    expect(manifest.bookKey).toBe("contract-book");
    expect(manifest.sourceGranularity).toBe("paragraph");
    expect(manifest.traceabilityStatus).toBe("ready");
  });

  it("parses Python's fractional-exponent parser descriptor", () => {
    const manifest = bookManifestSchema.parse(
      JSON.parse(readFileSync(join(FRACTIONAL_EXPONENT_GOLDEN, "manifest.json"), "utf8")),
    );
    const { formatConfig } = manifest.parserDescriptor;
    if (formatConfig.sourceFormat !== "epub") throw new Error("expected an epub formatConfig");
    expect(formatConfig.min_nav_coverage_ratio).toBe(1e-7);
  });

  it("chapters parse and reference real anchors", () => {
    const chapters = chaptersFileSchema.parse(readJson("chapters.json"));
    const anchors = anchorsFileSchema.parse(readJson("anchors.json"));
    const known = new Set(anchors.anchors.map((anchor) => anchor.anchorId));
    for (const chapter of chapters.chapters) {
      expect(chapter.anchorIds.length).toBeGreaterThan(0);
      for (const anchorId of chapter.anchorIds) expect(known.has(anchorId)).toBe(true);
    }
  });

  it("every paragraph line parses and matches an anchor", () => {
    const anchors = anchorsFileSchema.parse(readJson("anchors.json"));
    const known = new Set(anchors.anchors.map((anchor) => anchor.anchorId));
    const lines = readFileSync(join(GOLDEN, "paragraphs.jsonl"), "utf8").trim().split("\n");
    expect(lines.length).toBe(anchors.anchors.length);
    for (const line of lines) {
      const record = paragraphRecordSchema.parse(JSON.parse(line));
      expect(known.has(record.anchorId)).toBe(true);
    }
  });

  it("core files carry no build timestamps", () => {
    for (const name of ["chapters.json", "anchors.json", "paragraphs.jsonl"]) {
      const raw = readFileSync(join(GOLDEN, name), "utf8");
      expect(raw).not.toContain("generatedAt");
      expect(raw.endsWith("\n")).toBe(true);
    }
  });

  it("python canonical json matches the typescript key ordering convention", () => {
    const raw = readFileSync(join(GOLDEN, "chapters.json"), "utf8");
    // 键递归排序：bookKey < chapters；且每个 chapter 内 anchorIds < chapterKey < order < title
    expect(raw.indexOf('"bookKey"')).toBeLessThan(raw.indexOf('"chapters"'));
    expect(raw.indexOf('"anchorIds"')).toBeLessThan(raw.indexOf('"chapterKey"'));
    expect(raw.indexOf('"chapterKey"')).toBeLessThan(raw.indexOf('"order"'));
    // 无多余空白
    expect(raw).not.toContain(": ");
    expect(raw).not.toContain(", ");
  });

  it("the python-written lock satisfies the typescript lock contract", () => {
    const lock = anchorsLockSchema.parse(readJson("anchors.lock.json"));
    const entry = lock["contract-span"]!;
    expect(entry.migration.status).toBe("unchanged");
    // 两个锚点、两条 outcome：跨字段不变量在真实产物上也成立
    expect(entry.migration.anchorOutcomes.map((o) => o.anchorId)).toEqual(
      entry.confirmed.anchors.map((a) => a.anchorId),
    );
    // Python 写出的 hash 必须是真 hash，不是占位串
    for (const anchor of entry.confirmed.anchors) {
      expect(anchor.textHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    }
  });
});
