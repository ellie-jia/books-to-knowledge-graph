import { bookRuntimeSchema, type BookRuntime } from "@bkg/schema/src/book-runtime.js";
import { knowledgeNodeSchema, type KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import { sourceSpanSchema, type SourceSpan } from "@bkg/schema/src/source.js";

export type SourceEvidenceModel = {
  readonly totalSourceCount: number;
  readonly totalChapterCount: number;
  readonly books: readonly {
    readonly bookKey: string;
    readonly title: string;
    readonly displayIndex: number;
    readonly colorToken: string;
    readonly readyChapterCount: number;
    readonly totalChapterCount: number;
    readonly sourceCount: number;
    readonly chapters: readonly {
      readonly chapterKey: string;
      readonly title: string;
      readonly order: number;
      readonly digestState: "ready" | "unavailable";
      readonly sources: readonly {
        readonly sourceKey: string;
        readonly quote: string;
        readonly anchorIds: readonly string[];
        readonly referencedNodes: readonly { readonly nodeId: string; readonly title: string }[];
      }[];
    }[];
  }[];
};

export type SourceEvidenceSelection = {
  readonly bookKey: string;
  readonly chapterKey: string;
  readonly sourceKey: string | null;
  readonly needsReplace: boolean;
};

export type BuildSourceEvidenceModelInput = {
  readonly books: readonly BookRuntime[];
  readonly sources: readonly SourceSpan[];
  readonly nodes: readonly KnowledgeNode[];
};

type EvidenceSource = SourceEvidenceModel["books"][number]["chapters"][number]["sources"][number];

function fail(message: string): never {
  throw new Error(`source evidence model：${message}`);
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertUnique(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) fail(`${label} 不得重复`);
}

function assertSameStrings(actual: readonly string[], expected: readonly string[], label: string): void {
  const normalizedActual = [...actual].sort(compareStrings);
  const normalizedExpected = [...expected].sort(compareStrings);
  if (JSON.stringify(normalizedActual) !== JSON.stringify(normalizedExpected)) {
    fail(`${label} 与双向投影不一致`);
  }
}

function parseBooks(books: readonly BookRuntime[]): readonly BookRuntime[] {
  const parsed = books.map((book) => bookRuntimeSchema.parse(book));
  assertUnique(parsed.map((book) => book.key), "BookRuntime key");
  assertUnique(parsed.map((book) => String(book.displayIndex)), "BookRuntime displayIndex");
  for (const book of parsed) {
    assertUnique(book.outline.map((chapter) => chapter.chapterKey), `BookRuntime ${book.key} outline chapterKey`);
  }
  return parsed;
}

function parseNodes(nodes: readonly KnowledgeNode[]): readonly KnowledgeNode[] {
  const parsed = nodes.map((node) => knowledgeNodeSchema.parse(node));
  assertUnique(parsed.map((node) => node.id), "KnowledgeNode id");
  for (const node of parsed) {
    assertUnique(node.sourceKeys, `KnowledgeNode ${node.id} sourceKeys`);
  }
  return parsed;
}

function parseSources(sources: readonly SourceSpan[]): readonly SourceSpan[] {
  const parsed = sources.map((source) => sourceSpanSchema.parse(source));
  assertUnique(parsed.map((source) => source.key), "SourceSpan key");
  return parsed;
}

function sourceProjection(
  source: SourceSpan,
  nodes: readonly KnowledgeNode[],
  booksByKey: ReadonlyMap<string, BookRuntime>,
): readonly string[] {
  const book = booksByKey.get(source.bookKey);
  if (!book) fail(`SourceSpan ${source.key} 引用了未知书籍：${source.bookKey}`);
  if (!book.outline.some((chapter) => chapter.chapterKey === source.chapterKey)) {
    fail(`SourceSpan ${source.key} 引用了未知章节：${source.bookKey}/${source.chapterKey}`);
  }

  const expectedNodeIds = nodes
    .filter((node) => node.sourceKeys.includes(source.key))
    .map((node) => node.id)
    .sort(compareStrings);

  for (const nodeId of source.referencedByNodeIds) {
    const node = nodes.find((candidate) => candidate.id === nodeId);
    if (!node) fail(`SourceSpan ${source.key} 引用了未知节点：${nodeId}`);
    if (node.bookKey !== source.bookKey) {
      fail(`SourceSpan ${source.key} 的节点 ${nodeId} 不属于来源书籍`);
    }
  }
  assertSameStrings(source.referencedByNodeIds, expectedNodeIds, `SourceSpan ${source.key}.referencedByNodeIds`);
  return expectedNodeIds;
}

function validateCrossReferences(
  books: readonly BookRuntime[],
  sources: readonly SourceSpan[],
  nodes: readonly KnowledgeNode[],
): { readonly booksByKey: ReadonlyMap<string, BookRuntime>; readonly sourcesByKey: ReadonlyMap<string, SourceSpan> } {
  const booksByKey = new Map(books.map((book) => [book.key, book] as const));
  const sourcesByKey = new Map(sources.map((source) => [source.key, source] as const));

  for (const node of nodes) {
    if (node.bookKey !== null && !booksByKey.has(node.bookKey)) {
      fail(`KnowledgeNode ${node.id} 引用了未知书籍：${node.bookKey}`);
    }
    for (const sourceKey of node.sourceKeys) {
      const source = sourcesByKey.get(sourceKey);
      if (!source) fail(`KnowledgeNode ${node.id} 引用了不存在的来源：${sourceKey}`);
      if (node.bookKey === null || source.bookKey !== node.bookKey) {
        fail(`KnowledgeNode ${node.id} 的来源 ${sourceKey} 不属于节点书籍`);
      }
    }
  }

  for (const source of sources) sourceProjection(source, nodes, booksByKey);
  return { booksByKey, sourcesByKey };
}

function projectSource(source: SourceSpan, nodeById: ReadonlyMap<string, KnowledgeNode>): EvidenceSource {
  return {
    sourceKey: source.key,
    quote: source.quote,
    anchorIds: [...source.anchorIds],
    referencedNodes: [...source.referencedByNodeIds]
      .sort(compareStrings)
      .map((nodeId) => {
        const node = nodeById.get(nodeId);
        if (!node) fail(`SourceSpan ${source.key} 引用了未知节点：${nodeId}`);
        return { nodeId: node.id, title: node.title };
      }),
  };
}

export function buildSourceEvidenceModel(input: BuildSourceEvidenceModelInput): SourceEvidenceModel {
  const books = parseBooks(input.books);
  const nodes = parseNodes(input.nodes);
  const sources = parseSources(input.sources);
  const { booksByKey, sourcesByKey } = validateCrossReferences(books, sources, nodes);
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));

  const projectedBooks = [...books]
    .sort((left, right) => left.displayIndex - right.displayIndex)
    .map((book) => {
      const chapters = [...book.outline]
        .sort((left, right) => left.order - right.order)
        .map((outline) => ({
          chapterKey: outline.chapterKey,
          title: outline.title,
          order: outline.order,
          digestState: outline.digestState,
          sources: [...sources]
            .filter((source) => source.bookKey === book.key && source.chapterKey === outline.chapterKey)
            .sort((left, right) => compareStrings(left.key, right.key))
            .map((source) => projectSource(source, nodeById)),
        }));
      return {
        bookKey: book.key,
        title: book.title,
        displayIndex: book.displayIndex,
        colorToken: book.colorToken,
        readyChapterCount: chapters.filter((chapter) => chapter.digestState === "ready").length,
        totalChapterCount: chapters.length,
        sourceCount: sources.filter((source) => source.bookKey === book.key).length,
        chapters,
      };
    });

  // Keep this lookup alive through construction: it makes the forward-reference validation
  // explicit at the boundary and avoids silently dropping an invalid node source key.
  if (sourcesByKey.size !== sources.length || booksByKey.size !== books.length) {
    fail("portable identity map 构建失败");
  }

  return {
    totalSourceCount: sources.length,
    totalChapterCount: projectedBooks.reduce((count, book) => count + book.totalChapterCount, 0),
    books: projectedBooks,
  };
}

function findChapter(modelBook: SourceEvidenceModel["books"][number], chapterKey: string | null) {
  return modelBook.chapters.find((chapter) => chapter.chapterKey === chapterKey) ?? modelBook.chapters[0]!;
}

function findContainedSource(
  chapter: SourceEvidenceModel["books"][number]["chapters"][number],
  sourceKey: string | null,
): string | null {
  return sourceKey !== null && chapter.sources.some((source) => source.sourceKey === sourceKey) ? sourceKey : null;
}

export function resolveSourceEvidenceSelection(
  model: SourceEvidenceModel,
  requested: Readonly<{ bookKey: string | null; chapterKey: string | null; sourceKey: string | null }>,
): SourceEvidenceSelection {
  const book = model.books.find((candidate) => candidate.bookKey === requested.bookKey) ?? model.books[0];
  if (!book) fail("无法从空的 SourceEvidenceModel 解析书籍");
  const chapter = findChapter(book, requested.chapterKey);
  const sourceKey = findContainedSource(chapter, requested.sourceKey);
  return {
    bookKey: book.bookKey,
    chapterKey: chapter.chapterKey,
    sourceKey,
    needsReplace: book.bookKey !== requested.bookKey || chapter.chapterKey !== requested.chapterKey || sourceKey !== requested.sourceKey,
  };
}
