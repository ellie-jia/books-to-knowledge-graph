import {
  CANVAS_CONTAINER_PADDING_PX,
  CANVAS_GROUP_PADDING_PX,
  CANVAS_NODE_SIZE_PX,
} from "./canvas-layout-metrics.js";
import type { CanvasRuntimeGroup } from "./canvas-runtime.js";

export type CanvasGroupBounds = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type CanvasGroupPair = {
  readonly firstGroupId: string;
  readonly secondGroupId: string;
};

function unionBounds(boxes: readonly CanvasGroupBounds[]): CanvasGroupBounds {
  const minX = Math.min(...boxes.map((box) => box.x));
  const minY = Math.min(...boxes.map((box) => box.y));
  const maxX = Math.max(...boxes.map((box) => box.x + box.width));
  const maxY = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function padBounds(bounds: CanvasGroupBounds, padding: number): CanvasGroupBounds {
  return {
    x: bounds.x - padding,
    y: bounds.y - padding,
    width: bounds.width + padding * 2,
    height: bounds.height + padding * 2,
  };
}

/**
 * Browser-safe geometry shared by Compiler validation and Web rendering. Leaf groups wrap their
 * fixed-size nodes; parent containers wrap the already-padded bounds of their direct children.
 */
export function computeCanvasGroupBounds(
  groups: readonly CanvasRuntimeGroup[],
  positions: Readonly<Record<string, { readonly x: number; readonly y: number }>>,
): ReadonlyMap<string, CanvasGroupBounds> {
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const childrenByParent = new Map<string, CanvasRuntimeGroup[]>();
  for (const group of groups) {
    if (group.parentGroupId === null) continue;
    const children = childrenByParent.get(group.parentGroupId) ?? [];
    children.push(group);
    childrenByParent.set(group.parentGroupId, children);
  }

  const boundsById = new Map<string, CanvasGroupBounds>();
  const visiting = new Set<string>();
  const resolve = (group: CanvasRuntimeGroup): CanvasGroupBounds => {
    const existing = boundsById.get(group.id);
    if (existing) return existing;
    if (visiting.has(group.id)) throw new Error(`Canvas group hierarchy contains a cycle at ${group.id}`);
    visiting.add(group.id);

    let bounds: CanvasGroupBounds;
    if (group.nodeIds.length > 0) {
      const nodeBoxes = group.nodeIds.map((nodeId) => {
        const position = positions[nodeId];
        if (!position) throw new Error(`Canvas group ${group.id} is missing position for node ${nodeId}`);
        return {
          x: position.x,
          y: position.y,
          width: CANVAS_NODE_SIZE_PX.width,
          height: CANVAS_NODE_SIZE_PX.height,
        };
      });
      bounds = padBounds(unionBounds(nodeBoxes), CANVAS_GROUP_PADDING_PX);
    } else {
      const childBounds = (childrenByParent.get(group.id) ?? []).map(resolve);
      if (childBounds.length === 0) throw new Error(`Canvas container ${group.id} has no child bounds`);
      bounds = padBounds(unionBounds(childBounds), CANVAS_CONTAINER_PADDING_PX);
    }

    visiting.delete(group.id);
    boundsById.set(group.id, bounds);
    return bounds;
  };

  for (const group of groupsById.values()) resolve(group);
  return boundsById;
}

function hasPositiveAreaIntersection(first: CanvasGroupBounds, second: CanvasGroupBounds): boolean {
  return (
    Math.min(first.x + first.width, second.x + second.width) > Math.max(first.x, second.x) &&
    Math.min(first.y + first.height, second.y + second.height) > Math.max(first.y, second.y)
  );
}

export function findCanvasSiblingOverlaps(
  groups: readonly CanvasRuntimeGroup[],
  positions: Readonly<Record<string, { readonly x: number; readonly y: number }>>,
): readonly CanvasGroupPair[] {
  const boundsById = computeCanvasGroupBounds(groups, positions);
  const overlaps: CanvasGroupPair[] = [];
  for (let firstIndex = 0; firstIndex < groups.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < groups.length; secondIndex += 1) {
      const first = groups[firstIndex]!;
      const second = groups[secondIndex]!;
      if (first.parentGroupId !== second.parentGroupId) continue;
      if (hasPositiveAreaIntersection(boundsById.get(first.id)!, boundsById.get(second.id)!)) {
        overlaps.push({ firstGroupId: first.id, secondGroupId: second.id });
      }
    }
  }
  return overlaps;
}

export function findCanvasGroupContainmentViolations(
  groups: readonly CanvasRuntimeGroup[],
  positions: Readonly<Record<string, { readonly x: number; readonly y: number }>>,
): readonly CanvasGroupPair[] {
  const boundsById = computeCanvasGroupBounds(groups, positions);
  const violations: CanvasGroupPair[] = [];
  for (const child of groups) {
    if (child.parentGroupId === null) continue;
    const parent = boundsById.get(child.parentGroupId)!;
    const childBounds = boundsById.get(child.id)!;
    const contains =
      parent.x <= childBounds.x &&
      parent.y <= childBounds.y &&
      parent.x + parent.width >= childBounds.x + childBounds.width &&
      parent.y + parent.height >= childBounds.y + childBounds.height;
    if (!contains) violations.push({ firstGroupId: child.parentGroupId, secondGroupId: child.id });
  }
  return violations;
}
