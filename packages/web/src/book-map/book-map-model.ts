import type { BookRuntime, Collection, KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import { buildPanoramaRelationUrl } from "../explore/panorama-routing.js";

export type BookMapDigestDescriptor = {
  readonly chapterKey: string;
  readonly digestState: "ready" | "unavailable";
  readonly digestPath: string | null;
};

export type BookMapSourceLocation = {
  readonly sourceKey: string;
  readonly chapterKey: string;
  readonly chapterTitle: string;
  readonly paragraphStart: number;
  readonly paragraphEnd: number;
};

export type BookMapRelationAnnotation = {
  readonly edgeId: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly otherNodeId: string;
  readonly otherNodeTitle: string;
  readonly otherBookTitle: string | null;
  readonly explanation: string;
  readonly type: KnowledgeEdge["type"];
  readonly direction: "from" | "to";
  readonly href: string | null;
};

export type BookMapNodeRow = {
  readonly nodeId: string;
  readonly title: string;
  readonly summary: string;
  readonly type: KnowledgeNode["type"];
  readonly sourceLocations: readonly BookMapSourceLocation[];
  readonly spansChapters: readonly string[];
  readonly relationAnnotations: readonly BookMapRelationAnnotation[];
};

export type BookMapChapterRow = {
  readonly kind: "chapter";
  readonly chapterKey: string;
  readonly title: string;
  readonly order: number;
  readonly digest: BookMapDigestDescriptor;
  readonly nodeIds: readonly string[];
  readonly nodes: readonly BookMapNodeRow[];
  readonly relationAnnotations: readonly BookMapRelationAnnotation[];
};

export type BookMapGapRow = {
  readonly kind: "gap";
  readonly fromChapterKey: string;
  readonly toChapterKey: string;
  readonly missingChapterKeys: readonly string[];
};

export type BookMapThemeSection = {
  readonly key: string;
  readonly title: string;
  readonly summary: string;
  readonly nodeCount: number;
  readonly chapterCount: number;
  readonly coverageRuns: readonly BookMapCoverageRun[];
  readonly rows: readonly (BookMapChapterRow | BookMapGapRow)[];
  readonly nodeIds: readonly string[];
};

export type BookMapCoverageRun = {
  readonly startOrder: number;
  readonly endOrder: number;
};

export type BookMapAuthoredViewLink = {
  readonly viewKey: string;
  readonly type: ViewIndex["entries"][number]["type"];
  readonly title: string;
  readonly conclusion: string | null;
  readonly href: string;
  readonly bookKeys: readonly string[];
  readonly nodeIds: readonly string[];
};

export type BookMapReadingBook = {
  readonly bookKey: string;
  readonly title: string;
  readonly author: string | null;
  readonly displayIndex: number;
  readonly colorToken: string;
  readonly focusSummary: string;
  readonly chapterCount: number;
  readonly nodeCount: number;
  readonly themeCount: number;
};

export type BookMapReadingModel = {
  readonly book: BookMapReadingBook;
  readonly nodeIds: readonly string[];
  readonly themes: readonly BookMapThemeSection[];
  readonly authoredViewLinks: readonly BookMapAuthoredViewLink[];
};

export type BookMapProjectionInput = {
  readonly routeKey: string;
  readonly collection: Collection;
  readonly activeBook: BookRuntime;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly sources: readonly SourceSpan[];
  readonly relations: readonly KnowledgeEdge[];
  readonly viewIndex: ViewIndex;
};

function assertUnique(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) throw new Error(`${label} 不得重复`);
}

function sameSequence(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}

function compareChapter(left: { readonly order: number }, right: { readonly order: number }): number {
  return left.order - right.order;
}

function compareBook(left: Pick<BookRuntime, "key" | "displayIndex">, right: Pick<BookRuntime, "key" | "displayIndex">): number {
  return left.displayIndex - right.displayIndex || left.key.localeCompare(right.key);
}

function assertRuntimeRoster(input: BookMapProjectionInput): Map<string, BookRuntime> {
  if (input.collection.routeKey !== input.routeKey) {
    throw new Error(`Collection routeKey 与投影 routeKey 不一致：${input.collection.routeKey}`);
  }
  if (input.viewIndex.routeKey !== input.routeKey) {
    throw new Error(`ViewIndex routeKey 与投影 routeKey 不一致：${input.viewIndex.routeKey}`);
  }
  assertUnique(input.collection.bookKeys, "collection.bookKeys");
  assertUnique(input.books.map((book) => book.key), "BookRuntime roster");
  const rosterKeys = input.books.map((book) => book.key);
  const canonicalBooks = [...input.books].sort(compareBook);
  const canonicalKeys = canonicalBooks.map((book) => book.key);
  if (!sameSet(rosterKeys, input.collection.bookKeys)) {
    throw new Error("BookRuntime roster 必须完整匹配 collection.bookKeys");
  }

  const roster = new Map(input.books.map((book) => [book.key, book]));
  const rosterActiveBook = roster.get(input.activeBook.key);
  if (!rosterActiveBook
    || rosterActiveBook.title !== input.activeBook.title
    || rosterActiveBook.displayIndex !== input.activeBook.displayIndex
    || rosterActiveBook.colorToken !== input.activeBook.colorToken) {
    throw new Error("active BookRuntime 必须是完整 roster 中的同一身份");
  }

  const viewBooks = input.viewIndex.books;
  assertUnique(viewBooks.map((book) => book.bookKey), "ViewIndex.books");
  if (!sameSequence(viewBooks.map((book) => book.bookKey), canonicalKeys)) {
    throw new Error("ViewIndex.books 必须完整匹配 collection.bookKeys");
  }
  for (const viewBook of viewBooks) {
    const runtimeBook = roster.get(viewBook.bookKey);
    if (!runtimeBook || runtimeBook.title !== viewBook.title || runtimeBook.displayIndex !== viewBook.displayIndex) {
      throw new Error(`ViewIndex.books 与 BookRuntime 身份不一致：${viewBook.bookKey}`);
    }
  }
  return roster;
}

function assertNodesAndSources(input: BookMapProjectionInput): {
  readonly nodeById: Map<string, KnowledgeNode>;
  readonly sourceByKey: Map<string, SourceSpan>;
  readonly outlineByChapterKey: Map<string, BookRuntime["outline"][number]>;
} {
  const nodeById = new Map<string, KnowledgeNode>();
  for (const node of input.nodes) {
    if (nodeById.has(node.id)) throw new Error(`Collection nodes 身份重复：${node.id}`);
    nodeById.set(node.id, node);
  }
  const sourceByKey = new Map<string, SourceSpan>();
  for (const source of input.sources) {
    if (sourceByKey.has(source.key)) throw new Error(`Collection sources 身份重复：${source.key}`);
    sourceByKey.set(source.key, source);
  }
  const outlineByBookKey = new Map<string, Map<string, BookRuntime["outline"][number]>>();
  const booksToValidate = new Map(input.books.map((book) => [book.key, book]));
  booksToValidate.set(input.activeBook.key, input.activeBook);
  for (const book of booksToValidate.values()) {
    const outlineByChapterKey = new Map(book.outline.map((entry) => [entry.chapterKey, entry]));
    if (outlineByChapterKey.size !== book.outline.length) throw new Error(`BookRuntime outline 章节不得重复：${book.key}`);
    const orders = book.outline.map((entry) => entry.order);
    if (new Set(orders).size !== orders.length) throw new Error(`BookRuntime outline order 不得重复：${book.key}`);
    for (const entry of book.outline) {
      if (!/^ch[0-9]{2,}$/u.test(entry.chapterKey) || !Number.isSafeInteger(entry.order) || entry.order <= 0) {
        throw new Error(`BookRuntime outline 章节或 order 非法：${book.key}/${entry.chapterKey}`);
      }
    }
    outlineByBookKey.set(book.key, outlineByChapterKey);
  }
  const outlineByChapterKey = outlineByBookKey.get(input.activeBook.key)!;
  assertUnique(input.activeBook.nodeIds, "active BookRuntime nodeIds");
  for (const source of input.sources) {
    const sourceOutline = outlineByBookKey.get(source.bookKey);
    if (!sourceOutline) throw new Error(`source 属于 roster 外的 book：${source.key}`);
    if (!sourceOutline.has(source.chapterKey)) throw new Error(`source 引用了 owner 不存在的 chapter：${source.key}/${source.chapterKey}`);
    const { paragraphStart, paragraphEnd } = source.display;
    if (!Number.isSafeInteger(paragraphStart) || !Number.isSafeInteger(paragraphEnd)
      || paragraphStart < 0 || paragraphEnd < paragraphStart) {
      throw new Error(`source paragraph range 非法：${source.key}`);
    }
  }
  for (const nodeId of input.activeBook.nodeIds) {
    const node = nodeById.get(nodeId);
    if (!node) throw new Error(`active BookRuntime 引用了不存在的 node：${nodeId}`);
    if (node.bookKey !== input.activeBook.key) throw new Error(`node 不属于 active book：${nodeId}`);
    for (const sourceKey of node.sourceKeys) {
      const source = sourceByKey.get(sourceKey);
      if (!source) throw new Error(`node 引用了不存在的 source：${sourceKey}`);
      if (source.bookKey !== input.activeBook.key) throw new Error(`source 不属于 active book：${sourceKey}`);
      if (!outlineByChapterKey.has(source.chapterKey)) throw new Error(`source 引用了不存在的 chapter：${source.chapterKey}`);
    }
  }
  assertUnique(input.relations.map((edge) => edge.id), "Collection relations");
  for (const edge of input.relations) {
    if (!nodeById.has(edge.from) || !nodeById.has(edge.to)) throw new Error(`relation 引用了不存在的 node：${edge.id}`);
    for (const sourceKey of edge.evidenceSourceKeys) {
      if (!sourceByKey.has(sourceKey)) throw new Error(`relation 引用了不存在的 source：${sourceKey}`);
    }
  }
  return { nodeById, sourceByKey, outlineByChapterKey };
}

function assertViewIndexEntries(input: BookMapProjectionInput, roster: ReadonlyMap<string, BookRuntime>, nodeById: ReadonlyMap<string, KnowledgeNode>): ViewIndex["entries"][number] {
  const identities = new Set<string>();
  let fullGraphCount = 0;
  for (const entry of input.viewIndex.entries) {
    if (entry.type !== "canvas" && entry.type !== "method-chain") throw new Error(`ViewIndex entry type 非法：${entry.viewKey}`);
    const identity = entry.type === "canvas" ? `canvas:${entry.presetKey ?? "<missing>"}` : `method-chain:${entry.viewKey}`;
    if (identities.has(identity)) throw new Error(`ViewIndex entry identity 重复：${identity}`);
    identities.add(identity);
    assertUnique(entry.bookKeys, `ViewIndex entry ${identity} bookKeys`);
    for (const bookKey of entry.bookKeys) {
      if (!roster.has(bookKey)) throw new Error(`ViewIndex entry 引用了 roster 外的 book：${identity}/${bookKey}`);
    }
    assertUnique(entry.nodeIds, `ViewIndex entry ${identity} nodeIds`);
    if (entry.nodeCount !== entry.nodeIds.length) throw new Error(`ViewIndex entry nodeCount 不一致：${identity}`);
    for (const nodeId of entry.nodeIds) {
      const node = nodeById.get(nodeId);
      const isAllowedCollectionSynthesis = node?.bookKey === null && entry.type === "canvas";
      if (!node || (!isAllowedCollectionSynthesis && (node.bookKey === null || !entry.bookKeys.includes(node.bookKey)))) {
        throw new Error(`ViewIndex entry node 不存在或不属于 entry books：${identity}/${nodeId}`);
      }
    }
    if (entry.type === "canvas") {
      if (entry.viewKey !== "knowledge-canvas" || !entry.presetKey || !entry.kind) {
        throw new Error(`Canvas ViewIndex entry identity 非法：${identity}`);
      }
      if (entry.presetKey === "full-graph") {
        fullGraphCount += 1;
        if (entry.conclusion !== null) throw new Error("full-graph ViewIndex entry conclusion 必须为 null");
      } else if (entry.conclusion === null) {
        throw new Error(`authored Canvas ViewIndex entry conclusion 不得为 null：${identity}`);
      }
    } else if (entry.presetKey !== null || entry.kind !== null || entry.conclusion === null) {
      throw new Error(`MethodChain ViewIndex entry shape 非法：${identity}`);
    }
  }
  if (fullGraphCount !== 1) throw new Error("ViewIndex 必须恰好包含一个 full-graph entry");
  const fullGraphEntry = input.viewIndex.entries.find((entry) => entry.type === "canvas" && entry.presetKey === "full-graph");
  if (!fullGraphEntry) throw new Error("ViewIndex 缺少 full-graph entry");
  if (!sameSet(fullGraphEntry.bookKeys, [...roster.keys()])) throw new Error("full-graph entry 必须覆盖完整 roster");
  return fullGraphEntry;
}

function assertRelationsAgainstFullGraph(
  input: BookMapProjectionInput,
  nodeById: ReadonlyMap<string, KnowledgeNode>,
  sourceByKey: ReadonlyMap<string, SourceSpan>,
  fullGraphEntry: ViewIndex["entries"][number],
): void {
  for (const edge of input.relations) {
    const fromNode = nodeById.get(edge.from)!;
    const toNode = nodeById.get(edge.to)!;
    const fromBookKey = fromNode.bookKey;
    const toBookKey = toNode.bookKey;
    if (!fromBookKey || !toBookKey) throw new Error(`relation endpoint 必须属于明确的 book：${edge.id}`);
    if (!fullGraphEntry.nodeIds.includes(edge.from) || !fullGraphEntry.nodeIds.includes(edge.to)) {
      throw new Error(`relation endpoint 不属于 full-graph entry：${edge.id}`);
    }
    if (!fullGraphEntry.bookKeys.includes(fromBookKey) || !fullGraphEntry.bookKeys.includes(toBookKey)) {
      throw new Error(`relation endpoint book 不属于 full-graph entry：${edge.id}`);
    }
    if (edge.crossBook !== (fromBookKey !== toBookKey)) throw new Error(`relation crossBook 与 endpoint book 不一致：${edge.id}`);
    for (const sourceKey of edge.evidenceSourceKeys) {
      const source = sourceByKey.get(sourceKey)!;
      if (source.bookKey !== fromBookKey && source.bookKey !== toBookKey) {
        throw new Error(`relation evidence source 不属于 endpoint books：${edge.id}/${sourceKey}`);
      }
    }
  }
}

function authoredViewLinks(input: BookMapProjectionInput): BookMapAuthoredViewLink[] {
  return input.viewIndex.entries
    .filter((entry) => entry.presetKey !== "full-graph" && entry.bookKeys.includes(input.activeBook.key))
    .slice()
    .sort((left, right) => left.priority - right.priority || left.type.localeCompare(right.type) || left.viewKey.localeCompare(right.viewKey))
    .map((entry) => ({
      viewKey: entry.viewKey,
      type: entry.type,
      title: entry.title,
      conclusion: entry.conclusion,
      href: entry.type === "canvas"
        ? `/collections/${encodeURIComponent(input.routeKey)}/explore/knowledge-canvas?preset=${encodeURIComponent(entry.presetKey!)}`
        : `/collections/${encodeURIComponent(input.routeKey)}/explore/${encodeURIComponent(entry.viewKey)}`,
      bookKeys: entry.bookKeys,
      nodeIds: entry.nodeIds,
    }));
}

export function buildBookMapReadingModel(input: BookMapProjectionInput): BookMapReadingModel {
  const roster = assertRuntimeRoster(input);
  const { nodeById, sourceByKey, outlineByChapterKey } = assertNodesAndSources(input);
  const fullGraphEntry = assertViewIndexEntries(input, roster, nodeById);
  assertRelationsAgainstFullGraph(input, nodeById, sourceByKey, fullGraphEntry);
  const membership = new Map<string, string>();
  for (const theme of input.activeBook.themes) {
    if (membership.has(theme.key)) throw new Error(`主题 key 重复：${theme.key}`);
    for (const nodeId of theme.nodeIds) {
      if (membership.has(nodeId)) throw new Error(`node 重复归属多个主题：${nodeId}`);
      if (!input.activeBook.nodeIds.includes(nodeId)) throw new Error(`主题引用了 active book 外的 node：${nodeId}`);
      membership.set(nodeId, theme.key);
    }
  }
  for (const nodeId of input.activeBook.nodeIds) {
    if (!membership.has(nodeId)) throw new Error(`active book node 缺少唯一主题归属：${nodeId}`);
  }

  const relationAnnotationsByNodeId = new Map<string, BookMapRelationAnnotation[]>();
  const activeNodeIds = new Set(input.activeBook.nodeIds);
  for (const edge of input.relations) {
    const relationUrl = activeNodeIds.has(edge.from) || activeNodeIds.has(edge.to)
      ? (() => {
        const fromBookKey = nodeById.get(edge.from)?.bookKey;
        const toBookKey = nodeById.get(edge.to)?.bookKey;
        if (!fromBookKey || !toBookKey || fromBookKey === toBookKey) return null;
        return buildPanoramaRelationUrl({ routeKey: input.routeKey, edge, nodes: input.nodes, books: [...roster.values()], fullGraphEntry });
      })()
      : null;
    const add = (nodeId: string, direction: "from" | "to") => {
      const list = relationAnnotationsByNodeId.get(nodeId) ?? [];
      const otherNodeId = direction === "from" ? edge.to : edge.from;
      const otherNode = nodeById.get(otherNodeId);
      if (!otherNode) throw new Error(`关系端点缺少节点：${edge.id}/${otherNodeId}`);
      list.push({
        edgeId: edge.id,
        fromNodeId: edge.from,
        toNodeId: edge.to,
        otherNodeId,
        otherNodeTitle: otherNode.title,
        otherBookTitle: otherNode.bookKey === null ? null : (roster.get(otherNode.bookKey)?.title ?? null),
        explanation: edge.explanation,
        type: edge.type,
        direction,
        href: relationUrl,
      });
      relationAnnotationsByNodeId.set(nodeId, list);
    };
    if (activeNodeIds.has(edge.from)) add(edge.from, "from");
    if (activeNodeIds.has(edge.to)) add(edge.to, "to");
  }
  for (const annotations of relationAnnotationsByNodeId.values()) {
    annotations.sort((left, right) => left.edgeId.localeCompare(right.edgeId) || left.direction.localeCompare(right.direction));
  }

  const outline = [...input.activeBook.outline].sort(compareChapter);
  const outlinePosition = new Map(outline.map((chapter, index) => [chapter.chapterKey, index]));
  const nodeProjection = new Map<string, BookMapNodeRow>();
  const earliestChapterByNode = new Map<string, string>();
  const chaptersByNode = new Map<string, string[]>();
  for (const nodeId of input.activeBook.nodeIds) {
    const node = nodeById.get(nodeId)!;
    const sourceLocations = node.sourceKeys.map((sourceKey) => {
      const source = sourceByKey.get(sourceKey)!;
      const chapter = outlineByChapterKey.get(source.chapterKey)!;
      return {
        sourceKey: source.key,
        chapterKey: source.chapterKey,
        chapterTitle: chapter.title,
        paragraphStart: source.display.paragraphStart,
        paragraphEnd: source.display.paragraphEnd,
      };
    });
    const spansChapters = [...new Set(sourceLocations.map((location) => location.chapterKey))]
      .sort((left, right) => outlinePosition.get(left)! - outlinePosition.get(right)!);
    earliestChapterByNode.set(nodeId, spansChapters[0]!);
    chaptersByNode.set(nodeId, spansChapters);
    nodeProjection.set(nodeId, {
      nodeId,
      title: node.title,
      summary: node.summary,
      type: node.type,
      sourceLocations,
      spansChapters,
      relationAnnotations: relationAnnotationsByNodeId.get(nodeId) ?? [],
    });
  }

  const themes = input.activeBook.themes.map((theme): BookMapThemeSection => {
    const coveredChapters = [...new Set(theme.nodeIds.flatMap((nodeId) => chaptersByNode.get(nodeId)!))]
      .sort((left, right) => outlinePosition.get(left)! - outlinePosition.get(right)!);
    const coverageRuns: BookMapCoverageRun[] = [];
    for (const chapterKey of coveredChapters) {
      const previous = coverageRuns[coverageRuns.length - 1];
      const chapterIndex = outlinePosition.get(chapterKey)!;
      const previousChapterKey = coveredChapters[coveredChapters.indexOf(chapterKey) - 1];
      const previousIndex = previousChapterKey === undefined ? -2 : outlinePosition.get(previousChapterKey)!;
      if (previous && chapterIndex === previousIndex + 1) {
        coverageRuns[coverageRuns.length - 1] = {
          ...previous,
          endOrder: outline[chapterIndex]!.order,
        };
      } else {
        coverageRuns.push({ startOrder: outline[chapterIndex]!.order, endOrder: outline[chapterIndex]!.order });
      }
    }
    const rows: Array<BookMapChapterRow | BookMapGapRow> = [];
    coveredChapters.forEach((chapterKey, index) => {
      if (index > 0) {
        const previousChapterKey = coveredChapters[index - 1]!;
        const previousIndex = outlinePosition.get(previousChapterKey)!;
        const chapterIndex = outlinePosition.get(chapterKey)!;
        if (chapterIndex > previousIndex + 1) {
          rows.push({
            kind: "gap",
            fromChapterKey: previousChapterKey,
            toChapterKey: chapterKey,
            missingChapterKeys: outline.slice(previousIndex + 1, chapterIndex).map((entry) => entry.chapterKey),
          });
        }
      }
      const chapter = outlineByChapterKey.get(chapterKey)!;
      const nodes = theme.nodeIds
        .filter((nodeId) => earliestChapterByNode.get(nodeId) === chapterKey)
        .map((nodeId) => nodeProjection.get(nodeId)!);
      const relationAnnotations = [...new Map(
        nodes.flatMap((node) => node.relationAnnotations.map((annotation) => [`${annotation.edgeId}:${annotation.direction}`, annotation] as const)),
      ).values()];
      rows.push({
        kind: "chapter",
        chapterKey,
        title: chapter.title,
        order: chapter.order,
        digest: { chapterKey, digestState: chapter.digestState, digestPath: chapter.digestPath },
        nodeIds: nodes.map((node) => node.nodeId),
        nodes,
        relationAnnotations,
      });
    });
    return {
      key: theme.key,
      title: theme.title,
      summary: theme.summary,
      nodeCount: theme.nodeIds.length,
      chapterCount: coveredChapters.length,
      coverageRuns,
      rows,
      nodeIds: [...theme.nodeIds],
    };
  });

  return {
    book: {
      bookKey: input.activeBook.key,
      title: input.activeBook.title,
      author: input.activeBook.author ?? null,
      displayIndex: input.activeBook.displayIndex,
      colorToken: input.activeBook.colorToken,
      focusSummary: input.activeBook.focusSummary,
      chapterCount: input.activeBook.outline.length,
      nodeCount: input.activeBook.nodeIds.length,
      themeCount: input.activeBook.themes.length,
    },
    nodeIds: [...input.activeBook.nodeIds],
    themes,
    authoredViewLinks: authoredViewLinks(input),
  };
}

export const buildBookMapModel = buildBookMapReadingModel;
