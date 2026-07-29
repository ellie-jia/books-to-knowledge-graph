import { describe, expect, it } from "vitest";
import {
  bookManifestSchema,
  chaptersFileSchema,
  paragraphRecordSchema,
  anchorsFileSchema,
} from "./book-package.js";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;
const SHA_C = `sha256:${"c".repeat(64)}`;

const manifest = {
  bookKey: "fixture-alpha",
  title: "Fixture Alpha",
  author: "Fixture Author A",
  language: "zh-CN",
  sourceFile: "fixtures/ui/minimal/books/fixture-alpha.txt",
  sourceSha256: SHA_A,
  parserFingerprint: "parser_fixture0",
  bookPackageSchemaVersion: 1,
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
