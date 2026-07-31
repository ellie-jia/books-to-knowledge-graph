import { describe, expect, it } from "vitest";
import {
  bookManifestSchema,
  chaptersFileSchema,
  paragraphRecordSchema,
  anchorsFileSchema,
  parserConfigHash,
  parserDescriptorFingerprint,
} from "./book-package.js";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;
const SHA_C = `sha256:${"c".repeat(64)}`;
const normalizationConfig = {
  unicode_normalization: "NFC",
  extraction_backend: "stdlib-zipfile-elementtree-htmlparser",
  min_paragraph_characters: 2,
  min_paragraph_count: 50,
  min_body_character_count: 20000,
  min_nav_coverage_ratio: 0.6,
  min_chapter_paragraphs: 1,
  max_archive_entries: 5000,
  max_entry_uncompressed_bytes: 50 * 1024 * 1024,
  max_total_uncompressed_bytes: 300 * 1024 * 1024,
  max_compression_ratio: 200,
};
const descriptorPayload = {
  parserCodeVersion: "1.0.0",
  anchorSchemaVersion: 1,
  bookPackageSchemaVersion: 2 as const,
  parserConfigHash: parserConfigHash(normalizationConfig),
  extractionBackend: "stdlib-zipfile-elementtree-htmlparser",
  normalizationConfig,
  pythonVersion: "3.12.0",
  unicodeVersion: "15.0.0",
};
const descriptor = { ...descriptorPayload, parserFingerprint: parserDescriptorFingerprint(descriptorPayload) };

const manifest = {
  bookKey: "fixture-alpha",
  title: "Fixture Alpha",
  author: "Fixture Author A",
  language: "zh-CN",
  sourceFile: "fixtures/ui/minimal/books/fixture-alpha.txt",
  sourceSha256: SHA_A,
  parserFingerprint: descriptor.parserFingerprint,
  parserDescriptor: descriptor,
  bookPackageSchemaVersion: 2,
  sourceGranularity: "paragraph",
  traceabilityStatus: "ready",
  contentType: "text",
};

describe("bookManifestSchema", () => {
  it("accepts a ready paragraph-level manifest", () => {
    expect(bookManifestSchema.parse(manifest)).toBeTruthy();
  });

  it("rejects an unknown granularity", () => {
    expect(
      bookManifestSchema.safeParse({ ...manifest, sourceGranularity: "sentence" }).success,
    ).toBe(false);
  });

  it("keeps degraded and unsupported representable", () => {
    expect(
      bookManifestSchema.safeParse({ ...manifest, traceabilityStatus: "unsupported" }).success,
    ).toBe(true);
  });

  it("requires a complete descriptor that agrees with parserFingerprint", () => {
    expect(bookManifestSchema.safeParse({ ...manifest, parserDescriptor: undefined }).success).toBe(false);
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserDescriptor: { ...descriptor, parserFingerprint: "parser_other" },
      }).success,
    ).toBe(false);
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserDescriptor: { ...descriptor, extra: true },
      }).success,
    ).toBe(false);
  });

  it("rejects forged descriptor hashes after configuration changes", () => {
    const changedConfig = {
      ...normalizationConfig,
      min_paragraph_count: normalizationConfig.min_paragraph_count + 1,
    };
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserDescriptor: { ...descriptor, normalizationConfig: changedConfig },
      }).success,
    ).toBe(false);
    const changedPayload = {
      ...descriptorPayload,
      normalizationConfig: changedConfig,
      parserConfigHash: parserConfigHash(changedConfig),
    };
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserDescriptor: { ...changedPayload, parserFingerprint: descriptor.parserFingerprint },
      }).success,
    ).toBe(false);
  });

  it("uses Python-compatible exponent spelling for fractional parser config values", () => {
    const exponentConfig = { ...normalizationConfig, min_nav_coverage_ratio: 1e-7 };
    const exponentPayload = {
      ...descriptorPayload,
      normalizationConfig: exponentConfig,
      parserConfigHash: parserConfigHash(exponentConfig),
    };
    const exponentDescriptor = {
      ...exponentPayload,
      parserFingerprint: parserDescriptorFingerprint(exponentPayload),
    };
    expect(exponentDescriptor.parserConfigHash).toBe("cfg_aa8657a23c59");
    expect(exponentDescriptor.parserFingerprint).toBe("parser_70df8a207d80");
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserFingerprint: exponentDescriptor.parserFingerprint,
        parserDescriptor: exponentDescriptor,
      }).success,
    ).toBe(true);
  });
});

describe("chaptersFileSchema", () => {
  it("accepts chapters with ordered anchor lists", () => {
    const chapters = {
      bookKey: "fixture-alpha",
      chapters: [
        {
          chapterKey: "ch01",
          title: "Fixture Alpha 第一章",
          order: 1,
          anchorIds: ["pa_alpha01", "pa_alpha02"],
        },
      ],
    };
    expect(chaptersFileSchema.parse(chapters)).toBeTruthy();
  });

  it("rejects a chapter with no paragraphs", () => {
    const bad = {
      bookKey: "fixture-alpha",
      chapters: [{ chapterKey: "ch01", title: "空章", order: 1, anchorIds: [] }],
    };
    expect(chaptersFileSchema.safeParse(bad).success).toBe(false);
  });
});

describe("paragraphRecordSchema", () => {
  it("accepts a paragraph record", () => {
    expect(
      paragraphRecordSchema.parse({
        anchorId: "pa_alpha01",
        chapterKey: "ch01",
        order: 1,
        text: "第一段正文。",
      }),
    ).toBeTruthy();
  });
});

describe("anchorsFileSchema", () => {
  it("accepts anchors with context hashes and null boundaries", () => {
    const anchors = {
      bookKey: "fixture-alpha",
      anchors: [
        {
          anchorId: "pa_alpha01",
          spineHref: "fixture/ch01.xhtml",
          fragment: null,
          textHash: SHA_A,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: SHA_B,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
      ],
    };
    expect(anchorsFileSchema.parse(anchors)).toBeTruthy();
  });

  it("rejects duplicate anchorIds", () => {
    const dup = {
      bookKey: "fixture-alpha",
      anchors: [
        {
          anchorId: "pa_alpha01",
          spineHref: "fixture/ch01.xhtml",
          fragment: null,
          textHash: SHA_A,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
        {
          anchorId: "pa_alpha01",
          spineHref: "fixture/ch01.xhtml",
          fragment: null,
          textHash: SHA_C,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 2,
        },
      ],
    };
    expect(anchorsFileSchema.safeParse(dup).success).toBe(false);
  });
});
