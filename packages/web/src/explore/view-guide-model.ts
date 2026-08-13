import type { BookRuntime, KnowledgeNode, SourceSpan, ViewGuideRuntime } from "@bkg/schema";

export type GuidedBookRef = {
  readonly key: string;
  readonly title: string;
  readonly displayIndex: number;
  readonly colorToken: BookRuntime["colorToken"];
};

export type GuidedSourceRef = {
  readonly key: string;
  readonly bookKey: string;
  readonly bookTitle: string;
  readonly chapterKey: string;
  readonly chapterLabel: string;
  readonly quote: string;
  readonly href: string;
};

export type GuidedNodeRef = {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly book: GuidedBookRef | null;
};

export type ViewGuideEvidenceModel = {
  readonly summary: string;
  readonly conclusion: string;
  readonly steps: Array<{
    readonly key: string;
    readonly title: string;
    readonly explanation: string;
    readonly why: string;
    readonly how: string[];
    readonly nodes: readonly GuidedNodeRef[];
    readonly edgeIds: readonly string[];
    readonly sources: readonly GuidedSourceRef[];
  }>;
  readonly conditions: Array<{ readonly text: string; readonly sources: readonly GuidedSourceRef[] }>;
  readonly limitations: Array<{ readonly text: string; readonly sources: readonly GuidedSourceRef[] }>;
};

type ModelContext = {
  readonly routeKey: string;
  readonly nodesById: ReadonlyMap<string, KnowledgeNode>;
  readonly sourcesByKey: ReadonlyMap<string, SourceSpan>;
  readonly booksByKey: ReadonlyMap<string, BookRuntime>;
};

function bookRef(book: BookRuntime): GuidedBookRef {
  return {
    key: book.key,
    title: book.title,
    displayIndex: book.displayIndex,
    colorToken: book.colorToken,
  };
}

function sourceHref(routeKey: string, source: SourceSpan): string {
  const query = new URLSearchParams({
    book: source.bookKey,
    chapter: source.chapterKey,
    source: source.key,
  });
  return `/collections/${encodeURIComponent(routeKey)}/sources?${query.toString()}`;
}

function sourceModel(routeKey: string, key: string, source: SourceSpan, booksByKey: ReadonlyMap<string, BookRuntime>): GuidedSourceRef {
  const book = booksByKey.get(source.bookKey);
  if (!book) throw new Error(`导读来源 ${key} 缺少书籍 ${source.bookKey}`);
  return {
    key: source.key,
    bookKey: source.bookKey,
    bookTitle: book.title,
    chapterKey: source.chapterKey,
    chapterLabel: source.display.chapterLabel,
    quote: source.quote,
    href: sourceHref(routeKey, source),
  };
}

export function buildViewGuideEvidenceModel(
  guide: ViewGuideRuntime,
  context: ModelContext,
): ViewGuideEvidenceModel {
  const resolveSource = (key: string): GuidedSourceRef => {
    const source = context.sourcesByKey.get(key);
    if (!source) throw new Error(`导读来源不存在：${key}`);
    return sourceModel(context.routeKey, key, source, context.booksByKey);
  };
  const resolveNode = (id: string): GuidedNodeRef => {
    const node = context.nodesById.get(id);
    if (!node) throw new Error(`导读步骤缺少节点 ${id}`);
    const book = node.bookKey === null ? null : context.booksByKey.get(node.bookKey);
    if (node.bookKey !== null && !book) throw new Error(`导读节点 ${id} 缺少书籍 ${node.bookKey}`);
    return { id, title: node.title, summary: node.summary, book: book ? bookRef(book) : null };
  };
  const resolveStatement = (statement: { text: string; sourceKeys: string[] }) => ({
    text: statement.text,
    sources: statement.sourceKeys.map(resolveSource),
  });

  return {
    summary: guide.summary,
    conclusion: guide.conclusion,
    steps: guide.steps.map((step) => ({
      key: step.key,
      title: step.title,
      explanation: step.explanation,
      why: step.why,
      how: [...step.how],
      nodes: step.nodeIds.map(resolveNode),
      edgeIds: [...step.edgeIds],
      sources: step.sourceKeys.map(resolveSource),
    })),
    conditions: guide.conditions.map(resolveStatement),
    limitations: guide.limitations.map(resolveStatement),
  };
}
