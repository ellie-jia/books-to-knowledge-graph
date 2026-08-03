import type { BookRuntime, KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import { CANVAS_CENTER_NODE_SIZE_PX, CANVAS_NODE_SIZE_PX } from "@bkg/schema/src/canvas-layout-metrics.js";
import type { CanvasRuntimePreset } from "@bkg/schema/src/canvas-runtime.js";
import {
  BaseEdge,
  getSmoothStepPath,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccessibleRelationList, type AccessibleRelationEntry } from "./AccessibleRelationList.js";
import { buildCanvasModel, type CanvasModelPosition } from "./canvas-model.js";
import { CanvasControls } from "./CanvasControls.js";
import { CanvasGroup, type CanvasGroupFlowNode } from "./CanvasGroup.js";
import { CanvasLegend } from "./CanvasLegend.js";
import { CanvasNode, type CanvasFlowNode } from "./CanvasNode.js";
import { applyCanvasFocus, type CanvasFocus } from "./focus-model.js";

const ALL_FOCUS: CanvasFocus = { bookKey: null, provenance: null, relation: null };

type CanvasCenterData = { readonly subject: string };
type CanvasCenterFlowNode = Node<CanvasCenterData, "canvasCenter">;

/** The radial subject label (规格 §6.6.4): a visual anchor only, never a KnowledgeNode. */
function CanvasCenter({ data, width, height }: NodeProps<CanvasCenterFlowNode>) {
  return (
    <div className="canvas-center" style={{ width: width ?? 0, height: height ?? 0 }}>
      <span className="canvas-center-subject">{data.subject}</span>
    </div>
  );
}

type CanvasEdgeData = { readonly crossBook: boolean; readonly colorToken: string | null; readonly dimmed: boolean };
type SupportEdgeData = { readonly dimmed: boolean };

function CanvasEdgeLine({ sourceX, sourceY, targetX, targetY, data }: EdgeProps<Edge<CanvasEdgeData>>) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, borderRadius: 12 });
  const crossBook = data?.crossBook ?? false;
  return (
    <BaseEdge
      path={path}
      style={{
        stroke: crossBook || !data?.colorToken ? "var(--canvas-edge-neutral, #8a8a8a)" : `var(--${data.colorToken})`,
        strokeDasharray: crossBook ? "6 4" : undefined,
        opacity: data?.dimmed ? 0.35 : 1,
      }}
    />
  );
}

function SupportEdgeLine({ sourceX, sourceY, targetX, targetY, data }: EdgeProps<Edge<SupportEdgeData>>) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, borderRadius: 12 });
  return (
    <BaseEdge
      path={path}
      style={{
        stroke: "var(--canvas-edge-support, #b3b3b3)",
        strokeDasharray: "2 3",
        opacity: data?.dimmed ? 0.35 : 1,
      }}
    />
  );
}

const NODE_TYPES = { canvasNode: CanvasNode, canvasGroup: CanvasGroup, canvasCenter: CanvasCenter };
const EDGE_TYPES = { canvasEdge: CanvasEdgeLine, supportLink: SupportEdgeLine };

/**
 * Picks the handle pair whose side best matches the direction from `from` to `to`, so edges
 * route sensibly regardless of a preset's layout direction (containers/columns go sideways,
 * vertical-bands go down, radial spokes go outward). This is presentation only — it never
 * changes which nodes an edge connects.
 */
function bestHandleSides(from: CanvasModelPosition, to: CanvasModelPosition): { source: string; target: string } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { source: "right-source", target: "left-target" } : { source: "left-source", target: "right-target" };
  }
  return dy >= 0 ? { source: "bottom-source", target: "top-target" } : { source: "top-source", target: "bottom-target" };
}

export type KnowledgeCanvasProps = {
  readonly preset: CanvasRuntimePreset;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly books: readonly BookRuntime[];
  readonly routeKey: string;
  readonly onOpenNode: (nodeId: string) => void;
  /** Overridable for tests; defaults to the real media query. */
  readonly reducedMotion?: boolean;
};

function KnowledgeCanvasInner({
  preset,
  nodes,
  edges,
  books,
  onOpenNode,
  reducedMotion = false,
}: KnowledgeCanvasProps) {
  const { t } = useTranslation();
  const { fitView } = useReactFlow();
  const [focus, setFocus] = useState<CanvasFocus>(ALL_FOCUS);

  useEffect(() => {
    setFocus(ALL_FOCUS);
  }, [preset.key]);

  const nodesById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const edgesById = useMemo(() => new Map(edges.map((edge) => [edge.id, edge])), [edges]);
  const bookByKey = useMemo(() => new Map(books.map((book) => [book.key, book])), [books]);
  const model = useMemo(() => buildCanvasModel(preset, nodesById, edgesById), [preset, nodesById, edgesById]);

  const focusResult = useMemo(
    () =>
      applyCanvasFocus(
        nodes,
        edges,
        { focusNodeIds: model.focusNodeIds, highlightEdgeIds: model.highlightEdgeIds },
        focus,
      ),
    [nodes, edges, model, focus],
  );

  const positionByNodeId = useMemo(() => {
    const map = new Map<string, CanvasModelPosition>();
    for (const entry of model.nodes) map.set(entry.node.id, entry.position);
    return map;
  }, [model]);

  const rfNodes = useMemo(() => {
    const groupNodes: CanvasGroupFlowNode[] = model.groups.map((entry) => ({
      id: `group-${entry.group.id}`,
      type: "canvasGroup",
      position: { x: entry.bounds.x, y: entry.bounds.y },
      width: entry.bounds.width,
      height: entry.bounds.height,
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: 0,
      data: {
        title: entry.group.title,
        colorToken: entry.group.kind === "book" ? entry.group.bookKey && bookByKey.get(entry.group.bookKey)?.colorToken || null : null,
      },
    }));

    const knowledgeNodes: CanvasFlowNode[] = model.nodes.map((entry) => {
      const book = entry.node.bookKey !== null ? bookByKey.get(entry.node.bookKey) : undefined;
      return {
        id: entry.node.id,
        type: "canvasNode",
        position: entry.position,
        // Sizes are always exactly the shared fixed box (never variable), so this is set
        // directly on the node instead of waiting on a browser measurement pass — that also
        // keeps `isNodeInitialized` (and therefore edge rendering) independent of a real
        // ResizeObserver ever actually firing.
        width: CANVAS_NODE_SIZE_PX.width,
        height: CANVAS_NODE_SIZE_PX.height,
        draggable: false,
        connectable: false,
        selectable: true,
        focusable: false,
        zIndex: 1,
        data: {
          node: entry.node,
          bookTitle: book?.title ?? null,
          displayIndex: book?.displayIndex ?? null,
          colorToken: book?.colorToken ?? null,
          dimmed: !focusResult.emphasizedNodeIds.has(entry.node.id),
          onOpen: onOpenNode,
        },
      };
    });

    const centerNodes: CanvasCenterFlowNode[] =
      model.centerPosition && preset.subject
        ? [
            {
              id: "canvas-center",
              type: "canvasCenter",
              position: model.centerPosition,
              width: CANVAS_CENTER_NODE_SIZE_PX.width,
              height: CANVAS_CENTER_NODE_SIZE_PX.height,
              draggable: false,
              selectable: false,
              focusable: false,
              zIndex: 1,
              data: { subject: preset.subject },
            },
          ]
        : [];

    return [...groupNodes, ...knowledgeNodes, ...centerNodes];
  }, [model, bookByKey, focusResult, onOpenNode, preset.subject]);

  const rfEdges = useMemo(() => {
    const knowledgeEdges: Edge<CanvasEdgeData>[] = model.edges.map((edge) => {
      const fromPosition = positionByNodeId.get(edge.from);
      const toPosition = positionByNodeId.get(edge.to);
      const handles = fromPosition && toPosition ? bestHandleSides(fromPosition, toPosition) : null;
      const fromBookKey = nodesById.get(edge.from)?.bookKey ?? null;
      return {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        ...(handles ? { sourceHandle: handles.source, targetHandle: handles.target } : {}),
        type: "canvasEdge",
        focusable: false,
        selectable: false,
        data: {
          crossBook: edge.crossBook,
          colorToken: !edge.crossBook && fromBookKey ? (bookByKey.get(fromBookKey)?.colorToken ?? null) : null,
          dimmed: !focusResult.emphasizedEdgeIds.has(edge.id),
        },
      };
    });

    const supportEdges: Edge<SupportEdgeData>[] = model.supportLinks.map((link, index) => {
      const fromPosition = positionByNodeId.get(link.fromNodeId);
      const toPosition = positionByNodeId.get(link.toSynthesisNodeId);
      const handles = fromPosition && toPosition ? bestHandleSides(fromPosition, toPosition) : null;
      return {
        id: `support-${index}`,
        source: link.fromNodeId,
        target: link.toSynthesisNodeId,
        ...(handles ? { sourceHandle: handles.source, targetHandle: handles.target } : {}),
        type: "supportLink",
        focusable: false,
        selectable: false,
        data: { dimmed: false },
      };
    });

    return [...knowledgeEdges, ...supportEdges];
  }, [model, positionByNodeId, nodesById, bookByKey, focusResult]);

  // Re-fits only when the preset itself changes; a focus-only change must not re-run fitView.
  // `model.fitNodeIds`/`model.fitPadding`/`reducedMotion` are intentionally read fresh from the
  // closure rather than added to the dependency array, which is keyed on `preset.key` alone.
  useEffect(() => {
    fitView({
      nodes: model.fitNodeIds.map((id) => ({ id })),
      padding: `${model.fitPadding}px`,
      duration: reducedMotion ? 0 : 300,
    });
  }, [preset.key, fitView]);

  const canvasBooks = books.map((book) => ({
    bookKey: book.key,
    displayIndex: book.displayIndex,
    title: book.title,
    colorToken: book.colorToken,
  }));

  const relationEntries: AccessibleRelationEntry[] = model.edges.map((edge) => ({
    edge,
    fromTitle: nodesById.get(edge.from)?.title ?? edge.from,
    toTitle: nodesById.get(edge.to)?.title ?? edge.to,
  }));
  const supportEntries = model.supportLinks.map((link) => ({
    fromTitle: nodesById.get(link.fromNodeId)?.title ?? link.fromNodeId,
    toTitle: nodesById.get(link.toSynthesisNodeId)?.title ?? link.toSynthesisNodeId,
  }));

  return (
    <div className="knowledge-canvas" data-testid="knowledge-canvas" data-preset={preset.key} data-kind={preset.kind}>
      {preset.subject ? <p className="knowledge-canvas-subject">{preset.subject}</p> : null}
      <CanvasControls focus={focus} onChange={setFocus} books={canvasBooks} />
      <div className="knowledge-canvas-flow" style={{ width: "100%", height: "32rem" }}>
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          elementsSelectable
          panOnScroll
          zoomOnScroll
          fitView={false}
          proOptions={{ hideAttribution: true }}
          aria-label={t("common:canvas.relationsHeading")}
        />
      </div>
      <CanvasLegend books={canvasBooks} />
      <AccessibleRelationList entries={relationEntries} supportEntries={supportEntries} />
    </div>
  );
}

/** Public entry point: owns the `ReactFlowProvider` so `useReactFlow()` works inside. */
export function KnowledgeCanvas(props: KnowledgeCanvasProps) {
  return (
    <ReactFlowProvider>
      <KnowledgeCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
