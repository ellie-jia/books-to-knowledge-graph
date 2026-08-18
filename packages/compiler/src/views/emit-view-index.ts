import type { KnowledgeEdgeType, KnowledgePresentation, MethodChainRuntime, ViewIndex } from "@bkg/schema";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import type { DistData } from "../emit-dist-data.js";

export function presentationKeys(
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
): string[] {
  const keys = [...canvas.presets.map((preset) => preset.key), ...methodChains.map((chain) => chain.key)];
  if (new Set(keys).size !== keys.length) {
    throw new Error("Collection 展示 key 重复：Canvas preset 与 MethodChain 必须共享唯一命名空间");
  }
  return keys;
}

function sortedUnique<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function metadataForNodes(nodeIds: readonly string[], nodes: ReadonlyMap<string, KnowledgeNode>) {
  const ownedBookKeys: string[] = [];
  for (const nodeId of nodeIds) {
    const node = nodes.get(nodeId);
    if (!node) throw new Error(`ViewIndex 引用了不存在的节点：${nodeId}`);
    if (node.bookKey !== null) ownedBookKeys.push(node.bookKey);
  }
  return { bookKeys: sortedUnique(ownedBookKeys), nodeIds: [...nodeIds].sort((a, b) => a.localeCompare(b)) };
}

function relationTypesForEdges(
  edgeIds: readonly string[],
  edges: ReadonlyMap<string, KnowledgeEdge>,
): KnowledgeEdgeType[] {
  const types: KnowledgeEdgeType[] = [];
  for (const edgeId of edgeIds) {
    const edge = edges.get(edgeId);
    if (!edge) throw new Error(`ViewIndex 引用了不存在的 edge：${edgeId}`);
    types.push(edge.type);
  }
  return sortedUnique(types);
}

export function buildViewIndex(
  data: DistData,
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
): ViewIndex {
  presentationKeys(canvas, methodChains);
  const nodes = new Map(data.nodes.map((node) => [node.id, node]));
  const edges = new Map(data.edges.map((edge) => [edge.id, edge]));
  const entries: ViewIndex["entries"] = [
    ...canvas.presets.map((preset) => {
      const nodeIds = Object.keys(preset.positions).sort((a, b) => a.localeCompare(b));
      const metadata = metadataForNodes(nodeIds, nodes);
      return {
        viewKey: "knowledge-canvas" as const,
        presetKey: preset.key,
        type: "canvas" as const,
        kind: preset.kind,
        title: preset.title,
        priority: preset.priority,
        requiredForRelease: preset.requiredForRelease,
        quickAccess: preset.quickAccess,
        conclusion: preset.guide?.conclusion ?? null,
        reason: preset.reason,
        bookKeys: metadata.bookKeys,
        nodeIds: metadata.nodeIds,
        nodeCount: metadata.nodeIds.length,
        relationTypes: relationTypesForEdges(preset.layoutEdgeIds, edges),
      };
    }),
    ...methodChains
      .slice()
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((chain, index) => {
        const nodeIds = sortedUnique([
          ...chain.steps.map((step) => step.nodeId),
          ...chain.branches.flatMap((branch) => branch.nodeIds),
        ]);
        const edgeIds = sortedUnique([
          ...chain.transitions.map((transition) => transition.edgeId),
          ...chain.branches.flatMap((branch) => branch.edgeIds),
        ]);
        const metadata = metadataForNodes(nodeIds, nodes);
        return {
          viewKey: chain.key,
          presetKey: null,
          type: "method-chain" as const,
          kind: null,
          title: chain.title,
          priority: Math.max(...canvas.presets.map((preset) => preset.priority)) + index + 1,
          requiredForRelease: chain.requiredForRelease,
          quickAccess: false,
          conclusion: chain.guide.conclusion,
          reason: chain.goal,
          bookKeys: metadata.bookKeys,
          nodeIds: metadata.nodeIds,
          nodeCount: metadata.nodeIds.length,
          relationTypes: relationTypesForEdges(edgeIds, edges),
        };
      }),
  ].sort((left, right) => left.priority - right.priority
    || left.type.localeCompare(right.type)
    || left.viewKey.localeCompare(right.viewKey)
    || (left.presetKey ?? "").localeCompare(right.presetKey ?? ""));

  return {
    schemaVersion: 2,
    routeKey: data.collection.routeKey,
    books: data.books
      .map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex }))
      .sort((left, right) => left.displayIndex - right.displayIndex || left.bookKey.localeCompare(right.bookKey)),
    totalNodeCount: data.nodes.length,
    entries,
  };
}
