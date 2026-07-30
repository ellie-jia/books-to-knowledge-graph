import type { CollectionOverview } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import type { DistData } from "./emit-dist-data.js";
import { deriveEdgeId, deriveNodeId } from "./ids.js";

/**
 * Collection 概览数据。不发明"推荐"排序——见规格 §6.2 与 P0-D1 计划决定三：
 * connections 按 connectionKey 字典序，确定性、零判断；语义排序留给 D2 的 views/overview.yaml。
 */
export function buildOverview(input: CompileInput, data: DistData): CollectionOverview {
  const nodeById = new Map(data.nodes.map((node) => [node.id, node]));

  const themeCoverage = input.books.flatMap((book) => {
    const bookKey = book.manifest.bookKey;
    return book.bookMap.themes.map((theme) => {
      const nodeIds = theme.itemRefs.map((itemKey) => deriveNodeId(bookKey, itemKey));
      return {
        bookKey,
        key: theme.key,
        title: theme.title,
        nodeCount: nodeIds.length,
        nodeIds,
      };
    });
  });

  const connections = input.connections.connections
    .map((connection) => {
      const edgeId = deriveEdgeId(input.collection.id, connection.key);
      const edge = data.edges.find((candidate) => candidate.id === edgeId);
      if (!edge) {
        throw new Error(`跨书连接 ${connection.key} 没有对应的编译后 edge：${edgeId}`);
      }
      const fromNode = nodeById.get(edge.from);
      const toNode = nodeById.get(edge.to);
      if (!fromNode?.bookKey || !toNode?.bookKey) {
        throw new Error(`跨书连接 ${connection.key} 的端点节点缺失所属书籍`);
      }
      return {
        connectionKey: connection.key,
        edgeId: edge.id,
        type: edge.type,
        explanation: edge.explanation,
        bookKeys: [fromNode.bookKey, toNode.bookKey].sort(),
        nodeIds: [edge.from, edge.to],
      };
    })
    .sort((left, right) =>
      left.connectionKey < right.connectionKey ? -1 : left.connectionKey > right.connectionKey ? 1 : 0,
    );

  return {
    schemaVersion: 1,
    routeKey: input.routeKey,
    themeCoverage,
    connections,
  };
}
