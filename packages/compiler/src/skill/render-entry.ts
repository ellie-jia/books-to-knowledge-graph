import {
  createMarkdownHeadingIdFactory,
  type ChapterDigestRuntime,
  type CollectionSkillChapterCatalog,
  type SkillCatalogEntry,
} from "@bkg/schema";
import type { OutputFile } from "../write-outputs.js";
import { escapeMarkdownText, markdownHeading, renderMarkdown } from "./markdown.js";

export type ChapterProjection = {
  readonly document: OutputFile;
  readonly catalog: CollectionSkillChapterCatalog;
};

function bullet(value: string): string {
  return `- ${escapeMarkdownText(value)}`;
}

/**
 * Renders one chapter and records catalog fragments while walking the exact
 * heading stream. This is the single place where chapter heading order is
 * defined, so the Compiler catalog and Web anchors cannot drift.
 */
export function renderChapterEntry(input: {
  readonly collectionId: string;
  readonly bookKey: string;
  readonly chapterKey: string;
  readonly chapterTitle: string;
  readonly order: number;
  readonly digest: ChapterDigestRuntime;
}): ChapterProjection {
  const nextId = createMarkdownHeadingIdFactory();
  const entries: SkillCatalogEntry[] = [];
  const documentPath = `books/${input.bookKey}/chapters/${input.chapterKey}.md`;
  const blocks: string[] = [];

  const heading = (level: number, title: string): string => {
    const fragment = nextId(title);
    blocks.push(markdownHeading(level, title));
    return fragment;
  };
  const addEntry = (kind: SkillCatalogEntry["kind"], semanticKey: string, title: string, locatorText: string, promotedNodeIds: readonly string[], sourceKeys: readonly string[], fragment: string) => {
    entries.push({
      entryKey: `${input.bookKey}/${input.chapterKey}/${kind}/${semanticKey}`,
      kind,
      semanticKey,
      title,
      locatorText,
      promotedNodeIds: [...promotedNodeIds],
      sourceKeys: [...sourceKeys],
      documentPath,
      fragment,
    });
  };

  heading(1, input.chapterTitle);
  const summaryFragment = heading(2, "Summary");
  blocks.push(escapeMarkdownText(input.digest.summary.text));
  addEntry("chapter_summary", "summary", input.chapterTitle, input.digest.summary.text, [], input.digest.summary.sourceKeys, summaryFragment);

  heading(2, "Concepts");
  for (const concept of input.digest.concepts) {
    const fragment = heading(3, concept.term);
    blocks.push(escapeMarkdownText(concept.definition));
    addEntry("concept", concept.key, concept.term, concept.definition, concept.promotedNodeIds, concept.sourceKeys, fragment);
  }

  heading(2, "Methods");
  for (const method of input.digest.methods) {
    const fragment = heading(3, method.title);
    blocks.push(`**When to use:** ${escapeMarkdownText(method.whenToUse)}`);
    blocks.push(method.how.map((step, index) => `${index + 1}. ${escapeMarkdownText(step)}`).join("\n"));
    blocks.push(`**Why it works:** ${escapeMarkdownText(method.whyItWorks)}`);
    addEntry("method", method.key, method.title, method.whenToUse, method.promotedNodeIds, method.sourceKeys, fragment);
    for (const limitation of method.limitations) {
      const limitationTitle = `Limitation: ${limitation.key}`;
      const limitationFragment = heading(4, limitationTitle);
      blocks.push(escapeMarkdownText(limitation.text));
      addEntry("method_limitation", limitation.key, limitation.key, limitation.text, limitation.promotedNodeIds, limitation.sourceKeys, limitationFragment);
    }
  }

  heading(2, "Mechanisms");
  for (const mechanism of input.digest.mechanisms) {
    const fragment = heading(3, mechanism.title);
    blocks.push(escapeMarkdownText(mechanism.explanation));
    addEntry("mechanism", mechanism.key, mechanism.title, mechanism.explanation, mechanism.promotedNodeIds, mechanism.sourceKeys, fragment);
  }

  heading(2, "Conditions");
  for (const condition of input.digest.conditions) {
    const title = `Condition: ${condition.key}`;
    const fragment = heading(3, title);
    blocks.push(escapeMarkdownText(condition.text));
    addEntry("condition", condition.key, condition.key, condition.text, condition.promotedNodeIds, condition.sourceKeys, fragment);
  }

  heading(2, "Limitations");
  for (const limitation of input.digest.limitations) {
    const title = `Limitation: ${limitation.key}`;
    const fragment = heading(3, title);
    blocks.push(escapeMarkdownText(limitation.text));
    addEntry("limitation", limitation.key, limitation.key, limitation.text, limitation.promotedNodeIds, limitation.sourceKeys, fragment);
  }

  heading(2, "Source References");
  const sourceKeys = new Set([
    ...input.digest.summary.sourceKeys,
    ...input.digest.concepts.flatMap((item) => item.sourceKeys),
    ...input.digest.methods.flatMap((item) => [item.sourceKeys, ...item.limitations.map((limitation) => limitation.sourceKeys)]).flat(),
    ...input.digest.mechanisms.flatMap((item) => item.sourceKeys),
    ...input.digest.conditions.flatMap((item) => item.sourceKeys),
    ...input.digest.limitations.flatMap((item) => item.sourceKeys),
  ]);
  blocks.push([...sourceKeys].sort().map(bullet).join("\n"));

  entries.sort((left, right) => {
    const kind = left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : 0;
    if (kind !== 0) return kind;
    return left.semanticKey < right.semanticKey ? -1 : left.semanticKey > right.semanticKey ? 1 : 0;
  });
  return {
    document: { path: documentPath, contents: renderMarkdown(blocks) },
    catalog: {
      schemaVersion: 1,
      collectionId: input.collectionId,
      bookKey: input.bookKey,
      chapterKey: input.chapterKey,
      chapterTitle: input.chapterTitle,
      order: input.order,
      entries,
    },
  };
}

export function chapterDigestCounts(digest: ChapterDigestRuntime) {
  return {
    concepts: digest.concepts.length,
    methods: digest.methods.length,
    mechanisms: digest.mechanisms.length,
    conditions: digest.conditions.length,
    limitations: digest.limitations.length + digest.methods.reduce((count, method) => count + method.limitations.length, 0),
  };
}
