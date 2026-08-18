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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Overlay } from "../components/Overlay.js";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { AccessibleRelationList, type AccessibleRelationEntry } from "./AccessibleRelationList.js";
import { buildCanvasModel, type CanvasModelPosition } from "./canvas-model.js";
import { CanvasControls } from "./CanvasControls.js";
import { crossBookEdgeStrokeWidth, shouldShowCrossBookRelationLabel } from "./canvas-edge-visuals.js";
import {
  assignCanvasEdgeRoutes,
  buildBundledSupportEdgePath,
  buildCanvasEdgePath,
  type CanvasEdgeRoute,
} from "./canvas-edge-routing.js";
import { CanvasGroup } from "./CanvasGroup.js";
import { CanvasLegend } from "./CanvasLegend.js";
import { CanvasNode, CANVAS_HANDLE_PORTS, CANVAS_HANDLE_SIZE_PX, type CanvasFlowNode } from "./CanvasNode.js";
import { applyCanvasFocus, edgeMatchesRelation, type CanvasFocus } from "./focus-model.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import type { NodeDetailsOpenHandler } from "../components/NodeDetails.js";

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
  inline = false,
}: {
  readonly selection: RelationDetailsSelection;
  readonly nodesById: ReadonlyMap<string, KnowledgeNode>;
  readonly onClose: () => void;
  readonly restoreFocusTo: HTMLElement | null;
  readonly inline?: boolean;
}) {
  const { t } = useTranslation();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const isSupport = selection.kind === "support";
  const from = nodesById.get(isSupport ? selection.fromNodeId : selection.edge.from)!;
  const to = nodesById.get(isSupport ? selection.toSynthesisNodeId : selection.edge.to)!;

  const explanation = isSupport
    ? t("common:canvas.relationDetailsSupportExplanation", { from: from.title, to: to.title })
    : selection.edge.explanation;
  const inlineContent = <>
      <h2 className="canvas-relation-details-type">
        {isSupport ? t("common:canvas.supportHeading") : relationTypeLabel(selection.edge.type, t)}
      </h2>
      <div className="canvas-relation-details-endpoints">
        <strong>{from.title}</strong>
        <span className="canvas-relation-details-arrow" aria-hidden="true">→</span>
        <strong>{to.title}</strong>
      </div>
      <p className="canvas-relation-details-explanation" data-testid="canvas-relation-details-explanation">
        {explanation}
      </p>
  </>;

  if (inline) {
    return (
      <section
        className="canvas-relation-details-inline"
        aria-label={t("common:canvas.relationDetailsHeading")}
        aria-live="polite"
      >
        {inlineContent}
      </section>
    );
  }
  return (
    <Overlay
      placement={isDesktop ? "rail" : "bottom-sheet"}
      open
      labelledBy="canvas-relation-details-heading"
      onClose={onClose}
      restoreFocusTo={restoreFocusTo}
    >
      <h2 id="canvas-relation-details-heading">{t("common:canvas.relationDetailsHeading")}</h2>
      <p className="canvas-relation-details-meta">
        {isSupport ? <span>{t("common:canvas.supportHeading")}</span> : <>
          <span>{selection.edge.crossBook ? t("common:canvas.relationDetailsCrossBook") : t("common:canvas.relationDetailsWithinBook")}</span>
          <span>{relationTypeLabel(selection.edge.type, t)}</span>
        </>}
      </p>
      <div className="canvas-relation-details-endpoints">
        <div><span>{t(isSupport ? "common:canvas.relationDetailsEvidence" : "common:canvas.relationDetailsFrom")}</span><strong>{from.title}</strong></div>
        <span className="canvas-relation-details-arrow" aria-hidden="true">→</span>
        <div><span>{t(isSupport ? "common:canvas.relationDetailsSynthesis" : "common:canvas.relationDetailsTo")}</span><strong>{to.title}</strong></div>
      </div>
      <p className="canvas-relation-details-explanation" data-testid="canvas-relation-details-explanation">{explanation}</p>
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
  readonly bundleJunction: CanvasModelPosition;
  readonly drawBundleTrunk: boolean;
  readonly route: CanvasEdgeRoute;
};

function CanvasViewportIcon({ kind }: { readonly kind: "zoom-in" | "zoom-out" | "fit" }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      {kind === "zoom-in" || kind === "zoom-out" ? (
        <>
          <circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M14.5 14.5 20 20M7 10h6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          {kind === "zoom-in" ? <path d="M10 7v6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /> : null}
        </>
      ) : (
        <path d="M5 8V4m0 0h4M5 4l3.2 3.2A7 7 0 1 1 5.4 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function CanvasViewportControls({
  fitNodeIds,
  fitPadding,
  reducedMotion,
  onBeforeFit,
}: {
  readonly fitNodeIds: readonly string[];
  readonly fitPadding: number;
  readonly reducedMotion: boolean;
  readonly onBeforeFit: () => void;
}) {
  const { t } = useTranslation();
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  const duration = reducedMotion ? 0 : 220;
  const fitFrameRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (fitFrameRef.current !== null) cancelAnimationFrame(fitFrameRef.current);
  }, []);

  const fitCanvas = () => {
    onBeforeFit();
    if (fitFrameRef.current !== null) cancelAnimationFrame(fitFrameRef.current);
    // Clearing focus and a dock/undock resize can both change the measured viewport. Waiting for
    // two frames makes the command use React Flow's current node bounds instead of the previous
    // render's cached geometry.
    fitFrameRef.current = requestAnimationFrame(() => {
      fitFrameRef.current = requestAnimationFrame(() => {
        fitFrameRef.current = null;
        void fitView({
          nodes: fitNodeIds.map((id) => ({ id })),
          padding: `${fitPadding}px`,
          duration,
        });
      });
    });
  };

  return (
    <div className="canvas-viewport-controls" aria-label={t("common:canvas.viewportControlsLabel")}>
      <button type="button" onClick={() => void zoomIn({ duration })} aria-label={t("common:canvas.zoomIn")} title={t("common:canvas.zoomIn")} data-tooltip={t("common:canvas.zoomIn")}>
        <CanvasViewportIcon kind="zoom-in" />
      </button>
      <button type="button" onClick={() => void zoomOut({ duration })} aria-label={t("common:canvas.zoomOut")} title={t("common:canvas.zoomOut")} data-tooltip={t("common:canvas.zoomOut")}>
        <CanvasViewportIcon kind="zoom-out" />
      </button>
      <button
        type="button"
        onClick={fitCanvas}
        aria-label={t("common:canvas.fitCanvas")}
        title={t("common:canvas.fitCanvas")}
        data-tooltip={t("common:canvas.fitCanvas")}
      >
        <CanvasViewportIcon kind="fit" />
      </button>
    </div>
  );
}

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
      {crossBook && data?.relationLabel && shouldShowCrossBookRelationLabel(zoom) ? (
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
  const path = buildBundledSupportEdgePath(
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
    data.route,
    data.bundleJunction,
    data.drawBundleTrunk,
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
  readonly onOpenNode: NodeDetailsOpenHandler;
  readonly guideFocus?: { readonly nodeIds: ReadonlySet<string>; readonly edgeIds: ReadonlySet<string> };
  readonly ariaLabel?: string;
  readonly hidePresentationHeader?: boolean;
  readonly compactLegend?: boolean;
  readonly hideLegendDisclaimer?: boolean;
  readonly hideFocusControls?: boolean;
  readonly inlineRelationDetails?: boolean;
  readonly onOpenRelation?: () => void;
  readonly visuallyHideRelationList?: boolean;
  /** Overridable for tests; defaults to the real media query. */
  readonly reducedMotion?: boolean;
};

function KnowledgeCanvasInner({
  preset,
  nodes,
  edges,
  books,
  onOpenNode,
  guideFocus,
  ariaLabel,
  hidePresentationHeader = false,
  compactLegend = false,
  hideLegendDisclaimer = false,
  hideFocusControls = false,
  inlineRelationDetails = false,
  onOpenRelation,
  visuallyHideRelationList = false,
  reducedMotion = false,
}: KnowledgeCanvasProps) {
  const { t } = useTranslation();
  const { fitView } = useReactFlow();
  const flowWidth = useStore((state) => state.width);
  const flowHeight = useStore((state) => state.height);
  const [focus, setFocus] = useState<CanvasFocus>(ALL_FOCUS);
  const [supportExpanded, setSupportExpanded] = useState(false);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [edgeTrigger, setEdgeTrigger] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setFocus(ALL_FOCUS);
    setSupportExpanded(false);
    setSelectedEdgeId(null);
    setEdgeTrigger(null);
  }, [preset.key]);

  useEffect(() => {
    if (!supportExpanded) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSupportExpanded(false);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [supportExpanded]);

  const nodesById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const edgesById = useMemo(() => new Map(edges.map((edge) => [edge.id, edge])), [edges]);
  const bookByKey = useMemo(() => new Map(books.map((book) => [book.key, book])), [books]);
  const model = useMemo(() => buildCanvasModel(preset, nodesById, edgesById), [preset, nodesById, edgesById]);
  const displaySupportLinks = useMemo(() => {
    if (model.supportLinks.length > 0) return model.supportLinks;
    const visibleNodeIds = new Set(model.nodes.map((entry) => entry.node.id));
    return model.nodes.flatMap((entry) =>
      entry.node.provenance === "ai_synthesis" && entry.node.supportedBy
        ? entry.node.supportedBy
            .filter((fromNodeId) => fromNodeId !== entry.node.id && visibleNodeIds.has(fromNodeId))
            .map((fromNodeId) => ({ fromNodeId, toSynthesisNodeId: entry.node.id }))
        : [],
    );
  }, [model.nodes, model.supportLinks]);
  const selectedRelation = useMemo<RelationDetailsSelection | null>(() => {
    if (guideFocus && !inlineRelationDetails) return null;
    if (selectedEdgeId === null) return null;
    const knowledgeEdge = model.edges.find((edge) => edge.id === selectedEdgeId);
    if (knowledgeEdge) return { kind: "knowledge", edge: knowledgeEdge };
    const supportIndex = /^support-(\d+)$/.exec(selectedEdgeId)?.[1];
    if (supportIndex === undefined) return null;
    const supportLink = displaySupportLinks[Number(supportIndex)];
    return supportLink ? { kind: "support", ...supportLink } : null;
  }, [model.edges, displaySupportLinks, guideFocus, inlineRelationDetails, selectedEdgeId]);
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
  const effectiveRelation = guideFocus ? null : focus.relation;
  const supportFocusActive = !guideFocus && supportExpanded && effectiveRelation === null && displaySupportLinks.length > 0;
  const toggleSupportDisclosure = useCallback(() => {
    if (!supportExpanded && focus.relation !== null) {
      setFocus((current) => ({ ...current, relation: null }));
    }
    setSupportExpanded((current) => !current);
  }, [focus.relation, supportExpanded]);
  const openNode = useCallback((nodeId: string) => {
    setSelectedEdgeId(null);
    setEdgeTrigger(null);
    onOpenNode(nodeId, { sequence: model.nodes.map((entry) => entry.node.id) });
  }, [model.nodes, onOpenNode]);

  const focusResult = useMemo(
    () => guideFocus
      ? {
          emphasizedNodeIds: new Set(guideFocus.nodeIds),
          emphasizedEdgeIds: new Set(guideFocus.edgeIds),
        }
      : applyCanvasFocus(
        nodes,
        edges,
        {
          focusNodeIds: new Set(model.focusNodeIds),
          highlightEdgeIds: new Set(model.highlightEdgeIds),
          dimNonFocus: model.dimNonFocus,
        },
        focus,
      ),
    [nodes, edges, model, focus, guideFocus],
  );

  const positionByNodeId = useMemo(() => {
    const map = new Map<string, CanvasModelPosition>();
    for (const entry of model.nodes) map.set(entry.node.id, entry.position);
    return map;
  }, [model]);

  const edgeRoutes = useMemo(() => {
    const routeInputs = [
      ...model.edges.map((edge) => ({ id: edge.id, from: edge.from, to: edge.to })),
      ...displaySupportLinks.map((link, index) => ({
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
  }, [model.edges, displaySupportLinks, positionByNodeId]);

  const supportBundleGeometry = useMemo(() => {
    const grouped = new Map<string, { readonly indexes: number[]; readonly sourcePositions: CanvasModelPosition[] }>();
    displaySupportLinks.forEach((link, index) => {
      const sourcePosition = positionByNodeId.get(link.fromNodeId);
      if (!sourcePosition) return;
      const current = grouped.get(link.toSynthesisNodeId) ?? { indexes: [], sourcePositions: [] };
      current.indexes.push(index);
      current.sourcePositions.push(sourcePosition);
      grouped.set(link.toSynthesisNodeId, current);
    });

    const geometry = new Map<number, {
      readonly targetHandle: string;
      readonly junction: CanvasModelPosition;
      readonly drawTrunk: boolean;
    }>();
    for (const [targetId, group] of grouped) {
      const targetPosition = positionByNodeId.get(targetId);
      if (!targetPosition || group.sourcePositions.length === 0) continue;
      const sourceCenterTotal = group.sourcePositions.reduce(
        (sum, position) => ({
          x: sum.x + position.x + CANVAS_NODE_SIZE_PX.width / 2,
          y: sum.y + position.y + CANVAS_NODE_SIZE_PX.height / 2,
        }),
        { x: 0, y: 0 },
      );
      const sourceCenter = {
        x: sourceCenterTotal.x / group.sourcePositions.length,
        y: sourceCenterTotal.y / group.sourcePositions.length,
      };
      const targetCenter = {
        x: targetPosition.x + CANVAS_NODE_SIZE_PX.width / 2,
        y: targetPosition.y + CANVAS_NODE_SIZE_PX.height / 2,
      };
      const dx = sourceCenter.x - targetCenter.x;
      const dy = sourceCenter.y - targetCenter.y;
      const targetSide = Math.abs(dx) > Math.abs(dy)
        ? dx >= 0 ? "right" : "left"
        : dy >= 0 ? "bottom" : "top";
      const targetPoint = targetSide === "left" || targetSide === "right"
        ? {
            x: targetPosition.x + (targetSide === "right" ? CANVAS_NODE_SIZE_PX.width : 0),
            y: targetCenter.y,
          }
        : {
            x: targetCenter.x,
            y: targetPosition.y + (targetSide === "bottom" ? CANVAS_NODE_SIZE_PX.height : 0),
          };
      const junction = {
        x: targetPoint.x + (targetSide === "right" ? 36 : targetSide === "left" ? -36 : 0),
        y: targetPoint.y + (targetSide === "bottom" ? 36 : targetSide === "top" ? -36 : 0),
      };
      group.indexes.forEach((index, groupIndex) => {
        geometry.set(index, {
          targetHandle: `${targetSide}-1-target`,
          junction,
          drawTrunk: groupIndex === 0,
        });
      });
    }
    return geometry;
  }, [displaySupportLinks, positionByNodeId]);

  const rfNodes = useMemo(() => {
    const knowledgeNodes: CanvasFlowNode[] = model.nodes.map((entry) => {
      const book = entry.node.bookKey !== null ? bookByKey.get(entry.node.bookKey) : undefined;
      const supportCount = displaySupportLinks.filter((link) => link.toSynthesisNodeId === entry.node.id).length;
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
          onOpen: openNode,
          supportCount,
          supportExpanded: supportCount > 0 && supportFocusActive,
          onToggleSupport: supportCount > 0 ? toggleSupportDisclosure : null,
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
  }, [model, displaySupportLinks, bookByKey, focusResult, openNode, preset.subject, supportFocusActive, toggleSupportDisclosure]);

  const rfEdges = useMemo(() => {
    const knowledgeEdges: Edge<CanvasEdgeData>[] = model.edges.map((edge) => {
      const route = edgeRoutes.get(edge.id)!;
      const fromBookKey = nodesById.get(edge.from)?.bookKey ?? null;
      const dimmed = !focusResult.emphasizedEdgeIds.has(edge.id);
      const matchesRelationFocus = edgeMatchesRelation(edge, effectiveRelation);
      const relationFocused = effectiveRelation !== null && matchesRelationFocus;
      const hiddenByRelationFocus = effectiveRelation !== null && !matchesRelationFocus;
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
          dimmed: supportFocusActive || dimmed,
          hiddenByRelationFocus,
          relationFocused,
          relationLabel: relationTypeLabel(edge.type, t),
          route,
        },
      };
    });

    const supportEdges: Edge<SupportEdgeData>[] = displaySupportLinks.map((link, index) => {
      const id = `support-${index}`;
      const route = edgeRoutes.get(id)!;
      const bundle = supportBundleGeometry.get(index)!;
      const fromTitle = nodesById.get(link.fromNodeId)?.title ?? link.fromNodeId;
      const toTitle = nodesById.get(link.toSynthesisNodeId)?.title ?? link.toSynthesisNodeId;
      const visible = supportFocusActive;
      return {
        id,
        source: link.fromNodeId,
        target: link.toSynthesisNodeId,
        sourceHandle: route.sourceHandle,
        targetHandle: bundle.targetHandle,
        type: "supportLink",
        zIndex: 1,
        focusable: visible,
        selectable: visible,
        hidden: !visible,
        ariaLabel: t("common:canvas.supportAccessibleName", { from: fromTitle, to: toTitle }),
        data: {
          dimmed: false,
          hiddenByRelationFocus: !visible,
          bundleJunction: bundle.junction,
          drawBundleTrunk: bundle.drawTrunk,
          route,
        },
      };
    });

    return [...knowledgeEdges, ...supportEdges];
  }, [model, displaySupportLinks, edgeRoutes, supportBundleGeometry, nodesById, bookByKey, focusResult, effectiveRelation, supportFocusActive, t]);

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
  const supportEntries = displaySupportLinks.map((link) => ({
    fromTitle: nodesById.get(link.fromNodeId)?.title ?? link.fromNodeId,
    toTitle: nodesById.get(link.toSynthesisNodeId)?.title ?? link.toSynthesisNodeId,
  }));
  const parentGroupIds = new Set(
    model.groups.flatMap((entry) => entry.group.parentGroupId ? [entry.group.parentGroupId] : []),
  );

  // F-18/F-19: quantified filter feedback lives here, not just node dimming — visibleNodeCount
  // and hasActiveFocus are scoped to this preset's own node set, not the collection-wide `nodes`.
  const visibleNodeCount = model.nodes.filter((entry) => focusResult.emphasizedNodeIds.has(entry.node.id)).length;
  const totalNodeCount = model.nodes.length;
  const hasActiveFocus = focus.bookKeys !== null || focus.provenance !== null || focus.relation !== null;
  const prepareCanvasForFit = useCallback(() => {
    setFocus(ALL_FOCUS);
    setSupportExpanded(false);
    setSelectedEdgeId(null);
    setEdgeTrigger(null);
  }, []);

  return (
    <div
      className="knowledge-canvas"
      data-testid="knowledge-canvas"
      data-preset={preset.key}
      data-kind={preset.kind}
      {...(ariaLabel ? { role: "region", "aria-label": ariaLabel } : {})}
    >
      {/* F-06: for full-graph, the panorama surface already shows this exact
          label — keep the heading for outline/screen-reader structure but drop the visible repeat. */}
      <h2 className={preset.kind === "full-graph" || hidePresentationHeader ? "knowledge-canvas-title visually-hidden" : "knowledge-canvas-title"}>
        {preset.kind === "full-graph" ? t("common:explore.knowledgeOverviewLabel") : preset.title}
      </h2>
      {!hidePresentationHeader ? <p className="knowledge-canvas-reason">{preset.reason}</p> : null}
      {!hidePresentationHeader && preset.subject ? <p className="knowledge-canvas-subject">{preset.subject}</p> : null}
      {!hideFocusControls ? <>
        <CanvasControls key={preset.key} focus={focus} onChange={setFocus} books={canvasBooks} relationTypes={relationTypes} />
        <div className="knowledge-canvas-status-row">
          <p className="knowledge-canvas-node-count">
            {t("common:canvas.nodeCountStat", { visible: visibleNodeCount, total: totalNodeCount })}
          </p>
          {hasActiveFocus ? (
            <button type="button" className="knowledge-canvas-reset-focus" onClick={() => setFocus(ALL_FOCUS)}>
              {t("common:canvas.resetFocus")}
            </button>
          ) : null}
        </div>
      </> : null}
      <div
        className="knowledge-canvas-flow"
        data-relation-focus={effectiveRelation ?? "all"}
        data-relation-focus-active={effectiveRelation !== null}
        data-support-focus-active={supportFocusActive}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          const edgeElement = (event.target as Element).closest<SVGElement>(".react-flow__edge[data-id]");
          const edgeId = edgeElement?.getAttribute("data-id") ?? null;
          const isKnowledgeEdge = model.edges.some((edge) => edge.id === edgeId);
          const isVisibleSupportEdge = supportFocusActive && /^support-\d+$/.test(edgeId ?? "");
          if (edgeId === null || (!isKnowledgeEdge && !isVisibleSupportEdge)) return;
          event.preventDefault();
          onOpenRelation?.();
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
          panOnScroll={false}
          zoomOnScroll={false}
          preventScrolling={false}
          zoomActivationKeyCode={["Meta", "Control"]}
          fitView={false}
          minZoom={CANVAS_MIN_ZOOM}
          proOptions={{ hideAttribution: true }}
          aria-label={ariaLabel ? undefined : t("common:canvas.relationsHeading")}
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
            const isVisibleSupportEdge = supportFocusActive && /^support-\d+$/.test(edge.id);
            if (!isKnowledgeEdge && !isVisibleSupportEdge) return;
            onOpenRelation?.();
            setSelectedEdgeId(edge.id);
            setEdgeTrigger(event.currentTarget as HTMLElement);
          }}
          onPaneClick={() => setSupportExpanded(false)}
        >
          <ViewportPortal>
            {model.groups.map((entry) => {
              if (entry.group.kind === "book") return null;
              const gutter = parentGroupIds.has(entry.group.id) ? 0 : CANVAS_LEAF_GROUP_VISUAL_GUTTER_PX;
              const isBookIdentityLabel =
                entry.group.bookKey !== null &&
                entry.group.parentGroupId === null &&
                entry.group.key === entry.group.bookKey;
              return (
                <CanvasGroup
                  key={entry.group.id}
                  id={entry.group.id}
                  data={{
                    title: entry.group.title,
                    colorToken: entry.group.bookKey
                      ? (bookByKey.get(entry.group.bookKey)?.colorToken ?? null)
                      : null,
                    showTitle: !isBookIdentityLabel,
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
        <CanvasViewportControls
          fitNodeIds={model.fitNodeIds}
          fitPadding={model.fitPadding}
          reducedMotion={reducedMotion}
          onBeforeFit={prepareCanvasForFit}
        />
      </div>
      <div className="canvas-legend-caption">
        <CanvasLegend books={canvasBooks} compact={compactLegend} hideDisclaimer={hideLegendDisclaimer} />
      </div>
      <div className={visuallyHideRelationList ? "visually-hidden" : undefined}>
        <AccessibleRelationList entries={relationEntries} supportEntries={supportEntries} />
      </div>
      {selectedRelation ? (
        <RelationDetails
          selection={selectedRelation}
          nodesById={nodesById}
          onClose={() => {
            setSelectedEdgeId(null);
            setEdgeTrigger(null);
          }}
          restoreFocusTo={edgeTrigger}
          inline={inlineRelationDetails}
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
