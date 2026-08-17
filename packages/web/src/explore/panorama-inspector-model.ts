import type { KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import { buildRelations, type RelationView } from "../components/node-details-model.js";
import { buildNodeViewReferences, type NodeViewReference } from "./node-view-references.js";
import type { PanoramaRelationCell, PanoramaTheme } from "./knowledge-panorama-model.js";

export type PanoramaInspectorSelection =
  | { readonly kind: "empty" }
  | { readonly kind: "theme"; readonly themeId: string }
  | { readonly kind: "cell"; readonly cell: PanoramaRelationCell }
  | { readonly kind: "exact-relation"; readonly edgeId: string; readonly bookKeys: readonly [string, string] }
  | { readonly kind: "node"; readonly nodeId: string; readonly returnThemeId: string | null };

export type PanoramaInspectorTheme = {
  readonly kind: "theme";
  readonly theme: PanoramaTheme;
  readonly nodes: readonly KnowledgeNode[];
  readonly viewReferences: readonly NodeViewReference[];
};

export type PanoramaInspectorRelation = {
  readonly kind: "cell" | "exact-relation";
  readonly rowTheme: PanoramaTheme;
  readonly columnTheme: PanoramaTheme;
  readonly bookKeys: readonly [string, string];
  readonly edges: readonly { readonly edge: KnowledgeEdge; readonly fromTitle: string; readonly toTitle: string }[];
  readonly viewReferences: readonly NodeViewReference[];
};

export type PanoramaInspectorNode = {
  readonly kind: "node";
  readonly node: KnowledgeNode;
  readonly bookTitle: string | null;
  readonly localSourceFingerprint: string | null;
  readonly theme: PanoramaTheme | null;
  readonly previousNodes: readonly KnowledgeNode[];
  readonly nextNodes: readonly KnowledgeNode[];
  readonly relations: readonly RelationView[];
  readonly sources: readonly SourceSpan[];
  readonly viewReferences: readonly NodeViewReference[];
};

export type PanoramaInspectorModel =
  | { readonly kind: "empty" }
  | PanoramaInspectorTheme
  | PanoramaInspectorRelation
  | PanoramaInspectorNode;

function refsForNodeIds(routeKey: string, nodeIds: readonly string[], index: ViewIndex): readonly NodeViewReference[] {
  const references = new Map<string, NodeViewReference>();
  for (const nodeId of nodeIds) {
    for (const reference of buildNodeViewReferences(routeKey, nodeId, index)) references.set(reference.key, reference);
  }
  return [...references.values()].sort((left, right) => left.key.localeCompare(right.key));
}

function themesWithNode(themesByBook: Readonly<Record<string, readonly PanoramaTheme[]>>, nodeId: string): PanoramaTheme | null {
  return Object.values(themesByBook).flat().find((theme) => theme.nodeIds.includes(nodeId)) ?? null;
}

function canonicalBookKeys(
  left: string,
  right: string,
  booksByKey: ReadonlyMap<string, { readonly displayIndex?: number }>,
): readonly [string, string] {
  return [left, right].sort((a, b) => {
    const aBook = booksByKey.get(a);
    const bBook = booksByKey.get(b);
    return (aBook?.displayIndex ?? Number.MAX_SAFE_INTEGER) - (bBook?.displayIndex ?? Number.MAX_SAFE_INTEGER) || a.localeCompare(b);
  }) as [string, string];
}

export function buildPanoramaInspectorModel(input: {
  readonly routeKey: string;
  readonly selection: PanoramaInspectorSelection;
  readonly themesByBook: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
  readonly booksByKey: ReadonlyMap<string, { readonly title: string; readonly displayIndex?: number; readonly localSourceFingerprint?: string | null }>;
  readonly viewIndex: ViewIndex;
}): PanoramaInspectorModel {
  if (input.selection.kind === "empty") return { kind: "empty" };
  const nodeById = new Map(input.nodes.map((node) => [node.id, node]));
  const themeById = new Map(Object.values(input.themesByBook).flat().map((theme) => [theme.id, theme]));

  if (input.selection.kind === "theme") {
    const theme = themeById.get(input.selection.themeId);
    if (!theme) return { kind: "empty" };
    const nodes = theme.nodeIds.map((nodeId) => nodeById.get(nodeId)).filter((node): node is KnowledgeNode => node !== undefined);
    return { kind: "theme", theme, nodes, viewReferences: refsForNodeIds(input.routeKey, theme.nodeIds, input.viewIndex) };
  }

  if (input.selection.kind === "cell") {
    const rowTheme = themeById.get(input.selection.cell.rowThemeId);
    const columnTheme = themeById.get(input.selection.cell.columnThemeId);
    if (!rowTheme || !columnTheme) return { kind: "empty" };
    const edges = input.selection.cell.edgeIds.map((edgeId) => input.edges.find((edge) => edge.id === edgeId));
    if (edges.some((edge): edge is undefined => edge === undefined)) return { kind: "empty" };
    const resolvedEdges = edges as KnowledgeEdge[];
    const endpointIds = resolvedEdges.flatMap((edge) => [edge.from, edge.to]);
    return {
      kind: "cell",
      rowTheme,
      columnTheme,
      bookKeys: canonicalBookKeys(rowTheme.bookKey, columnTheme.bookKey, input.booksByKey),
      edges: resolvedEdges.map((edge) => {
        const from = nodeById.get(edge.from);
        const to = nodeById.get(edge.to);
        if (!from || !to) throw new Error(`panorama inspector 找不到关系端点：${edge.id}`);
        return { edge, fromTitle: from.title, toTitle: to.title };
      }),
      viewReferences: refsForNodeIds(input.routeKey, endpointIds, input.viewIndex),
    };
  }

  if (input.selection.kind === "exact-relation") {
    const exactSelection = input.selection;
    const edge = input.edges.find((candidate) => candidate.id === exactSelection.edgeId);
    const fullGraph = input.viewIndex.entries.find((entry) => entry.type === "canvas" && entry.presetKey === "full-graph");
    if (!edge || !fullGraph) return { kind: "empty" };
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    if (!edge.crossBook || !from || !to || !from.bookKey || !to.bookKey || from.bookKey === to.bookKey) return { kind: "empty" };
    if (!fullGraph.nodeIds.includes(edge.from) || !fullGraph.nodeIds.includes(edge.to)
      || !fullGraph.bookKeys.includes(from.bookKey) || !fullGraph.bookKeys.includes(to.bookKey)) return { kind: "empty" };
    const fromBook = input.booksByKey.get(from.bookKey);
    const toBook = input.booksByKey.get(to.bookKey);
    if (!fromBook || !toBook) return { kind: "empty" };
    const canonicalBooks = [from.bookKey, to.bookKey].sort((left, right) => {
      const leftBook = input.booksByKey.get(left)!;
      const rightBook = input.booksByKey.get(right)!;
      return (leftBook.displayIndex ?? Number.MAX_SAFE_INTEGER) - (rightBook.displayIndex ?? Number.MAX_SAFE_INTEGER) || left.localeCompare(right);
    });
    if (exactSelection.bookKeys.length !== 2 || exactSelection.bookKeys.some((key, index) => key !== canonicalBooks[index])) return { kind: "empty" };
    const rowTheme = themesWithNode(input.themesByBook, from.id);
    const columnTheme = themesWithNode(input.themesByBook, to.id);
    if (!rowTheme || !columnTheme || rowTheme.bookKey === columnTheme.bookKey) return { kind: "empty" };
    return {
      kind: "exact-relation",
      rowTheme,
      columnTheme,
      bookKeys: canonicalBooks as [string, string],
      edges: [{ edge, fromTitle: from.title, toTitle: to.title }],
      viewReferences: refsForNodeIds(input.routeKey, [edge.from, edge.to], input.viewIndex),
    };
  }

  const node = nodeById.get(input.selection.nodeId);
  if (!node) return { kind: "empty" };
  const previousNodes = input.edges
    .filter((edge) => edge.type === "followed_by" && edge.to === node.id)
    .map((edge) => nodeById.get(edge.from))
    .filter((candidate): candidate is KnowledgeNode => candidate !== undefined)
    .sort((left, right) => left.id.localeCompare(right.id));
  const nextNodes = input.edges
    .filter((edge) => edge.type === "followed_by" && edge.from === node.id)
    .map((edge) => nodeById.get(edge.to))
    .filter((candidate): candidate is KnowledgeNode => candidate !== undefined)
    .sort((left, right) => left.id.localeCompare(right.id));
  const relations = buildRelations(node, input.edges.filter((edge) => edge.type !== "followed_by" && edge.type !== "branches_to"), nodeById, "unified-canvas", null);
  const sources = node.sourceKeys.map((sourceKey) => {
    const source = input.sources.find((candidate) => candidate.key === sourceKey);
    if (!source) throw new Error(`panorama inspector 找不到来源：${sourceKey}`);
    return source;
  });
  return {
    kind: "node",
    node,
    bookTitle: node.bookKey === null ? null : (input.booksByKey.get(node.bookKey)?.title ?? null),
    localSourceFingerprint: node.bookKey === null ? null : (input.booksByKey.get(node.bookKey)?.localSourceFingerprint ?? null),
    theme: themesWithNode(input.themesByBook, node.id),
    previousNodes,
    nextNodes,
    relations,
    sources,
    viewReferences: buildNodeViewReferences(input.routeKey, node.id, input.viewIndex),
  };
}
