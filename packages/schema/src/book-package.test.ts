import { describe, expect, it } from "vitest";
import {
  bookManifestSchema,
  chaptersFileSchema,
  paragraphRecordSchema,
  anchorsFileSchema,
  formatConfigSchema,
  parserConfigHash,
  parserDescriptorFingerprint,
} from "./book-package.js";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;
const SHA_C = `sha256:${"c".repeat(64)}`;
const formatConfig = {
  sourceFormat: "epub" as const,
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
  text_unit_contract: "unicode-scalar-v1" as const,
  max_paragraph_unicode_scalars: 12000 as const,
  max_paragraph_utf8_bytes: 36000 as const,
};
const descriptorPayload = {
  parserCodeVersion: "1.0.0",
  anchorSchemaVersion: 1,
  bookPackageSchemaVersion: 4 as const,
  sourceFormat: "epub" as const,
  parserProfile: "epub-v1",
  parserConfigHash: parserConfigHash(formatConfig),
  extractionBackend: "stdlib-zipfile-elementtree-htmlparser",
  formatConfig,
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
  sourceFormat: "epub" as const,
  parserProfile: "epub-v1",
  parserFingerprint: descriptor.parserFingerprint,
  parserDescriptor: descriptor,
  bookPackageSchemaVersion: 4,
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
      ...formatConfig,
      min_paragraph_count: formatConfig.min_paragraph_count + 1,
    };
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserDescriptor: { ...descriptor, formatConfig: changedConfig },
      }).success,
    ).toBe(false);
    const changedPayload = {
      ...descriptorPayload,
      formatConfig: changedConfig,
      parserConfigHash: parserConfigHash(changedConfig),
    };
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserDescriptor: { ...changedPayload, parserFingerprint: descriptor.parserFingerprint },
      }).success,
    ).toBe(false);
  });

  it("rejects a Book Package v3 manifest — bookPackageSchemaVersion is a literal 4", () => {
    expect(bookManifestSchema.safeParse({ ...manifest, bookPackageSchemaVersion: 3 }).success).toBe(false);
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserDescriptor: { ...descriptor, bookPackageSchemaVersion: 3 },
      }).success,
    ).toBe(false);
  });

  it("rejects a formatConfig whose sourceFormat disagrees with the descriptor's", () => {
    const otherFormatPayload = { ...descriptorPayload, sourceFormat: "html" as const };
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserDescriptor: {
          ...otherFormatPayload,
          parserFingerprint: parserDescriptorFingerprint(otherFormatPayload),
        },
      }).success,
    ).toBe(false);
  });

  it("rejects manifest.sourceFormat disagreeing with parserDescriptor.sourceFormat", () => {
    expect(bookManifestSchema.safeParse({ ...manifest, sourceFormat: "html" }).success).toBe(false);
  });

  it("rejects manifest.parserProfile disagreeing with parserDescriptor.parserProfile", () => {
    expect(bookManifestSchema.safeParse({ ...manifest, parserProfile: "html-v1" }).success).toBe(false);
  });

  it("uses Python-compatible exponent spelling for fractional parser config values", () => {
    const exponentConfig = { ...formatConfig, min_nav_coverage_ratio: 1e-7 };
    const exponentPayload = {
      ...descriptorPayload,
      formatConfig: exponentConfig,
      parserConfigHash: parserConfigHash(exponentConfig),
    };
    const exponentDescriptor = {
      ...exponentPayload,
      parserFingerprint: parserDescriptorFingerprint(exponentPayload),
    };
    expect(exponentDescriptor.parserConfigHash).toBe("cfg_d04ae646f772");
    expect(
      bookManifestSchema.safeParse({
        ...manifest,
        parserFingerprint: exponentDescriptor.parserFingerprint,
        parserDescriptor: exponentDescriptor,
      }).success,
    ).toBe(true);
  });
});

describe("bookManifestSchema — every first-batch ready sourceFormat's own formatConfig shape (Task 8)", () => {
  function manifestFor(sourceFormat: "text" | "html" | "docx", parserProfile: string) {
    const sharedFormatConfig = { ...formatConfig, sourceFormat };
    const payload = { ...descriptorPayload, sourceFormat, parserProfile, formatConfig: sharedFormatConfig, parserConfigHash: parserConfigHash(sharedFormatConfig) };
    const parserDescriptor = { ...payload, parserFingerprint: parserDescriptorFingerprint(payload) };
    return { ...manifest, sourceFormat, parserProfile, parserFingerprint: parserDescriptor.parserFingerprint, parserDescriptor };
  }

  it("accepts text/html/docx — they currently share EPUB's exact formatConfig shape, only sourceFormat differs", () => {
    expect(bookManifestSchema.safeParse(manifestFor("text", "text-v1")).success).toBe(true);
    expect(bookManifestSchema.safeParse(manifestFor("html", "html-v1")).success).toBe(true);
    expect(bookManifestSchema.safeParse(manifestFor("docx", "docx-v1")).success).toBe(true);
  });

  it("accepts a real PDF formatConfig — no nav/archive fields, its own resource-budget fields instead", () => {
    const pdfFormatConfig = {
      sourceFormat: "pdf" as const,
      unicode_normalization: "NFC",
      extraction_backend: "pypdf-v1",
      min_paragraph_characters: 2,
      min_paragraph_count: 50,
      min_body_character_count: 20000,
      min_chapter_paragraphs: 1,
      text_unit_contract: "unicode-scalar-v1" as const,
      max_paragraph_unicode_scalars: 12000 as const,
      max_paragraph_utf8_bytes: 36000 as const,
      max_source_bytes: 200 * 1024 * 1024,
      max_pdf_indirect_objects: 500_000,
      max_pdf_pages: 5_000,
      max_extracted_characters_per_page: 200_000,
      max_extracted_characters_total: 50_000_000,
      parser_timeout_seconds: 120,
      max_pdf_blank_page_ratio: 0.5,
    };
    const payload = {
      ...descriptorPayload,
      sourceFormat: "pdf" as const,
      parserProfile: "pdf-text-v1",
      extractionBackend: "pypdf-v1",
      formatConfig: pdfFormatConfig,
      parserConfigHash: parserConfigHash(pdfFormatConfig),
    };
    const parserDescriptor = { ...payload, parserFingerprint: parserDescriptorFingerprint(payload) };
    const pdfManifest = {
      ...manifest,
      sourceFormat: "pdf" as const,
      parserProfile: "pdf-text-v1",
      parserFingerprint: parserDescriptor.parserFingerprint,
      parserDescriptor,
    };
    expect(bookManifestSchema.safeParse(pdfManifest).success).toBe(true);
  });

  it("rejects a PDF formatConfig carrying an EPUB-only field like min_nav_coverage_ratio — PDF has no nav concept", () => {
    const pdfFormatConfigWithNavField = {
      sourceFormat: "pdf" as const,
      unicode_normalization: "NFC",
      extraction_backend: "pypdf-v1",
      min_paragraph_characters: 2,
      min_paragraph_count: 50,
      min_body_character_count: 20000,
      min_nav_coverage_ratio: 0.6,
      min_chapter_paragraphs: 1,
      text_unit_contract: "unicode-scalar-v1" as const,
      max_paragraph_unicode_scalars: 12000 as const,
      max_paragraph_utf8_bytes: 36000 as const,
      max_source_bytes: 200 * 1024 * 1024,
      max_pdf_indirect_objects: 500_000,
      max_pdf_pages: 5_000,
      max_extracted_characters_per_page: 200_000,
      max_extracted_characters_total: 50_000_000,
      parser_timeout_seconds: 120,
      max_pdf_blank_page_ratio: 0.5,
    };
    expect(formatConfigSchema.safeParse(pdfFormatConfigWithNavField).success).toBe(false);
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
  function paragraph(text: string) {
    return { anchorId: "pa_alpha01", chapterKey: "ch01", order: 1, text };
  }

  it("accepts a paragraph record", () => {
    expect(paragraphRecordSchema.parse(paragraph("第一段正文。"))).toBeTruthy();
  });

  it("accepts a paragraph at exactly 12,000 Unicode scalars (ASCII, well under the byte cap)", () => {
    expect(paragraphRecordSchema.safeParse(paragraph("x".repeat(12_000))).success).toBe(true);
  });

  it("rejects a paragraph at 12,001 Unicode scalars", () => {
    expect(paragraphRecordSchema.safeParse(paragraph("x".repeat(12_001))).success).toBe(false);
  });

  it("accepts a paragraph at exactly 9,000 supplementary-plane scalars — exactly 36,000 UTF-8 bytes", () => {
    const text = "\u{1F600}".repeat(9_000);
    expect(Array.from(text).length).toBe(9_000);
    expect(Buffer.byteLength(text, "utf8")).toBe(36_000);
    expect(paragraphRecordSchema.safeParse(paragraph(text)).success).toBe(true);
  });

  it("rejects a paragraph at 36,001 UTF-8 bytes even while staying below 12,000 scalars", () => {
    const text = `${"\u{1F600}".repeat(9_000)}x`;
    expect(Array.from(text).length).toBe(9_001);
    expect(Buffer.byteLength(text, "utf8")).toBe(36_001);
    expect(paragraphRecordSchema.safeParse(paragraph(text)).success).toBe(false);
  });

  it("rejects a handcrafted lone UTF-16 surrogate instead of miscounting it", () => {
    expect(paragraphRecordSchema.safeParse(paragraph("\uD800")).success).toBe(false);
  });
});

describe("anchorsFileSchema", () => {
  it("accepts anchors with context hashes and null boundaries", () => {
    const anchors = {
      bookKey: "fixture-alpha",
      anchors: [
        {
          anchorId: "pa_alpha01",
          documentRef: "fixture/ch01.xhtml",
          sourcePosition: { kind: "epub", href: "fixture/ch01.xhtml", fragment: null },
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

  it("rejects a sourcePosition whose kind doesn't match its own shape", () => {
    const bad = {
      bookKey: "fixture-alpha",
      anchors: [
        {
          anchorId: "pa_alpha01",
          documentRef: "page/000001",
          sourcePosition: { kind: "pdf", href: "fixture/ch01.xhtml", fragment: null },
          textHash: SHA_A,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
      ],
    };
    expect(anchorsFileSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate anchorIds", () => {
    const dup = {
      bookKey: "fixture-alpha",
      anchors: [
        {
          anchorId: "pa_alpha01",
          documentRef: "fixture/ch01.xhtml",
          sourcePosition: { kind: "epub", href: "fixture/ch01.xhtml", fragment: null },
          textHash: SHA_A,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
        {
          anchorId: "pa_alpha01",
          documentRef: "fixture/ch01.xhtml",
          sourcePosition: { kind: "epub", href: "fixture/ch01.xhtml", fragment: null },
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
