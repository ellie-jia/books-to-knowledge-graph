import { describe, expect, it } from "vitest";
import type { KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import { buildPanoramaInspectorModel } from "./panorama-inspector-model.js";

const themes = {
  alpha: [{ id: "theme:alpha:focus", key: "focus", bookKey: "alpha", bookTitle: "优势谈判", title: "聚焦问题", summary: "主题摘要。", nodeIds: ["n_a"] }],
  beta: [{ id: "theme:beta:method", key: "method", bookKey: "beta", bookTitle: "哈佛谈判术", title: "行动方法", summary: "方法摘要。", nodeIds: ["n_b"] }],
};
const nodes: KnowledgeNode[] = [
  { id: "n_a", type: "claim", title: "识别问题", summary: "节点摘要 A。", bookKey: "alpha", sourceKeys: ["alpha/s1"], provenance: "author_explicit", titleSource: "curated_label" },
  { id: "n_b", type: "method", title: "形成行动", summary: "节点摘要 B。", bookKey: "beta", sourceKeys: ["beta/s1"], provenance: "author_explicit", titleSource: "curated_label" },
  { id: "n_c", type: "claim", title: "推进方案", summary: "节点摘要 C。", bookKey: "alpha", sourceKeys: ["alpha/s1"], provenance: "author_explicit", titleSource: "curated_label" },
];
const edges: KnowledgeEdge[] = [
  { id: "e_sequence", from: "n_a", to: "n_c", type: "followed_by", explanation: "先识别再推进。", evidenceSourceKeys: ["alpha/s1"], provenance: "agent_curated", crossBook: false },
  { id: "e_supports", from: "n_a", to: "n_b", type: "supports", explanation: "方法支撑判断。", evidenceSourceKeys: ["alpha/s1", "beta/s1"], provenance: "agent_curated", crossBook: true },
];
const sources: SourceSpan[] = [{ key: "alpha/s1", bookKey: "alpha", chapterKey: "ch01", anchorIds: ["pa_a"], quote: "来源摘录。", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1 }, referencedByNodeIds: ["n_a", "n_c"] }, { key: "beta/s1", bookKey: "beta", chapterKey: "ch01", anchorIds: ["pa_b"], quote: "方法来源。", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1 }, referencedByNodeIds: ["n_b"] }];
const viewIndex = { schemaVersion: 2, routeKey: "fixture--f00001", books: [{ bookKey: "alpha", title: "优势谈判", displayIndex: 1 }, { bookKey: "beta", title: "哈佛谈判术", displayIndex: 2 }], totalNodeCount: 3, entries: [{ viewKey: "knowledge-canvas", presetKey: "question", type: "canvas", kind: "common-question", title: "共同问题", priority: 1, requiredForRelease: true, quickAccess: true, conclusion: "结论。", reason: "理由。", bookKeys: ["alpha", "beta"], nodeIds: ["n_a", "n_b"], nodeCount: 2, relationTypes: ["supports"] }] } as unknown as ViewIndex;

const base = { routeKey: "fixture--f00001", themesByBook: themes, nodes, edges, sources, booksByKey: new Map([["alpha", { title: "优势谈判" }], ["beta", { title: "哈佛谈判术"}]]), viewIndex };

describe("panorama inspector model", () => {
  it("derives authored theme and relation details with readable endpoints and topic links", () => {
    const theme = buildPanoramaInspectorModel({ ...base, selection: { kind: "theme", themeId: "theme:alpha:focus" } });
    expect(theme).toMatchObject({ kind: "theme", theme: { title: "聚焦问题" }, nodes: [expect.objectContaining({ title: "识别问题" })] });
    const relation = buildPanoramaInspectorModel({ ...base, selection: { kind: "cell", cell: { rowThemeId: "theme:alpha:focus", columnThemeId: "theme:beta:method", edgeIds: ["e_supports"], relationTypes: ["supports"] } } });
    expect(relation).toMatchObject({ kind: "cell", edges: [{ fromTitle: "识别问题", toTitle: "形成行动" }], viewReferences: [expect.objectContaining({ title: "共同问题" })] });
  });

  it("resolves an exact relation by edge identity and canonical book pair", () => {
    const exact = buildPanoramaInspectorModel({
      ...base,
      booksByKey: new Map([["alpha", { title: "优势谈判", displayIndex: 1 }], ["beta", { title: "哈佛谈判术", displayIndex: 2 }]]),
      viewIndex: { ...viewIndex, entries: [{ viewKey: "knowledge-canvas", presetKey: "full-graph", type: "canvas", kind: "full-graph", title: "完整全景", priority: 0, requiredForRelease: true, quickAccess: true, conclusion: null, reason: "全量关系", bookKeys: ["alpha", "beta"], nodeIds: ["n_a", "n_b"], nodeCount: 2, relationTypes: ["supports"] }] } as unknown as ViewIndex,
      selection: { kind: "exact-relation", edgeId: "e_supports", bookKeys: ["alpha", "beta"] },
    });
    expect(exact).toMatchObject({ kind: "exact-relation", edges: [{ edge: { id: "e_supports" }, fromTitle: "识别问题", toTitle: "形成行动" }], bookKeys: ["alpha", "beta"] });
    expect(buildPanoramaInspectorModel({ ...base, selection: { kind: "exact-relation", edgeId: "e_supports", bookKeys: ["beta", "alpha"] } })).toEqual({ kind: "empty" });
  });

  it("derives followed_by position, semantic relations, sources, and hard-fails missing sources", () => {
    const node = buildPanoramaInspectorModel({ ...base, selection: { kind: "node", nodeId: "n_a", returnThemeId: "theme:alpha:focus" } });
    expect(node).toMatchObject({ kind: "node", previousNodes: [], nextNodes: [expect.objectContaining({ id: "n_c" })], relations: [expect.objectContaining({ type: "supports", otherNode: expect.objectContaining({ title: "形成行动" }) })], sources: [expect.objectContaining({ key: "alpha/s1" })] });
    expect(() => buildPanoramaInspectorModel({ ...base, sources: [], selection: { kind: "node", nodeId: "n_a", returnThemeId: null } })).toThrow(/找不到来源/);
  });
});
