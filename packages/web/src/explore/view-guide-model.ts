import type { BookRuntime, KnowledgeNode, SourceSpan, ViewGuideRuntime } from "@bkg/schema";

export type ViewGuideEvidenceModel = {
  readonly summary: string;
  readonly conclusion: string;
  readonly steps: Array<{
    readonly key: string;
    readonly title: string;
    readonly explanation: string;
    readonly why: string;
    readonly how: string[];
    readonly nodes: Array<{ readonly id: string; readonly title: string }>;
            readonly edgeIds: readonly string[];
    readonly sources: Array<{ readonly key: string; readonly bookTitle: string; readonly chapterLabel: string }>;
  }>;
  readonly conditions: Array<{ readonly text: string; readonly sources: Array<{ readonly key: string; readonly bookTitle: string; readonly chapterLabel: string }> }>;
  readonly limitations: Array<{ readonly text: string; readonly sources: Array<{ readonly key: string; readonly bookTitle: string; readonly chapterLabel: string }> }>;
};

type ModelContext = {
  readonly nodesById: ReadonlyMap<string, KnowledgeNode>;
  readonly sourcesByKey: ReadonlyMap<string, SourceSpan>;
  readonly booksByKey: ReadonlyMap<string, BookRuntime>;
};

function sourceModel(key: string, source: SourceSpan, booksByKey: ReadonlyMap<string, BookRuntime>) {
  const book = booksByKey.get(source.bookKey);
  if (!book) throw new Error(`导读来源 ${key} 缺少书籍 ${source.bookKey}`);
  return { key, bookTitle: book.title, chapterLabel: source.display.chapterLabel };
}

export function buildViewGuideEvidenceModel(
  guide: ViewGuideRuntime,
  context: ModelContext,
): ViewGuideEvidenceModel {
  const resolveSource = (key: string) => {
    const source = context.sourcesByKey.get(key);
    if (!source) throw new Error(`导读来源不存在：${key}`);
    return sourceModel(key, source, context.booksByKey);
  };
  return {
    summary: guide.summary,
    conclusion: guide.conclusion,
    steps: guide.steps.map((step) => ({
      key: step.key,
      title: step.title,
      explanation: step.explanation,
      why: step.why,
      how: [...step.how],
      nodes: step.nodeIds.map((id) => {
        const node = context.nodesById.get(id);
        if (!node) throw new Error(`导读步骤 ${step.key} 缺少节点 ${id}`);
        return { id, title: node.title };
      }),
              edgeIds: [...step.edgeIds],
      sources: step.sourceKeys.map(resolveSource),
    })),
    conditions: guide.conditions.map((statement) => ({
      text: statement.text,
      sources: statement.sourceKeys.map(resolveSource),
    })),
    limitations: guide.limitations.map((statement) => ({
      text: statement.text,
      sources: statement.sourceKeys.map(resolveSource),
    })),
  };
}
