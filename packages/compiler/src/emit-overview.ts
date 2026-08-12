import type { CollectionOverview, ViewIndex } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import type { DistData } from "./emit-dist-data.js";
import { deriveEdgeId, deriveNodeId } from "./ids.js";

type ConnectionTarget = CollectionOverview["connections"][number]["target"];

/**
 * 按 ViewIndex entry 的 `type` 构造探索目标，绝不靠 key 字符串形态猜测。
 * 见规格 §6.2「关键设计决定 1」：Canvas 目标固定 viewKey=knowledge-canvas，
 * MethodChain 目标的 viewKey 就是链路自身的 key。
 */
function resolveConnectionTarget(
  recommendedPresetKey: string | undefined,
  viewIndex: ViewIndex,
): ConnectionTarget {
  if (!recommendedPresetKey) return null;
  const entry = viewIndex.entries.find((candidate) =>
    candidate.type === "canvas"
      ? candidate.presetKey === recommendedPresetKey
      : candidate.viewKey === recommendedPresetKey,
  );
  if (!entry) {
    throw new Error(`连接的 recommendedPresetKey 不存在于 views/index.json：${recommendedPresetKey}`);
  }
  return entry.type === "canvas"
    ? { type: "canvas", viewKey: "knowledge-canvas", presetKey: entry.presetKey! }
    : { type: "method-chain", viewKey: entry.viewKey, presetKey: null };
}

/**
 * Collection 概览数据。不发明"推荐"排序——见规格 §6.2 与 P0-D1 计划决定三：
 * connections 按 connectionKey 字典序，确定性、零判断；语义排序留给 D2 的 views/overview.yaml。
 *
 * `viewIndex` 是权威的探索目标来源（P0-E2）：每条连接的 `target` 只由 ViewIndex entry 的
 * `type` 决定是 canvas 还是 method-chain，Web 不做二次猜测。
 */
export function buildOverview(
  input: CompileInput,
  data: DistData,
  viewIndex: ViewIndex,
): CollectionOverview {
  const nodeById = new Map(data.nodes.map((node) => [node.id, node]));

  const themeCoverage = input.books.flatMap((book) => {
    const bookKey = book.manifest.bookKey;
    return book.bookMap.themes.map((theme) => {
      const nodeIds = theme.itemRefs.map((itemKey) => deriveNodeId(bookKey, itemKey));
      return {
        bookKey,
        key: theme.key,
        title: theme.title,
        summary: theme.summary,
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
        title: connection.title,
        type: connection.type,
        explanation: edge.explanation,
        bookKeys: [fromNode.bookKey, toNode.bookKey].sort(),
        nodeIds: [edge.from, edge.to],
        target: resolveConnectionTarget(connection.recommendedPresetKey, viewIndex),
      };
    })
    .sort((left, right) =>
      left.connectionKey < right.connectionKey ? -1 : left.connectionKey > right.connectionKey ? 1 : 0,
    );

  const recommendedConnectionKeys = input.views.overview?.recommendedConnectionKeys ?? [];
  if (
    input.dataOrigin === "formal_curation" &&
    connections.length > 0 &&
    input.views.overview === null
  ) {
    throw new Error("存在跨书关系的正式 Collection 必须提供 views/overview.yaml");
  }
  if (new Set(recommendedConnectionKeys).size !== recommendedConnectionKeys.length) {
    throw new Error("views/overview.yaml 的推荐关联存在重复 key");
  }
  const connectionKeys = new Set(connections.map((connection) => connection.connectionKey));
  for (const key of recommendedConnectionKeys) {
    if (!connectionKeys.has(key)) throw new Error(`views/overview.yaml 推荐了不存在的连接：${key}`);
  }

  return {
    schemaVersion: 2,
    routeKey: input.routeKey,
    themeCoverage,
    connections,
    recommendedConnectionKeys,
  };
}
