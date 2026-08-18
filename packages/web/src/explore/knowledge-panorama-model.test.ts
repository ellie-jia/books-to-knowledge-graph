import { describe, expect, it } from "vitest";
import type { BookRuntime, CanvasRuntimePreset, KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import { buildPanoramaModel, defaultPanoramaSelection, updatePanoramaSelection } from "./knowledge-panorama-model.js";

const books: BookRuntime[] = Array.from({ length: 9 }, (_, index) => {
  const key = `book-${index + 1}`;
  const firstTheme = index < 2 ? "shared" : `theme-${index + 1}`;
  const themes = index === 0
    ? [
      { key: firstTheme, title: "共享主题", summary: "共享主题摘要。", nodeIds: [`n-${index + 1}-a`] },
      { key: "unique-a", title: "独有主题", summary: "独有主题摘要。", nodeIds: [`n-${index + 1}-b`] },
    ]
    : [{ key: firstTheme, title: index === 1 ? "共享主题" : `主题 ${index + 1}`, summary: "主题摘要。", nodeIds: [`n-${index + 1}-a`] }];
  return {
    schemaVersion: 3,
    key,
    displayIndex: index + 1,
    title: `Book ${index + 1}`,
    fullTitle: `Book ${index + 1} Full`,
    author: "Author",
    language: "zh-CN",
    focusSummary: "摘要。",
    colorToken: `book-${(index % 5) + 1}` as BookRuntime["colorToken"],
    localSourceFingerprint: "lsrc_panorama",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes,
    nodeIds: themes.flatMap((theme) => theme.nodeIds),
    internalEdgeIds: [],
    canvas: { layout: "containers", groups: [], positions: {}, edgeIds: [] },
  };
});

const nodes: KnowledgeNode[] = books.flatMap((book) => book.nodeIds.map((id) => ({
  id,
  type: "claim",
  title: id,
  summary: "概要。",
  bookKey: book.key,
  sourceKeys: [`${book.key}/s1`],
  provenance: "author_explicit",
  titleSource: "curated_label",
} as KnowledgeNode)));

function groupsForBooks(): CanvasRuntimePreset["groups"] {
  return books.flatMap((book, index) => [
    { id: `container-${book.key}`, key: book.key, bookKey: book.key, parentGroupId: null, title: book.title, order: index + 1, kind: "book" as const, placement: null, nodeIds: [] },
    ...book.themes.map((theme, themeIndex) => ({ id: `group-${book.key}-${theme.key}`, key: theme.key, bookKey: book.key, parentGroupId: `container-${book.key}`, title: theme.title, order: themeIndex + 1, kind: "semantic" as const, placement: null, nodeIds: [...theme.nodeIds] })),
  ]);
}

const preset: CanvasRuntimePreset = {
  key: "full-graph",
  kind: "full-graph",
  title: "完整全景",
  reason: "全量。",
  priority: 0,
  requiredForRelease: true,
  groups: groupsForBooks(),
  focusNodeIds: [],
  highlightEdgeIds: [],
  layoutEdgeIds: ["e-supports", "e-complementary"],
  supportLinks: [],
  positions: Object.fromEntries(nodes.map((node, index) => [node.id, { x: index, y: 0 }])),
  fitNodeIds: nodes.map((node) => node.id),
  fitPadding: 48,
  dimNonFocus: false,
  quickAccess: true,
  guide: null,
};

const edges: KnowledgeEdge[] = [
  { id: "e-supports", from: "n-1-a", to: "n-2-a", type: "supports", explanation: "互相支持。", evidenceSourceKeys: ["book-1/s1", "book-2/s1"], provenance: "agent_curated", crossBook: true },
  { id: "e-complementary", from: "n-1-a", to: "n-2-a", type: "complementary_combination", explanation: "互补。", evidenceSourceKeys: ["book-1/s1", "book-2/s1"], provenance: "agent_curated", crossBook: true },
];

describe("knowledge panorama model", () => {
  it("sorts nine books and applies the one-to-two selection behavior", () => {
    expect(defaultPanoramaSelection([...books].reverse())).toEqual(["book-1", "book-2"]);
    expect(updatePanoramaSelection([], "book-3")).toEqual(["book-3"]);
    expect(updatePanoramaSelection(["book-1"], "book-2")).toEqual(["book-1", "book-2"]);
    expect(updatePanoramaSelection(["book-1", "book-2"], "book-3")).toEqual(["book-1", "book-3"]);
    expect(updatePanoramaSelection(["book-1", "book-2"], "book-1")).toEqual(["book-2"]);
    expect(updatePanoramaSelection(["book-1"], "book-1")).toEqual(["book-1"]);
  });

  it("extracts semantic themes, preserves composite IDs, and derives matrix cells", () => {
    const model = buildPanoramaModel({ books, nodes, edges, preset, selectedBookKeys: ["book-1", "book-2"] });
    expect(Object.keys(model.themesByBook)).toEqual(books.map((book) => book.key));
    expect(model.themesByBook["book-9"]).toHaveLength(1);
    expect(model.relationCountByBookPair["book-1|book-2"]).toBe(2);
    expect(model.relationCountByBookKey["book-1"]).toBe(2);
    expect(model.relationCountByBookKey["book-2"]).toBe(2);
    expect(model.selectedThemes["book-1"]![0]).toMatchObject({ id: "theme:book-1:shared", summary: "共享主题摘要。" });
    expect(model.selectedThemes["book-2"]![0]!.id).toBe("theme:book-2:shared");
    expect(model.matrix?.rowBook.key).toBe("book-1");
    expect(model.matrix?.columnBook.key).toBe("book-2");
    expect(model.matrix?.cells[0]).toMatchObject({
      rowThemeId: "theme:book-1:shared",
      columnThemeId: "theme:book-2:shared",
      edgeIds: ["e-complementary", "e-supports"],
      relationTypes: ["complementary_combination", "supports"],
    });
    const emptyPair = buildPanoramaModel({ books, nodes, edges, preset, selectedBookKeys: ["book-1", "book-3"] });
    expect(emptyPair.matrix?.cells.every((cell) => cell.edgeIds.length === 0)).toBe(true);
    expect(buildPanoramaModel({ books, nodes, edges, preset, selectedBookKeys: ["book-1"] }).matrix).toBeNull();
    expect(buildPanoramaModel({ books, nodes, edges, preset, selectedBookKeys: ["book-1"] }).relationCountByBookKey["book-1"]).toBe(0);
  });

  it("preserves authored group order when it disagrees with theme key order", () => {
    const authoredOrderPreset = {
      ...preset,
      groups: preset.groups.map((group) => {
        if (group.bookKey !== "book-1" || group.kind !== "semantic") return group;
        return { ...group, order: group.key === "shared" ? 2 : 1 };
      }),
    };
    expect(buildPanoramaModel({ books, nodes, edges, preset: authoredOrderPreset, selectedBookKeys: ["book-1", "book-2"] }).selectedThemes["book-1"]?.map((theme) => theme.key)).toEqual(["unique-a", "shared"]);
  });

  it("rejects missing, duplicate, mismatched, and differently populated themes", () => {
    expect(() => buildPanoramaModel({ books: books.map((book) => book.key === "book-1" ? { ...book, themes: [...book.themes, book.themes[0]!] } : book), nodes, edges, preset, selectedBookKeys: ["book-1", "book-2"] })).toThrow(/主题重复/);
    expect(() => buildPanoramaModel({ books: books.map((book) => book.key === "book-1" ? { ...book, themes: [] } : book), nodes, edges, preset, selectedBookKeys: ["book-1", "book-2"] })).toThrow(/主题数量/);
    expect(() => buildPanoramaModel({ books, nodes, edges, preset: { ...preset, groups: preset.groups.map((group) => group.key === "shared" && group.bookKey === "book-1" ? { ...group, title: "错误标题" } : group) }, selectedBookKeys: ["book-1", "book-2"] })).toThrow(/标题不一致/);
    expect(() => buildPanoramaModel({ books, nodes, edges, preset: { ...preset, groups: preset.groups.map((group) => group.key === "shared" && group.bookKey === "book-1" ? { ...group, nodeIds: [] } : group) }, selectedBookKeys: ["book-1", "book-2"] })).toThrow(/节点集合/);
    expect(() => buildPanoramaModel({ books, nodes, edges: [...edges, { ...edges[0]!, id: "bad", from: "missing" }], preset, selectedBookKeys: ["book-1", "book-2"] })).toThrow(/不存在的节点/);
  });
});
