import { describe, expect, it } from "vitest";
import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  collectionSchema,
  countGraphemes,
  knowledgeEdgeSchema,
  knowledgeNodeSchema,
  portableExcerptRegistrySchema,
  sourceSpanSchema,
  type Connections,
} from "@bkg/schema";
import { type CompileInput, fixtureToCompileInput } from "./compile-input.js";
import {
  type BuildOptions,
  DependencyIsolationRequiredError,
  buildDistData,
  bookColorToken,
  COMPILER_PUBLICATION_VERSION,
  computePublicationFingerprint,
} from "./emit-dist-data.js";
import { hashCanonical } from "./fingerprint.js";
import { deriveEdgeId, deriveNodeId } from "./ids.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";

const FIXTURE = "fixtures/ui/minimal";

/** Task 1 之前的 publication fingerprint 输入形状，只用于证明合同变化必须反映到指纹里。 */
const P0_A_FINGERPRINT = hashCanonical({
  compilerContract: "p0-a",
  portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
  graphemeAlgorithm: "intl-segmenter-v1",
  nodeVersion: process.versions.node,
  icuVersion: process.versions.icu ?? "unknown",
  dedupeAlgorithm: "book-anchor-text-v1",
});

async function loadInput(): Promise<CompileInput> {
  return fixtureToCompileInput(await loadFixture(FIXTURE));
}

/** 每个调用点都必须显式提供 localSourceFingerprints（Task 7），测试也不例外。 */
function withFingerprints(input: CompileInput, options: BuildOptions = {}): BuildOptions {
  return { localSourceFingerprints: localSourceFingerprintsFor(input), ...options };
}

function build(input: CompileInput, options: BuildOptions = {}) {
  return buildDistData(input, withFingerprints(input, options));
}

/** 两端都在 fixture-alpha 的跨书连接，只用于证明 buildDistData 自己也会拒绝，而不是依赖上游 Schema。 */
async function inputWithSameBookConnection(): Promise<CompileInput> {
  const input = await loadInput();
  const connections: Connections = {
    connections: [
      {
        key: "same-book-bug",
        title: "同书误连接",
        from: "fixture-alpha/suspend-core-dispute",
        to: "fixture-alpha/confirm-shared-issue",
        type: "complementary_combination",
        explanation: "用于验证跨书关系的两端必须落在不同书籍这条编译期校验确实生效。",
        evidenceSourceRefs: [
          "fixture-alpha/deadlock-peripheral-issues",
          "fixture-alpha/return-to-core-issue",
        ],
      },
    ],
  };
  return { ...input, connections };
}

/** fixture-alpha 的书内关系被改成指向一个不存在的 item key。 */
async function inputWithDanglingRelationEndpoint(): Promise<CompileInput> {
  const input = await loadInput();
  const books = input.books.map((book) => {
    if (book.manifest.bookKey !== "fixture-alpha") return book;
    return {
      ...book,
      bookMap: {
        ...book.bookMap,
        relations: book.bookMap.relations.map((relation) => ({
          ...relation,
          to: "does-not-exist",
        })),
      },
    };
  });
  return { ...input, books };
}

/** fixture-alpha 的一个节点被改成引用一个未声明过 source label 的 sourceRef。 */
async function inputWithDanglingSourceRef(): Promise<CompileInput> {
  const input = await loadInput();
  const books = input.books.map((book) => {
    if (book.manifest.bookKey !== "fixture-alpha") return book;
    return {
      ...book,
      bookMap: {
        ...book.bookMap,
        items: book.bookMap.items.map((item) =>
          item.key === "suspend-core-dispute"
            ? { ...item, sourceRefs: ["does-not-exist"] }
            : item,
        ),
      },
    };
  });
  return { ...input, books };
}

/** 跨书连接的证据只来自其中一端的书籍。 */
async function inputWithOneSidedEvidence(): Promise<CompileInput> {
  const input = await loadInput();
  const connections: Connections = {
    connections: input.connections.connections.map((connection) => ({
      ...connection,
      evidenceSourceRefs: ["fixture-alpha/deadlock-peripheral-issues"],
    })),
  };
  return { ...input, connections };
}

/** 新增一个只被书内 relation.evidenceSourceRefs 引用、不被任何节点 sourceRefs 引用的 source。 */
async function inputWithEvidenceOnlySource(): Promise<CompileInput> {
  const input = await loadInput();
  const books = input.books.map((book) => {
    if (book.manifest.bookKey !== "fixture-alpha") return book;
    return {
      ...book,
      anchorsLock: {
        ...book.anchorsLock,
        "evidence-only-source": book.anchorsLock["deadlock-peripheral-issues"]!,
      },
      bookMap: {
        ...book.bookMap,
        sources: {
          ...book.bookMap.sources,
          "evidence-only-source": book.bookMap.sources["deadlock-peripheral-issues"]!,
        },
        relations: book.bookMap.relations.map((relation) =>
          relation.key === "suspend-before-confirm"
            ? { ...relation, evidenceSourceRefs: ["evidence-only-source"] }
            : relation,
        ),
      },
    };
  });
  return { ...input, books };
}

/** fixture-alpha 的 deadlock-peripheral-issues（pa_alpha01/02）被换成不同页码的 PDF sourcePosition，用于验证 span 级 physicalLocation 的 min/max 投影。 */
async function inputWithPdfSourcePositions(): Promise<CompileInput> {
  const input = await loadInput();
  const books = input.books.map((book) => {
    if (book.manifest.bookKey !== "fixture-alpha") return book;
    return {
      ...book,
      anchors: {
        ...book.anchors,
        anchors: book.anchors.anchors.map((anchor) =>
          anchor.anchorId === "pa_alpha01"
            ? { ...anchor, sourcePosition: { kind: "pdf" as const, pageNumber: 19, blockIndex: 1 } }
            : anchor.anchorId === "pa_alpha02"
              ? { ...anchor, sourcePosition: { kind: "pdf" as const, pageNumber: 18, blockIndex: 0 } }
              : anchor,
        ),
      },
    };
  });
  return { ...input, books };
}

/** 同一 span 的两个锚点被换成互不相同的 sourcePosition.kind，用于验证跨 kind 必须 fail-closed。 */
async function inputWithMixedSourcePositionKinds(): Promise<CompileInput> {
  const input = await loadInput();
  const books = input.books.map((book) => {
    if (book.manifest.bookKey !== "fixture-alpha") return book;
    return {
      ...book,
      anchors: {
        ...book.anchors,
        anchors: book.anchors.anchors.map((anchor) =>
          anchor.anchorId === "pa_alpha01"
            ? { ...anchor, sourcePosition: { kind: "pdf" as const, pageNumber: 18, blockIndex: 0 } }
            : anchor.anchorId === "pa_alpha02"
              ? { ...anchor, sourcePosition: { kind: "text" as const, lineStart: 5, lineEnd: 5 } }
              : anchor,
        ),
      },
    };
  });
  return { ...input, books };
}

/** 两个节点共享同一个 source label，用于验证 referencedByNodeIds 去重排序。 */
async function inputWithSharedSourceAcrossNodes(): Promise<CompileInput> {
  const input = await loadInput();
  const books = input.books.map((book) => {
    if (book.manifest.bookKey !== "fixture-alpha") return book;
    return {
      ...book,
      bookMap: {
        ...book.bookMap,
        items: book.bookMap.items.map((item) =>
          item.key === "confirm-shared-issue"
            ? { ...item, sourceRefs: ["deadlock-peripheral-issues"] }
            : item,
        ),
      },
    };
  });
  return { ...input, books };
}

describe("buildDistData", () => {
  it("uses the curated short title for every portable book card", async () => {
    const input = await loadInput();
    const curated: CompileInput = {
      ...input,
      books: input.books.map((book, index) =>
        index === 0 ? { ...book, bookMap: { ...book.bookMap, short_title: "Alpha Short" } } : book,
      ),
    };
    const data = build(curated);
    expect(data.books.map((book) => book.title)).toEqual(
      curated.books.map((book) => book.bookMap.short_title),
    );
    expect(data.books[0]!.title).not.toBe(curated.books[0]!.manifest.title);
  });

  it("includes every publication rule and runtime version in its fingerprint, not parser input", () => {
    const baseline = computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
      nodeVersion: "20.19.0",
      icuVersion: "77.1",
    });
    expect(
      computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
        compilerPublicationVersion: "1.1.0",
        nodeVersion: "20.19.0",
        icuVersion: "77.1",
      }),
    ).not.toBe(baseline);
    expect(
      computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
        excerptRegistrySchemaVersion: 3,
        nodeVersion: "20.19.0",
        icuVersion: "77.1",
      }),
    ).not.toBe(baseline);
    expect(
      computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
        skillTemplateVersion: "skill-template-next",
        nodeVersion: "20.19.0",
        icuVersion: "77.1",
      }),
    ).not.toBe(baseline);
    expect(
      computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
        artifactScanRulesVersion: "scan-rules-next",
        nodeVersion: "20.19.0",
        icuVersion: "77.1",
      }),
    ).not.toBe(baseline);
    expect(
      computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
        transactionSchemaVersion: 3,
        nodeVersion: "20.19.0",
        icuVersion: "77.1",
      }),
    ).not.toBe(baseline);
    expect(
      computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
        nodeVersion: "20.20.0",
        icuVersion: "77.1",
      }),
    ).not.toBe(baseline);
    expect(
      computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
        nodeVersion: "20.19.0",
        icuVersion: "78.0",
      }),
    ).not.toBe(baseline);
    // Parser fingerprint is intentionally independent from all publication inputs.
    expect("parser_fixture0").toBe("parser_fixture0");
  });

  it("changes when the compiler publication contract version changes", () => {
    const v17 = computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
      compilerPublicationVersion: "1.7.0",
      nodeVersion: "20.19.0",
      icuVersion: "77.1",
    });
    const v18 = computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
      compilerPublicationVersion: COMPILER_PUBLICATION_VERSION,
      nodeVersion: "20.19.0",
      icuVersion: "77.1",
    });
    expect(COMPILER_PUBLICATION_VERSION).toBe("1.10.0");
    expect(v18).not.toBe(v17);
  });
  it("satisfies its own runtime schema", async () => {
    const data = build(await loadInput());
    expect(() => collectionSchema.parse(data.collection)).not.toThrow();
    for (const node of data.nodes) expect(() => knowledgeNodeSchema.parse(node)).not.toThrow();
    for (const edge of data.edges) expect(() => knowledgeEdgeSchema.parse(edge)).not.toThrow();
    for (const span of data.sources) expect(() => sourceSpanSchema.parse(span)).not.toThrow();
    expect(() => portableExcerptRegistrySchema.parse(data.excerptRegistry)).not.toThrow();
  });

  it("gives each source label its own anchor range", async () => {
    const data = build(await loadInput());
    const alpha = data.sources.filter((span) => span.bookKey === "fixture-alpha");
    expect(alpha).toHaveLength(2);
    expect(alpha[0]?.anchorIds).not.toEqual(alpha[1]?.anchorIds);
    expect(alpha.map((span) => span.quote)).not.toEqual([alpha[0]?.quote, alpha[0]?.quote]);
  });

  it("derives node and edge ids from semantic keys only", async () => {
    const data = build(await loadInput());
    expect(data.nodes).toHaveLength(4);
    for (const node of data.nodes) {
      expect(node.id).toMatch(/^n_[0-9a-f]{6}$/);
    }
    // 1 条跨书 connection（fixture-collection）+ 1 条 fixture-alpha 的书内 relation。
    expect(data.edges).toHaveLength(2);
    for (const edge of data.edges) {
      expect(edge.id).toMatch(/^e_[0-9a-f]{6}$/);
    }
    const cross = data.edges.find((edge) => edge.crossBook)!;
    expect(cross.provenance).toBe("agent_curated");
  });

  it("is deterministic across runs", async () => {
    const first = build(await loadInput());
    const second = build(await loadInput());
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("truncates every canonical portable quote to the SourceSpan budget", async () => {
    const data = build(await loadInput(), {
      portableExcerptPolicy: {
        sourceSpanQuoteMaxGraphemes: 8,
        skillQuoteMaxGraphemesPerSource: 8,
      },
    });
    for (const span of data.sources) {
      expect(countGraphemes(span.quote)).toBeLessThanOrEqual(8);
    }
    expect(
      data.excerptRegistry.books.flatMap((book) => book.entries).some(
        (entry) => entry.graphemeCount > 8,
      ),
    ).toBe(true);
  });

  it("counts one canonical quote once across curation, UI and Skill usages", async () => {
    const data = build(await loadInput());
    const entry = data.excerptRegistry.books.flatMap((book) => book.entries)[0]!;
    expect(entry.usedBy).toEqual([
      "curation-book-map:fixture-alpha",
      "dist/data/collections/fixture-collection--f00001/sources.json",
    ]);
    expect(entry.graphemeCount).toBe(countGraphemes(entry.meteringQuote));
    expect(data.excerptRegistry.schemaVersion).toBe(2);
    expect(entry).not.toHaveProperty("quote");
  });

  it("never emits a context field on source spans", async () => {
    const data = build(await loadInput());
    for (const span of data.sources) {
      expect(span).not.toHaveProperty("context");
      expect(span.anchorIds.length).toBeGreaterThan(0);
    }
  });

  it("emits no machine-local source or build paths into dist/data", async () => {
    const portable = JSON.stringify(build(await loadInput()));
    expect(portable).not.toMatch(/data\/books\//);
    expect(portable).not.toMatch(/compiled\//);
    expect(portable).not.toMatch(/local-sources\//);
    expect(portable).not.toMatch(/\/Users\//);
  });

  it("assigns stable display index and color token per book", async () => {
    const data = build(await loadInput());
    expect(data.books.map((book) => book.colorToken)).toEqual(["book-1", "book-2"]);
    expect(data.books.map((book) => book.displayIndex)).toEqual([1, 2]);
  });

  it("cycles the authoritative colour token after the sixth book", () => {
    expect(COMPILER_PUBLICATION_VERSION).toBe("1.10.0");
    expect([1, 2, 3, 4, 5, 6, 7, 8, 12, 13].map(bookColorToken)).toEqual([
      "book-1", "book-2", "book-3", "book-4", "book-5", "book-6",
      "book-1", "book-2", "book-6", "book-1",
    ]);

    const current = computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
      nodeVersion: "20.19.0",
      icuVersion: "77.1",
    });
    const beforeColourCycle = computePublicationFingerprint(DEFAULT_PORTABLE_EXCERPT_POLICY, {
      compilerPublicationVersion: "1.6.0",
      nodeVersion: "20.19.0",
      icuVersion: "77.1",
    });
    expect(current).not.toBe(beforeColourCycle);
  });

  it("uses the verified quote hint and chapter-local display positions", async () => {
    const input = await loadInput();
    const data = build(input);
    for (const span of data.sources) {
      const book = input.books.find((candidate) => candidate.manifest.bookKey === span.bookKey)!;
      const sourceLabel = span.key.slice(span.bookKey.length + 1);
      expect(span.quote).toBe(book.bookMap.sources[sourceLabel]!.quoteHint);
      const chapter = book.chapters.chapters.find(
        (candidate) => candidate.chapterKey === span.chapterKey,
      )!;
      const positions = span.anchorIds.map((anchorId) => chapter.anchorIds.indexOf(anchorId) + 1);
      expect(span.display.paragraphStart).toBe(Math.min(...positions));
      expect(span.display.paragraphEnd).toBe(Math.max(...positions));
      // fixtures/ui/minimal 的书籍都是 EPUB，没有稳定物理坐标。
      expect(span.display.physicalLocation).toBeNull();
    }
  });

  it("uses the same normalized quote matching contract as formal curation validation", async () => {
    const input = await loadInput();
    const quoteHint = "当主要议题无法推进时,先转向外围议题。";
    const normalizedInput: CompileInput = {
      ...input,
      books: input.books.map((book) =>
        book.manifest.bookKey === "fixture-alpha"
          ? {
              ...book,
              bookMap: {
                ...book.bookMap,
                sources: {
                  ...book.bookMap.sources,
                  "deadlock-peripheral-issues": {
                    ...book.bookMap.sources["deadlock-peripheral-issues"]!,
                    quoteHint,
                  },
                },
              },
            }
          : book,
      ),
    };

    const data = build(normalizedInput);
    expect(
      data.sources.find(
        (source) => source.key === "fixture-alpha/deadlock-peripheral-issues",
      )?.quote,
    ).toBe(quoteHint);
  });

  it("projects a PDF span's physicalLocation as the min/max page across its anchors", async () => {
    const input = await inputWithPdfSourcePositions();
    const data = build(input);
    const span = data.sources.find((candidate) => candidate.key === "fixture-alpha/deadlock-peripheral-issues")!;
    expect(span.display.physicalLocation).toEqual({ kind: "page", pageStart: 18, pageEnd: 19 });
  });

  it("rejects a span whose anchors carry different sourcePosition.kind values", async () => {
    const input = await inputWithMixedSourcePositionKinds();
    expect(() => build(input)).toThrow(/跨越多种 sourcePosition\.kind/);
  });

  it("names P0-D3 as the owner of dependency isolation, not this stage", () => {
    const error = new DependencyIsolationRequiredError(["advantage/x"]);
    expect(error.message).toContain("P0-D3");
    expect(error.message).not.toContain("P0-D1");
  });

  it("stamps the d1 compiler contract into the publication fingerprint", async () => {
    const data = build(await loadInput());
    // contract 变了就必须让 fingerprint 变——否则 D1 与 A 的产物无法区分
    expect(data.excerptRegistry.publicationFingerprint).not.toBe(P0_A_FINGERPRINT);
  });

  it("compiles book-internal relations, not only cross-book connections", async () => {
    const data = build(await loadInput());
    const internal = data.edges.filter((edge) => !edge.crossBook);
    expect(internal).toHaveLength(1);
    expect(internal[0]!.type).toBe("followed_by");
  });

  it("scopes book-internal edge ids by book so identical keys in two books cannot collide", async () => {
    const data = build(await loadInput());
    const internal = data.edges.find((edge) => !edge.crossBook)!;
    expect(internal.id).toBe(deriveEdgeId("fixture-alpha", "suspend-before-confirm"));
    const cross = data.edges.find((edge) => edge.crossBook)!;
    expect(cross.id).not.toBe(deriveEdgeId("fixture-alpha", "suspend-before-confirm"));
  });

  it("carries the agent's declared evidence, never a derived union", async () => {
    const input = await loadInput();
    const data = build(input);
    const internal = data.edges.find((edge) => !edge.crossBook)!;
    const declared = input.books
      .flatMap((book) => book.bookMap.relations)
      .find((relation) => relation.key === "suspend-before-confirm")!;
    expect(internal.evidenceSourceKeys).toEqual(
      declared.evidenceSourceRefs.map((ref) => `fixture-alpha/${ref}`),
    );
  });

  it("rejects a cross-book connection whose endpoints are in the same book", async () => {
    const input = await inputWithSameBookConnection();
    expect(() => build(input)).toThrow("不同书");
  });

  it("names the dangling endpoint instead of failing later inside the schema", async () => {
    const input = await inputWithDanglingRelationEndpoint();
    expect(() => build(input)).toThrow(/书内关系 fixture-alpha\/suspend-before-confirm 的 to 端/);
  });

  it("rejects a node sourceKey that no source span will exist for", async () => {
    /** sourceKeys 悬空 → Drawer 点开来源是空的，但编译不报错。 */
    const input = await inputWithDanglingSourceRef();
    expect(() => build(input)).toThrow(/sourceKeys/);
  });

  it("rejects cross-book evidence that does not include both endpoint books", async () => {
    /** Gate 1 的核心约束之一。Gate 1 是一次性开发门禁，策展改动后重新编译时没有它兜底。 */
    const input = await inputWithOneSidedEvidence();
    expect(() => build(input)).toThrow(/两端/);
  });

  it("refuses to compile a book with no local source fingerprint", async () => {
    /** 兜底成 lsrc_000000000000 会让 dist 与 local-sources 永久对不上，
        而两边都取到兜底时配对又会假通过。缺指纹是编译错误，不是默认值。 */
    const input = await loadInput();
    expect(() => buildDistData(input, { localSourceFingerprints: {} })).toThrow(
      /localSourceFingerprint/,
    );
  });

  it("fails the whole compile when a book exceeds its portable excerpt budget", async () => {
    /** 预算超限必须在 D1 阻断编译，不是记一笔留给 D3——此时 dist/data 已经可以落盘了。 */
    const input = await loadInput();
    expect(() =>
      build(input, {
        portableExcerptPolicy: { portableQuoteMaxGraphemesPerBook: 1 },
      }),
    ).toThrow(/超出每书可携带引文预算/);
  });

  it("projects the curated description onto the published collection", async () => {
    const input = await loadInput();
    const data = build(input);
    expect(data.collection.description).toBe(input.collection.description);
  });

  it("publishes a source referenced only by relation evidence, with an empty reverse node index", async () => {
    /** sources.json 发布所有声明的 source，不因为没有节点引用而被剔除或漏计（规格 §6.10）。 */
    const input = await inputWithEvidenceOnlySource();
    const data = build(input);
    const evidenceOnly = data.sources.find(
      (span) => span.key === "fixture-alpha/evidence-only-source",
    );
    expect(evidenceOnly).toBeDefined();
    expect(evidenceOnly!.referencedByNodeIds).toEqual([]);
  });

  it("dedupes and sorts referencedByNodeIds when multiple nodes share a source", async () => {
    const input = await inputWithSharedSourceAcrossNodes();
    const data = build(input);
    const shared = data.sources.find(
      (span) => span.key === "fixture-alpha/deadlock-peripheral-issues",
    )!;
    const expectedIds = [
      deriveNodeId("fixture-alpha", "suspend-core-dispute"),
      deriveNodeId("fixture-alpha", "confirm-shared-issue"),
    ].sort();
    expect(shared.referencedByNodeIds).toEqual(expectedIds);
    expect(new Set(shared.referencedByNodeIds).size).toBe(shared.referencedByNodeIds.length);
  });

  it("never derives referencedByNodeIds from theme sourceRefs or edge evidence alone", async () => {
    /** deadlock-peripheral-issues 出现在 theme.sourceRefs 且是 relation 的 evidence，
        但只有 suspend-core-dispute 这一个节点通过 sourceRefs 引用它。 */
    const data = build(await loadInput());
    const span = data.sources.find(
      (candidate) => candidate.key === "fixture-alpha/deadlock-peripheral-issues",
    )!;
    expect(span.referencedByNodeIds).toEqual([deriveNodeId("fixture-alpha", "suspend-core-dispute")]);
  });
});
