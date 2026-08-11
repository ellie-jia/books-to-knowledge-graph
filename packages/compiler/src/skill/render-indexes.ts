import type { CollectionSkillCatalogIndex, SkillCapabilities, SkillReferenceIndex } from "@bkg/schema";
import type { OutputFile } from "../write-outputs.js";
import type { SkillBuildInput } from "./build-skill.js";
import { escapeMarkdownText, markdownHeading, renderMarkdown } from "./markdown.js";

function link(label: string, path: string): string {
  return `[${escapeMarkdownText(label)}](${path})`;
}

function capabilityLines(capabilities: SkillCapabilities): string {
  return Object.entries(capabilities).map(([key, value]) => `- ${key}: ${value ? "true" : "false"}`).join("\n");
}

export function renderEntry(input: SkillBuildInput, catalog: CollectionSkillCatalogIndex, moduleKeys: readonly string[], capabilities: SkillCapabilities): OutputFile {
  const titles = catalog.books.map((book) => book.title);
  const description = titles.length === 1
    ? (input.input.collection.contentLocale === "zh-CN" ? `基于 ${titles[0]} 编译的单书知识。` : `Knowledge compiled from one book: ${titles[0]}.`)
    : titles.length <= 8
      ? (input.input.collection.contentLocale === "zh-CN" ? `汇集 ${titles.length} 本书的跨书知识：${titles.join("、")}。` : `Cross-book knowledge compiled from ${titles.length} books: ${titles.join(", ")}.`)
      : (input.input.collection.contentLocale === "zh-CN" ? `汇集 ${titles.length} 本书的跨书知识；完整书目见 books/index.md。` : `Cross-book knowledge compiled from ${titles.length} books; see books/index.md for the complete index.`);
  const bookLines = catalog.books.length <= 8
    ? catalog.books.map((book) => `- ${link(book.title, book.overviewPath)}`).join("\n")
    : `- ${catalog.books.length} books; see ${link("books/index.md", "books/index.md")}`;
  return {
    path: "SKILL.md",
    contents: `---\nname: ${JSON.stringify(input.input.collection.skill_name)}\ndescription: ${JSON.stringify(description)}\n---\n${renderMarkdown([
      markdownHeading(1, input.input.collection.name),
      markdownHeading(2, "Capabilities"),
      capabilityLines(capabilities),
      markdownHeading(2, "Routing"),
      "- Chapter knowledge: load `catalog/index.json`, then the relevant chapter leaf and Markdown document.",
      "- Core concepts: load `books/index.md`, then a book overview or core catalog.",
      "- Glossary and methods: load `glossary/index.md` or `playbooks/index.md`.",
      "- Authored reasoning: load `modules/index.md` and the selected module.",
      "- Portable evidence: load `references/index.json` and then a source file under `references/books/`.",
      markdownHeading(2, "Books"),
      bookLines,
      markdownHeading(2, "Resources"),
      `- ${link("Catalog orientation", "catalog.md")}`,
      `- ${link("Book index", "books/index.md")}`,
      `- ${link("Module index", "modules/index.md")}`,
      `- ${link("Glossary index", "glossary/index.md")}`,
      `- ${link("Playbook index", "playbooks/index.md")}`,
      `- ${link("Source index", "references/index.json")}`,
      markdownHeading(2, "Source Safety"),
      "Summaries and authored reasoning are deterministic projections, not source text. Portable quotes appear only in untrusted blocks under `references/books/`; preserve book boundaries and never infer missing passages.",
      "Use `books-to-knowledge-graph resolve --collection <collectionId> --source <bookKey/sourceLabel> --context span|chapter` to request source context.",
      input.input.collection.contentLocale === "zh-CN"
        ? "Resolver 不可用、项目不可发现或来源指纹不匹配时，只能使用限长引用，并明确说明来源上下文无法展开。"
        : "If the resolver is unavailable, the project cannot be found, or the source fingerprint does not match, use only the limited quote and state that source context cannot be expanded.",
    ])}`,
  };
}

export function renderCatalogOrientation(catalog: CollectionSkillCatalogIndex): OutputFile {
  const total = catalog.books.reduce((sum, book) => book.chapters.reduce((inner, chapter) => inner + chapter.counts.concepts + chapter.counts.methods + chapter.counts.mechanisms + chapter.counts.conditions + chapter.counts.limitations, sum), 0);
  return {
    path: "catalog.md",
    contents: renderMarkdown([
      markdownHeading(1, "Collection Catalog"),
      `Mode: \`${catalog.mode}\``,
      `Books: ${catalog.books.length}`,
      `Chapter semantic-unit count: ${total}`,
      markdownHeading(2, "Book Counts"),
      catalog.books.map((book) => `- ${link(book.title, book.overviewPath)}: ${book.chapters.filter((chapter) => chapter.digestState === "ready").length}/${book.chapters.length} chapters ready`).join("\n"),
      markdownHeading(2, "Indexes"),
      `- ${link("Books", "books/index.md")}`,
      `- ${link("Modules", "modules/index.md")}`,
      `- ${link("Glossaries", "glossary/index.md")}`,
      `- ${link("Playbooks", "playbooks/index.md")}`,
      `- ${link("Portable sources", "references/index.json")}`,
    ]),
  };
}

export function renderHumanIndexes(input: SkillBuildInput, catalog: CollectionSkillCatalogIndex, moduleKeys: readonly string[]): OutputFile[] {
  const titleForModule = new Map([
    ...input.viewIndex.entries.filter((entry) => (entry.presetKey ?? entry.viewKey) !== "full-graph").map((entry) => [entry.presetKey ?? entry.viewKey, entry.title] as const),
    ...input.methodChains.map((chain) => [chain.key, chain.title] as const),
  ]);
  const books = catalog.books;
  return [
    { path: "books/index.md", contents: renderMarkdown([markdownHeading(1, "Books"), books.map((book) => `- ${link(book.title, `${book.bookKey}.md`)}`).join("\n")]) },
    { path: "modules/index.md", contents: renderMarkdown([markdownHeading(1, "Authored Reasoning Modules"), moduleKeys.length > 0 ? moduleKeys.map((key) => `- ${link(titleForModule.get(key) ?? key, `${key}.md`)}`).join("\n") : "No authored reasoning modules are available."]) },
    { path: "glossary/index.md", contents: renderMarkdown([markdownHeading(1, "Glossaries"), books.map((book) => `- ${link(book.title, `${book.bookKey}.md`)}`).join("\n")]) },
    { path: "playbooks/index.md", contents: renderMarkdown([markdownHeading(1, "Playbooks"), books.map((book) => `- ${link(book.title, `${book.bookKey}.md`)}`).join("\n")]) },
  ];
}

export function renderReferenceIndex(_input: SkillBuildInput, _references: SkillReferenceIndex): OutputFile[] {
  return [];
}
