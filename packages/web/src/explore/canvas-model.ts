import {
  computeCanvasGroupBounds,
  type CanvasGroupBounds,
} from "@bkg/schema/src/canvas-group-geometry.js";
import type {
  CanvasRuntimeGroup,
  CanvasRuntimePreset,
  SupportLink,
} from "@bkg/schema/src/canvas-runtime.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { CanvasPresetKind } from "@bkg/schema/src/presentation.js";

export type CanvasModelPosition = { readonly x: number; readonly y: number };

export type CanvasModelBounds = CanvasGroupBounds;

export type CanvasModelNode = {
  readonly node: KnowledgeNode;
  readonly position: CanvasModelPosition;
  readonly groupId: string;
};

export type CanvasModelGroup = {
  readonly group: CanvasRuntimeGroup;
  readonly bounds: CanvasModelBounds;
};

export type CanvasModel = {
  readonly presetKey: string;
  readonly kind: CanvasPresetKind;
  readonly nodes: readonly CanvasModelNode[];
  readonly groups: readonly CanvasModelGroup[];
  readonly edges: readonly KnowledgeEdge[];
  readonly supportLinks: readonly SupportLink[];
  readonly centerPosition: CanvasModelPosition | null;
  readonly focusNodeIds: ReadonlySet<string>;
  readonly highlightEdgeIds: ReadonlySet<string>;
  readonly fitNodeIds: readonly string[];
  readonly fitPadding: number;
  readonly dimNonFocus: boolean;
};

/** Sorted DFS over the group tree: siblings by `order`, parents before their children. */
function orderedGroupTree(groups: readonly CanvasRuntimeGroup[]): readonly CanvasRuntimeGroup[] {
  const byParent = new Map<string | null, CanvasRuntimeGroup[]>();
  for (const group of groups) {
    const siblings = byParent.get(group.parentGroupId) ?? [];
    siblings.push(group);
    byParent.set(group.parentGroupId, siblings);
  }
  for (const siblings of byParent.values()) siblings.sort((left, right) => left.order - right.order);

  const ordered: CanvasRuntimeGroup[] = [];
  const walk = (parentId: string | null): void => {
    for (const group of byParent.get(parentId) ?? []) {
      ordered.push(group);
      walk(group.id);
    }
  };
  walk(null);
  return ordered;
}

/**
 * Pure, deterministic projection of one compiled `CanvasRuntimePreset` into a render-ready model.
 * Positions are read verbatim from the preset — nothing here recomputes a coordinate. Group
 * bounds are a geometric bounding box over the shared fixed node size and group padding; they are a
 * drawing container only and never influence node identity, order, or edges (regulation §6.4).
 */
export function buildCanvasModel(
  preset: CanvasRuntimePreset,
  nodesById: ReadonlyMap<string, KnowledgeNode>,
  edgesById: ReadonlyMap<string, KnowledgeEdge>,
): CanvasModel {
  const orderedGroups = orderedGroupTree(preset.groups);

  const groupIdByNodeId = new Map<string, string>();
  for (const group of orderedGroups) {
    for (const nodeId of group.nodeIds) groupIdByNodeId.set(nodeId, group.id);
  }

  const nodes: CanvasModelNode[] = orderedGroups.flatMap((group) =>
    group.nodeIds.map((nodeId) => ({
      node: nodesById.get(nodeId)!,
      position: preset.positions[nodeId]!,
      groupId: group.id,
    })),
  );

  const boundsById = computeCanvasGroupBounds(orderedGroups, preset.positions);

  const groups: CanvasModelGroup[] = orderedGroups
    .filter((group) => boundsById.has(group.id))
    .map((group) => ({ group, bounds: boundsById.get(group.id)! }));

  const edges = preset.layoutEdgeIds.map((edgeId) => edgesById.get(edgeId)!);

  return {
    presetKey: preset.key,
    kind: preset.kind,
    nodes,
    groups,
    edges,
    supportLinks: preset.supportLinks,
    centerPosition: preset.centerPosition ?? null,
    focusNodeIds: new Set(preset.focusNodeIds),
    highlightEdgeIds: new Set(preset.highlightEdgeIds),
    fitNodeIds: preset.fitNodeIds,
    fitPadding: preset.fitPadding,
    dimNonFocus: preset.dimNonFocus,
  };
}
