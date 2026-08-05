import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CanvasRuntimeGroup, KnowledgeEdge } from "@bkg/schema";
import {
  CENTER_NODE_SIZE,
  CONTAINER_PADDING,
  FIT_PADDING,
  GROUP_PADDING,
  NODE_SIZE,
  RADIAL_MAX_COLUMN_GAP_PX,
} from "./layout-config.js";
import {
  buildLayoutGraph,
  compactRadialColumns,
  computeLayoutFingerprint,
  layoutPreset,
  type LayoutData,
  type LayoutPreset,
} from "./layout.js";

function group(
  overrides: Partial<CanvasRuntimeGroup> & Pick<CanvasRuntimeGroup, "id" | "nodeIds">,
): CanvasRuntimeGroup {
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

function edge(id: string, from: string, to: string, crossBook = false): KnowledgeEdge {
  return {
    id,
    from,
    to,
    type: crossBook ? "supports" : "followed_by",
    explanation: "占位解释。",
    evidenceSourceKeys: ["x"],
    provenance: crossBook ? "agent_curated" : "author_explicit",
    crossBook,
  };
}

async function findRestrictedWebImports(packageName: string): Promise<string[]> {
  const offenders: string[] = [];
  const pattern = new RegExp(`from\\s+["']${packageName}(?:/[^"']*)?["']`);

  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (/\.(ts|tsx)$/.test(entry.name) && pattern.test(await readFile(full, "utf8"))) {
        offenders.push(full);
      }
    }
  }

  await walk("packages/web/src");
  return offenders;
}

describe("layoutPreset", () => {
  it("gives every node in every preset an integer coordinate", async () => {
    const groups = [group({ id: "g1", nodeIds: ["n1", "n2"] }), group({ id: "g2", nodeIds: ["n3"], order: 2 })];
    const data: LayoutData = { edges: [edge("e1", "n1", "n2")], supportLinks: [] };
    const preset: LayoutPreset = { kind: "local-bridge", layout: "containers", highlightEdgeIds: ["e1"] };

    const laid = await layoutPreset(preset, groups, data);

    expect(Object.keys(laid.positions).sort()).toEqual(["n1", "n2", "n3"]);
    for (const point of Object.values(laid.positions)) {
      expect(Number.isInteger(point.x)).toBe(true);
      expect(Number.isInteger(point.y)).toBe(true);
      // -0 会在 canonical JSON 里序列化成 "-0"，两台机器上可能不一致
      expect(Object.is(point.x, -0)).toBe(false);
      expect(Object.is(point.y, -0)).toBe(false);
    }
  });

  it("returns identical coordinates for a repeated layout of the same input", async () => {
    const groups = [group({ id: "g1", nodeIds: ["n1", "n2", "n3"] })];
    const data: LayoutData = {
      edges: [edge("e1", "n1", "n2"), edge("e2", "n2", "n3")],
      supportLinks: [],
    };
    const preset: LayoutPreset = { kind: "full-graph", layout: "containers", highlightEdgeIds: [] };

    const [a, b] = await Promise.all([layoutPreset(preset, groups, data), layoutPreset(preset, groups, data)]);
    expect(a.positions).toEqual(b.positions);
  });

  it("does not measure text, so a longer group title cannot move a node", async () => {
    /** 文本测量结果依赖字体与平台，会毁掉逐字节确定性。 */
    const data: LayoutData = { edges: [edge("e1", "n1", "n2")], supportLinks: [] };
    const preset: LayoutPreset = { kind: "local-bridge", layout: "containers", highlightEdgeIds: ["e1"] };

    const short = await layoutPreset(preset, [group({ id: "g1", nodeIds: ["n1", "n2"], title: "短" })], data);
    const long = await layoutPreset(
      preset,
      [group({ id: "g1", nodeIds: ["n1", "n2"], title: "一个非常非常非常长的标题，用来确认它完全不会影响布局坐标的计算结果" })],
      data,
    );
    expect(short.positions).toEqual(long.positions);
  });

  it("accumulates ancestor container offsets into absolute coordinates", async () => {
    /** 子节点坐标是相对父容器的；忘记累加会让不同书籍容器下的节点落在相同的相对坐标。 */
    const groups: CanvasRuntimeGroup[] = [
      group({ id: "book-a", nodeIds: [], kind: "book" }),
      group({ id: "book-a/theme-1", nodeIds: ["n1"], bookKey: "book-a", parentGroupId: "book-a" }),
      group({ id: "book-b", nodeIds: [], kind: "book", order: 2 }),
      group({ id: "book-b/theme-1", nodeIds: ["n2"], bookKey: "book-b", parentGroupId: "book-b", order: 2 }),
    ];
    const data: LayoutData = { edges: [], supportLinks: [] };
    const preset: LayoutPreset = { kind: "full-graph", layout: "containers", highlightEdgeIds: [] };

    const laid = await layoutPreset(preset, groups, data);
    expect(laid.positions.n1).toBeDefined();
    expect(laid.positions.n2).toBeDefined();
    expect(laid.positions.n1).not.toEqual(laid.positions.n2);
  });

  it("compacts an empty radial column gap without changing geometry inside a theme", () => {
    const groups = [
      group({ id: "left", nodeIds: ["n1", "n2"] }),
      group({ id: "right-top", nodeIds: ["n3"], order: 2 }),
      group({ id: "right-bottom", nodeIds: ["n4"], order: 3 }),
    ];
    const positions = {
      n1: { x: 20, y: 20 },
      n2: { x: 20, y: 136 },
      n3: { x: 700, y: 20 },
      n4: { x: 700, y: 300 },
    };
    const originalInternalDelta = positions.n2.y - positions.n1.y;

    const compacted = compactRadialColumns(groups, positions, { x: 500, y: 180 });

    expect(compacted.centerPosition.x).toBe(380);
    expect(compacted.positions.n3?.x).toBe(580);
    expect(compacted.positions.n4?.x).toBe(580);
    expect(compacted.positions.n2!.y - compacted.positions.n1!.y).toBe(originalInternalDelta);
    // Left group bounds end at x=300; the compacted center begins after the configured gutter.
    expect(compacted.centerPosition.x - 300).toBe(RADIAL_MAX_COLUMN_GAP_PX);
  });

  it("keeps elkjs out of the browser bundle", async () => {
    /** §6.4：V1 浏览器 bundle 不包含 ELK，也不在客户端重新计算知识布局。 */
    const web = JSON.parse(await readFile("packages/web/package.json", "utf8"));
    const deps = { ...web.dependencies, ...web.devDependencies };
    expect(Object.keys(deps)).not.toContain("elkjs");
  });

  it("forbids web source files from importing elkjs even when npm hoists it", async () => {
    /** 只查 package.json 不够：workspace hoisting 仍可能让 Web 源码解析到未声明依赖。 */
    expect(await findRestrictedWebImports("elkjs")).toEqual([]);
  });
});

describe("buildLayoutGraph", () => {
  it("uses a preset-specific layout graph instead of feeding every edge with equal weight", () => {
    const groups = [group({ id: "g1", nodeIds: ["n1", "n2", "n3"] })];
    const data: LayoutData = {
      edges: [edge("e-highlight", "n1", "n2"), edge("e-context", "n2", "n3")],
      supportLinks: [],
    };
    const preset: LayoutPreset = { kind: "local-bridge", layout: "containers", highlightEdgeIds: ["e-highlight"] };

    const graph = buildLayoutGraph(preset, groups, data);
    expect(graph.primaryEdgeIds).toEqual(["e-highlight"]);
    expect(graph.contextEdgeIds).toEqual(["e-context"]);
  });

  it("treats every edge as primary for full-graph", () => {
    const groups = [group({ id: "g1", nodeIds: ["n1", "n2"] })];
    const data: LayoutData = { edges: [edge("e1", "n1", "n2")], supportLinks: [] };
    const graph = buildLayoutGraph({ kind: "full-graph", layout: "containers", highlightEdgeIds: [] }, groups, data);
    expect(graph.primaryEdgeIds).toEqual(["e1"]);
    expect(graph.contextEdgeIds).toEqual([]);
  });

  it("treats supportLinks (not KnowledgeEdges) as the primary convergence lines for common-question", () => {
    const groups = [
      group({ id: "g1", nodeIds: ["n1"] }),
      group({ id: "g2", nodeIds: ["n2"], order: 2 }),
      group({ id: "system/convergence", nodeIds: ["n_synth"], kind: "convergence", placement: "below-convergence", order: 3 }),
    ];
    const data: LayoutData = {
      edges: [],
      supportLinks: [
        { fromNodeId: "n1", toSynthesisNodeId: "n_synth" },
        { fromNodeId: "n2", toSynthesisNodeId: "n_synth" },
      ],
    };
    const graph = buildLayoutGraph(
      { kind: "common-question", layout: "columns", highlightEdgeIds: [] },
      groups,
      data,
    );
    expect(graph.primaryEdgeIds).toEqual(["support-0", "support-1"]);
  });

  it("uses only synthetic center-to-group lines as primary edges for multi-perspective, never KnowledgeEdges", () => {
    /** §6.6.4：中心主题和普通辐射线只负责组织视图，不表示 KnowledgeEdge。 */
    const groups = [group({ id: "g1", nodeIds: ["n1"] }), group({ id: "g2", nodeIds: ["n2"], order: 2 })];
    const data: LayoutData = { edges: [edge("e1", "n1", "n2")], supportLinks: [] };
    const graph = buildLayoutGraph(
      { kind: "multi-perspective", layout: "radial", highlightEdgeIds: [] },
      groups,
      data,
    );
    expect(graph.primaryEdgeIds.slice().sort()).toEqual(["layout-center-g1", "layout-center-g2"]);
    expect(graph.contextEdgeIds).toEqual(["e1"]);
    expect(graph.centerNodeId).toBe("layout-center");
  });
});

describe("computeLayoutFingerprint", () => {
  it("is stable for repeated calls with the same inputs", () => {
    expect(computeLayoutFingerprint()).toBe(computeLayoutFingerprint());
  });

  it("matches the lay_ prefix shape", () => {
    expect(computeLayoutFingerprint()).toMatch(/^lay_[a-z0-9]+$/);
  });

  it("changes the layout fingerprint when a layout option changes", () => {
    expect(computeLayoutFingerprint()).not.toBe(computeLayoutFingerprint({ nodeWidth: 300 }));
  });

  it("changes the fingerprint for every one of the seven overridable dimensions", () => {
    const baseline = computeLayoutFingerprint();
    expect(baseline).not.toBe(computeLayoutFingerprint({ nodeWidth: 300 }));
    expect(baseline).not.toBe(computeLayoutFingerprint({ nodeHeight: 300 }));
    expect(baseline).not.toBe(computeLayoutFingerprint({ centerWidth: 80 }));
    expect(baseline).not.toBe(computeLayoutFingerprint({ centerHeight: 80 }));
    expect(baseline).not.toBe(computeLayoutFingerprint({ fitPadding: 96 }));
    expect(baseline).not.toBe(computeLayoutFingerprint({ groupPadding: 40 }));
    expect(baseline).not.toBe(computeLayoutFingerprint({ containerPadding: 24 }));
  });

  it("derives its defaults from the shared canvas-layout-metrics constants, not a local copy", () => {
    expect(computeLayoutFingerprint()).toBe(
      computeLayoutFingerprint({
        nodeWidth: NODE_SIZE.width,
        nodeHeight: NODE_SIZE.height,
        centerWidth: CENTER_NODE_SIZE.width,
        centerHeight: CENTER_NODE_SIZE.height,
        fitPadding: FIT_PADDING,
        groupPadding: GROUP_PADDING,
        containerPadding: CONTAINER_PADDING,
      }),
    );
  });

  it("feeds the same shared NODE_SIZE into every ELK member node in the layout graph input", () => {
    const graph = buildLayoutGraph(
      { kind: "full-graph", layout: "containers", highlightEdgeIds: [] },
      [group({ id: "g1", nodeIds: ["n1"] })],
      { edges: [], supportLinks: [] },
    );
    const groupNode = graph.elkGraph.children?.find((child) => child.id === "g1");
    const memberNode = groupNode?.children?.find((child) => child.id === "n1");
    expect(memberNode?.width).toBe(NODE_SIZE.width);
    expect(memberNode?.height).toBe(NODE_SIZE.height);
  });

  it("feeds the same shared CENTER_NODE_SIZE into the radial synthetic center node", () => {
    const graph = buildLayoutGraph(
      { kind: "multi-perspective", layout: "radial", highlightEdgeIds: [] },
      [group({ id: "g1", nodeIds: ["n1"] })],
      { edges: [], supportLinks: [] },
    );
    const centerNode = graph.elkGraph.children?.find((child) => child.id === graph.centerNodeId);
    expect(centerNode?.width).toBe(CENTER_NODE_SIZE.width);
    expect(centerNode?.height).toBe(CENTER_NODE_SIZE.height);
  });
});
