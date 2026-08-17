import type { BookRuntime, KnowledgeEdge, KnowledgeNode, ViewIndex } from "@bkg/schema";

export type PanoramaRelationUrlInput = {
  readonly routeKey: string;
  readonly edge: KnowledgeEdge;
  readonly nodes: readonly KnowledgeNode[];
  readonly books: readonly BookRuntime[];
  readonly fullGraphEntry: ViewIndex["entries"][number];
};

export type PanoramaRouteSearch = {
  readonly bookKeys: readonly string[];
  readonly relationId: string | null;
  readonly presetKey: string | null;
};

export type PanoramaRouteResolutionInput = {
  readonly search: string | URLSearchParams;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly fullGraphEntry: ViewIndex["entries"][number];
};

export type PanoramaRouteResolution = {
  readonly bookKeys: readonly string[];
  readonly relationId: string | null;
};

function compareBook(left: BookRuntime, right: BookRuntime): number {
  return left.displayIndex - right.displayIndex || left.key.localeCompare(right.key);
}

function isFullGraphThemeNode(book: BookRuntime | undefined, nodeId: string, fullGraphEntry: ViewIndex["entries"][number]): boolean {
  return book !== undefined
    && fullGraphEntry.nodeIds.includes(nodeId)
    && book.themes.some((theme) => theme.nodeIds.includes(nodeId));
}

function toSearchParams(search: string | URLSearchParams): URLSearchParams {
  return search instanceof URLSearchParams
    ? new URLSearchParams(search)
    : new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
}

export function parsePanoramaRouteSearch(search: string | URLSearchParams): PanoramaRouteSearch {
  const params = toSearchParams(search);
  const bookKeys = params.getAll("book");
  if (bookKeys.length > 2 || bookKeys.some((bookKey) => bookKey.length === 0)) {
    throw new Error("panorama book 参数非法");
  }
  if (new Set(bookKeys).size !== bookKeys.length) throw new Error("panorama book 参数不得重复");
  const relationValues = params.getAll("relation");
  if (relationValues.length > 1 || relationValues.some((relationId) => relationId.length === 0)) {
    throw new Error("panorama relation 参数非法");
  }
  const presetValues = params.getAll("preset");
  if (presetValues.length > 1 || (presetValues.length === 1 && presetValues[0] !== "full-graph")) {
    throw new Error("panorama preset 必须是 full-graph");
  }
  return { bookKeys, relationId: relationValues[0] ?? null, presetKey: presetValues[0] ?? null };
}

export function resolvePanoramaRoute(input: PanoramaRouteResolutionInput): PanoramaRouteResolution {
  const parsed = parsePanoramaRouteSearch(input.search);
  if (input.fullGraphEntry.type !== "canvas" || input.fullGraphEntry.presetKey !== "full-graph") {
    throw new Error("panorama resolver 需要 full-graph entry");
  }
  const booksByKey = new Map(input.books.map((book) => [book.key, book]));
  if (booksByKey.size !== input.books.length) throw new Error("panorama roster identity 不得重复");
  const nodeById = new Map(input.nodes.map((node) => [node.id, node]));
  if (nodeById.size !== input.nodes.length) throw new Error("panorama node identity 不得重复");
  const edgesById = new Map(input.edges.map((edge) => [edge.id, edge]));
  if (edgesById.size !== input.edges.length) throw new Error("panorama relation identity 不得重复");
  const fullGraphBookKeys = new Set(input.fullGraphEntry.bookKeys);
  const selectedBooks = parsed.bookKeys.map((bookKey) => {
    const book = booksByKey.get(bookKey);
    if (!book || !fullGraphBookKeys.has(bookKey)) throw new Error(`panorama book 参数 stale：${bookKey}`);
    return book;
  }).sort(compareBook);
  const relation = parsed.relationId === null ? null : edgesById.get(parsed.relationId);
  if (parsed.relationId !== null && !relation) throw new Error(`panorama relation 参数 stale：${parsed.relationId}`);
  if (relation) {
    if (!relation.crossBook) throw new Error(`panorama relation 不是跨书 relation：${relation.id}`);
    const fromNode = nodeById.get(relation.from);
    const toNode = nodeById.get(relation.to);
    if (!fromNode || !toNode || !fromNode.bookKey || !toNode.bookKey || fromNode.bookKey === toNode.bookKey) {
      throw new Error(`panorama relation endpoint 非法：${relation.id}`);
    }
    if (!input.fullGraphEntry.nodeIds.includes(relation.from) || !input.fullGraphEntry.nodeIds.includes(relation.to)) {
      throw new Error(`panorama relation endpoint 不属于 full-graph：${relation.id}`);
    }
    if (!fullGraphBookKeys.has(fromNode.bookKey) || !fullGraphBookKeys.has(toNode.bookKey)) {
      throw new Error(`panorama relation book 不属于 full-graph：${relation.id}`);
    }
    if (!isFullGraphThemeNode(booksByKey.get(fromNode.bookKey), relation.from, input.fullGraphEntry)
      || !isFullGraphThemeNode(booksByKey.get(toNode.bookKey), relation.to, input.fullGraphEntry)) {
      throw new Error(`panorama relation endpoint 不属于 full-graph theme：${relation.id}`);
    }
    const endpointBooks = [booksByKey.get(fromNode.bookKey)!, booksByKey.get(toNode.bookKey)!].sort(compareBook).map((book) => book.key);
    if (selectedBooks.length !== 2 || selectedBooks.some((book, index) => book.key !== endpointBooks[index])) {
      throw new Error(`panorama relation 与 book 参数不一致：${relation.id}`);
    }
  }
  return { bookKeys: selectedBooks.map((book) => book.key), relationId: parsed.relationId };
}

export function buildPanoramaRelationUrl(input: PanoramaRelationUrlInput): string {
  if (!input.edge.crossBook) throw new Error(`relation ${input.edge.id} 不是跨书 relation`);
  const nodeById = new Map(input.nodes.map((node) => [node.id, node]));
  if (nodeById.size !== input.nodes.length) throw new Error("relation routing 的 node identity 不得重复");
  const fromNode = nodeById.get(input.edge.from);
  const toNode = nodeById.get(input.edge.to);
  if (!fromNode || !toNode || !fromNode.bookKey || !toNode.bookKey || fromNode.bookKey === toNode.bookKey) {
    throw new Error(`relation ${input.edge.id} 必须连接两本可识别的书`);
  }
  if (new Set(input.books.map((book) => book.key)).size !== input.books.length) {
    throw new Error("relation routing 的 BookRuntime roster identity 不得重复");
  }
  const booksByKey = new Map(input.books.map((book) => [book.key, book]));
  const fromBook = booksByKey.get(fromNode.bookKey);
  const toBook = booksByKey.get(toNode.bookKey);
  if (!fromBook || !toBook) throw new Error(`relation ${input.edge.id} 引用了 roster 外的书`);
  if (input.fullGraphEntry.type !== "canvas" || input.fullGraphEntry.presetKey !== "full-graph"
    || !input.fullGraphEntry.nodeIds.includes(input.edge.from) || !input.fullGraphEntry.nodeIds.includes(input.edge.to)
    || !input.fullGraphEntry.bookKeys.includes(fromNode.bookKey) || !input.fullGraphEntry.bookKeys.includes(toNode.bookKey)) {
    throw new Error(`relation ${input.edge.id} 的 endpoint 不属于 full-graph entry`);
  }
  if (!isFullGraphThemeNode(fromBook, input.edge.from, input.fullGraphEntry)
    || !isFullGraphThemeNode(toBook, input.edge.to, input.fullGraphEntry)) {
    throw new Error(`relation ${input.edge.id} 的 endpoint 不属于 full-graph theme`);
  }
  const orderedBooks = [fromBook, toBook].sort(compareBook);
  const base = `/collections/${encodeURIComponent(input.routeKey)}/explore/knowledge-canvas?preset=full-graph`;
  return `${base}&book=${encodeURIComponent(orderedBooks[0]!.key)}&book=${encodeURIComponent(orderedBooks[1]!.key)}&relation=${encodeURIComponent(input.edge.id)}`;
}

export const panoramaRelationUrl = buildPanoramaRelationUrl;
