import type { KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import { buildRelations, type RelationView } from "../components/node-details-model.js";
import { buildNodeViewReferences, type NodeViewReference } from "./node-view-references.js";
import type { PanoramaRelationCell, PanoramaTheme } from "./knowledge-panorama-model.js";

export type PanoramaInspectorSelection =
  | { readonly kind: "empty" }
  | { readonly kind: "theme"; readonly themeId: string }
  | { readonly kind: "relation"; readonly cell: PanoramaRelationCell }
  | { readonly kind: "node"; readonly nodeId: string; readonly returnThemeId: string | null };

export type PanoramaInspectorTheme = {
  readonly kind: "theme";
  readonly theme: PanoramaTheme;
  readonly nodes: readonly KnowledgeNode[];
  readonly viewReferences: readonly NodeViewReference[];
};

export type PanoramaInspectorRelation = {
  readonly kind: "relation";
  readonly rowTheme: PanoramaTheme;
  readonly columnTheme: PanoramaTheme;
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

export function buildPanoramaInspectorModel(input: {
  readonly routeKey: string;
  readonly selection: PanoramaInspectorSelection;
  readonly themesByBook: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
  readonly booksByKey: ReadonlyMap<string, { readonly title: string; readonly localSourceFingerprint?: string | null }>;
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

  if (input.selection.kind === "relation") {
    const rowTheme = themeById.get(input.selection.cell.rowThemeId);
    const columnTheme = themeById.get(input.selection.cell.columnThemeId);
    if (!rowTheme || !columnTheme) return { kind: "empty" };
    const edges = input.selection.cell.edgeIds.map((edgeId) => input.edges.find((edge) => edge.id === edgeId)).filter((edge): edge is KnowledgeEdge => edge !== undefined);
    const endpointIds = edges.flatMap((edge) => [edge.from, edge.to]);
    return {
      kind: "relation",
      rowTheme,
      columnTheme,
      edges: edges.map((edge) => ({ edge, fromTitle: nodeById.get(edge.from)!.title, toTitle: nodeById.get(edge.to)!.title })),
      viewReferences: refsForNodeIds(input.routeKey, endpointIds, input.viewIndex),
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
