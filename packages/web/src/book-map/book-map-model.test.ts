// @vitest-environment node
import type { BookRuntime, Collection, KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { buildBookMapReadingModel, type BookMapProjectionInput } from "./book-map-model.js";

const routeKey = "fixture--f00001";

function book(overrides: Partial<BookRuntime> = {}): BookRuntime {
  return {
    schemaVersion: 3,
    key: "alpha",
    displayIndex: 1,
    title: "Alpha",
    fullTitle: "Alpha full title",
    author: "Author",
    language: "en-US",
    focusSummary: "A focused reading map.",
    colorToken: "book-1",
    localSourceFingerprint: "lsrc_alpha",
    outline: [
      { chapterKey: "ch01", title: "Chapter one", order: 1, digestPath: "books/alpha/ch01.json", digestState: "ready" },
      { chapterKey: "ch02", title: "Chapter two", order: 2, digestPath: null, digestState: "unavailable" },
      { chapterKey: "ch03", title: "Chapter three", order: 3, digestPath: "books/alpha/ch03.json", digestState: "ready" },
      { chapterKey: "ch04", title: "Chapter four", order: 4, digestPath: null, digestState: "unavailable" },
    ],
    themes: [
      { key: "first-theme", title: "First theme", summary: "First summary", nodeIds: ["n_alpha_a", "n_alpha_b"] },
      { key: "second-theme", title: "Second theme", summary: "Second summary", nodeIds: ["n_alpha_c"] },
    ],
    nodeIds: ["n_alpha_a", "n_alpha_b", "n_alpha_c"],
    internalEdgeIds: [],
    canvas: { layout: "containers", groups: [], positions: {}, edgeIds: [] },
    ...overrides,
  } as BookRuntime;
}

function node(id: string, sourceKeys: readonly string[], overrides: Partial<KnowledgeNode> = {}): KnowledgeNode {
  return {
    id,
    type: "claim",
    title: id,
    summary: `${id} summary`,
    bookKey: "alpha",
    sourceKeys: [...sourceKeys],
    provenance: "author_explicit",
    titleSource: "author_term",
    ...overrides,
  } as KnowledgeNode;
}

function source(key: string, chapterKey: string, start: number, end = start): SourceSpan {
  return {
    key,
    bookKey: "alpha",
    chapterKey,
    anchorIds: [`pa_${key.replace(/[^a-z0-9]/gu, "")}`],
    quote: `${key} quote`,
    display: { chapterLabel: chapterKey, paragraphStart: start, paragraphEnd: end, physicalLocation: null },
    referencedByNodeIds: [],
  };
}

function collection(bookKeys: readonly string[] = ["alpha"]): Collection {
  return {
    id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
    name: "Fixture",
    description: "Fixture collection",
    slug: "fixture",
    routeKey,
    contentLocale: "en-US",
    skillName: "fixture",
    skillBrowsePath: `dist/skills/${routeKey}`,
    bookKeys: [...bookKeys],
    defaultCanvasPresetKey: "full-graph",
    sourceMaintenanceStatus: null,
    schemaVersion: 1,
  };
}

function viewIndex(books: readonly BookRuntime[] = [book()]): ViewIndex {
  const primaryBook = books[0]!;
  const fullGraphNodeIds = [...new Set(books.flatMap((entry) => entry.nodeIds))];
  return {
    schemaVersion: 2,
    routeKey,
    books: books
      .map((entry) => ({ bookKey: entry.key, title: entry.title, displayIndex: entry.displayIndex }))
      .sort((left, right) => left.displayIndex - right.displayIndex || left.bookKey.localeCompare(right.bookKey)),
    totalNodeCount: fullGraphNodeIds.length,
    entries: [
      {
        viewKey: "knowledge-canvas",
        presetKey: "full-graph",
        type: "canvas",
        kind: "full-graph",
        title: "Full graph",
        priority: 0,
        requiredForRelease: true,
        quickAccess: true,
        conclusion: null,
        reason: "All books",
        bookKeys: books.map((entry) => entry.key),
        nodeIds: fullGraphNodeIds,
        nodeCount: fullGraphNodeIds.length,
        relationTypes: [],
      },
      {
        viewKey: "knowledge-canvas",
        presetKey: "authored-view",
        type: "canvas",
        kind: "curated",
        title: "Authored view",
        priority: 1,
        requiredForRelease: false,
        quickAccess: true,
        conclusion: "An authored conclusion.",
        reason: "A focused view",
        bookKeys: [primaryBook.key],
        nodeIds: ["n_alpha_a"],
        nodeCount: 1,
        relationTypes: [],
      },
    ],
  } as ViewIndex;
}

function input(overrides: Partial<BookMapProjectionInput> = {}): BookMapProjectionInput {
  const activeBook = book();
  return {
    routeKey,
    collection: collection(),
    activeBook,
    books: [activeBook],
    nodes: [
      node("n_alpha_a", ["s_a1", "s_a3"]),
      node("n_alpha_b", ["s_b1"]),
      node("n_alpha_c", ["s_c3"], { title: "形成行动" }),
    ],
    sources: [
      source("s_a1", "ch01", 4, 5),
      source("s_a3", "ch03", 8),
      source("s_b1", "ch01", 2),
      source("s_c3", "ch03", 10, 12),
    ],
    relations: [],
    viewIndex: viewIndex([activeBook]),
    ...overrides,
  };
}

describe("buildBookMapReadingModel", () => {
  it("projects chapters in outline order, keeps a cross-chapter node once, and emits gaps", () => {
    const model = buildBookMapReadingModel(input());
    const theme = model.themes.find((entry) => entry.key === "first-theme")!;

    expect(theme.coverageRuns).toEqual([
      { startOrder: 1, endOrder: 1 },
      { startOrder: 3, endOrder: 3 },
    ]);
    expect(theme.rows.map((row) => row.kind)).toEqual(["chapter", "gap", "chapter"]);
    const firstRow = theme.rows[0]!;
    expect(firstRow.kind === "chapter" && firstRow.nodes.map((entry) => entry.nodeId)).toEqual([
      "n_alpha_a",
      "n_alpha_b",
    ]);
    expect(firstRow.kind === "chapter" && firstRow.nodes[0]!.spansChapters).toEqual(["ch01", "ch03"]);
    expect(firstRow.kind === "chapter" && firstRow.nodes[0]!.sourceLocations).toEqual([
      { sourceKey: "s_a1", chapterKey: "ch01", chapterTitle: "Chapter one", paragraphStart: 4, paragraphEnd: 5 },
      { sourceKey: "s_a3", chapterKey: "ch03", chapterTitle: "Chapter three", paragraphStart: 8, paragraphEnd: 8 },
    ]);
    expect(theme.rows[2]).toMatchObject({ kind: "chapter", chapterKey: "ch03", nodes: [] });
  });

  it("renders a non-contiguous theme as chapter rows separated by a gap", () => {
    const activeBook = book({
      themes: [{ key: "sparse-theme", title: "Sparse", summary: "Sparse", nodeIds: ["n_alpha_a", "n_alpha_c"] }],
      nodeIds: ["n_alpha_a", "n_alpha_c"],
    });
    const result = buildBookMapReadingModel(input({
      activeBook,
      books: [activeBook],
      collection: collection(),
      viewIndex: viewIndex([activeBook]),
      nodes: [node("n_alpha_a", ["s_a1"]), node("n_alpha_c", ["s_c3"])],
      sources: [source("s_a1", "ch01", 1), source("s_c3", "ch03", 3)],
    }));
    const rows = result.themes[0]!.rows;
    expect(rows.map((row) => row.kind)).toEqual(["chapter", "gap", "chapter"]);
    expect(rows[1]).toEqual({ kind: "gap", fromChapterKey: "ch01", toChapterKey: "ch03", missingChapterKeys: ["ch02"] });
  });

  it("preserves digest descriptor nullability without reading a digest body", () => {
    const model = buildBookMapReadingModel(input());
    expect(model.nodeIds).toEqual(["n_alpha_a", "n_alpha_b", "n_alpha_c"]);
    const row = model.themes[0]!.rows.find((entry) => entry.kind === "chapter")!;
    expect(row.kind === "chapter" && row.digest).toEqual({ chapterKey: "ch01", digestState: "ready", digestPath: "books/alpha/ch01.json" });
    const unavailableBook = book({
      outline: book().outline.map((entry) => entry.chapterKey === "ch01" ? { ...entry, digestPath: null, digestState: "unavailable" as const } : entry),
    });
    const unavailable = buildBookMapReadingModel(input({ activeBook: unavailableBook, books: [unavailableBook], viewIndex: viewIndex([unavailableBook]) }));
    expect(unavailable.themes[0]!.rows.find((entry) => entry.kind === "chapter")!.digest).toEqual({ chapterKey: "ch01", digestState: "unavailable", digestPath: null });
    expect(model).not.toHaveProperty("digestBody");
  });

  it("does not depend on collection node/source/relation insertion order", () => {
    const base = input({
      relations: [{
        id: "e_internal",
        from: "n_alpha_a",
        to: "n_alpha_b",
        type: "supports",
        explanation: "A supports B.",
        evidenceSourceKeys: ["s_a1", "s_b1"],
        provenance: "author_explicit",
        crossBook: false,
      } as KnowledgeEdge],
    });
    const reversed = {
      ...base,
      nodes: [...base.nodes].reverse(),
      sources: [...base.sources].reverse(),
      relations: [...base.relations].reverse(),
    };
    expect(buildBookMapReadingModel(reversed)).toEqual(buildBookMapReadingModel(base));
  });

  it("requires collection, roster, and ViewIndex books to use one canonical order", () => {
    const alpha = book();
    const beta = { ...book(), key: "beta", title: "Beta", displayIndex: 2, colorToken: "book-2" as const };
    const books = [alpha, beta];
    const valid = input({ collection: collection(["alpha", "beta"]), books, viewIndex: viewIndex(books) });
    expect(buildBookMapReadingModel(valid).book.bookKey).toBe("alpha");
    expect(buildBookMapReadingModel({ ...valid, books: [beta, alpha] }).book.bookKey).toBe("alpha");
    expect(buildBookMapReadingModel({ ...valid, collection: collection(["beta", "alpha"]) }).book.bookKey).toBe("alpha");
    expect(() => buildBookMapReadingModel({
      ...valid,
      viewIndex: { ...valid.viewIndex, books: [...valid.viewIndex.books].reverse() },
    })).toThrow();
  });

  it("retains relation direction/type and creates only ViewIndex-backed authored links", () => {
    const relation: KnowledgeEdge = {
      id: "e_alpha_beta",
      from: "n_alpha_a",
      to: "n_alpha_c",
      type: "supports",
      explanation: "A supports C.",
      evidenceSourceKeys: ["s_a1", "s_c3"],
      provenance: "agent_curated",
      crossBook: false,
    };
    const model = buildBookMapReadingModel(input({ relations: [relation] }));
    const nodeModel = model.themes[0]!.rows.find((entry) => entry.kind === "chapter")!.nodes.find((entry) => entry.nodeId === "n_alpha_a")!;
    expect(nodeModel.relationAnnotations).toEqual([
      expect.objectContaining({ edgeId: "e_alpha_beta", fromNodeId: "n_alpha_a", toNodeId: "n_alpha_c", otherNodeId: "n_alpha_c", otherNodeTitle: "形成行动", type: "supports", direction: "from" }),
    ]);
    expect(model.authoredViewLinks.map((entry) => entry.viewKey)).toEqual(["knowledge-canvas"]);
    expect(model.authoredViewLinks[0]!.href).toBe(`/collections/${routeKey}/explore/knowledge-canvas?preset=authored-view`);
  });

  it("allows an authored Canvas entry to include a collection synthesis node", () => {
    const synthesisNode = node("n_synthesis", [], {
      bookKey: null,
      provenance: "ai_synthesis",
      supportedBy: ["n_alpha_a"],
    });
    const index = viewIndex();
    const fullGraph = index.entries[0]!;
    const authored = index.entries[1]!;
    const model = buildBookMapReadingModel(input({
      nodes: [...input().nodes, synthesisNode],
      viewIndex: {
        ...index,
        totalNodeCount: 4,
        entries: [
          { ...fullGraph, nodeIds: [...fullGraph.nodeIds, synthesisNode.id], nodeCount: 4 },
          { ...authored, nodeIds: [...authored.nodeIds, synthesisNode.id], nodeCount: 2 },
        ],
      } as ViewIndex,
    }));

    expect(model.authoredViewLinks[0]!.nodeIds).toContain(synthesisNode.id);
  });

  it("rejects a relation endpoint that is absent from the full-graph entry", () => {
    const relation: KnowledgeEdge = {
      id: "e_not_in_full_graph",
      from: "n_alpha_a",
      to: "n_alpha_c",
      type: "supports",
      explanation: "A supports C.",
      evidenceSourceKeys: ["s_a1", "s_c3"],
      provenance: "author_explicit",
      crossBook: false,
    };
    const index = viewIndex();
    const fullGraph = index.entries[0]!;
    expect(() => buildBookMapReadingModel(input({
      relations: [relation],
      viewIndex: { ...index, entries: [{ ...fullGraph, nodeIds: ["n_alpha_a"], nodeCount: 1 }, index.entries[1]!] } as ViewIndex,
    }))).toThrow(/full-graph/);
  });

  it.each([
    ["missing presetKey", { presetKey: undefined }],
    ["illegal canvas viewKey", { viewKey: "not-knowledge-canvas" }],
    ["unknown entry book", { bookKeys: ["foreign"] }],
    ["unknown entry node", { nodeIds: ["n_missing"] }],
    ["inconsistent nodeCount", { nodeCount: 2 }],
    ["duplicate full graph identity", { presetKey: "full-graph", conclusion: null }],
  ] as const)("rejects malformed authored ViewIndex entry: %s", (_label, change) => {
    const index = viewIndex();
    const authored = index.entries[1]!;
    const malformed = { ...authored, ...change } as ViewIndex["entries"][number];
    const entries = [index.entries[0]!, malformed];
    expect(() => buildBookMapReadingModel(input({ viewIndex: { ...index, entries } as ViewIndex }))).toThrow();
  });

  it.each([
    ["duplicate theme keys", () => ({ activeBook: book({ themes: [book().themes[0]!, book().themes[0]!] }) })],
    ["duplicate node membership", () => ({ activeBook: book({ themes: [book().themes[0]!, { ...book().themes[1]!, nodeIds: ["n_alpha_a"] }] }) })],
    ["unknown source", () => ({ nodes: [node("n_alpha_a", ["missing"])] })],
    ["foreign source", () => ({ sources: [source("s_a1", "ch01", 1), { ...source("s_foreign", "ch01", 1), bookKey: "foreign" }] })],
    ["unknown chapter", () => ({ sources: [source("s_a1", "ch99", 1)] })],
    ["negative paragraph range", () => ({ sources: [source("s_a1", "ch01", -1)] })],
    ["reversed paragraph range", () => ({ sources: [source("s_a1", "ch01", 4, 3)] })],
    ["duplicate outline order", () => ({ activeBook: book({ outline: book().outline.map((entry, index) => index === 1 ? { ...entry, order: 1 } : entry) }) })],
    ["dangling relation", () => ({ relations: [{ id: "e_dangling", from: "n_missing", to: "n_alpha_a", type: "supports", explanation: "x", evidenceSourceKeys: ["s_a1"], provenance: "agent_curated", crossBook: false } as KnowledgeEdge] })],
    ["crossBook mismatch", () => ({ relations: [{ id: "e_wrong_cross_book", from: "n_alpha_a", to: "n_alpha_b", type: "supports", explanation: "x", evidenceSourceKeys: ["s_a1"], provenance: "author_explicit", crossBook: true } as KnowledgeEdge] })],
    ["evidence from a non-endpoint book", () => {
      const beta = { ...book(), key: "beta", title: "Beta", displayIndex: 2, colorToken: "book-2" as const };
      return {
        collection: collection(["alpha", "beta"]),
        books: [book(), beta],
        viewIndex: viewIndex([book(), beta]),
        sources: [...input().sources, { ...source("s_beta", "ch01", 1), bookKey: "beta" }],
        relations: [{ id: "e_wrong_evidence", from: "n_alpha_a", to: "n_alpha_b", type: "supports", explanation: "x", evidenceSourceKeys: ["s_beta"], provenance: "author_explicit", crossBook: false } as KnowledgeEdge],
      };
    }],
    ["missing roster book", () => ({ collection: collection(["alpha", "beta"]) })],
    ["extra roster book", () => ({ books: [book(), { ...book(), key: "beta", displayIndex: 2, title: "Beta" }] })],
    ["duplicate roster identity", () => ({ books: [book(), book()] })],
    ["mismatched ViewIndex identity", () => ({ viewIndex: { ...viewIndex(), books: [{ bookKey: "alpha", title: "Wrong title", displayIndex: 1 }] } as ViewIndex })],
  ] as const)("rejects %s", (_label, makeOverrides) => {
    expect(() => buildBookMapReadingModel(input(makeOverrides()))).toThrow();
  });
});
