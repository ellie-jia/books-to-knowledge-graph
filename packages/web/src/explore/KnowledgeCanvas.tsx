import type { BookRuntime, KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import { CANVAS_CENTER_NODE_SIZE_PX, CANVAS_NODE_SIZE_PX } from "@bkg/schema/src/canvas-layout-metrics.js";
import type { CanvasRuntimePreset } from "@bkg/schema/src/canvas-runtime.js";
import {
  BaseEdge,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Overlay } from "../components/Overlay.js";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { AccessibleRelationList, type AccessibleRelationEntry } from "./AccessibleRelationList.js";
import { buildCanvasModel, type CanvasModelPosition } from "./canvas-model.js";
import { CanvasControls } from "./CanvasControls.js";
import { crossBookEdgeStrokeWidth } from "./canvas-edge-visuals.js";
import {
  assignCanvasEdgeRoutes,
  buildCanvasEdgePath,
  type CanvasEdgeRoute,
} from "./canvas-edge-routing.js";
import { CanvasGroup } from "./CanvasGroup.js";
import { CanvasLegend } from "./CanvasLegend.js";
import { CanvasNode, CANVAS_HANDLE_PORTS, CANVAS_HANDLE_SIZE_PX, type CanvasFlowNode } from "./CanvasNode.js";
import { applyCanvasFocus, edgeMatchesRelation, type CanvasFocus } from "./focus-model.js";
import { relationTypeLabel } from "../i18n/relation-label.js";

const ALL_FOCUS: CanvasFocus = { bookKey: null, bookKeys: null, provenance: null, relation: null };
const CANVAS_MIN_ZOOM = 0.1;
const CANVAS_EDGE_OBSTACLE_CLEARANCE_PX = 12;
const CANVAS_LEAF_GROUP_VISUAL_GUTTER_PX = 8;

type CanvasCenterData = { readonly subject: string };
type CanvasCenterFlowNode = Node<CanvasCenterData, "canvasCenter">;
type RelationDetailsSelection =
  | { readonly kind: "knowledge"; readonly edge: KnowledgeEdge }
  | {
      readonly kind: "support";
      readonly fromNodeId: string;
      readonly toSynthesisNodeId: string;
    };

function RelationDetails({
  selection,
  nodesById,
  onClose,
  restoreFocusTo,
}: {
  readonly selection: RelationDetailsSelection;
  readonly nodesById: ReadonlyMap<string, KnowledgeNode>;
  readonly onClose: () => void;
  readonly restoreFocusTo: HTMLElement | null;
}) {
  const { t } = useTranslation();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const isSupport = selection.kind === "support";
  const from = nodesById.get(isSupport ? selection.fromNodeId : selection.edge.from)!;
  const to = nodesById.get(isSupport ? selection.toSynthesisNodeId : selection.edge.to)!;

  return (
    <Overlay
      placement={isDesktop ? "side" : "bottom-sheet"}
      open
      labelledBy="canvas-relation-details-heading"
      onClose={onClose}
      restoreFocusTo={restoreFocusTo}
    >
      <h2 id="canvas-relation-details-heading">{t("common:canvas.relationDetailsHeading")}</h2>
      <p className="canvas-relation-details-meta">
        {isSupport ? (
          <span>{t("common:canvas.supportHeading")}</span>
        ) : (
          <>
            <span>{selection.edge.crossBook ? t("common:canvas.relationDetailsCrossBook") : t("common:canvas.relationDetailsWithinBook")}</span>
            <span>{relationTypeLabel(selection.edge.type, t)}</span>
          </>
        )}
      </p>
      <div className="canvas-relation-details-endpoints">
        <div>
          <span>{t(isSupport ? "common:canvas.relationDetailsEvidence" : "common:canvas.relationDetailsFrom")}</span>
          <strong>{from.title}</strong>
        </div>
        <span className="canvas-relation-details-arrow" aria-hidden="true">→</span>
        <div>
          <span>{t(isSupport ? "common:canvas.relationDetailsSynthesis" : "common:canvas.relationDetailsTo")}</span>
          <strong>{to.title}</strong>
        </div>
      </div>
      <p className="canvas-relation-details-explanation" data-testid="canvas-relation-details-explanation">
        {isSupport
          ? t("common:canvas.relationDetailsSupportExplanation", { from: from.title, to: to.title })
          : selection.edge.explanation}
      </p>
    </Overlay>
  );
}

/** The radial subject label (规格 §6.6.4): a visual anchor only, never a KnowledgeNode. */
function CanvasCenter({ data, width, height }: NodeProps<CanvasCenterFlowNode>) {
  return (
    <div className="canvas-center" style={{ width: width ?? 0, height: height ?? 0 }}>
      <span className="canvas-center-subject">{data.subject}</span>
    </div>
  );
}

type CanvasEdgeData = {
  readonly crossBook: boolean;
  readonly colorToken: string | null;
  readonly dimmed: boolean;
  readonly hiddenByRelationFocus: boolean;
  readonly relationFocused: boolean;
  readonly relationLabel: string;
  readonly route: CanvasEdgeRoute;
};
type SupportEdgeData = {
  readonly dimmed: boolean;
  readonly hiddenByRelationFocus: boolean;
  readonly route: CanvasEdgeRoute;
};

function CanvasEdgeLine({ sourceX, sourceY, targetX, targetY, data }: EdgeProps<Edge<CanvasEdgeData>>) {
  const zoom = useStore((state) => state.transform[2]);
  if (!data) return null;
  const { path, label } = buildCanvasEdgePath(
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
    data.route,
  );
  const crossBook = data?.crossBook ?? false;
  const opacity = data?.hiddenByRelationFocus ? 0 : data?.dimmed ? 0.35 : 1;
  const relationLabelWidth = data?.relationLabel
    ? Math.max(
        36,
        [...data.relationLabel].reduce(
          (width, character) => width + (character.codePointAt(0)! > 0x7f ? 11 : 7),
          10,
        ),
      )
    : 0;
  return (
    <>
      <BaseEdge
        path={path}
        style={{
          stroke: crossBook
            ? "var(--canvas-edge-cross-book, #52665a)"
            : data?.colorToken
              ? `var(--${data.colorToken})`
              : "var(--canvas-edge-neutral, #8a8a8a)",
          strokeWidth: crossBook ? crossBookEdgeStrokeWidth(zoom, data?.relationFocused ?? false) : 1,
          strokeDasharray: crossBook ? "6 4" : undefined,
          opacity,
        }}
      />
      {crossBook && data?.relationLabel ? (
        <g
          className="canvas-edge-label"
          transform={`translate(${label.x} ${label.y})`}
          style={{ opacity }}
        >
          <rect x={-relationLabelWidth / 2} y={-9} width={relationLabelWidth} height={18} rx={9} />
          <text textAnchor="middle" dominantBaseline="central">
            {data.relationLabel}
          </text>
        </g>
      ) : null}
    </>
  );
}

function SupportEdgeLine({ sourceX, sourceY, targetX, targetY, data }: EdgeProps<Edge<SupportEdgeData>>) {
  if (!data) return null;
  const { path } = buildCanvasEdgePath(
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
    data.route,
  );
  return (
    <BaseEdge
      path={path}
      style={{
        stroke: "var(--canvas-edge-support, #b3b3b3)",
        strokeWidth: 1,
        opacity: data?.hiddenByRelationFocus ? 0 : data?.dimmed ? 0.2 : 0.5,
      }}
    />
  );
}

const NODE_TYPES = { canvasNode: CanvasNode, canvasCenter: CanvasCenter };
const EDGE_TYPES = { canvasEdge: CanvasEdgeLine, supportLink: SupportEdgeLine };

/** Offset of a handle's top-left corner from the node's own top-left, in node-local CSS px. */
function handleOffset(position: Position, portOffset: number): CanvasModelPosition {
  const half = CANVAS_HANDLE_SIZE_PX / 2;
  switch (position) {
    case Position.Top:
      return { x: (CANVAS_NODE_SIZE_PX.width - CANVAS_HANDLE_SIZE_PX) / 2 + portOffset, y: -half };
    case Position.Right:
      return { x: CANVAS_NODE_SIZE_PX.width - half, y: (CANVAS_NODE_SIZE_PX.height - CANVAS_HANDLE_SIZE_PX) / 2 + portOffset };
    case Position.Bottom:
      return { x: (CANVAS_NODE_SIZE_PX.width - CANVAS_HANDLE_SIZE_PX) / 2 + portOffset, y: CANVAS_NODE_SIZE_PX.height - half };
    case Position.Left:
      return { x: -half, y: (CANVAS_NODE_SIZE_PX.height - CANVAS_HANDLE_SIZE_PX) / 2 + portOffset };
  }
}

/**
 * Every `canvasNode` is the exact same fixed 260×96 box (规格 §6.4「编译期布局」) with the exact
 * same fixed handle ports (规格: CanvasNode.tsx's `CANVAS_HANDLE_PORTS`), so this geometry is invariant — computed
 * once, reused by every node. Declaring it statically (rather than leaving `node.handles`
 * undefined and waiting on React Flow to measure the real `<Handle>` DOM elements) is what
 * actually keeps edge rendering independent of a real ResizeObserver/measurement pass: React
 * Flow's `adoptUserNodes` clears `internals.handleBounds` and re-derives it from `node.handles`
 * (or, failing that, waits on a fresh DOM measurement) *every time* it receives a new node object
 * — which `rfNodes` below does on every focus change, since `focusResult` is one of its
 * dependencies. Without static `handles`, that reset can race a real edge render and lose.
 */
const CANVAS_NODE_HANDLES: NonNullable<CanvasFlowNode["handles"]> = CANVAS_HANDLE_PORTS.flatMap(({ id, position, offset }) => {
  const { x, y } = handleOffset(position, offset);
  return (["source", "target"] as const).map((type) => ({
    id: `${id}-${type}`,
    type,
    position,
    x,
    y,
    width: CANVAS_HANDLE_SIZE_PX,
    height: CANVAS_HANDLE_SIZE_PX,
  }));
});

export type KnowledgeCanvasProps = {
  readonly preset: CanvasRuntimePreset;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly books: readonly BookRuntime[];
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
  const flowWidth = useStore((state) => state.width);
  const flowHeight = useStore((state) => state.height);
  const [focus, setFocus] = useState<CanvasFocus>(ALL_FOCUS);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [edgeTrigger, setEdgeTrigger] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setFocus(ALL_FOCUS);
    setSelectedEdgeId(null);
    setEdgeTrigger(null);
  }, [preset.key]);

  const nodesById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const edgesById = useMemo(() => new Map(edges.map((edge) => [edge.id, edge])), [edges]);
  const bookByKey = useMemo(() => new Map(books.map((book) => [book.key, book])), [books]);
  const model = useMemo(() => buildCanvasModel(preset, nodesById, edgesById), [preset, nodesById, edgesById]);
  const selectedRelation = useMemo<RelationDetailsSelection | null>(() => {
    if (selectedEdgeId === null) return null;
    const knowledgeEdge = model.edges.find((edge) => edge.id === selectedEdgeId);
    if (knowledgeEdge) return { kind: "knowledge", edge: knowledgeEdge };
    const supportIndex = /^support-(\d+)$/.exec(selectedEdgeId)?.[1];
    if (supportIndex === undefined) return null;
    const supportLink = model.supportLinks[Number(supportIndex)];
    return supportLink ? { kind: "support", ...supportLink } : null;
  }, [model.edges, model.supportLinks, selectedEdgeId]);
  const relationTypes = useMemo(
    () => [
      ...new Set(
        model.edges
          .filter((edge) => edge.type !== "followed_by" && edge.type !== "branches_to")
          .map((edge) => edge.type),
      ),
    ],
    [model.edges],
  );

  const focusResult = useMemo(
    () =>
      applyCanvasFocus(
        nodes,
        edges,
        {
          focusNodeIds: model.focusNodeIds,
          highlightEdgeIds: model.highlightEdgeIds,
          dimNonFocus: model.dimNonFocus,
        },
        focus,
      ),
    [nodes, edges, model, focus],
  );

  const positionByNodeId = useMemo(() => {
    const map = new Map<string, CanvasModelPosition>();
    for (const entry of model.nodes) map.set(entry.node.id, entry.position);
    return map;
  }, [model]);

  const edgeRoutes = useMemo(() => {
    const routeInputs = [
      ...model.edges.map((edge) => ({ id: edge.id, from: edge.from, to: edge.to })),
      ...model.supportLinks.map((link, index) => ({
        id: `support-${index}`,
        from: link.fromNodeId,
        to: link.toSynthesisNodeId,
      })),
    ];
    return assignCanvasEdgeRoutes(routeInputs, positionByNodeId, {
      nodeWidth: CANVAS_NODE_SIZE_PX.width,
      nodeHeight: CANVAS_NODE_SIZE_PX.height,
      obstacleClearance: CANVAS_EDGE_OBSTACLE_CLEARANCE_PX,
    });
  }, [model.edges, model.supportLinks, positionByNodeId]);

  const rfNodes = useMemo(() => {
    const knowledgeNodes: CanvasFlowNode[] = model.nodes.map((entry) => {
      const book = entry.node.bookKey !== null ? bookByKey.get(entry.node.bookKey) : undefined;
      return {
        id: entry.node.id,
        type: "canvasNode",
        position: entry.position,
        // Sizes and handle geometry are always exactly the shared fixed box (never variable), so
        // both are set directly on the node instead of waiting on a browser measurement pass —
        // that's what actually keeps `isNodeInitialized` (and therefore edge rendering)
        // independent of a real ResizeObserver ever firing, on every render this object is
        // recreated (see CANVAS_NODE_HANDLES' own comment for why that matters here).
        width: CANVAS_NODE_SIZE_PX.width,
        height: CANVAS_NODE_SIZE_PX.height,
        handles: CANVAS_NODE_HANDLES,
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

    return [...knowledgeNodes, ...centerNodes];
  }, [model, bookByKey, focusResult, onOpenNode, preset.subject]);

  const rfEdges = useMemo(() => {
    const knowledgeEdges: Edge<CanvasEdgeData>[] = model.edges.map((edge) => {
      const route = edgeRoutes.get(edge.id)!;
      const fromBookKey = nodesById.get(edge.from)?.bookKey ?? null;
      const dimmed = !focusResult.emphasizedEdgeIds.has(edge.id);
      const matchesRelationFocus = edgeMatchesRelation(edge, focus.relation);
      const relationFocused = focus.relation !== null && matchesRelationFocus;
      const hiddenByRelationFocus = focus.relation !== null && !matchesRelationFocus;
      return {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        sourceHandle: route.sourceHandle,
        targetHandle: route.targetHandle,
        type: "canvasEdge",
        // Ordinary edges sit between group containers and knowledge cards. A cross-book edge
        // selected by the relation focus moves one layer higher so the later-painted node layer
        // cannot hide the route the user is explicitly trying to inspect.
        zIndex: relationFocused ? 2 : 1,
        focusable: true,
        selectable: true,
        ariaLabel: t("common:canvas.edgeAccessibleName", {
          from: nodesById.get(edge.from)?.title ?? edge.from,
          to: nodesById.get(edge.to)?.title ?? edge.to,
          relation: relationTypeLabel(edge.type, t),
        }),
        data: {
          crossBook: edge.crossBook,
          colorToken: !edge.crossBook && fromBookKey ? (bookByKey.get(fromBookKey)?.colorToken ?? null) : null,
          dimmed,
          hiddenByRelationFocus,
          relationFocused,
          relationLabel: relationTypeLabel(edge.type, t),
          route,
        },
      };
    });

    const supportEdges: Edge<SupportEdgeData>[] = model.supportLinks.map((link, index) => {
      const id = `support-${index}`;
      const route = edgeRoutes.get(id)!;
      const fromTitle = nodesById.get(link.fromNodeId)?.title ?? link.fromNodeId;
      const toTitle = nodesById.get(link.toSynthesisNodeId)?.title ?? link.toSynthesisNodeId;
      const visible = focus.relation === null;
      return {
        id,
        source: link.fromNodeId,
        target: link.toSynthesisNodeId,
        sourceHandle: route.sourceHandle,
        targetHandle: route.targetHandle,
        type: "supportLink",
        zIndex: 1,
        focusable: visible,
        selectable: visible,
        ariaLabel: t("common:canvas.supportAccessibleName", { from: fromTitle, to: toTitle }),
        data: { dimmed: false, hiddenByRelationFocus: focus.relation !== null, route },
      };
    });

    return [...knowledgeEdges, ...supportEdges];
  }, [model, edgeRoutes, nodesById, bookByKey, focusResult, focus.relation, t]);

  // React Flow does not keep the published fit set inside the viewport after its container is
  // resized. Focus remains intentionally absent: emphasis changes must never move the viewport.
  useEffect(() => {
    if (flowWidth <= 0 || flowHeight <= 0) return;
    void fitView({
      nodes: model.fitNodeIds.map((id) => ({ id })),
      padding: `${model.fitPadding}px`,
      duration: reducedMotion ? 0 : 300,
    });
  }, [model.fitNodeIds, model.fitPadding, flowWidth, flowHeight, reducedMotion, fitView]);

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
  const parentGroupIds = new Set(
    model.groups.flatMap((entry) => entry.group.parentGroupId ? [entry.group.parentGroupId] : []),
  );

  return (
    <div className="knowledge-canvas" data-testid="knowledge-canvas" data-preset={preset.key} data-kind={preset.kind}>
      <h2 className="knowledge-canvas-title">
        {preset.kind === "full-graph" ? t("common:explore.knowledgeOverviewLabel") : preset.title}
      </h2>
      <p className="knowledge-canvas-reason">{preset.reason}</p>
      {preset.subject ? <p className="knowledge-canvas-subject">{preset.subject}</p> : null}
      <CanvasControls key={preset.key} focus={focus} onChange={setFocus} books={canvasBooks} relationTypes={relationTypes} />
      <div
        className="knowledge-canvas-flow"
        data-relation-focus={focus.relation ?? "all"}
        data-relation-focus-active={focus.relation !== null}
        style={{ width: "100%", height: "32rem" }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          const edgeElement = (event.target as Element).closest<SVGElement>(".react-flow__edge[data-id]");
          const edgeId = edgeElement?.getAttribute("data-id") ?? null;
          const isKnowledgeEdge = model.edges.some((edge) => edge.id === edgeId);
          const isVisibleSupportEdge = focus.relation === null && /^support-\d+$/.test(edgeId ?? "");
          if (edgeId === null || (!isKnowledgeEdge && !isVisibleSupportEdge)) return;
          event.preventDefault();
          setSelectedEdgeId(edgeId);
          setEdgeTrigger(edgeElement as unknown as HTMLElement);
        }}
      >
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          elevateNodesOnSelect={false}
          elementsSelectable
          panOnScroll
          zoomOnScroll
          fitView={false}
          minZoom={CANVAS_MIN_ZOOM}
          proOptions={{ hideAttribution: true }}
          aria-label={t("common:canvas.relationsHeading")}
          onInit={(instance) => {
            void instance.fitView({
              nodes: model.fitNodeIds.map((id) => ({ id })),
              padding: `${model.fitPadding}px`,
              duration: reducedMotion ? 0 : 300,
            });
          }}
          // Surfaces React Flow's own internal error codes (e.g. an edge whose handle id failed
          // to resolve) instead of failing silently.
          onError={(code, message) => console.warn(`[KnowledgeCanvas] React Flow error ${code}: ${message}`)}
          onEdgeClick={(event, edge) => {
            const isKnowledgeEdge = model.edges.some((candidate) => candidate.id === edge.id);
            const isVisibleSupportEdge = focus.relation === null && /^support-\d+$/.test(edge.id);
            if (!isKnowledgeEdge && !isVisibleSupportEdge) return;
            setSelectedEdgeId(edge.id);
            setEdgeTrigger(event.currentTarget as HTMLElement);
          }}
        >
          <ViewportPortal>
            {model.groups.map((entry) => {
              const gutter = parentGroupIds.has(entry.group.id) ? 0 : CANVAS_LEAF_GROUP_VISUAL_GUTTER_PX;
              return (
                <CanvasGroup
                  key={entry.group.id}
                  id={entry.group.id}
                  data={{
                    title: entry.group.title,
                    colorToken: entry.group.bookKey
                      ? (bookByKey.get(entry.group.bookKey)?.colorToken ?? null)
                      : null,
                  }}
                  x={entry.bounds.x + gutter}
                  y={entry.bounds.y}
                  width={entry.bounds.width - gutter * 2}
                  height={entry.bounds.height - gutter}
                />
              );
            })}
          </ViewportPortal>
        </ReactFlow>
      </div>
      <CanvasLegend books={canvasBooks} />
      <AccessibleRelationList entries={relationEntries} supportEntries={supportEntries} />
      {selectedRelation ? (
        <RelationDetails
          selection={selectedRelation}
          nodesById={nodesById}
          onClose={() => {
            setSelectedEdgeId(null);
            setEdgeTrigger(null);
          }}
          restoreFocusTo={edgeTrigger}
        />
      ) : null}
    </div>
  );
}

/**
 * Public entry point: owns the `ReactFlowProvider` so `useReactFlow()` works inside. A preset
 * change gets a fresh viewport store, making its first measured render follow the same reliable
 * fit-to-layout path as a direct page load instead of inheriting the previous preset's viewport.
 */
export function KnowledgeCanvas(props: KnowledgeCanvasProps) {
  return (
    <ReactFlowProvider key={props.preset.key}>
      <KnowledgeCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
