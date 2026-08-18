import { describe, expect, it } from "vitest";
import type { BookRuntime } from "@bkg/schema/src/book-runtime.js";
import type { CollectionOverview } from "@bkg/schema/src/collection-overview.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { Collection } from "@bkg/schema/src/runtime.js";
import { buildCollectionOverviewModel } from "./collection-overview-model.js";

const ROUTE_KEY = "strict-overview--a1b2c3";

const COLLECTION: Collection = {
  id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  name: "严格概览",
  description: "用于测试纯投影模型。",
  slug: "strict-overview",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "strict-overview",
  skillBrowsePath: "dist/skills/strict-overview--a1b2c3",
  bookKeys: ["book-a", "book-b"],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 2,
};

const NODES: readonly KnowledgeNode[] = [
  {
    id: "n_a1",
    type: "method",
    title: "开局动作",
    summary: "书 A 的第一个节点。",
    bookKey: "book-a",
    sourceKeys: ["book-a/s1"],
    provenance: "author_explicit",
    titleSource: "author_term",
  },
  {
    id: "n_a2",
    type: "claim",
    title: "让步节奏",
    summary: "书 A 的第二个节点。",
    bookKey: "book-a",
    sourceKeys: ["book-a/s2"],
    provenance: "author_implied",
    titleSource: "curated_label",
  },
  {
    id: "n_b1",
    type: "principle",
    title: "利益识别",
    summary: "书 B 的第一个节点。",
    bookKey: "book-b",
    sourceKeys: ["book-b/s1"],
    provenance: "author_explicit",
    titleSource: "author_term",
  },
  {
    id: "n_b2",
    type: "condition",
    title: "组织约束",
    summary: "书 B 的第二个节点。",
    bookKey: "book-b",
    sourceKeys: ["book-b/s2"],
    provenance: "author_implied",
    titleSource: "curated_label",
  },
  {
    id: "n_synthesis",
    type: "principle",
    title: "综合结论",
    summary: "跨书综合节点，不属于任何一本书。",
    bookKey: null,
    sourceKeys: [],
    provenance: "ai_synthesis",
    titleSource: "curated_label",
    supportedBy: ["n_a1", "n_b1"],
  },
];

function makeBook(
  key: "book-a" | "book-b",
  displayIndex: number,
  title: string,
  nodeIds: readonly string[],
  themes: BookRuntime["themes"],
): BookRuntime {
  return {
    schemaVersion: 3,
    key,
    displayIndex,
    title,
    fullTitle: `${title}：完整书名`,
    author: `作者 ${key.slice(-1).toUpperCase()}`,
    language: "zh-CN",
    focusSummary: `${title} 的重点摘要。`,
    colorToken: `book-${displayIndex}`,
    localSourceFingerprint: `lsrc_${key === "book-a" ? "a1b2c3" : "d4e5f6"}`,
    outline: [
      { chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" },
      { chapterKey: "ch02", title: "第二章", order: 2, digestPath: null, digestState: "unavailable" },
    ],
    themes,
    nodeIds: [...nodeIds],
    internalEdgeIds: [],
    canvas: {
      layout: "containers",
      groups: [
        { id: `${key}-g1`, key: `${key}-group-1`, bookKey: key, parentGroupId: null, title: "书籍", order: 1, kind: "book", placement: null, nodeIds: [] },
        { id: `${key}-g2`, key: `${key}-group-2`, bookKey: key, parentGroupId: null, title: "主题", order: 2, kind: "book", placement: null, nodeIds: [] },
      ],
      positions: {},
      edgeIds: [],
    },
  };
}

const BOOK_A = makeBook("book-a", 1, "书 A", ["n_a1", "n_a2"], [
  { key: "opening", title: "开局", summary: "书 A 的开局主题。", nodeIds: ["n_a1"] },
  { key: "concessions", title: "让步", summary: "书 A 的让步主题。", nodeIds: ["n_a2"] },
]);

const BOOK_B = makeBook("book-b", 2, "书 B", ["n_b1", "n_b2"], [
  { key: "interests", title: "利益", summary: "书 B 的利益主题。", nodeIds: ["n_b1"] },
  { key: "constraints", title: "约束", summary: "书 B 的约束主题。", nodeIds: ["n_b2"] },
]);

const EDGES: readonly KnowledgeEdge[] = [
  {
    id: "e_c1",
    from: "n_a1",
    to: "n_b1",
    type: "complementary_combination",
    explanation: "开局与利益识别互补。",
    evidenceSourceKeys: ["book-a/s1", "book-b/s1"],
    provenance: "agent_curated",
    crossBook: true,
  },
  {
    id: "e_c2",
    from: "n_a2",
    to: "n_b1",
    type: "supports",
    explanation: "让步节奏支持利益识别。",
    evidenceSourceKeys: ["book-a/s2", "book-b/s1"],
    provenance: "agent_curated",
    crossBook: true,
  },
];

const OVERVIEW: CollectionOverview = {
  schemaVersion: 2,
  routeKey: ROUTE_KEY,
  themeCoverage: [
    { bookKey: "book-a", key: "opening", title: "开局", summary: "书 A 的开局主题。", nodeCount: 1, nodeIds: ["n_a1"] },
    { bookKey: "book-a", key: "concessions", title: "让步", summary: "书 A 的让步主题。", nodeCount: 1, nodeIds: ["n_a2"] },
    { bookKey: "book-b", key: "interests", title: "利益", summary: "书 B 的利益主题。", nodeCount: 1, nodeIds: ["n_b1"] },
    { bookKey: "book-b", key: "constraints", title: "约束", summary: "书 B 的约束主题。", nodeCount: 1, nodeIds: ["n_b2"] },
  ],
  connections: [
    {
      connectionKey: "c1",
      edgeId: "e_c1",
      title: "开局连接利益",
      type: "complementary_combination",
      explanation: "第一条连接。",
      bookKeys: ["book-a", "book-b"],
      nodeIds: ["n_a1", "n_b1"],
      target: { type: "canvas", viewKey: "knowledge-canvas", presetKey: "bridge-view" },
    },
    {
      connectionKey: "c2",
      edgeId: "e_c2",
      title: "让步支持利益",
      type: "supports",
      explanation: "第二条连接。",
      bookKeys: ["book-a", "book-b"],
      nodeIds: ["n_a2", "n_b1"],
      target: null,
    },
  ],
  recommendedConnectionKeys: ["c2", "c1"],
};

function input(overrides: Partial<{
  collection: Collection;
  overview: CollectionOverview;
  books: readonly BookRuntime[];
  nodes: readonly KnowledgeNode[];
  edges: readonly KnowledgeEdge[];
}> = {}) {
  return {
    collection: COLLECTION,
    overview: OVERVIEW,
    books: [BOOK_B, BOOK_A],
    nodes: NODES,
    edges: EDGES,
    ...overrides,
  };
}

describe("buildCollectionOverviewModel", () => {
  it("projects books in collection.bookKeys order and preserves every book", () => {
    const model = buildCollectionOverviewModel(input());

    expect(model.books.map((book) => book.key)).toEqual(["book-a", "book-b"]);
    expect(model.books).toHaveLength(2);
    expect(model.books[0]).toMatchObject({
      key: "book-a",
      chapterCount: 2,
      nodeCount: 2,
      href: "/collections/strict-overview--a1b2c3/books/book-a",
    });
  });

  it("requires the exact BookRuntime theme inventory and authored fields", () => {
    const cases: Array<[string, CollectionOverview["themeCoverage"]]> = [
      ["extra", [...OVERVIEW.themeCoverage, { ...OVERVIEW.themeCoverage[0]! }]],
      ["missing", OVERVIEW.themeCoverage.slice(0, -1)],
      ["duplicate", [OVERVIEW.themeCoverage[0]!, OVERVIEW.themeCoverage[0]!, ...OVERVIEW.themeCoverage.slice(1)]],
      ["reordered-only", [OVERVIEW.themeCoverage[1]!, OVERVIEW.themeCoverage[0]!, ...OVERVIEW.themeCoverage.slice(2)]],
      ["wrong-summary", OVERVIEW.themeCoverage.map((theme, index) => index === 0 ? { ...theme, summary: "伪造摘要。" } : theme)],
      ["wrong-node", OVERVIEW.themeCoverage.map((theme, index) => index === 0 ? { ...theme, nodeIds: ["n_a2"] } : theme)],
    ];

    for (const [label, themeCoverage] of cases) {
      expect(() => buildCollectionOverviewModel(input({ overview: { ...OVERVIEW, themeCoverage } })), label).toThrow(/theme|主题|覆盖/iu);
    }
  });

  it("requires the BookRuntime key set to equal collection.bookKeys", () => {
    expect(() => buildCollectionOverviewModel(input({ books: [BOOK_A] }))).toThrow(/BookRuntime|book|书/iu);
    expect(() => buildCollectionOverviewModel(input({ books: [BOOK_A, BOOK_B, { ...BOOK_A, key: "book-c" }] }))).toThrow(/BookRuntime|book|书/iu);
  });

  it("resolves connection references and validates its edge pair, type, and endpoint books", () => {
    expect(() => buildCollectionOverviewModel(input({
      overview: { ...OVERVIEW, connections: [{ ...OVERVIEW.connections[0]!, nodeIds: ["n_a1", "n_b2"] }, OVERVIEW.connections[1]!] },
    }))).toThrow(/connection|连接|node|节点|edge|边/iu);
    expect(() => buildCollectionOverviewModel(input({
      overview: { ...OVERVIEW, connections: [{ ...OVERVIEW.connections[0]!, type: "supports" }, OVERVIEW.connections[1]!] },
    }))).toThrow(/connection|连接|type|关系/iu);
    expect(() => buildCollectionOverviewModel(input({
      overview: { ...OVERVIEW, connections: [{ ...OVERVIEW.connections[0]!, bookKeys: ["book-a", "book-a"] }, OVERVIEW.connections[1]!] },
    }))).toThrow(/connection|连接|book|书/iu);
    expect(() => buildCollectionOverviewModel(input({
      overview: { ...OVERVIEW, connections: [{ ...OVERVIEW.connections[0]!, edgeId: "e_missing" }, OVERVIEW.connections[1]!] },
    }))).toThrow(/connection|连接|edge|边/iu);
    expect(() => buildCollectionOverviewModel(input({
      overview: { ...OVERVIEW, connections: [OVERVIEW.connections[0]!, { ...OVERVIEW.connections[1]!, connectionKey: "c1" }] },
    }))).toThrow(/connection|连接|key|重复/iu);
  });

  it("requires every BookRuntime nodeId to resolve to a node owned by that book", () => {
    const crossBookBook = {
      ...BOOK_A,
      nodeIds: ["n_a1", "n_b1"],
    };
    const crossBookOverview = {
      ...OVERVIEW,
      themeCoverage: OVERVIEW.themeCoverage.map((theme) =>
        theme.bookKey === "book-a" && theme.key === "concessions" ? { ...theme, nodeIds: ["n_b1"] } : theme,
      ),
    };
    expect(() => buildCollectionOverviewModel(input({
      books: [BOOK_B, crossBookBook],
      overview: crossBookOverview,
    }))).toThrow(/BookRuntime|节点|所属书籍|bookKey/iu);

    const unownedBook = {
      ...BOOK_A,
      nodeIds: ["n_a1", "n_synthesis"],
    };
    const unownedOverview = {
      ...OVERVIEW,
      themeCoverage: OVERVIEW.themeCoverage.map((theme) =>
        theme.bookKey === "book-a" && theme.key === "concessions" ? { ...theme, nodeIds: ["n_synthesis"] } : theme,
      ),
    };
    expect(() => buildCollectionOverviewModel(input({
      books: [BOOK_B, unownedBook],
      overview: unownedOverview,
    }))).toThrow(/BookRuntime|节点|所属书籍|null/iu);
  });

  it("keeps overview connection authority order, ignores recommendations, and projects targets", () => {
    const model = buildCollectionOverviewModel(input());

    expect(model.connections.map((connection) => connection.key)).toEqual(["c1", "c2"]);
    expect(model.connections[0]).toMatchObject({
      bookTitles: ["书 A", "书 B"],
      nodeTitles: ["开局动作", "利益识别"],
      href: "/collections/strict-overview--a1b2c3/explore/knowledge-canvas?preset=bridge-view",
    });
    expect(model.connections[1]!.href).toBeNull();
    expect(buildCollectionOverviewModel(input({ overview: { ...OVERVIEW, recommendedConnectionKeys: [] } })).connections.map((connection) => connection.key)).toEqual(["c1", "c2"]);
  });

  it("derives connected theme state and counts only BookRuntime nodes in the node tally", () => {
    const model = buildCollectionOverviewModel(input());

    expect(model.books.flatMap((book) => book.themes.map((theme) => [theme.key, theme.isConnected]))).toEqual([
      ["opening", true],
      ["concessions", true],
      ["interests", true],
      ["constraints", false],
    ]);
    expect(model.tally).toEqual({
      bookCount: 2,
      themeCount: 4,
      nodeCount: 4,
      connectionCount: 2,
      connectedThemeCount: 3,
      connectedNodeCount: 3,
    });
  });

  it("projects all nine books without a display limit", () => {
    const books = Array.from({ length: 9 }, (_, index) => {
      const key = `book-${index + 1}`;
      const nodeId = `n_book_${index + 1}`;
      return { ...BOOK_A, key, displayIndex: index + 1, title: `书 ${index + 1}`, nodeIds: [nodeId], themes: [{ ...BOOK_A.themes[0]!, nodeIds: [nodeId] }] };
    });
    const collection = { ...COLLECTION, bookKeys: books.map((book) => book.key) };
    const nodes = books.map((book, index) => ({ ...NODES[0]!, id: `n_book_${index + 1}`, bookKey: book.key, sourceKeys: [`${book.key}/s1`] }));
    const model = buildCollectionOverviewModel(input({
      collection,
      books: [...books].reverse(),
      nodes,
      overview: { ...OVERVIEW, themeCoverage: books.map((book, index) => ({ bookKey: book.key, key: "opening", title: "开局", summary: "书 A 的开局主题。", nodeCount: 1, nodeIds: [`n_book_${index + 1}`] })), connections: [], recommendedConnectionKeys: [] },
    }));

    expect(model.books).toHaveLength(9);
    expect(model.books.map((book) => book.key)).toEqual(books.map((book) => book.key));
  });

  it("rejects a single-book collection so the loader can own redirect behavior", () => {
    expect(() => buildCollectionOverviewModel(input({ collection: { ...COLLECTION, bookKeys: ["book-a"] } }))).toThrow(/单书|多书|multiple|book/iu);
  });
});
