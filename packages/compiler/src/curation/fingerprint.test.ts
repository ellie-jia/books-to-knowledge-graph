import { describe, expect, it } from "vitest";
import { computeCurationFingerprint } from "./fingerprint.js";
import type { CurationSnapshot, LoadedBook } from "./load-curation.js";

const parserDescriptor = {
  parserCodeVersion: "test-1", anchorSchemaVersion: 1, bookPackageSchemaVersion: 4 as const,
  sourceFormat: "epub" as const, parserProfile: "epub-v1",
  parserConfigHash: "cfg_123456789abc", extractionBackend: "test-parser",
  formatConfig: { sourceFormat: "epub" as const, unicode_normalization: "NFC", extraction_backend: "test-parser", min_paragraph_characters: 2, min_paragraph_count: 1, min_body_character_count: 2, min_nav_coverage_ratio: 0.6, min_chapter_paragraphs: 1, max_archive_entries: 1, max_entry_uncompressed_bytes: 1, max_total_uncompressed_bytes: 1, max_compression_ratio: 1, text_unit_contract: "unicode-scalar-v1" as const, max_paragraph_unicode_scalars: 12000 as const, max_paragraph_utf8_bytes: 36000 as const },
  pythonVersion: "3.12.0", unicodeVersion: "15.0.0", parserFingerprint: "parser_test000001",
};

function makeBook(overrides: Partial<LoadedBook> = {}): LoadedBook {
  return {
    manifest: {
      bookKey: "book-a",
      title: "Book A",
      author: "Author",
      language: "zh-CN",
      sourceFile: "data/books/book-a.epub",
      sourceSha256: `sha256:${"1".repeat(64)}`,
      sourceFormat: "epub",
      parserProfile: "epub-v1",
      parserFingerprint: "parser_test000001",
      parserDescriptor,
      bookPackageSchemaVersion: 4,
      sourceGranularity: "paragraph",
      traceabilityStatus: "ready",
      contentType: "text",
    },
    chapters: {
      bookKey: "book-a",
      chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: ["pa_a1"] }],
    },
    anchors: {
      bookKey: "book-a",
      anchors: [
        {
          anchorId: "pa_a1",
          documentRef: "text/ch01.xhtml",
          sourcePosition: { kind: "epub", href: "text/ch01.xhtml", fragment: null },
          textHash: `sha256:${"2".repeat(64)}`,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
      ],
    },
    paragraphs: [{ anchorId: "pa_a1", chapterKey: "ch01", order: 1, text: "第一段。" }],
    bookMap: {
      book: "book-a",
      short_title: "Book A",
      focus_summary: "占位。",
      sources: { "core-concept": { chapterHint: "第一章", rangeHint: "p001-p001", quoteHint: "第一段" } },
      themes: [{ key: "main", title: "主题", summary: "这个主题把核心概念组织成一个稳定的测试分组。它用于验证完整 Book Map 的摘要变化会进入策展指纹。", sourceRefs: ["core-concept"], itemRefs: ["core-item"] }],
      items: [
        {
          key: "core-item",
          type: "claim",
          title: "核心节点",
          summary: "占位摘要。",
          sourceRefs: ["core-concept"],
          provenance: "author_explicit",
          titleSource: "curated_label",
        },
      ],
      relations: [],
      retiredKeys: { items: [], relations: [], sources: [] },
    },
    anchorsLock: {
      "core-concept": {
        confirmed: {
          anchors: [
            { anchorId: "pa_a1", textHash: `sha256:${"2".repeat(64)}`, previousHash: null, nextHash: null },
          ],
          sourceSha256: `sha256:${"1".repeat(64)}`,
          parserFingerprint: "parser_test000001",
        },
        migration: {
          status: "unchanged",
          anchorOutcomes: [
            {
              anchorId: "pa_a1",
              status: "unchanged",
              candidateAnchorIds: ["pa_a1"],
              candidateBasis: "exact_hash",
              candidatesTruncated: false,
            },
          ],
          sourceSha256: `sha256:${"1".repeat(64)}`,
          parserFingerprint: "parser_test000001",
          anchorResolverFingerprint: "resolver_fixture0",
        },
      },
    },
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<CurationSnapshot> = {}): CurationSnapshot {
  return {
    routeKey: "curation-test--a00001",
    collection: {
      id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
      name: "Curation Test",
      description: "用于指纹计算测试的合成 fixture Collection。",
      skill_name: "curation-test",
      slug: "curation-test",
      contentLocale: "zh-CN",
      bookKeys: ["book-a"],
      sourceInputs: ["data/books/book-a.epub"],
      skillOutputPath: ".agents/skills/curation-test/",
      purpose: "synthesis",
      depth: "study",
      curationProfile: "standard",
      defaultCanvasPresetKey: "full-graph",
      releasePolicy: { minNodeCount: 1, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
    },
    books: [makeBook()],
    connections: { connections: [] },
    synthesis: { items: [] },
    views: { sourceFiles: [], presets: [], methodChains: [], overview: null },
    isolatedSourceRefs: [],
    anchorResolverFingerprint: "resolver_fixture0",
    bookPackageContentFingerprints: { "book-a": `sha256:${"3".repeat(64)}` },
    ...overrides,
  };
}

describe("computeCurationFingerprint", () => {
  it("is deterministic for an identical snapshot", () => {
    expect(computeCurationFingerprint(makeSnapshot())).toBe(computeCurationFingerprint(makeSnapshot()));
  });

  it("matches the sha256: canonical hash shape", () => {
    expect(computeCurationFingerprint(makeSnapshot())).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("is stable across key-order-only changes to the collection object", () => {
    const snapshot = makeSnapshot();
    const c = snapshot.collection;
    // 显式用不同的插入顺序重建同一个对象——不能在末尾整体展开原对象，
    // 那样 JS 的属性插入顺序仍会退回原样，测不出 canonicalJson 的键排序在起作用。
    const reorderedCollection = {
      purpose: c.purpose,
      id: c.id,
      releasePolicy: c.releasePolicy,
      name: c.name,
      description: c.description,
      depth: c.depth,
      skill_name: c.skill_name,
      slug: c.slug,
      contentLocale: c.contentLocale,
      bookKeys: c.bookKeys,
      sourceInputs: c.sourceInputs,
      skillOutputPath: c.skillOutputPath,
      curationProfile: c.curationProfile,
      defaultCanvasPresetKey: c.defaultCanvasPresetKey,
    };
    const reordered = { ...snapshot, collection: reorderedCollection };
    expect(computeCurationFingerprint(reordered)).toBe(computeCurationFingerprint(snapshot));
  });

  it("changes when the release policy floor changes", () => {
    const snapshot = makeSnapshot();
    const changed = makeSnapshot({
      collection: { ...snapshot.collection, releasePolicy: { minNodeCount: 12, minCrossBookEdgeCount: 3, minChapterDigestCoverageRatio: 0 } },
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(snapshot));
  });

  it("changes when a connection endpoint changes", () => {
    const snapshot = makeSnapshot({
      connections: {
        connections: [
          {
            key: "c1",
            title: "t",
            from: "book-a/core-item",
            to: "book-a/core-item",
            type: "supports",
            explanation: "占位解释。",
            evidenceSourceRefs: ["book-a/core-concept", "book-a/core-concept"],
          },
        ],
      },
    });
    const changed = makeSnapshot({
      connections: {
        connections: [
          {
            ...snapshot.connections.connections[0]!,
            from: "book-a/different-item",
          },
        ],
      },
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(snapshot));
  });

  it("changes when a connection type changes", () => {
    const base = makeSnapshot({
      connections: {
        connections: [
          {
            key: "c1",
            title: "t",
            from: "book-a/core-item",
            to: "book-a/core-item",
            type: "supports",
            explanation: "占位解释。",
            evidenceSourceRefs: ["book-a/core-concept", "book-a/core-concept"],
          },
        ],
      },
    });
    const changed = makeSnapshot({
      connections: { connections: [{ ...base.connections.connections[0]!, type: "diverges" }] },
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when a connection explanation changes", () => {
    const base = makeSnapshot({
      connections: {
        connections: [
          {
            key: "c1",
            title: "t",
            from: "book-a/core-item",
            to: "book-a/core-item",
            type: "supports",
            explanation: "占位解释一。",
            evidenceSourceRefs: ["book-a/core-concept", "book-a/core-concept"],
          },
        ],
      },
    });
    const changed = makeSnapshot({
      connections: {
        connections: [{ ...base.connections.connections[0]!, explanation: "占位解释二，完全不同。" }],
      },
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when a connection evidence ref changes", () => {
    const base = makeSnapshot({
      connections: {
        connections: [
          {
            key: "c1",
            title: "t",
            from: "book-a/core-item",
            to: "book-a/core-item",
            type: "supports",
            explanation: "占位解释。",
            evidenceSourceRefs: ["book-a/core-concept", "book-a/core-concept"],
          },
        ],
      },
    });
    const changed = makeSnapshot({
      connections: {
        connections: [
          { ...base.connections.connections[0]!, evidenceSourceRefs: ["book-a/core-concept", "book-a/other"] },
        ],
      },
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when the collection synthesis changes", () => {
    /** 否则改综合节点不改指纹，账本也就不会注意到综合 item 变了。 */
    const base = makeSnapshot();
    const changed = makeSnapshot({
      synthesis: {
        items: [
          {
            key: "combined-item",
            type: "method",
            title: "综合结论",
            summary: "两本书的做法组合后得到一个新的结论。",
            titleSource: "curated_label",
            supportedBy: ["book-a/core-item", "book-a/core-item"],
          },
        ],
      },
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when the loaded views change", () => {
    /** views/*.yaml 是策展内容，改一个预设也必须让 curationFingerprint 变化。 */
    const base = makeSnapshot();
    const changed = makeSnapshot({
      views: {
        sourceFiles: ["a.yaml"],
        presets: [],
        methodChains: [],
        overview: { type: "overview", recommendedConnectionKeys: [] },
      },
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when a Book Map item changes", () => {
    const base = makeSnapshot();
    const bookWithChangedItem = makeBook({
      bookMap: { ...base.books[0]!.bookMap, focus_summary: "完全不同的摘要。" },
    });
    const changed = makeSnapshot({ books: [bookWithChangedItem] });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when only a theme summary changes", () => {
    const base = makeSnapshot();
    const bookWithThemeSummary = makeBook({
      bookMap: {
        ...base.books[0]!.bookMap,
        themes: [
          {
            ...base.books[0]!.bookMap.themes[0]!,
            summary: "这个主题把僵局里的关键动作收拢成同一组证据。它强调先恢复推进节奏，再回到核心争议。",
          },
        ],
      },
    });
    const changed = makeSnapshot({ books: [bookWithThemeSummary] });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when the anchor lock changes", () => {
    const base = makeSnapshot();
    const bookWithChangedLock = makeBook({
      anchorsLock: {
        ...base.books[0]!.anchorsLock,
        "core-concept": {
          ...base.books[0]!.anchorsLock["core-concept"]!,
          migration: {
            ...base.books[0]!.anchorsLock["core-concept"]!.migration,
            status: "moved",
          },
        },
      },
    });
    const changed = makeSnapshot({ books: [bookWithChangedLock] });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when a book's source SHA changes", () => {
    const base = makeSnapshot();
    const changed = makeSnapshot({
      books: [makeBook({ manifest: { ...base.books[0]!.manifest, sourceSha256: `sha256:${"9".repeat(64)}` } })],
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when a book's parser fingerprint changes", () => {
    const base = makeSnapshot();
    const changed = makeSnapshot({
      books: [makeBook({ manifest: { ...base.books[0]!.manifest, parserFingerprint: "parser_other000001" } })],
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when the Resolver fingerprint changes", () => {
    const base = makeSnapshot();
    const changed = makeSnapshot({ anchorResolverFingerprint: "resolver_other0000" });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when a book's Book Package schema version changes", () => {
    const base = makeSnapshot();
    const changed = makeSnapshot({
      books: [makeBook({ manifest: { ...base.books[0]!.manifest, bookPackageSchemaVersion: 5 as never } })],
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  it("changes when a book's content fingerprint changes (paragraphs.jsonl changed)", () => {
    const base = makeSnapshot();
    const changed = makeSnapshot({
      bookPackageContentFingerprints: { "book-a": `sha256:${"4".repeat(64)}` },
    });
    expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
  });

  describe("chapter Digest sensitivity", () => {
    const sha = (digit: string) => `sha256:${digit.repeat(64)}`;

    function digest(overrides: Partial<{ summaryText: string; conceptOrder: readonly string[] }> = {}) {
      const conceptOrder = overrides.conceptOrder ?? ["alpha", "beta"];
      return {
        schemaVersion: 1 as const,
        bookKey: "book-a",
        chapterKey: "ch01",
        summary: { text: overrides.summaryText ?? "本章摘要。", sourceRefs: ["core-concept"] },
        concepts: conceptOrder.map((key) => ({
          key,
          term: key,
          definition: `${key} 的定义。`,
          sourceRefs: ["core-concept"],
          promotedNodeRefs: [],
        })),
        methods: [],
        mechanisms: [],
        conditions: [],
        limitations: [],
        zeroPromotionReason: "占位：本测试不关心提升节点。",
      };
    }

    function lock() {
      return {
        schemaVersion: 2 as const,
        bookKey: "book-a",
        entries: [
          {
            chapterKey: "ch01",
            chapterContentHash: sha("a"),
            plannerFingerprint: sha("b"),
            digestContractFingerprint: sha("c"),
            chunkPlanHash: sha("d"),
            chunkCount: 0,
            chunkCompletions: [],
            mergeReceiptHash: sha("e"),
            digestHash: sha("f"),
            sourceRefs: ["core-concept"],
            promotedNodeRefs: [],
          },
        ],
      };
    }

    function withChapterDigests(overrides: Partial<{ summaryText: string; conceptOrder: readonly string[] }> = {}) {
      return makeSnapshot({
        books: [
          makeBook({
            chapterDigests: {
              durable: { state: "present", digests: [digest(overrides)], lock: lock() },
              report: {
                schemaVersion: 1,
                bookKey: "book-a",
                parsedChapterCount: 1,
                analyzedChapterCount: 1,
                semanticUnitCount: 2,
                promotedNodeCount: 0,
                unavailableChapterCount: 0,
                coverageRatio: 1,
                chapters: [
                  {
                    chapterKey: "ch01",
                    state: "ready",
                    chunkCount: 0,
                    semanticUnitCount: 2,
                    promotedNodeIds: [],
                    zeroPromotionReason: "占位：本测试不关心提升节点。",
                    digestPath: "books/book-a/chapter-digests/ch01.json",
                  },
                ],
              },
            },
          }),
        ],
      });
    }

    it("changes the fingerprint versus no chapter Digest at all", () => {
      expect(computeCurationFingerprint(withChapterDigests())).not.toBe(computeCurationFingerprint(makeSnapshot()));
    });

    it("changes when Digest summary text changes", () => {
      const base = withChapterDigests();
      const changed = withChapterDigests({ summaryText: "改写后的摘要。" });
      expect(computeCurationFingerprint(changed)).not.toBe(computeCurationFingerprint(base));
    });

    it("changes when a Digest's own authored array order changes (order-sensitive)", () => {
      const base = withChapterDigests({ conceptOrder: ["alpha", "beta"] });
      const reordered = withChapterDigests({ conceptOrder: ["beta", "alpha"] });
      expect(computeCurationFingerprint(reordered)).not.toBe(computeCurationFingerprint(base));
    });

    it("is independent of chapter-file discovery order across multiple chapters", () => {
      const chapterA = digest({ summaryText: "第一章。" });
      const chapterB = { ...digest({ summaryText: "第二章。" }), chapterKey: "ch02" };
      const lockTwoChapters = { ...lock(), entries: [...lock().entries, { ...lock().entries[0]!, chapterKey: "ch02" }] };
      const reportTwoChapters = {
        schemaVersion: 1 as const,
        bookKey: "book-a",
        parsedChapterCount: 2,
        analyzedChapterCount: 2,
        semanticUnitCount: 4,
        promotedNodeCount: 0,
        unavailableChapterCount: 0,
        coverageRatio: 1,
        chapters: [
          { chapterKey: "ch01", state: "ready" as const, chunkCount: 0, semanticUnitCount: 2, promotedNodeIds: [], zeroPromotionReason: "占位。", digestPath: "d1" },
          { chapterKey: "ch02", state: "ready" as const, chunkCount: 0, semanticUnitCount: 2, promotedNodeIds: [], zeroPromotionReason: "占位。", digestPath: "d2" },
        ],
      };
      const forward = makeSnapshot({
        books: [
          makeBook({
            chapterDigests: {
              durable: { state: "present", digests: [chapterA, chapterB], lock: lockTwoChapters },
              report: reportTwoChapters,
            },
          }),
        ],
      });
      const backward = makeSnapshot({
        books: [
          makeBook({
            chapterDigests: {
              durable: { state: "present", digests: [chapterB, chapterA], lock: lockTwoChapters },
              report: reportTwoChapters,
            },
          }),
        ],
      });
      expect(computeCurationFingerprint(forward)).toBe(computeCurationFingerprint(backward));
    });
  });

  it("is order-independent across the books array", () => {
    const bookB = makeBook({
      manifest: { ...makeBook().manifest, bookKey: "book-b" },
      bookMap: { ...makeBook().bookMap, book: "book-b" },
    });
    const contentFingerprints = {
      "book-a": `sha256:${"3".repeat(64)}`,
      "book-b": `sha256:${"5".repeat(64)}`,
    };
    const forward = makeSnapshot({
      books: [makeBook(), bookB],
      bookPackageContentFingerprints: contentFingerprints,
    });
    const backward = makeSnapshot({
      books: [bookB, makeBook()],
      bookPackageContentFingerprints: contentFingerprints,
    });
    expect(computeCurationFingerprint(forward)).toBe(computeCurationFingerprint(backward));
  });
});
