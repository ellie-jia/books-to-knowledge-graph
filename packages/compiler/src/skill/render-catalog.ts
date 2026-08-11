import {
  collectionSkillCatalogIndexSchema,
  collectionSkillCoreCatalogSchema,
  createMarkdownHeadingIdFactory,
  type CollectionSkillCatalogIndex,
  type CollectionSkillChapterCatalog,
  type CollectionSkillCoreCatalog,
  type KnowledgeNode,
  type SkillCapabilities,
} from "@bkg/schema";
import type { OutputFile } from "../write-outputs.js";
import { canonicalJsonFile } from "../canonical-json.js";
import type { SkillBuildInput } from "./build-skill.js";
import { escapeMarkdownText, markdownHeading, renderMarkdown } from "./markdown.js";
import { chapterDigestCounts, renderChapterEntry } from "./render-entry.js";

export type CatalogProjection = {
  readonly files: readonly OutputFile[];
  readonly index: CollectionSkillCatalogIndex;
  readonly chapterCatalogs: ReadonlyMap<string, CollectionSkillChapterCatalog>;
  readonly coreCatalogs: ReadonlyMap<string, CollectionSkillCoreCatalog>;
};

function codePointCompare(left: string, right: string): number {
  let li = 0; let ri = 0;
  while (li < left.length && ri < right.length) {
    const lp = left.codePointAt(li)!; const rp = right.codePointAt(ri)!;
    if (lp !== rp) return lp < rp ? -1 : 1;
    li += lp > 0xffff ? 2 : 1; ri += rp > 0xffff ? 2 : 1;
  }
  return li === left.length ? (ri === right.length ? 0 : -1) : 1;
}

const sorted = <T>(values: readonly T[], key: (value: T) => string): T[] =>
  [...values].sort((left, right) => codePointCompare(key(left), key(right)));

export function deriveSkillCapabilities(input: SkillBuildInput, _moduleCount: number): SkillCapabilities {
  const mode = input.input.collection.bookKeys.length === 1 ? "single_book" : "multi_book";
  const readyChapterCount = input.books.reduce((total, book) => total + book.outline.filter((chapter) => chapter.digestState === "ready").length, 0);
  const totalChapterCount = input.books.reduce((total, book) => total + book.outline.length, 0);
  return {
    fullChapterKnowledge: totalChapterCount > 0 && readyChapterCount === totalChapterCount,
    authoredReasoningModules: _moduleCount > 0,
    portableSourceQuotes: true,
    localSourceResolution: false,
    groundedQuestionAnswering: false,
    evidenceInsufficiency: false,
    crossBookRelations: mode === "multi_book" && input.data.edges.some((edge) => edge.crossBook),
    crossBookComparison: mode === "multi_book",
  };
}

function renderCoreDocument(
  collectionId: string,
  bookKey: string,
  bookTitle: string,
  nodes: readonly KnowledgeNode[],
  entryKeysByNodeId: ReadonlyMap<string, readonly string[]>,
): { readonly document: OutputFile; readonly catalog: CollectionSkillCoreCatalog } {
  const nextId = createMarkdownHeadingIdFactory();
  nextId(`${bookTitle} Core Knowledge`);
  const entries = sorted(nodes, (node) => node.id).map((node) => {
    const fragment = nextId(node.title);
    return {
      nodeId: node.id,
      title: node.title,
      summary: node.summary,
      provenance: node.provenance,
      titleSource: node.titleSource,
      sourceKeys: [...node.sourceKeys].sort(codePointCompare),
      relatedChapterEntryKeys: [...(entryKeysByNodeId.get(node.id) ?? [])].sort(codePointCompare),
      documentPath: `books/${bookKey}/core.md`,
      fragment,
    };
  });
  const blocks = [markdownHeading(1, `${bookTitle} Core Knowledge`), ...entries.flatMap((entry) => [
    `${markdownHeading(2, entry.title)}\n\n${escapeMarkdownText(entry.summary)}`,
    `- Provenance: ${entry.provenance}\n- Title source: ${entry.titleSource}\n- Sources: ${entry.sourceKeys.map((key) => `\`${key}\``).join(", ") || "none"}`,
    entry.relatedChapterEntryKeys.length > 0
      ? `- Chapter entries: ${entry.relatedChapterEntryKeys.map((key) => `\`${key}\``).join(", ")}`
      : "- Chapter entries: none",
  ])];
  const catalog = collectionSkillCoreCatalogSchema.parse({ schemaVersion: 1, collectionId, bookKey, nodes: entries });
  return { document: { path: `books/${bookKey}/core.md`, contents: renderMarkdown(blocks) }, catalog };
}

export function renderSkillCatalog(input: SkillBuildInput, capabilities: SkillCapabilities, _moduleCount: number): CatalogProjection {
  const bookKeys = sorted(input.input.collection.bookKeys, (value) => value);
  const chapterCatalogs = new Map<string, CollectionSkillChapterCatalog>();
  const coreCatalogs = new Map<string, CollectionSkillCoreCatalog>();
  const files: OutputFile[] = [];
  const bookEntries = bookKeys.map((bookKey) => {
    const book = input.books.find((candidate) => candidate.key === bookKey);
    if (!book) throw new Error(`missing BookRuntime for Skill catalog: ${bookKey}`);
    const digestByChapter = new Map((input.chapterDigests ?? []).filter((entry) => entry.bookKey === bookKey).map((entry) => [entry.digest.chapterKey, entry.digest]));
    const chapterRefs = book.outline.slice().sort((left, right) => left.order - right.order).map((outline) => {
      const digest = digestByChapter.get(outline.chapterKey);
      if ((outline.digestState === "ready") !== (digest !== undefined)) {
        throw new Error(`BookRuntime outline 与 Skill catalog Digest 不一致：${bookKey}/${outline.chapterKey}`);
      }
      if (!digest) {
        return {
          bookKey, chapterKey: outline.chapterKey, chapterTitle: outline.title, order: outline.order,
          digestState: "unavailable" as const, catalogPath: null, documentPath: null,
          counts: { concepts: 0, methods: 0, mechanisms: 0, conditions: 0, limitations: 0 },
        };
      }
      const projection = renderChapterEntry({ collectionId: input.input.collection.id, bookKey, chapterKey: outline.chapterKey, chapterTitle: outline.title, order: outline.order, digest });
      const key = `${bookKey}/${outline.chapterKey}`;
      chapterCatalogs.set(key, projection.catalog);
      files.push(projection.document, { path: `catalog/books/${bookKey}/${outline.chapterKey}.json`, contents: canonicalJsonFile(projection.catalog) });
      return {
        bookKey, chapterKey: outline.chapterKey, chapterTitle: outline.title, order: outline.order,
        digestState: "ready" as const, catalogPath: `catalog/books/${bookKey}/${outline.chapterKey}.json`,
        documentPath: `books/${bookKey}/chapters/${outline.chapterKey}.md`, counts: chapterDigestCounts(digest),
      };
    });

    const entryKeysByNodeId = new Map<string, string[]>();
    for (const chapter of book.outline) {
      const catalog = chapterCatalogs.get(`${bookKey}/${chapter.chapterKey}`);
      for (const entry of catalog?.entries ?? []) {
        for (const nodeId of entry.promotedNodeIds) {
          const keys = entryKeysByNodeId.get(nodeId) ?? [];
          keys.push(entry.entryKey);
          entryKeysByNodeId.set(nodeId, keys);
        }
      }
    }
    const nodes = input.data.nodes.filter((node) => node.bookKey === bookKey);
    const core = renderCoreDocument(input.input.collection.id, bookKey, book.title, nodes, entryKeysByNodeId);
    coreCatalogs.set(bookKey, core.catalog);
    files.push(core.document, { path: `catalog/core/${bookKey}.json`, contents: canonicalJsonFile(core.catalog) });
    return {
      bookKey, title: book.title, overviewPath: `books/${bookKey}.md`,
      coreCatalogPath: `catalog/core/${bookKey}.json`, coreDocumentPath: `books/${bookKey}/core.md`,
      glossaryPath: `glossary/${bookKey}.md`, playbookPath: `playbooks/${bookKey}.md`, chapters: chapterRefs,
    };
  });
  const mode = bookEntries.length === 1 ? "single_book" : "multi_book";
  const index = collectionSkillCatalogIndexSchema.parse({ schemaVersion: 1, collectionId: input.input.collection.id, routeKey: input.input.routeKey, mode, capabilities, books: bookEntries });
  files.push({ path: "catalog/index.json", contents: canonicalJsonFile(index) });
  return { files, index, chapterCatalogs, coreCatalogs };
}

export { codePointCompare };
