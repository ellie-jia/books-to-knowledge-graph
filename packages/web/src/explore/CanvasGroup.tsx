import type { Node, NodeProps } from "@xyflow/react";

export type CanvasGroupData = {
  readonly title: string;
  /** Book containers use their book's stable color; semantic/context/convergence groups don't. */
  readonly colorToken: string | null;
};

export type CanvasGroupFlowNode = Node<CanvasGroupData, "canvasGroup">;

/**
 * A purely geometric background container (规格 §6.4「关键设计决定 5」): its bounds come from
 * `buildCanvasModel()`'s bounding box over already-placed nodes, never from its own layout pass.
 * It carries the group's title as plain readable text (layered bands and multi-perspective
 * viewpoints are real structural information, not decoration) but is never interactive itself —
 * clicking through to a node happens on the node buttons layered above it.
 */
export function CanvasGroup({ data, width, height }: NodeProps<CanvasGroupFlowNode>) {
  return (
    <div
      className={`canvas-group${data.colorToken !== null ? ` canvas-group--${data.colorToken}` : ""}`}
      style={{ width: width ?? 0, height: height ?? 0 }}
    >
      <span className="canvas-group-title">{data.title}</span>
    </div>
  );
}
