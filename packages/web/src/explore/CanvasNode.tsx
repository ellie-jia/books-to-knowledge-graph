import type { KnowledgeNode } from "@bkg/schema";
import { CANVAS_NODE_SIZE_PX } from "@bkg/schema/src/canvas-layout-metrics.js";
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { PROVENANCE_KEYS } from "../components/KnowledgeNodeCard.js";
import { CANVAS_PORT_OFFSETS_PX, type CanvasPortSide } from "./canvas-edge-routing.js";

export type CanvasNodeData = {
  readonly node: KnowledgeNode;
  readonly bookTitle: string | null;
  readonly displayIndex: number | null;
  readonly colorToken: string | null;
  readonly dimmed: boolean;
  readonly onOpen: (nodeId: string) => void;
  readonly supportCount: number;
  readonly supportExpanded: boolean;
  readonly onToggleSupport: (() => void) | null;
};

export type CanvasFlowNode = Node<CanvasNodeData, "canvasNode">;

export const CANVAS_HANDLE_SIZE_PX = 6;

export const HANDLE_SIDES: readonly { readonly id: CanvasPortSide; readonly position: Position }[] = [
  { id: "top", position: Position.Top },
  { id: "right", position: Position.Right },
  { id: "bottom", position: Position.Bottom },
  { id: "left", position: Position.Left },
] as const;

export const CANVAS_HANDLE_PORTS = HANDLE_SIDES.flatMap(({ id, position }) =>
  CANVAS_PORT_OFFSETS_PX.map((offset, index) => ({ id: `${id}-${index}`, position, offset })),
);

function handleStyle(position: Position, offset: number): CSSProperties {
  const common = { width: CANVAS_HANDLE_SIZE_PX, height: CANVAS_HANDLE_SIZE_PX };
  if (position === Position.Top || position === Position.Bottom) {
    return { ...common, left: CANVAS_NODE_SIZE_PX.width / 2 + offset };
  }
  return { ...common, top: CANVAS_NODE_SIZE_PX.height / 2 + offset };
}

/**
 * Fixed 260×96 CSS px box (规格 §6.4「编译期布局」)：the inline size is set directly on the
 * root element (not only via a CSS class) so a test can compare `element.style` against the
 * shared constant without a real layout engine, and long content can never grow the box —
 * truncation is enforced by `overflow: hidden` plus line-clamped inner elements, not by content
 * length. Handles are invisible and exist on all four sides, both as source and target, because
 * layouts route edges in every direction (containers/columns go sideways, vertical-bands go down,
 * radial spokes go outward) and this is a read-only diagram, never a connection-drawing surface.
 */
export function CanvasNode({ data }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation();
  const provenanceLabel = t(PROVENANCE_KEYS[data.node.provenance]);
  const aiNamed = data.node.titleSource === "curated_label";
  const bookIndexNote =
    data.displayIndex !== null ? t("knowledge:nodeCard.bookIndexNote", { index: data.displayIndex }) : "";
  const accessibleName = t(
    data.bookTitle === null ? "knowledge:nodeCard.accessibleNameSynthesis" : "knowledge:nodeCard.accessibleName",
    {
      title: data.node.title,
      titleSourceNote: aiNamed ? t("knowledge:nodeCard.aiNamed") : "",
      nodeType: t(`knowledge:nodeType.${data.node.type}`),
      provenance: provenanceLabel,
      book: data.bookTitle ?? "",
      bookIndexNote,
    },
  );
  const colorClass = data.colorToken !== null ? `canvas-node--${data.colorToken}` : "canvas-node--ai-synthesis";
  const hasSupportDisclosure = data.supportCount > 0 && data.onToggleSupport !== null;
  const visibleProvenance = hasSupportDisclosure
    ? `${provenanceLabel} · ${t("common:canvas.supportCount", { count: data.supportCount })}`
    : provenanceLabel;

  return (
    <button
      type="button"
      className={`canvas-node ${colorClass}${data.dimmed ? " canvas-node--dimmed" : ""}${data.supportExpanded ? " canvas-node--support-expanded" : ""}`}
      style={{
        width: `${CANVAS_NODE_SIZE_PX.width}px`,
        height: `${CANVAS_NODE_SIZE_PX.height}px`,
        overflow: "hidden",
      }}
      aria-label={
        hasSupportDisclosure
          ? `${accessibleName}。${t("common:canvas.supportDisclosureAccessibleName", {
              count: data.supportCount,
              action: t(data.supportExpanded ? "common:canvas.supportCollapseAction" : "common:canvas.supportExpandAction"),
            })}`
          : accessibleName
      }
      aria-pressed={hasSupportDisclosure ? data.supportExpanded : undefined}
      data-dimmed={data.dimmed}
      onClick={() => {
        if (hasSupportDisclosure) data.onToggleSupport?.();
        else data.onOpen(data.node.id);
      }}
    >
      {CANVAS_HANDLE_PORTS.flatMap(({ id, position, offset }) => [
        <Handle
          key={`${id}-source`}
          id={`${id}-source`}
          type="source"
          position={position}
          className="canvas-node-handle"
          style={handleStyle(position, offset)}
        />,
        <Handle
          key={`${id}-target`}
          id={`${id}-target`}
          type="target"
          position={position}
          className="canvas-node-handle"
          style={handleStyle(position, offset)}
        />,
      ])}
      <p className="canvas-node-heading" data-testid="canvas-node-meta">
        <span className="canvas-node-title" data-testid="canvas-node-title">
          {data.node.title}
        </span>
        <span className="canvas-node-provenance">{visibleProvenance}</span>
      </p>
      <p className="canvas-node-summary" data-testid="canvas-node-summary">
        {data.node.summary}
      </p>
    </button>
  );
}
