import { describe, expect, it } from "vitest";
import {
  CANVAS_CENTER_NODE_SIZE_PX,
  CANVAS_CONTAINER_PADDING_PX,
  CANVAS_GROUP_PADDING_PX,
  CANVAS_NODE_SIZE_PX,
} from "@bkg/schema/src/canvas-layout-metrics.js";
import type { CanvasRuntimeGroup, CanvasRuntimePreset } from "@bkg/schema/src/canvas-runtime.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import { buildCanvasModel } from "./canvas-model.js";

function node(id: string, bookKey: string | null = "alpha"): KnowledgeNode {
  return {
    id,
    type: "method",
    title: id,
    summary: "占位概要。",
    bookKey,
    sourceKeys: bookKey === null ? [] : [`${bookKey}/s`],
    provenance: bookKey === null ? "ai_synthesis" : "author_explicit",
    titleSource: "curated_label",
    ...(bookKey === null ? { supportedBy: ["n_a", "n_b"] } : {}),
  };
}

function edge(id: string, from: string, to: string, crossBook = false): KnowledgeEdge {
  return {
    id,
    from,
    to,
    type: crossBook ? "supports" : "followed_by",
    explanation: "占位说明。",
    evidenceSourceKeys: ["alpha/s"],
    provenance: crossBook ? "agent_curated" : "author_explicit",
    crossBook,
  };
}

function group(overrides: Partial<CanvasRuntimeGroup> & Pick<CanvasRuntimeGroup, "id" | "nodeIds">): CanvasRuntimeGroup {
  return {
    key: overrides.id,
    bookKey: null,
    parentGroupId: null,
    title: overrides.id,
    order: 1,
    kind: "semantic",
    placement: null,
    ...overrides,
  };
}

const fullGraphPreset: CanvasRuntimePreset = {
  key: "full-graph",
  kind: "full-graph",
  title: "完整全景",
  reason: "占位。",
  priority: 0,
  requiredForRelease: true,
  groups: [
    group({ id: "book-alpha", kind: "book", bookKey: "alpha", nodeIds: [], order: 1 }),
    group({ id: "alpha-theme", kind: "semantic", bookKey: "alpha", parentGroupId: "book-alpha", nodeIds: ["n_a", "n_b"], order: 1 }),
    group({ id: "book-beta", kind: "book", bookKey: "beta", nodeIds: [], order: 2 }),
    group({ id: "beta-theme", kind: "semantic", bookKey: "beta", parentGroupId: "book-beta", nodeIds: ["n_c"], order: 1 }),
  ],
  focusNodeIds: ["n_a"],
  highlightEdgeIds: ["e_ab"],
  layoutEdgeIds: ["e_ab", "e_bc"],
  supportLinks: [],
  positions: { n_a: { x: 0, y: 0 }, n_b: { x: 0, y: 200 }, n_c: { x: 400, y: 0 } },
  fitNodeIds: ["n_a", "n_b", "n_c"],
  fitPadding: 48,
  dimNonFocus: true,
  quickAccess: true,
  guide: null,
};

const nodesById = new Map<string, KnowledgeNode>([
  ["n_a", node("n_a", "alpha")],
  ["n_b", node("n_b", "alpha")],
  ["n_c", node("n_c", "beta")],
  ["n_syn", node("n_syn", null)],
]);

const edgesById = new Map<string, KnowledgeEdge>([
  ["e_ab", edge("e_ab", "n_a", "n_b")],
  ["e_bc", edge("e_bc", "n_b", "n_c", true)],
]);

function boundsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) &&
    Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)
  );
}

describe("buildCanvasModel", () => {
  it("reuses runtime positions verbatim without recomputing coordinates", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    const byId = new Map(model.nodes.map((entry) => [entry.node.id, entry.position]));
    expect(byId.get("n_a")).toEqual({ x: 0, y: 0 });
    expect(byId.get("n_b")).toEqual({ x: 0, y: 200 });
    expect(byId.get("n_c")).toEqual({ x: 400, y: 0 });
  });

  it("orders groups by group.order, parents before their children", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    expect(model.groups.map((entry) => entry.group.id)).toEqual([
      "book-alpha",
      "alpha-theme",
      "book-beta",
      "beta-theme",
    ]);
  });

  it("computes leaf group bounds only from the fixed node box and shared group padding", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    const alphaTheme = model.groups.find((entry) => entry.group.id === "alpha-theme")!;
    // Union of n_a{0,0} and n_b{0,200} boxes (260x96 each), padded by CANVAS_GROUP_PADDING_PX.
    expect(alphaTheme.bounds).toEqual({
      x: 0 - CANVAS_GROUP_PADDING_PX,
      y: 0 - CANVAS_GROUP_PADDING_PX,
      width: CANVAS_NODE_SIZE_PX.width + CANVAS_GROUP_PADDING_PX * 2,
      height: 200 + CANVAS_NODE_SIZE_PX.height + CANVAS_GROUP_PADDING_PX * 2,
    });
  });

  it("keeps sibling theme boundaries from overlapping at the formal column spacing", () => {
    const siblingPreset: CanvasRuntimePreset = {
      ...fullGraphPreset,
      groups: [
        group({ id: "theme-a", nodeIds: ["n_a"], order: 1 }),
        group({ id: "theme-b", nodeIds: ["n_c"], order: 2 }),
      ],
      positions: { n_a: { x: 0, y: 0 }, n_c: { x: 304, y: 0 } },
      fitNodeIds: ["n_a", "n_c"],
      layoutEdgeIds: [],
      highlightEdgeIds: [],
      focusNodeIds: [],
    };
    const model = buildCanvasModel(siblingPreset, nodesById, edgesById);
    expect(boundsOverlap(model.groups[0]!.bounds, model.groups[1]!.bounds)).toBe(false);
  });

  it("computes a book container's bounds as the union of its children's bounds", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    const alphaTheme = model.groups.find((entry) => entry.group.id === "alpha-theme")!;
    const bookAlpha = model.groups.find((entry) => entry.group.id === "book-alpha")!;
    expect(bookAlpha.bounds.x).toBeLessThanOrEqual(alphaTheme.bounds.x);
    expect(bookAlpha.bounds.y).toBeLessThanOrEqual(alphaTheme.bounds.y);
    expect(bookAlpha.bounds.x + bookAlpha.bounds.width).toBeGreaterThanOrEqual(
      alphaTheme.bounds.x + alphaTheme.bounds.width,
    );
    expect(bookAlpha.bounds.x).toBe(alphaTheme.bounds.x - CANVAS_CONTAINER_PADDING_PX);
  });

  it("keeps sibling book containers separate when their child groups use the formal vertical spacing", () => {
    const preset: CanvasRuntimePreset = {
      ...fullGraphPreset,
      groups: [
        group({ id: "book-a", kind: "book", nodeIds: [], order: 1 }),
        group({ id: "book-a/theme", parentGroupId: "book-a", nodeIds: ["n_a"], order: 1 }),
        group({ id: "book-b", kind: "book", nodeIds: [], order: 2 }),
        group({ id: "book-b/theme", parentGroupId: "book-b", nodeIds: ["n_c"], order: 1 }),
      ],
      positions: { n_a: { x: 0, y: 0 }, n_c: { x: 0, y: 164 } },
      fitNodeIds: ["n_a", "n_c"],
      layoutEdgeIds: [],
      highlightEdgeIds: [],
      focusNodeIds: [],
    };
    const model = buildCanvasModel(preset, nodesById, edgesById);
    const bookA = model.groups.find((entry) => entry.group.id === "book-a")!;
    const bookB = model.groups.find((entry) => entry.group.id === "book-b")!;
    expect(boundsOverlap(bookA.bounds, bookB.bounds)).toBe(false);
  });

  it("assigns every node to its containing leaf group", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    const groupIdByNode = new Map(model.nodes.map((entry) => [entry.node.id, entry.groupId]));
    expect(groupIdByNode.get("n_a")).toBe("alpha-theme");
    expect(groupIdByNode.get("n_c")).toBe("beta-theme");
  });

  it("resolves layoutEdgeIds to full KnowledgeEdge objects, preserving the complete edge set", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    expect(model.edges.map((edge_) => edge_.id)).toEqual(["e_ab", "e_bc"]);
  });

  it("carries focus/highlight sets and fit metadata through unchanged", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    expect(model.focusNodeIds).toEqual(new Set(["n_a"]));
    expect(model.highlightEdgeIds).toEqual(new Set(["e_ab"]));
    expect(model.fitNodeIds).toEqual(["n_a", "n_b", "n_c"]);
    expect(model.fitPadding).toBe(48);
    expect(model.dimNonFocus).toBe(true);
  });

  it("excludes the radial synthetic center from the node array but exposes it as centerPosition", () => {
    const radialPreset: CanvasRuntimePreset = {
      ...fullGraphPreset,
      kind: "multi-perspective",
      subject: "占位主题",
      groups: [group({ id: "view-a", nodeIds: ["n_a"], order: 1 })],
      positions: { n_a: { x: 0, y: 0 } },
      fitNodeIds: ["n_a"],
      centerPosition: { x: -100, y: -100 },
      layoutEdgeIds: [],
      highlightEdgeIds: [],
      focusNodeIds: [],
    };
    const model = buildCanvasModel(radialPreset, nodesById, edgesById);
    expect(model.nodes.map((entry) => entry.node.id)).toEqual(["n_a"]);
    expect(model.centerPosition).toEqual({ x: -100, y: -100 });
  });

  it("defaults centerPosition to null when the preset has no synthetic center", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    expect(model.centerPosition).toBeNull();
  });

  it("exposes supportLinks in their own array, never inside the knowledge edges array", () => {
    const commonQuestionPreset: CanvasRuntimePreset = {
      ...fullGraphPreset,
      kind: "common-question",
      groups: [
        group({ id: "book-alpha", kind: "book", bookKey: "alpha", nodeIds: [], order: 1 }),
        group({ id: "alpha-theme", kind: "semantic", bookKey: "alpha", parentGroupId: "book-alpha", nodeIds: ["n_a"], order: 1 }),
        group({ id: "convergence", kind: "convergence", nodeIds: ["n_syn"], order: 2, placement: "below-convergence" }),
      ],
      positions: { n_a: { x: 0, y: 0 }, n_syn: { x: 0, y: 300 } },
      fitNodeIds: ["n_a", "n_syn"],
      layoutEdgeIds: [],
      highlightEdgeIds: [],
      focusNodeIds: [],
      supportLinks: [{ fromNodeId: "n_a", toSynthesisNodeId: "n_syn" }],
    };
    const model = buildCanvasModel(commonQuestionPreset, nodesById, edgesById);
    expect(model.supportLinks).toEqual([{ fromNodeId: "n_a", toSynthesisNodeId: "n_syn" }]);
    expect(model.edges).toEqual([]);
  });

  it("uses the exact 260x96 shared node box for group bounds, never a locally copied number", () => {
    const model = buildCanvasModel(fullGraphPreset, nodesById, edgesById);
    const betaTheme = model.groups.find((entry) => entry.group.id === "beta-theme")!;
    expect(betaTheme.bounds).toEqual({
      x: 400 - CANVAS_GROUP_PADDING_PX,
      y: 0 - CANVAS_GROUP_PADDING_PX,
      width: CANVAS_NODE_SIZE_PX.width + CANVAS_GROUP_PADDING_PX * 2,
      height: CANVAS_NODE_SIZE_PX.height + CANVAS_GROUP_PADDING_PX * 2,
    });
    // Sanity: the shared constant, not a coincidental local literal.
    expect(CANVAS_NODE_SIZE_PX.width).toBe(260);
    expect(CANVAS_CENTER_NODE_SIZE_PX).toEqual({ width: 160, height: 64 });
  });
});
