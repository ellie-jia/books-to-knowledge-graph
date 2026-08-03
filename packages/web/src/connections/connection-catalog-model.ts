import type { CollectionOverview } from "@bkg/schema/src/collection-overview.js";
import type { SemanticRelationType } from "@bkg/schema/src/primitives.js";

export type ConnectionCatalogEntry = CollectionOverview["connections"][number];

export type ConnectionCatalogFilter = {
  readonly types: ReadonlySet<SemanticRelationType>;
  readonly bookKeys: ReadonlySet<string>;
};

export const EMPTY_CONNECTION_CATALOG_FILTER: ConnectionCatalogFilter = { types: new Set(), bookKeys: new Set() };

/**
 * 维度间 AND，同维度 OR（规格 Task 12）：一张卡的 type 只有一个值，命中所选类型集合中的
 * 任意一个即可；bookKeys 有两个值，命中所选书籍集合中的任意一个即可。两个维度都留空时
 * （清空筛选）恢复 Compiler 发布的原始顺序——这里只做过滤，从不重新排序。
 */
export function filterConnections(
  connections: readonly ConnectionCatalogEntry[],
  filter: ConnectionCatalogFilter,
): readonly ConnectionCatalogEntry[] {
  return connections.filter((connection) => {
    const typeMatch = filter.types.size === 0 || filter.types.has(connection.type);
    const bookMatch = filter.bookKeys.size === 0 || connection.bookKeys.some((key) => filter.bookKeys.has(key));
    return typeMatch && bookMatch;
  });
}

export type ConnectionCatalogFilterOptions = {
  readonly types: readonly SemanticRelationType[];
  readonly bookKeys: readonly string[];
};

/** Only the types/books actually used by at least one connection become filter options. */
export function collectFilterOptions(connections: readonly ConnectionCatalogEntry[]): ConnectionCatalogFilterOptions {
  const types = new Set<SemanticRelationType>();
  const bookKeys = new Set<string>();
  for (const connection of connections) {
    types.add(connection.type);
    for (const bookKey of connection.bookKeys) bookKeys.add(bookKey);
  }
  return { types: [...types].sort(), bookKeys: [...bookKeys].sort() };
}

/**
 * 目录条目直接来自 `overview.connections`（Compiler 已策展），从不自行扫描全量
 * edges.json 生成条目。这里只验证每张卡引用的 edge、两个 node、两个 book 确实存在——
 * 任何坏引用都视为发布损坏，立即失败，而不是悄悄跳过这张卡。
 */
export function validateConnectionCatalog(
  connections: readonly ConnectionCatalogEntry[],
  refs: {
    readonly nodeIds: ReadonlySet<string>;
    readonly edgeIds: ReadonlySet<string>;
    readonly bookKeys: ReadonlySet<string>;
  },
): void {
  for (const connection of connections) {
    if (!refs.edgeIds.has(connection.edgeId)) {
      throw new Error(`连接目录引用了不存在的边：${connection.connectionKey}`);
    }
    for (const nodeId of connection.nodeIds) {
      if (!refs.nodeIds.has(nodeId)) {
        throw new Error(`连接目录引用了不存在的节点：${connection.connectionKey}`);
      }
    }
    for (const bookKey of connection.bookKeys) {
      if (!refs.bookKeys.has(bookKey)) {
        throw new Error(`连接目录引用了不属于本 Collection 的书籍：${connection.connectionKey}`);
      }
    }
  }
}
