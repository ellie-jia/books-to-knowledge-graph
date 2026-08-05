import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk.bundled.js";
import type { CanvasLayout, CanvasPresetKind, CanvasRuntimeGroup, KnowledgeEdge, SupportLink } from "@bkg/schema";
import { computeCanvasGroupBounds } from "@bkg/schema/src/canvas-group-geometry.js";
import { hashCanonical } from "../fingerprint.js";
import {
  CENTER_NODE_SIZE,
  CONTAINER_PADDING,
  CONTEXT_EDGE_PRIORITY,
  ELK_VERSION,
  FIT_PADDING,
  FOCUSED_PRESET_NODE_STRATEGY,
  GROUP_PADDING,
  GROUP_LAYOUT_OPTIONS,
  NODE_SIZE,
  PRIMARY_EDGE_PRIORITY,
  RADIAL_COMPACTION_STRATEGY,
  RADIAL_MAX_COLUMN_GAP_PX,
  RADIAL_STRATEGY,
  ROOT_LAYOUT_OPTIONS,
} from "./layout-config.js";

const CENTER_NODE_ID = "layout-center";

type RadialColumnItem = {
  readonly id: string;
  readonly left: number;
  readonly right: number;
  readonly nodeIds: readonly string[];
  readonly center: boolean;
};

type RadialColumn = {
  left: number;
  right: number;
  readonly items: RadialColumnItem[];
};

export type LayoutPreset = {
  readonly kind: CanvasPresetKind;
  readonly layout: CanvasLayout;
  readonly highlightEdgeIds: readonly string[];
};

export type LayoutData = {
  readonly edges: readonly KnowledgeEdge[];
  readonly supportLinks: readonly SupportLink[];
};

export type LayoutGraph = {
  readonly elkGraph: ElkNode;
  readonly primaryEdgeIds: readonly string[];
  readonly contextEdgeIds: readonly string[];
  readonly centerNodeId: string | null;
};

export type PositionMap = Readonly<Record<string, { readonly x: number; readonly y: number }>>;

export type LaidOutPreset = {
  readonly positions: PositionMap;
  readonly centerPosition: { readonly x: number; readonly y: number } | null;
};

function groupTree(groups: readonly CanvasRuntimeGroup[]): Map<string | null, CanvasRuntimeGroup[]> {
  const byParent = new Map<string | null, CanvasRuntimeGroup[]>();
  for (const group of groups) {
    const siblings = byParent.get(group.parentGroupId) ?? [];
    siblings.push(group);
    byParent.set(group.parentGroupId, siblings);
  }
  for (const siblings of byParent.values()) siblings.sort((left, right) => left.order - right.order);
  return byParent;
}

function elkNodeForGroup(group: CanvasRuntimeGroup, byParent: ReadonlyMap<string | null, CanvasRuntimeGroup[]>): ElkNode {
  const childGroups = byParent.get(group.id) ?? [];
  const memberNodes: ElkNode[] = [...group.nodeIds]
    .sort()
    .map((nodeId) => ({ id: nodeId, width: NODE_SIZE.width, height: NODE_SIZE.height }));
  return {
    id: group.id,
    layoutOptions: { ...GROUP_LAYOUT_OPTIONS },
    children: [...childGroups.map((child) => elkNodeForGroup(child, byParent)), ...memberNodes],
  };
}

/**
 * 按预设 kind 决定哪些边是"主布局关系"，哪些是"次级约束"（决定表见 Task 5 计划）。
 * 两者都进入 ELK 图，只是 `elk.priority` 不同——"其余边不决定核心端点距离"落实为真实的
 * 布局权重差异，不是注释。
 */
export function buildLayoutGraph(
  preset: LayoutPreset,
  groups: readonly CanvasRuntimeGroup[],
  data: LayoutData,
): LayoutGraph {
  const primaryEdgeIds = new Set<string>();
  const layoutEdges: ElkExtendedEdge[] = [];

  const pushEdge = (id: string, from: string, to: string, isPrimary: boolean): void => {
    if (isPrimary) primaryEdgeIds.add(id);
    layoutEdges.push({
      id,
      sources: [from],
      targets: [to],
      layoutOptions: { "elk.priority": String(isPrimary ? PRIMARY_EDGE_PRIORITY : CONTEXT_EDGE_PRIORITY) },
    });
  };

  switch (preset.kind) {
    case "full-graph": {
      // 决定：完整全景保留每本书的完整逻辑骨架和全部跨书知识边，无降级。
      for (const edge of data.edges) pushEdge(edge.id, edge.from, edge.to, true);
      break;
    }
    case "common-question": {
      // 主布局关系：问题答案内部关系（两端属于同一个非书籍容器分组）+ supportLinks 汇聚投影。
      const groupOfNode = new Map<string, string>();
      for (const group of groups) {
        if (group.kind === "book") continue;
        for (const nodeId of group.nodeIds) groupOfNode.set(nodeId, group.id);
      }
      for (const edge of data.edges) {
        const sameAnswer =
          groupOfNode.has(edge.from) && groupOfNode.get(edge.from) === groupOfNode.get(edge.to);
        pushEdge(edge.id, edge.from, edge.to, sameAnswer);
      }
      data.supportLinks.forEach((link, index) => {
        pushEdge(`support-${index}`, link.fromNodeId, link.toSynthesisNodeId, true);
      });
      break;
    }
    case "layered":
    case "local-bridge": {
      // 主布局关系：highlightEdgeIds；其余边作为弱约束，不决定核心端点距离。
      const highlighted = new Set(preset.highlightEdgeIds);
      for (const edge of data.edges) pushEdge(edge.id, edge.from, edge.to, highlighted.has(edge.id));
      break;
    }
    case "multi-perspective": {
      // KnowledgeEdge 只作弱约束；真正的主布局线是合成的中心→分组连线，在下面单独追加。
      for (const edge of data.edges) pushEdge(edge.id, edge.from, edge.to, false);
      break;
    }
  }

  const byParent = groupTree(groups);
  const topLevelGroups = byParent.get(null) ?? [];
  const groupNodes = topLevelGroups.map((group) => elkNodeForGroup(group, byParent));

  let children: ElkNode[] = groupNodes;
  let centerNodeId: string | null = null;

  if (preset.layout === "radial") {
    // 探针结论：radial 面对无边的分组层会把节点重叠堆叠，因此总是加一个合成中心节点，
    // 向每个顶层分组连一条主布局边，做成星形树（RADIAL_STRATEGY）。
    centerNodeId = CENTER_NODE_ID;
    children = [{ id: centerNodeId, width: CENTER_NODE_SIZE.width, height: CENTER_NODE_SIZE.height }, ...groupNodes];
    for (const group of topLevelGroups) {
      pushEdge(`${centerNodeId}-${group.id}`, centerNodeId, group.id, true);
    }
  }

  const elkGraph: ElkNode = {
    id: "root",
    layoutOptions: { ...ROOT_LAYOUT_OPTIONS[preset.layout] },
    children,
    edges: layoutEdges,
  };

  const contextEdgeIds = layoutEdges
    .map((edge) => edge.id)
    .filter((id) => !primaryEdgeIds.has(id));

  return {
    elkGraph,
    primaryEdgeIds: [...primaryEdgeIds].sort(),
    contextEdgeIds: contextEdgeIds.sort(),
    centerNodeId,
  };
}

/**
 * 递归累加祖先容器偏移，把 ELK 的"相对父容器"坐标换算成绝对坐标；只提取 x/y，
 * 绝不把 elkjs 原始返回对象（带有逐次调用间会变化的内部字段）向下传递。
 */
function extractPositions(
  node: ElkNode,
  offsetX: number,
  offsetY: number,
  positions: Record<string, { x: number; y: number }>,
): void {
  for (const child of node.children ?? []) {
    const absoluteX = offsetX + (child.x ?? 0);
    const absoluteY = offsetY + (child.y ?? 0);
    if (child.children && child.children.length > 0) {
      extractPositions(child, absoluteX, absoluteY, positions);
    } else {
      // `+ 0` 消掉 `Math.round(-0)` 残留的负零：canonical JSON 会把它序列化成 "-0"，
      // 两台机器上可能不一致。
      positions[child.id] = { x: Math.round(absoluteX) + 0, y: Math.round(absoluteY) + 0 };
    }
  }
}

function descendantNodeIds(
  group: CanvasRuntimeGroup,
  childrenByParent: ReadonlyMap<string, readonly CanvasRuntimeGroup[]>,
): readonly string[] {
  return [
    ...group.nodeIds,
    ...(childrenByParent.get(group.id) ?? []).flatMap((child) => descendantNodeIds(child, childrenByParent)),
  ];
}

/**
 * ELK radial correctly prevents group overlap, but can leave one very wide empty column between
 * the center topic and an asymmetric set of group boxes. Collapse only that empty space: every
 * group keeps its internal geometry, and x-overlapping groups move as one column.
 */
export function compactRadialColumns(
  groups: readonly CanvasRuntimeGroup[],
  positions: Record<string, { x: number; y: number }>,
  centerPosition: { readonly x: number; readonly y: number },
): { readonly positions: PositionMap; readonly centerPosition: { readonly x: number; readonly y: number } } {
  const boundsById = computeCanvasGroupBounds(groups, positions);
  const childrenByParent = new Map<string, CanvasRuntimeGroup[]>();
  for (const group of groups) {
    if (group.parentGroupId === null) continue;
    const siblings = childrenByParent.get(group.parentGroupId) ?? [];
    siblings.push(group);
    childrenByParent.set(group.parentGroupId, siblings);
  }

  const items: RadialColumnItem[] = groups
    .filter((group) => group.parentGroupId === null)
    .map((group) => {
      const bounds = boundsById.get(group.id)!;
      return {
        id: group.id,
        left: bounds.x,
        right: bounds.x + bounds.width,
        nodeIds: descendantNodeIds(group, childrenByParent),
        center: false,
      };
    });
  items.push({
    id: CENTER_NODE_ID,
    left: centerPosition.x,
    right: centerPosition.x + CENTER_NODE_SIZE.width,
    nodeIds: [],
    center: true,
  });
  items.sort((left, right) => left.left - right.left || left.id.localeCompare(right.id));

  const columns: RadialColumn[] = [];
  for (const item of items) {
    const previous = columns.at(-1);
    if (previous && item.left <= previous.right) {
      previous.items.push(item);
      previous.right = Math.max(previous.right, item.right);
    } else {
      columns.push({ left: item.left, right: item.right, items: [item] });
    }
  }

  let accumulatedShift = 0;
  let previousRight = columns[0]?.right ?? 0;
  let compactedCenter = centerPosition;
  for (let index = 1; index < columns.length; index += 1) {
    const column = columns[index]!;
    const adjustedLeft = column.left - accumulatedShift;
    accumulatedShift += Math.max(0, adjustedLeft - previousRight - RADIAL_MAX_COLUMN_GAP_PX);
    for (const item of column.items) {
      if (item.center) {
        compactedCenter = { x: centerPosition.x - accumulatedShift, y: centerPosition.y };
        continue;
      }
      for (const nodeId of item.nodeIds) {
        const position = positions[nodeId]!;
        positions[nodeId] = { x: position.x - accumulatedShift, y: position.y };
      }
    }
    previousRight = column.right - accumulatedShift;
  }

  return { positions, centerPosition: compactedCenter };
}

const elk = new ELK();

export async function layoutPreset(
  preset: LayoutPreset,
  groups: readonly CanvasRuntimeGroup[],
  data: LayoutData,
): Promise<LaidOutPreset> {
  const { elkGraph, centerNodeId } = buildLayoutGraph(preset, groups, data);
  const laidOut = await elk.layout(elkGraph);

  const positions: Record<string, { x: number; y: number }> = {};
  extractPositions(laidOut, 0, 0, positions);

  let centerPosition: { x: number; y: number } | null = null;
  if (centerNodeId) {
    centerPosition = positions[centerNodeId] ?? null;
    delete positions[centerNodeId];
  }

  return centerPosition && preset.layout === "radial"
    ? compactRadialColumns(groups, positions, centerPosition)
    : { positions, centerPosition };
}

export type LayoutFingerprintOverrides = {
  readonly nodeWidth?: number;
  readonly nodeHeight?: number;
  readonly centerWidth?: number;
  readonly centerHeight?: number;
  readonly fitPadding?: number;
  readonly groupPadding?: number;
  readonly containerPadding?: number;
};

/**
 * 覆盖：ELK 版本、四套 layout 配置对象、固定节点尺寸常量（含 radial 合成中心节点）、
 * fit padding、group/container padding、取整规则、radial 的兜底策略。改任何一项都会让这个值变化（决定六）。
 * 默认值直接来自 `layout-config.js` 转发的 `@bkg/schema/src/canvas-layout-metrics.ts`
 * 常量，不在这里复制数字。
 */
export function computeLayoutFingerprint(overrides: LayoutFingerprintOverrides = {}): string {
  const digest = hashCanonical({
    elkVersion: ELK_VERSION,
    rootLayoutOptions: ROOT_LAYOUT_OPTIONS,
    groupLayoutOptions: GROUP_LAYOUT_OPTIONS,
    nodeWidth: overrides.nodeWidth ?? NODE_SIZE.width,
    nodeHeight: overrides.nodeHeight ?? NODE_SIZE.height,
    centerWidth: overrides.centerWidth ?? CENTER_NODE_SIZE.width,
    centerHeight: overrides.centerHeight ?? CENTER_NODE_SIZE.height,
    fitPadding: overrides.fitPadding ?? FIT_PADDING,
    groupPadding: overrides.groupPadding ?? GROUP_PADDING,
    containerPadding: overrides.containerPadding ?? CONTAINER_PADDING,
    roundingRule: "round-half-away-from-zero-plus-zero",
    radialStrategy: RADIAL_STRATEGY,
    radialCompactionStrategy: RADIAL_COMPACTION_STRATEGY,
    radialMaxColumnGap: RADIAL_MAX_COLUMN_GAP_PX,
    focusedPresetNodeStrategy: FOCUSED_PRESET_NODE_STRATEGY,
  });
  return `lay_${digest.slice("sha256:".length, "sha256:".length + 16)}`;
}
