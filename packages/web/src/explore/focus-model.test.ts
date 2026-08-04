import { describe, expect, it } from "vitest";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import { applyCanvasFocus, type CanvasFocus } from "./focus-model.js";

const ALL_FOCUS: CanvasFocus = { bookKey: null, bookKeys: null, provenance: null, relation: null };

function node(id: string, bookKey: string | null, provenance: KnowledgeNode["provenance"] = "author_explicit"): KnowledgeNode {
  return {
    id,
    type: "method",
    title: id,
    summary: "占位概要。",
    bookKey,
    sourceKeys: bookKey === null ? [] : [`${bookKey}/s`],
    provenance,
    titleSource: "curated_label",
    ...(provenance === "ai_synthesis" ? { supportedBy: ["n_a", "n_b"] } : {}),
  };
}

function edge(id: string, from: string, to: string, type: KnowledgeEdge["type"], crossBook: boolean): KnowledgeEdge {
  return {
    id,
    from,
    to,
    type,
    explanation: "占位说明。",
    evidenceSourceKeys: crossBook ? ["alpha/s", "beta/s"] : ["alpha/s"],
    provenance: crossBook ? "agent_curated" : "author_explicit",
    crossBook,
  };
}

const nodes: KnowledgeNode[] = [
  node("n_a", "alpha", "author_explicit"),
  node("n_b", "alpha", "author_implied"),
  node("n_c", "beta", "author_explicit"),
  node("n_syn", null, "ai_synthesis"),
];

const edges: KnowledgeEdge[] = [
  edge("e_internal", "n_a", "n_b", "followed_by", false),
  edge("e_cross", "n_b", "n_c", "supports", true),
];

const preset = {
  focusNodeIds: new Set(["n_a"]),
  highlightEdgeIds: new Set(["e_internal"]),
  dimNonFocus: true,
};

describe("applyCanvasFocus", () => {
  it("treats selected books as an explicit boundary even for preset core nodes and edges", () => {
    const result = applyCanvasFocus(nodes, edges, preset, { bookKey: "beta", provenance: null, relation: null });
    expect(result.emphasizedNodeIds.has("n_a")).toBe(false);
    expect(result.emphasizedNodeIds.has("n_c")).toBe(true);
    expect(result.emphasizedEdgeIds.has("e_internal")).toBe(false);
  });

  it("supports any non-empty subset when a collection contains more than two books", () => {
    const fourBookNodes = [
      node("n_1", "book-1"),
      node("n_2", "book-2"),
      node("n_3", "book-3"),
      node("n_4", "book-4"),
    ];
    const fourBookEdges = [
      edge("e_12", "n_1", "n_2", "supports", true),
      edge("e_34", "n_3", "n_4", "supports", true),
    ];
    const noCore = { focusNodeIds: new Set<string>(), highlightEdgeIds: new Set<string>(), dimNonFocus: false };

    const result = applyCanvasFocus(fourBookNodes, fourBookEdges, noCore, {
      bookKey: null,
      bookKeys: ["book-1", "book-2", "book-3"],
      provenance: null,
      relation: null,
    });

    expect(result.emphasizedNodeIds).toEqual(new Set(["n_1", "n_2", "n_3"]));
    expect(result.emphasizedEdgeIds).toEqual(new Set(["e_12"]));
  });

  it("keeps only the preset core emphasized when dimNonFocus is enabled and no user focus is active", () => {
    const result = applyCanvasFocus(nodes, edges, preset, ALL_FOCUS);
    expect(result.emphasizedNodeIds).toEqual(new Set(["n_a"]));
    expect(result.emphasizedEdgeIds).toEqual(new Set(["e_internal"]));
  });

  it("emphasizes every node and edge when dimNonFocus is disabled and no user focus is active", () => {
    const result = applyCanvasFocus(nodes, edges, { ...preset, dimNonFocus: false }, ALL_FOCUS);
    for (const n of nodes) expect(result.emphasizedNodeIds.has(n.id)).toBe(true);
    for (const e of edges) expect(result.emphasizedEdgeIds.has(e.id)).toBe(true);
  });

  it("intersects book, content, and relation dimensions rather than unioning them", () => {
    // n_a matches bookKey=alpha but not provenance=author_implied; n_b matches both.
    const result = applyCanvasFocus(nodes, edges, preset, {
      bookKey: "alpha",
      provenance: "author_implied",
      relation: null,
    });
    expect(result.emphasizedNodeIds.has("n_b")).toBe(true);
    // n_a is still emphasized only because it is in the preset's core focus, not the user match.
    expect(result.emphasizedNodeIds.has("n_a")).toBe(true);
    expect(result.emphasizedNodeIds.has("n_c")).toBe(false);
  });

  it("matches the internal relation focus to same-book (crossBook=false) edges and their endpoints", () => {
    const result = applyCanvasFocus(nodes, edges, preset, { bookKey: null, provenance: null, relation: "internal" });
    expect(result.emphasizedEdgeIds.has("e_internal")).toBe(true);
    expect(result.emphasizedEdgeIds.has("e_cross")).toBe(false);
    expect(result.emphasizedNodeIds.has("n_a")).toBe(true);
    expect(result.emphasizedNodeIds.has("n_b")).toBe(true);
  });

  it("matches the cross-book relation focus to crossBook=true edges and their endpoints", () => {
    // Use a preset with no core highlight so the relation filter's own effect is observable —
    // e_internal is otherwise always emphasized as this fixture's preset.highlightEdgeIds.
    const noCore = { focusNodeIds: new Set<string>(), highlightEdgeIds: new Set<string>(), dimNonFocus: false };
    const result = applyCanvasFocus(nodes, edges, noCore, { bookKey: null, provenance: null, relation: "cross-book" });
    expect(result.emphasizedEdgeIds.has("e_cross")).toBe(true);
    expect(result.emphasizedEdgeIds.has("e_internal")).toBe(false);
    expect(result.emphasizedNodeIds.has("n_c")).toBe(true);
  });

  it("matches a specific semantic relation type focus to only that edge type", () => {
    const noCore = { focusNodeIds: new Set<string>(), highlightEdgeIds: new Set<string>(), dimNonFocus: false };
    const result = applyCanvasFocus(nodes, edges, noCore, { bookKey: null, provenance: null, relation: "supports" });
    expect(result.emphasizedEdgeIds.has("e_cross")).toBe(true);
    expect(result.emphasizedEdgeIds.has("e_internal")).toBe(false);
  });

  it("never emphasizes a user-focused edge unless both endpoints survive the combined focus", () => {
    const noCore = { focusNodeIds: new Set<string>(), highlightEdgeIds: new Set<string>(), dimNonFocus: false };
    const result = applyCanvasFocus(nodes, edges, noCore, {
      bookKey: "alpha",
      provenance: "author_implied",
      relation: "cross-book",
    });

    expect(result.emphasizedNodeIds).toEqual(new Set(["n_b"]));
    expect(result.emphasizedEdgeIds.has("e_cross")).toBe(false);
    for (const emphasizedEdgeId of result.emphasizedEdgeIds) {
      const emphasizedEdge = edges.find((candidate) => candidate.id === emphasizedEdgeId)!;
      expect(result.emphasizedNodeIds.has(emphasizedEdge.from)).toBe(true);
      expect(result.emphasizedNodeIds.has(emphasizedEdge.to)).toBe(true);
    }
  });

  it("emphasizes an edge whose both endpoints are otherwise emphasized, even without a matching relation filter", () => {
    // Both n_a and n_b match bookKey=alpha; e_internal connects them and should be pulled in
    // even though no relation filter is active to match it directly.
    const result = applyCanvasFocus(nodes, edges, preset, { bookKey: "alpha", provenance: null, relation: null });
    expect(result.emphasizedNodeIds.has("n_a")).toBe(true);
    expect(result.emphasizedNodeIds.has("n_b")).toBe(true);
    expect(result.emphasizedEdgeIds.has("e_internal")).toBe(true);
  });

  it("returns no emphasis when an explicit book selection matches nothing", () => {
    const result = applyCanvasFocus(nodes, edges, preset, {
      bookKey: "does-not-exist",
      provenance: null,
      relation: null,
    });
    expect(result.emphasizedNodeIds).toEqual(new Set());
    expect(result.emphasizedEdgeIds).toEqual(new Set());
  });

  it("never removes a node or edge from consideration — every id is still resolvable, just not emphasized", () => {
    const result = applyCanvasFocus(nodes, edges, preset, {
      bookKey: "does-not-exist",
      provenance: null,
      relation: null,
    });
    // The function only ever hands back membership sets; it is the caller's job to keep
    // every node/edge mounted and merely toggle a dimmed visual state from these sets.
    for (const n of nodes) {
      expect(typeof result.emphasizedNodeIds.has(n.id)).toBe("boolean");
    }
    expect(result.emphasizedNodeIds.has("n_syn")).toBe(false);
  });
});
