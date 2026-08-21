import { describe, expect, it } from "vitest";
import type { LoadedBook } from "./load-fixture.js";
import {
  validateBookPackageConsistency,
  verifyAnchorIdentityReproducible,
} from "./validate-book-package.js";

const parserDescriptor = {
  parserCodeVersion: "test-1", anchorSchemaVersion: 1, bookPackageSchemaVersion: 4 as const,
  sourceFormat: "epub" as const, parserProfile: "epub-v1",
  parserConfigHash: "cfg_123456789abc", extractionBackend: "test-parser",
  formatConfig: { sourceFormat: "epub" as const, unicode_normalization: "NFC", extraction_backend: "test-parser", min_paragraph_characters: 2, min_paragraph_count: 1, min_body_character_count: 2, min_nav_coverage_ratio: 0.6, min_chapter_paragraphs: 1, max_archive_entries: 1, max_entry_uncompressed_bytes: 1, max_total_uncompressed_bytes: 1, max_compression_ratio: 1, text_unit_contract: "unicode-scalar-v1" as const, max_paragraph_unicode_scalars: 12000 as const, max_paragraph_utf8_bytes: 36000 as const },
  pythonVersion: "3.12.0", unicodeVersion: "15.0.0", parserFingerprint: "parser_fixture0",
};

function epubPosition(href: string, fragment: string | null = null) {
  return { kind: "epub" as const, href, fragment };
}

function makeBook(overrides: Partial<LoadedBook> = {}): LoadedBook {
  return {
    manifest: {
      bookKey: "fixture-alpha",
      title: "Fixture Alpha",
      author: "Fixture Author A",
      language: "zh-CN",
      sourceFile: "fixtures/ui/minimal/books/fixture-alpha.txt",
      sourceSha256: "sha256:aaaa1111",
      sourceFormat: "epub" as const,
      parserProfile: "epub-v1",
      parserFingerprint: "parser_fixture0",
      parserDescriptor,
      bookPackageSchemaVersion: 4,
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
          documentRef: "fixture/ch01.xhtml",
          sourcePosition: epubPosition("fixture/ch01.xhtml"),
          textHash: "sha256:a1a1",
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: "sha256:a2a2",
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
        {
          anchorId: "pa_alpha02",
          documentRef: "fixture/ch01.xhtml",
          sourcePosition: epubPosition("fixture/ch01.xhtml"),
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
      short_title: "Fixture Alpha",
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
            documentRef: "fixture/ch01.xhtml",
            sourcePosition: epubPosition("fixture/ch01.xhtml"),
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

  it("rejects a paragraphOrder reused across two different chapters", () => {
    // parser/books_to_kg/anchors.py::build_anchors 把 paragraphOrder 赋值为全书
    // position + 1，不是逐章节各自从 1 计数——两个不同章节共享同一个
    // paragraphOrder 值不可能出自真实解析结果。旧版校验只检查"同一章节内唯一"，
    // 这种跨章节重复会被放过，但 verifyAnchorIdentityReproducible 按全书顺序对
    // anchors 排序时，这类并列会被 Array.sort 的稳定排序按原始数组顺序打破，
    // 可能把本不相邻的段落错误判定为相邻。
    const base = makeBook();
    const book = makeBook({
      chapters: {
        ...base.chapters,
        chapters: [
          ...base.chapters.chapters,
          { chapterKey: "ch02", title: "第二章", order: 2, anchorIds: ["pa_alpha03"] },
        ],
      },
      anchors: {
        ...base.anchors,
        anchors: [
          ...base.anchors.anchors,
          {
            anchorId: "pa_alpha03",
            documentRef: "fixture/ch02.xhtml",
            sourcePosition: epubPosition("fixture/ch02.xhtml"),
            textHash: "sha256:a3a3",
            occurrenceIndexAmongSameHash: 0,
            previousHash: null,
            nextHash: null,
            chapterKey: "ch02",
            // 与 ch01 第二段的 paragraphOrder 相同，但属于不同章节。
            paragraphOrder: 2,
          },
        ],
      },
      paragraphs: [...base.paragraphs, { anchorId: "pa_alpha03", chapterKey: "ch02", order: 2, text: "第三段。" }],
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/全书段落序号（paragraphOrder）重复/);
  });

  it("rejects a non-continuous paragraphOrder sequence", () => {
    const base = makeBook();
    const book = makeBook({
      anchors: {
        ...base.anchors,
        anchors: [base.anchors.anchors[0]!, { ...base.anchors.anchors[1]!, paragraphOrder: 3 }],
      },
    });
    expect(() => validateBookPackageConsistency(book)).toThrow(/全书段落序号（paragraphOrder）不连续/);
  });
});

/**
 * 由 `uv run --directory parser python3` 直接调用 parser/books_to_kg/anchors.py::build_anchors
 * 生成的真实黄金向量，覆盖 ASCII、中文、同一 spine 内重复正文（occurrence index）、
 * 跨 spine 相同正文（不同 anchorId，occurrence index 各自从 0 计数）。
 * TypeScript 侧的重算逻辑必须能从这些真实段落正文精确重新推出这四条记录。
 */
type GoldenAnchorRow = {
  readonly anchorId: string;
  readonly documentRef: string;
  readonly textHash: string;
  readonly occurrenceIndexAmongSameHash: number;
  readonly previousHash: string | null;
  readonly nextHash: string | null;
  readonly chapterKey: string;
  readonly paragraphOrder: number;
  readonly text: string;
};

const GOLDEN_ANCHOR_ROWS: readonly GoldenAnchorRow[] = [
  {
    anchorId: "pa_5bb1da484cf0",
    documentRef: "text/ch01.xhtml",
    textHash: "sha256:aa3ec16e6acc809d8b2818662276256abfd2f1b441cb51574933f3d4bd115d11",
    occurrenceIndexAmongSameHash: 0,
    previousHash: null,
    nextHash: "sha256:20babc10f5a1ad46df4a7be0892bb8397334c94326dc172843ea4af117625c26",
    chapterKey: "ch01",
    paragraphOrder: 1,
    text: "Hello world.",
  },
  {
    anchorId: "pa_ca43e1d86240",
    documentRef: "text/ch01.xhtml",
    textHash: "sha256:20babc10f5a1ad46df4a7be0892bb8397334c94326dc172843ea4af117625c26",
    occurrenceIndexAmongSameHash: 0,
    previousHash: "sha256:aa3ec16e6acc809d8b2818662276256abfd2f1b441cb51574933f3d4bd115d11",
    nextHash: "sha256:20babc10f5a1ad46df4a7be0892bb8397334c94326dc172843ea4af117625c26",
    chapterKey: "ch01",
    paragraphOrder: 2,
    text: "核心问题无法推进时先处理外围问题。",
  },
  {
    anchorId: "pa_928511a8c5df",
    documentRef: "text/ch01.xhtml",
    textHash: "sha256:20babc10f5a1ad46df4a7be0892bb8397334c94326dc172843ea4af117625c26",
    occurrenceIndexAmongSameHash: 1,
    previousHash: "sha256:20babc10f5a1ad46df4a7be0892bb8397334c94326dc172843ea4af117625c26",
    nextHash: null,
    chapterKey: "ch01",
    paragraphOrder: 3,
    text: "核心问题无法推进时先处理外围问题。",
  },
  {
    anchorId: "pa_1167d40ec7b7",
    documentRef: "text/ch02.xhtml",
    textHash: "sha256:20babc10f5a1ad46df4a7be0892bb8397334c94326dc172843ea4af117625c26",
    occurrenceIndexAmongSameHash: 0,
    previousHash: null,
    nextHash: null,
    chapterKey: "ch02",
    paragraphOrder: 4,
    text: "核心问题无法推进时先处理外围问题。",
  },
];

function makeGoldenBook(overrides: {
  readonly anchors?: readonly GoldenAnchorRow[];
  readonly paragraphTextOverride?: Readonly<Record<string, string>>;
} = {}): LoadedBook {
  const rows = overrides.anchors ?? GOLDEN_ANCHOR_ROWS;
  const base = makeBook();
  const anchorIdsByChapter = new Map<string, string[]>();
  for (const row of rows) {
    const list = anchorIdsByChapter.get(row.chapterKey) ?? [];
    list.push(row.anchorId);
    anchorIdsByChapter.set(row.chapterKey, list);
  }
  return {
    ...base,
    chapters: {
      bookKey: base.manifest.bookKey,
      chapters: [...anchorIdsByChapter.entries()].map(([chapterKey, anchorIds], index) => ({
        chapterKey,
        title: chapterKey,
        order: index + 1,
        anchorIds,
      })),
    },
    anchors: {
      bookKey: base.manifest.bookKey,
      anchors: rows.map((row) => ({
        anchorId: row.anchorId,
        documentRef: row.documentRef,
        sourcePosition: epubPosition(row.documentRef),
        textHash: row.textHash,
        occurrenceIndexAmongSameHash: row.occurrenceIndexAmongSameHash,
        previousHash: row.previousHash,
        nextHash: row.nextHash,
        chapterKey: row.chapterKey,
        paragraphOrder: row.paragraphOrder,
      })),
    },
    paragraphs: rows.map((row) => ({
      anchorId: row.anchorId,
      chapterKey: row.chapterKey,
      order: row.paragraphOrder,
      text: overrides.paragraphTextOverride?.[row.anchorId] ?? row.text,
    })),
  };
}

describe("verifyAnchorIdentityReproducible", () => {
  it("accepts a book whose current paragraph text reproduces the golden anchor vectors", () => {
    expect(() => verifyAnchorIdentityReproducible(makeGoldenBook())).not.toThrow();
  });

  it("rejects when ASCII paragraph text was edited after anchors.json was generated", () => {
    const book = makeGoldenBook({
      paragraphTextOverride: { pa_5bb1da484cf0: "Hello world, edited." },
    });
    expect(() => verifyAnchorIdentityReproducible(book)).toThrow(/pa_5bb1da484cf0/);
  });

  it("rejects when Chinese paragraph text was edited after anchors.json was generated", () => {
    // 篡改的是中间锚点，相邻锚点的 previousHash/nextHash 检查可能先于该锚点自身的
    // textHash 检查触发——具体是哪个 anchorId 被点名不重要，重要的是必须抛错。
    const book = makeGoldenBook({
      paragraphTextOverride: { pa_ca43e1d86240: "核心问题无法推进时先处理别的问题。" },
    });
    expect(() => verifyAnchorIdentityReproducible(book)).toThrow(/不一致/);
  });

  it("accepts duplicate text within one spine disambiguated by occurrence index", () => {
    // pa_ca43e1d86240（occurrence 0）与 pa_928511a8c5df（occurrence 1）文本相同、spine 相同。
    const book = makeGoldenBook();
    expect(() => verifyAnchorIdentityReproducible(book)).not.toThrow();
  });

  it("rejects a tampered occurrenceIndexAmongSameHash", () => {
    const rows = GOLDEN_ANCHOR_ROWS.map((row) =>
      row.anchorId === "pa_928511a8c5df" ? { ...row, occurrenceIndexAmongSameHash: 0 } : row,
    );
    const book = makeGoldenBook({ anchors: rows });
    expect(() => verifyAnchorIdentityReproducible(book)).toThrow(
      /occurrenceIndexAmongSameHash/,
    );
  });

  it("accepts identical text across different spines carrying distinct anchorIds", () => {
    // pa_928511a8c5df（text/ch01.xhtml）与 pa_1167d40ec7b7（text/ch02.xhtml）文本相同、
    // documentRef 不同：各自的 occurrence index 独立从 0 计数，anchorId 也不同。
    expect(() => verifyAnchorIdentityReproducible(makeGoldenBook())).not.toThrow();
    const ids = new Set(GOLDEN_ANCHOR_ROWS.map((row) => row.anchorId));
    expect(ids.size).toBe(GOLDEN_ANCHOR_ROWS.length);
  });

  it("rejects a tampered previousHash", () => {
    const rows = GOLDEN_ANCHOR_ROWS.map((row) =>
      row.anchorId === "pa_ca43e1d86240" ? { ...row, previousHash: null } : row,
    );
    const book = makeGoldenBook({ anchors: rows });
    expect(() => verifyAnchorIdentityReproducible(book)).toThrow(/previousHash/);
  });

  it("rejects a tampered nextHash", () => {
    const rows = GOLDEN_ANCHOR_ROWS.map((row) =>
      row.anchorId === "pa_5bb1da484cf0" ? { ...row, nextHash: null } : row,
    );
    const book = makeGoldenBook({ anchors: rows });
    expect(() => verifyAnchorIdentityReproducible(book)).toThrow(/nextHash/);
  });

  it("rejects an anchorId that does not match its recomputed identity", () => {
    const rows = GOLDEN_ANCHOR_ROWS.map((row) =>
      row.anchorId === "pa_1167d40ec7b7" ? { ...row, anchorId: "pa_wrongwrongw1" } : row,
    );
    const book = makeGoldenBook({ anchors: rows });
    expect(() => verifyAnchorIdentityReproducible(book)).toThrow(/无法由当前段落正文重新推出/);
  });

  it("does not require verifyAnchorIdentityReproducible for the placeholder-hash synthetic fixture", () => {
    // validateBookPackageConsistency 本身保持不变，继续接受占位哈希；
    // 只有正式 curation 加载路径才额外调用 verifyAnchorIdentityReproducible。
    expect(() => validateBookPackageConsistency(makeBook())).not.toThrow();
    expect(() => verifyAnchorIdentityReproducible(makeBook())).toThrow();
  });
});
