import type { CollectionSkillCatalogIndex, CollectionSkillChapterCatalog } from "@bkg/schema";
import type { OutputFile } from "../write-outputs.js";
import type { SkillBuildInput } from "./build-skill.js";
import { escapeMarkdownText, markdownHeading, renderMarkdown } from "./markdown.js";

function link(label: string, path: string, fragment?: string): string {
  return `[${escapeMarkdownText(label)}](${path}${fragment ? `#${fragment}` : ""})`;
}

export function renderBookOverviews(input: SkillBuildInput, catalog: CollectionSkillCatalogIndex): OutputFile[] {
  return catalog.books.map((book) => {
    const runtime = input.books.find((candidate) => candidate.key === book.bookKey)!;
    const coverage = input.chapterCoverageReports?.find((report) => report.bookKey === book.bookKey);
    const ready = book.chapters.filter((chapter) => chapter.digestState === "ready").length;
    return {
      path: book.overviewPath,
      contents: renderMarkdown([
        markdownHeading(1, runtime.title),
        markdownHeading(2, "Primary Focus"),
        escapeMarkdownText(runtime.focusSummary),
        markdownHeading(2, "Themes"),
        runtime.themes.length > 0
          ? runtime.themes.map((theme) => `- ${escapeMarkdownText(theme.title)} — ${escapeMarkdownText(theme.summary)}`).join("\n")
          : (input.input.collection.contentLocale === "zh-CN" ? "当前策展数据未声明主题。" : "No themes are declared."),
        markdownHeading(2, "Chapter Index"),
        book.chapters.map((chapter) => chapter.digestState === "ready"
          ? `${chapter.order}. ${link(chapter.chapterTitle, `${book.bookKey}/chapters/${chapter.chapterKey}.md`)} (${chapter.counts.concepts} concepts, ${chapter.counts.methods} methods, ${chapter.counts.mechanisms} mechanisms, ${chapter.counts.conditions} conditions, ${chapter.counts.limitations} limitations)`
          : `${chapter.order}. ${escapeMarkdownText(chapter.chapterTitle)} (${chapter.chapterKey}; Digest unavailable)`).join("\n"),
        coverage ? `Coverage: ${coverage.analyzedChapterCount}/${coverage.parsedChapterCount} chapters (${Math.round(coverage.coverageRatio * 100)}%).` : `Digest coverage: ${ready}/${book.chapters.length} chapters ready.`,
        markdownHeading(2, "Book Resources"),
        `- ${link("Core knowledge", `${book.bookKey}/core.md`)}`,
        `- ${link("Glossary", `../${book.glossaryPath}`)}`,
        `- ${link("Playbook", `../${book.playbookPath}`)}`,
      ]),
    };
  });
}

export function renderGlossaryAndPlaybook(input: SkillBuildInput, catalog: CollectionSkillCatalogIndex, chapterCatalogs: ReadonlyMap<string, CollectionSkillChapterCatalog>): OutputFile[] {
  const files: OutputFile[] = [];
  for (const book of catalog.books) {
    const digestByChapter = new Map((input.chapterDigests ?? []).filter((entry) => entry.bookKey === book.bookKey).map((entry) => [entry.digest.chapterKey, entry.digest]));
    const nodes = new Map(input.data.nodes.filter((node) => node.bookKey === book.bookKey).map((node) => [node.id, node]));
    const glossaryLines: string[] = [];
    const playbookLines: string[] = [];
    for (const chapter of book.chapters) {
      const digest = digestByChapter.get(chapter.chapterKey);
      const leaf = chapterCatalogs.get(`${book.bookKey}/${chapter.chapterKey}`);
      if (!digest || !leaf) continue;
      for (const concept of digest.concepts) {
        const entry = leaf.entries.find((candidate) => candidate.kind === "concept" && candidate.semanticKey === concept.key)!;
        const promoted = concept.promotedNodeIds.filter((nodeId) => nodes.has(nodeId)).length > 0;
        const badge = promoted ? " [core]" : "";
        glossaryLines.push(`- ${escapeMarkdownText(concept.term)}${badge} — ${escapeMarkdownText(concept.definition)} — ${link(chapter.chapterTitle, `../books/${book.bookKey}/chapters/${chapter.chapterKey}.md`, entry.fragment)}`);
      }
      for (const method of digest.methods) {
        const entry = leaf.entries.find((candidate) => candidate.kind === "method" && candidate.semanticKey === method.key)!;
        playbookLines.push(`- ${escapeMarkdownText(method.title)} — ${escapeMarkdownText(method.whenToUse)} — ${link(chapter.chapterTitle, `../books/${book.bookKey}/chapters/${chapter.chapterKey}.md`, entry.fragment)}`);
      }
    }
    files.push({
      path: book.glossaryPath,
      contents: renderMarkdown([markdownHeading(1, `${book.title} Glossary`), glossaryLines.length > 0 ? glossaryLines.join("\n") : "No ChapterDigest concepts are available."]),
    }, {
      path: book.playbookPath,
      contents: renderMarkdown([markdownHeading(1, `${book.title} Playbook`), playbookLines.length > 0 ? playbookLines.join("\n") : "No ChapterDigest methods are available."]),
    });
  }
  return files;
}
