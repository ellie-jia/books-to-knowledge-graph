import type { BookRuntime } from "@bkg/schema/src/book-runtime.js";
import type { CollectionOverview } from "@bkg/schema/src/collection-overview.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { Collection } from "@bkg/schema/src/runtime.js";
import { exploreHref } from "../explore/explore-routing.js";

export type OverviewThemeModel = {
  readonly key: string;
  readonly title: string;
  readonly summary: string;
  readonly nodeCount: number;
  readonly isConnected: boolean;
};

export type OverviewBookModel = {
  readonly key: string;
  readonly displayIndex: number;
  readonly title: string;
  readonly fullTitle: string;
  readonly author: string;
  readonly colorToken: BookRuntime["colorToken"];
  readonly focusSummary: string;
  readonly chapterCount: number;
  readonly nodeCount: number;
  readonly href: string;
  readonly themes: readonly OverviewThemeModel[];
};

export type OverviewConnectionModel = {
  readonly key: string;
  readonly title: string;
  readonly type: CollectionOverview["connections"][number]["type"];
  readonly explanation: string;
  readonly bookTitles: readonly [string, string];
  readonly nodeTitles: readonly [string, string];
  readonly href: string | null;
};

export type CollectionOverviewModel = {
  readonly routeKey: string;
  readonly name: string;
  readonly description: string;
  readonly tally: {
    readonly bookCount: number;
    readonly themeCount: number;
    readonly nodeCount: number;
    readonly connectionCount: number;
    readonly connectedThemeCount: number;
    readonly connectedNodeCount: number;
  };
  readonly books: readonly OverviewBookModel[];
  readonly connections: readonly OverviewConnectionModel[];
};

type OverviewConnection = CollectionOverview["connections"][number];

function fail(message: string): never {
  throw new Error(`Collection overview model：${message}`);
}

function addUnique<T>(map: Map<string, T>, key: string, value: T, label: string): void {
  if (map.has(key)) fail(`${label} 重复：${key}`);
  map.set(key, value);
}

function sameUnorderedPair(left: readonly [string, string], right: readonly [string, string]): boolean {
  return (left[0] === right[0] && left[1] === right[1]) || (left[0] === right[1] && left[1] === right[0]);
}

function exactBookKeySet(collection: Collection, books: readonly BookRuntime[], bookByKey: ReadonlyMap<string, BookRuntime>): void {
  const expectedKeys = new Set(collection.bookKeys);
  if (expectedKeys.size !== collection.bookKeys.length) {
    fail("collection.bookKeys 不得重复");
  }
  if (bookByKey.size !== expectedKeys.size) {
    fail("BookRuntime key set 必须与 collection.bookKeys 完全一致");
  }
  for (const bookKey of collection.bookKeys) {
    if (!bookByKey.has(bookKey)) fail(`collection.bookKeys 引用了缺失的 BookRuntime：${bookKey}`);
  }
  for (const book of books) {
    if (!expectedKeys.has(book.key)) fail(`BookRuntime 存在 collection.bookKeys 之外的书籍：${book.key}`);
  }
}

function validateThemeProjection(
  collection: Collection,
  booksByKey: ReadonlyMap<string, BookRuntime>,
  overview: CollectionOverview,
  nodeById: ReadonlyMap<string, KnowledgeNode>,
): ReadonlyMap<string, CollectionOverview["themeCoverage"][number]> {
  const coverageByKey = new Map<string, CollectionOverview["themeCoverage"][number]>();
  for (const theme of overview.themeCoverage) {
    const key = `${theme.bookKey}/${theme.key}`;
    addUnique(coverageByKey, key, theme, "overview.themeCoverage key");
    if (!booksByKey.has(theme.bookKey)) {
      fail(`themeCoverage 引用了不存在的书籍：${theme.bookKey}/${theme.key}`);
    }
    for (const nodeId of theme.nodeIds) {
      if (!nodeById.has(nodeId)) fail(`themeCoverage ${key} 引用了不存在的节点：${nodeId}`);
    }
  }

  const expectedThemes = collection.bookKeys.flatMap((bookKey) => {
    const book = booksByKey.get(bookKey);
    if (!book) fail(`缺少 BookRuntime：${bookKey}`);
    return book.themes.map((theme) => ({ bookKey, theme }));
  });
  if (coverageByKey.size !== expectedThemes.length || overview.themeCoverage.length !== expectedThemes.length) {
    fail("themeCoverage inventory 必须与 BookRuntime themes 完全一致");
  }
  expectedThemes.forEach(({ bookKey, theme }, index) => {
    const key = `${bookKey}/${theme.key}`;
    const coverage = overview.themeCoverage[index];
    if (!coverage || coverage.bookKey !== bookKey || coverage.key !== theme.key) {
      fail(`themeCoverage 顺序或 key 与 BookRuntime 不一致：${key}`);
    }
    if (
      coverage.title !== theme.title
      || coverage.summary !== theme.summary
      || coverage.nodeCount !== theme.nodeIds.length
      || JSON.stringify(coverage.nodeIds) !== JSON.stringify(theme.nodeIds)
    ) {
      fail(`themeCoverage 与 BookRuntime theme 投影不一致：${key}`);
    }
  });
  return coverageByKey;
}

function validateBookNodes(books: readonly BookRuntime[], nodeById: ReadonlyMap<string, KnowledgeNode>): void {
  for (const book of books) {
    const nodeIds = new Set<string>();
    for (const nodeId of book.nodeIds) {
      if (nodeIds.has(nodeId)) fail(`BookRuntime ${book.key} 的 nodeIds 重复：${nodeId}`);
      nodeIds.add(nodeId);
      const node = nodeById.get(nodeId);
      if (!node) fail(`BookRuntime ${book.key} 引用了不存在的节点：${nodeId}`);
      if (node.bookKey !== book.key) {
        fail(`BookRuntime ${book.key} 的节点 ${nodeId} 所属书籍不一致：${node.bookKey ?? "null"}`);
      }
    }
    for (const theme of book.themes) {
      for (const nodeId of theme.nodeIds) {
        if (!nodeIds.has(nodeId)) fail(`BookRuntime ${book.key} 的主题 ${theme.key} 引用了非本书节点：${nodeId}`);
      }
    }
  }
}

function validateConnection(
  connection: OverviewConnection,
  connectionIndex: number,
  collectionBookKeys: ReadonlySet<string>,
  nodeById: ReadonlyMap<string, KnowledgeNode>,
  edgeById: ReadonlyMap<string, KnowledgeEdge>,
): { readonly nodeIds: readonly [string, string]; readonly bookKeys: readonly [string, string] } {
  if (connection.nodeIds.length !== 2) fail(`connection[${connectionIndex}] 必须有两个节点：${connection.connectionKey}`);
  if (connection.bookKeys.length !== 2) fail(`connection[${connectionIndex}] 必须有两本书：${connection.connectionKey}`);
  const nodeIds: [string, string] = [connection.nodeIds[0]!, connection.nodeIds[1]!];
  const bookKeys: [string, string] = [connection.bookKeys[0]!, connection.bookKeys[1]!];
  const nodes = nodeIds.map((nodeId) => {
    const node = nodeById.get(nodeId);
    if (!node) fail(`connection ${connection.connectionKey} 引用了不存在的节点：${nodeId}`);
    if (!node.bookKey) fail(`connection ${connection.connectionKey} 的节点没有所属书籍：${nodeId}`);
    if (!collectionBookKeys.has(node.bookKey)) fail(`connection ${connection.connectionKey} 的节点属于 Collection 外书籍：${node.bookKey}`);
    return node;
  });
  const expectedBookKeys: [string, string] = [nodes[0]!.bookKey!, nodes[1]!.bookKey!];
  if (expectedBookKeys[0] === expectedBookKeys[1]) fail(`connection ${connection.connectionKey} 必须连接不同书籍`);
  if (!sameUnorderedPair(bookKeys, expectedBookKeys)) {
    fail(`connection ${connection.connectionKey} 的 bookKeys 与节点端点所属书籍不一致`);
  }
  for (const bookKey of bookKeys) {
    if (!collectionBookKeys.has(bookKey)) fail(`connection ${connection.connectionKey} 引用了不存在的书籍：${bookKey}`);
  }

  const edge = edgeById.get(connection.edgeId);
  if (!edge) fail(`connection ${connection.connectionKey} 引用了不存在的 edge：${connection.edgeId}`);
  const edgePair: [string, string] = [edge.from, edge.to];
  if (!sameUnorderedPair(nodeIds, edgePair)) {
    fail(`connection ${connection.connectionKey} 的 edge ${connection.edgeId} 节点端点不一致`);
  }
  if (edge.type !== connection.type) {
    fail(`connection ${connection.connectionKey} 的 edge ${connection.edgeId} semantic relation type 不一致`);
  }
  return { nodeIds, bookKeys };
}

export function buildCollectionOverviewModel(input: {
  readonly collection: Collection;
  readonly overview: CollectionOverview;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
}): CollectionOverviewModel {
  const { collection, overview, books, nodes, edges } = input;
  if (collection.bookKeys.length < 2) fail("单书 Collection 不应构建 overview model，应由 loader redirect");
  if (overview.routeKey !== collection.routeKey) {
    fail(`overview.routeKey 与 collection.routeKey 不一致：${overview.routeKey} ≠ ${collection.routeKey}`);
  }

  const bookByKey = new Map<string, BookRuntime>();
  for (const book of books) addUnique(bookByKey, book.key, book, "BookRuntime key");
  exactBookKeySet(collection, books, bookByKey);

  const nodeById = new Map<string, KnowledgeNode>();
  for (const node of nodes) addUnique(nodeById, node.id, node, "KnowledgeNode id");
  validateBookNodes(books, nodeById);

  const edgeById = new Map<string, KnowledgeEdge>();
  for (const edge of edges) addUnique(edgeById, edge.id, edge, "KnowledgeEdge id");
  const coverageByKey = validateThemeProjection(collection, bookByKey, overview, nodeById);

  const collectionBookKeys = new Set(collection.bookKeys);
  const connectedNodeIds = new Set<string>();
  const connectionByKey = new Map<string, OverviewConnection>();
  const connectionRecords = overview.connections.map((connection, index) => {
    addUnique(connectionByKey, connection.connectionKey, connection, "overview.connections key");
    const { nodeIds, bookKeys } = validateConnection(connection, index, collectionBookKeys, nodeById, edgeById);
    nodeIds.forEach((nodeId) => connectedNodeIds.add(nodeId));
    return { connection, nodeIds, bookKeys };
  });

  const booksModel = collection.bookKeys.map((bookKey) => {
    const book = bookByKey.get(bookKey);
    if (!book) fail(`缺少 BookRuntime：${bookKey}`);
    const themes = book.themes.map((theme) => {
      const coverage = coverageByKey.get(`${book.key}/${theme.key}`);
      if (!coverage) fail(`缺少 themeCoverage：${book.key}/${theme.key}`);
      return {
        key: theme.key,
        title: coverage.title,
        summary: coverage.summary,
        nodeCount: coverage.nodeCount,
        isConnected: coverage.nodeIds.some((nodeId) => connectedNodeIds.has(nodeId)),
      };
    });
    return {
      key: book.key,
      displayIndex: book.displayIndex,
      title: book.title,
      fullTitle: book.fullTitle,
      author: book.author,
      colorToken: book.colorToken,
      focusSummary: book.focusSummary,
      chapterCount: book.outline.length,
      nodeCount: book.nodeIds.length,
      href: `/collections/${encodeURIComponent(collection.routeKey)}/books/${encodeURIComponent(book.key)}`,
      themes,
    } satisfies OverviewBookModel;
  });

  const connectionsModel = connectionRecords.map(({ connection, nodeIds, bookKeys }) => {
    const bookTitles = bookKeys.map((bookKey) => {
      const book = bookByKey.get(bookKey);
      if (!book) fail(`connection ${connection.connectionKey} 缺少 BookRuntime：${bookKey}`);
      return book.title;
    }) as [string, string];
    const nodeTitles = nodeIds.map((nodeId) => {
      const node = nodeById.get(nodeId);
      if (!node) fail(`connection ${connection.connectionKey} 缺少 KnowledgeNode：${nodeId}`);
      return node.title;
    }) as [string, string];
    return {
      key: connection.connectionKey,
      title: connection.title,
      type: connection.type,
      explanation: connection.explanation,
      bookTitles,
      nodeTitles,
      href: connection.target === null ? null : exploreHref(collection.routeKey, connection.target),
    } satisfies OverviewConnectionModel;
  });

  return {
    routeKey: collection.routeKey,
    name: collection.name,
    description: collection.description,
    tally: {
      bookCount: collection.bookKeys.length,
      themeCount: overview.themeCoverage.length,
      nodeCount: booksModel.reduce((total, book) => total + book.nodeCount, 0),
      connectionCount: overview.connections.length,
      connectedThemeCount: booksModel.reduce((count, book) => count + book.themes.filter((theme) => theme.isConnected).length, 0),
      connectedNodeCount: connectedNodeIds.size,
    },
    books: booksModel,
    connections: connectionsModel,
  };
}
