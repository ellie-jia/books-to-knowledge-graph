import type { BookRuntime, KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import { CANVAS_FIT_PADDING_PX } from "@bkg/schema/src/canvas-layout-metrics.js";
import type { CanvasRuntimePreset } from "@bkg/schema/src/canvas-runtime.js";
import { useMemo } from "react";
import { KnowledgeCanvas } from "./KnowledgeCanvas.js";

/**
 * Adapts a Book Map's own `BookCanvas` (layout/groups/positions/edgeIds — no focus/highlight/
 * fit metadata of its own) into the shape `buildCanvasModel()` expects, so both the desktop
 * (`KnowledgeCanvas`) and mobile (`MobileKnowledgeCanvas`) Canvas renderers stay the single
 * source of truth for turning positions+groups into a view — the Book Map's graph toggle never
 * gets a second, parallel layout implementation (规格 §6.3「知识结构呈现」).
 */
export function buildBookCanvasPreset(book: BookRuntime): CanvasRuntimePreset {
  return {
    key: book.key,
    kind: "full-graph",
    title: book.title,
    reason: book.focusSummary,
    priority: 0,
    requiredForRelease: true,
    groups: book.canvas.groups,
    focusNodeIds: [],
    highlightEdgeIds: [],
    layoutEdgeIds: book.canvas.edgeIds,
    supportLinks: [],
    positions: book.canvas.positions,
    fitNodeIds: book.nodeIds,
    fitPadding: CANVAS_FIT_PADDING_PX,
    dimNonFocus: false,
    quickAccess: true,
    guide: null,
  };
}

export type BookKnowledgeCanvasProps = {
  readonly book: BookRuntime;
  /** The Collection's full node/edge sets; this component filters down to the book's own. */
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly onOpenNode: (nodeId: string) => void;
};

/**
 * Desktop "图形结构" toggle for a single book (规格 §6.3「知识结构呈现」/决定六): reads only
 * `book.canvas.positions`/`.edgeIds` and `book.nodeIds`/`.internalEdgeIds` — never chapter
 * associations, and never recomputes a layout. A book with zero internal edges still renders
 * every node; `KnowledgeCanvas`'s own accessible relation list reports the honest empty state.
 */
export function BookKnowledgeCanvas({ book, nodes, edges, onOpenNode }: BookKnowledgeCanvasProps) {
  const preset = useMemo(() => buildBookCanvasPreset(book), [book]);
  const bookNodeIds = useMemo(() => new Set(book.nodeIds), [book.nodeIds]);
  const bookEdgeIds = useMemo(() => new Set(book.internalEdgeIds), [book.internalEdgeIds]);
  const bookNodes = useMemo(() => nodes.filter((node) => bookNodeIds.has(node.id)), [nodes, bookNodeIds]);
  const bookEdges = useMemo(() => edges.filter((edge) => bookEdgeIds.has(edge.id)), [edges, bookEdgeIds]);

  return <KnowledgeCanvas preset={preset} nodes={bookNodes} edges={bookEdges} books={[book]} onOpenNode={onOpenNode} />;
}
