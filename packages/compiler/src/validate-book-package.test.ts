import { describe, expect, it } from "vitest";
import type { LoadedBook } from "./load-fixture.js";
import { validateBookPackageConsistency } from "./validate-book-package.js";

function makeBook(overrides: Partial<LoadedBook> = {}): LoadedBook {
  return {
    manifest: {
      bookKey: "fixture-alpha",
      title: "Fixture Alpha",
      author: "Fixture Author A",
      language: "zh-CN",
      sourceFile: "fixtures/ui/minimal/books/fixture-alpha.txt",
      sourceSha256: "sha256:aaaa1111",
      parserFingerprint: "parser_fixture0",
      bookPackageSchemaVersion: 1,
      sourceGranularity: "paragraph",
      traceabilityStatus: "ready",
      contentType: "text",
    },
    chapters: {
      bookKey: "fixture-alpha",
      chapters: [
        { chapterKey: "ch01", title: "第一章", order: 1, anchorIds: ["pa_alpha01", "pa_alpha02"] },
      ],
    },
    anchors: {
      bookKey: "fixture-alpha",
      anchors: [
        {
          anchorId: "pa_alpha01",
          spineHref: "fixture/ch01.xhtml",
          fragment: null,
          textHash: "sha256:a1a1",
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: "sha256:a2a2",
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
        {
          anchorId: "pa_alpha02",
          spineHref: "fixture/ch01.xhtml",
          fragment: null,
          textHash: "sha256:a2a2",
          occurrenceIndexAmongSameHash: 0,
          previousHash: "sha256:a1a1",
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 2,
        },
      ],
    },
    paragraphs: [
      { anchorId: "pa_alpha01", chapterKey: "ch01", order: 1, text: "第一段。" },
      { anchorId: "pa_alpha02", chapterKey: "ch01", order: 2, text: "第二段。" },
    ],
    bookMap: {
      book: "fixture-alpha",
      focus_summary: "占位。",
      sources: {},
      themes: [],
      items: [
        {
          key: "some-item",
          type: "method",
          title: "标题",
          summary: "摘要。",
          sourceRefs: [],
          provenance: "author_explicit",
          titleSource: "curated_label",
        },
      ],
      relations: [],
      retiredKeys: { items: [], relations: [], sources: [] },
    },
    anchorsLock: {},
    ...overrides,
  };
}

describe("validateBookPackageConsistency", () => {
  it("accepts a fully consistent book package", () => {
    expect(() => validateBookPackageConsistency(makeBook())).not.toThrow();
  });

  it("rejects a chapters.json bookKey that disagrees with manifest.json", () => {
    const book = makeBook({ chapters: { ...makeBook().chapters, bookKey: "fixture-beta" } });
    expect(() => validateBookPackageConsistency(book)).toThrow(/chapters\.json.*bookKey/);
  });

  it("rejects an anchors.json bookKey that disagrees with manifest.json", () => {
    const book = makeBook({ anchors: { ...makeBook().anchors, bookKey: "fixture-beta" } });
    expect(() => validateBookPackageConsistency(book)).toThrow(/anchors\.json.*bookKey/);
  });

  it("rejects a book-map.yaml book field that disagrees with manifest.json", () => {
    const book = makeBook({ bookMap: { ...makeBook().bookMap, book: "fixture-beta" } });
    expect(() => validateBookPackageConsistency(book)).toThrow(/book-map\.yaml/);
  });

  it("rejects a chapter anchorId that chapters.json lists but anchors.json never defines", () => {
    const base = makeBook();
    const book = makeBook({
      chapters: {
        ...base.chapters,
        chapters: [{ ...base.chapters.chapters[0]!, anchorIds: ["pa_alpha01", "pa_alpha99"] }],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/pa_alpha99.*anchors\.json/);
  });

  it("rejects an anchor whose chapterKey disagrees between chapters.json and anchors.json", () => {
    const base = makeBook();
    const book = makeBook({
      anchors: {
        ...base.anchors,
        anchors: [
          { ...base.anchors.anchors[0]!, chapterKey: "ch02" },
          base.anchors.anchors[1]!,
        ],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/pa_alpha01/);
  });

  it("rejects a chapter anchorId with no matching paragraph in paragraphs.jsonl", () => {
    const base = makeBook();
    const book = makeBook({
      paragraphs: base.paragraphs.filter((p) => p.anchorId !== "pa_alpha02"),
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/pa_alpha02.*paragraphs\.jsonl/);
  });

  it("rejects a paragraph whose order disagrees with the anchor's paragraphOrder", () => {
    const base = makeBook();
    const book = makeBook({
      paragraphs: [
        { ...base.paragraphs[0]!, order: 5 },
        base.paragraphs[1]!,
      ],
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/段落序号不一致/);
  });

  it("rejects an orphan paragraph that no chapter references", () => {
    const base = makeBook();
    const book = makeBook({
      chapters: {
        ...base.chapters,
        chapters: [{ ...base.chapters.chapters[0]!, anchorIds: ["pa_alpha01"] }],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/pa_alpha02.*没有被任何章节引用/);
  });

  it("rejects an orphan anchor in anchors.json that no chapter references", () => {
    const base = makeBook();
    const book = makeBook({
      // pa_alpha03 存在于 anchors.json，但既不在任何章节的 anchorIds 里，
      // 也没有对应的 paragraphs.jsonl 记录——专门只触发孤儿 anchor 检查。
      anchors: {
        ...base.anchors,
        anchors: [
          ...base.anchors.anchors,
          {
            anchorId: "pa_alpha03",
            spineHref: "fixture/ch01.xhtml",
            fragment: null,
            textHash: "sha256:a3a3",
            occurrenceIndexAmongSameHash: 0,
            previousHash: "sha256:a2a2",
            nextHash: null,
            chapterKey: "ch01",
            paragraphOrder: 3,
          },
        ],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/pa_alpha03.*没有被任何章节引用/);
  });

  it("rejects a duplicate anchorId within the same chapter's own anchorIds list", () => {
    const base = makeBook();
    const book = makeBook({
      chapters: {
        ...base.chapters,
        chapters: [
          { ...base.chapters.chapters[0]!, anchorIds: ["pa_alpha01", "pa_alpha01", "pa_alpha02"] },
        ],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/anchorIds.*重复.*pa_alpha01/);
  });

  it("rejects a duplicate anchorId across paragraphs.jsonl records", () => {
    const base = makeBook();
    const book = makeBook({
      paragraphs: [
        base.paragraphs[0]!,
        { ...base.paragraphs[0]!, text: "重复的 anchorId，不同正文" },
      ],
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/重复.*pa_alpha01/);
  });

  it("rejects a duplicate chapterKey across chapters.json entries", () => {
    const base = makeBook();
    const book = makeBook({
      chapters: {
        ...base.chapters,
        chapters: [
          { chapterKey: "ch01", title: "第一章", order: 1, anchorIds: ["pa_alpha01"] },
          { chapterKey: "ch01", title: "重复章节", order: 2, anchorIds: ["pa_alpha02"] },
        ],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/chapterKey 重复/);
  });

  it("rejects a duplicate chapter order across chapters.json entries", () => {
    const base = makeBook();
    const book = makeBook({
      chapters: {
        ...base.chapters,
        chapters: [
          { chapterKey: "ch01", title: "第一章", order: 1, anchorIds: ["pa_alpha01"] },
          { chapterKey: "ch02", title: "第二章", order: 1, anchorIds: ["pa_alpha02"] },
        ],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/章节序号（order）重复/);
  });

  it("rejects a duplicate paragraphOrder within the same chapter in anchors.json", () => {
    const base = makeBook();
    const book = makeBook({
      anchors: {
        ...base.anchors,
        anchors: [base.anchors.anchors[0]!, { ...base.anchors.anchors[1]!, paragraphOrder: 1 }],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/段落序号（paragraphOrder）重复/);
  });
});
