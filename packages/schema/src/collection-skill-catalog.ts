import { z } from "zod";
import { chapterKeySchema, semanticKeySchema, titleSourceSchema } from "./primitives.js";
import { collectionIdSchema } from "./runtime.js";

export const skillCollectionModeSchema = z.enum(["single_book", "multi_book"]);
export type SkillCollectionMode = z.infer<typeof skillCollectionModeSchema>;

export const skillCapabilitiesSchema = z.object({
  fullChapterKnowledge: z.boolean(),
  authoredReasoningModules: z.boolean(),
  portableSourceQuotes: z.boolean(),
  localSourceResolution: z.boolean(),
  groundedQuestionAnswering: z.boolean(),
  evidenceInsufficiency: z.boolean(),
  crossBookRelations: z.boolean(),
  crossBookComparison: z.boolean(),
}).strict();
export type SkillCapabilities = z.infer<typeof skillCapabilitiesSchema>;

const nullablePath = z.string().min(1).nullable();
const countsSchema = z.object({
  concepts: z.number().int().nonnegative(),
  methods: z.number().int().nonnegative(),
  mechanisms: z.number().int().nonnegative(),
  conditions: z.number().int().nonnegative(),
  limitations: z.number().int().nonnegative(),
}).strict();

export const skillCatalogChapterRefSchema = z.object({
  bookKey: semanticKeySchema,
  chapterKey: chapterKeySchema,
  chapterTitle: z.string().min(1),
  order: z.number().int().positive(),
  digestState: z.enum(["ready", "unavailable"]),
  catalogPath: nullablePath,
  documentPath: nullablePath,
  counts: countsSchema,
}).strict().superRefine((chapter, ctx) => {
  const ready = chapter.digestState === "ready";
  if (ready && (chapter.catalogPath === null || chapter.documentPath === null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ready chapter 必须有 catalogPath 和 documentPath" });
  }
  if (!ready && (chapter.catalogPath !== null || chapter.documentPath !== null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "unavailable chapter 不得有 leaf path" });
  }
  if (chapter.catalogPath !== null && chapter.catalogPath !== `catalog/books/${chapter.bookKey}/${chapter.chapterKey}.json`) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapter catalogPath 不符合固定拓扑", path: ["catalogPath"] });
  }
  if (chapter.documentPath !== null && chapter.documentPath !== `books/${chapter.bookKey}/chapters/${chapter.chapterKey}.md`) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapter documentPath 不符合固定拓扑", path: ["documentPath"] });
  }
});
export type SkillCatalogChapterRef = z.infer<typeof skillCatalogChapterRefSchema>;

const bookIndexEntrySchema = z.object({
  bookKey: semanticKeySchema,
  title: z.string().min(1),
  overviewPath: z.literal("books/").or(z.string().min(1)),
  coreCatalogPath: z.string().min(1),
  coreDocumentPath: z.string().min(1),
  glossaryPath: z.string().min(1),
  playbookPath: z.string().min(1),
  chapters: z.array(skillCatalogChapterRefSchema),
}).strict().superRefine((book, ctx) => {
  const expected = {
    overviewPath: `books/${book.bookKey}.md`,
    coreCatalogPath: `catalog/core/${book.bookKey}.json`,
    coreDocumentPath: `books/${book.bookKey}/core.md`,
    glossaryPath: `glossary/${book.bookKey}.md`,
    playbookPath: `playbooks/${book.bookKey}.md`,
  } as const;
  for (const [field, value] of Object.entries(expected)) {
    if (book[field as keyof typeof expected] !== value) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${field} 不符合固定拓扑`, path: [field] });
    }
  }
  for (const [index, chapter] of book.chapters.entries()) {
    if (chapter.bookKey !== book.bookKey) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapter bookKey 必须与 book 一致", path: ["chapters", index, "bookKey"] });
    }
    if (index > 0 && book.chapters[index - 1]!.order >= chapter.order) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapters 必须按 order 严格排序", path: ["chapters"] });
    }
  }
});

export const collectionSkillCatalogIndexSchema = z.object({
  schemaVersion: z.literal(1),
  collectionId: collectionIdSchema,
  routeKey: z.string().min(1),
  mode: skillCollectionModeSchema,
  capabilities: skillCapabilitiesSchema,
  books: z.array(bookIndexEntrySchema).min(1),
}).strict().superRefine((catalog, ctx) => {
  if (catalog.mode !== (catalog.books.length === 1 ? "single_book" : "multi_book")) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "mode 必须由 books.length 派生", path: ["mode"] });
  }
  if (catalog.mode === "single_book" && (catalog.capabilities.crossBookRelations || catalog.capabilities.crossBookComparison)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "single_book 不得声明跨书能力", path: ["capabilities"] });
  }
  for (const [index, book] of catalog.books.entries()) {
    if (index > 0 && catalog.books[index - 1]!.bookKey >= book.bookKey) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "books 必须按 bookKey code-point 排序且唯一", path: ["books"] });
    }
  }
});
export type CollectionSkillCatalogIndex = z.infer<typeof collectionSkillCatalogIndexSchema>;

export const skillCoreNodeEntrySchema = z.object({
  nodeId: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().min(1),
  provenance: z.enum(["author_explicit", "author_implied", "ai_synthesis"]),
  titleSource: titleSourceSchema,
  sourceKeys: z.array(z.string().min(1)),
  relatedChapterEntryKeys: z.array(z.string().min(1)),
  documentPath: z.string().min(1),
  fragment: z.string().min(1),
}).strict();
export type SkillCoreNodeEntry = z.infer<typeof skillCoreNodeEntrySchema>;

export const collectionSkillCoreCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  collectionId: collectionIdSchema,
  bookKey: semanticKeySchema,
  nodes: z.array(skillCoreNodeEntrySchema),
}).strict();
export type CollectionSkillCoreCatalog = z.infer<typeof collectionSkillCoreCatalogSchema>;

export const skillCatalogEntryKindSchema = z.enum([
  "chapter_summary", "concept", "method", "method_limitation", "mechanism", "condition", "limitation",
]);
export type SkillCatalogEntryKind = z.infer<typeof skillCatalogEntryKindSchema>;

export const skillCatalogEntrySchema = z.object({
  entryKey: z.string().min(1),
  kind: skillCatalogEntryKindSchema,
  semanticKey: z.string().min(1),
  title: z.string().min(1),
  locatorText: z.string().min(1),
  promotedNodeIds: z.array(z.string().min(1)),
  sourceKeys: z.array(z.string().min(1)),
  documentPath: z.string().min(1),
  fragment: z.string().min(1),
}).strict().superRefine((entry, ctx) => {
  const parts = entry.entryKey.split("/");
  if (parts.length !== 4 || parts[2] !== entry.kind || parts[3] !== entry.semanticKey) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entryKey 必须由 book/chapter/kind/semanticKey 组成", path: ["entryKey"] });
  }
  if (!entry.documentPath.startsWith("books/") || !entry.documentPath.endsWith(".md")) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry documentPath 必须指向 chapter Markdown", path: ["documentPath"] });
  }
});
export type SkillCatalogEntry = z.infer<typeof skillCatalogEntrySchema>;

function compareCodePoints(left: string, right: string): number {
  let li = 0; let ri = 0;
  while (li < left.length && ri < right.length) {
    const lp = left.codePointAt(li)!; const rp = right.codePointAt(ri)!;
    if (lp !== rp) return lp < rp ? -1 : 1;
    li += lp > 0xffff ? 2 : 1; ri += rp > 0xffff ? 2 : 1;
  }
  return li === left.length ? (ri === right.length ? 0 : -1) : 1;
}

export const collectionSkillChapterCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  collectionId: collectionIdSchema,
  bookKey: semanticKeySchema,
  chapterKey: chapterKeySchema,
  chapterTitle: z.string().min(1),
  order: z.number().int().positive(),
  entries: z.array(skillCatalogEntrySchema),
}).strict().superRefine((catalog, ctx) => {
  const entryKeys = new Set<string>();
  let previous: string | null = null;
  for (const [index, entry] of catalog.entries.entries()) {
    if (entryKeys.has(entry.entryKey)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entries 不得有重复 entryKey", path: ["entries", index, "entryKey"] });
    entryKeys.add(entry.entryKey);
    const sortKey = `${entry.kind}\u0000${entry.semanticKey}`;
    if (previous !== null && compareCodePoints(previous, sortKey) >= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entries 必须按 (kind, semanticKey) code-point 排序", path: ["entries"] });
    }
    previous = sortKey;
    const expectedPath = `books/${catalog.bookKey}/chapters/${catalog.chapterKey}.md`;
    if (entry.documentPath !== expectedPath) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry documentPath 与 chapter 不一致", path: ["entries", index, "documentPath"] });
    if (!entry.entryKey.startsWith(`${catalog.bookKey}/${catalog.chapterKey}/`)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entryKey 与 chapter 不一致", path: ["entries", index, "entryKey"] });
  }
});
export type CollectionSkillChapterCatalog = z.infer<typeof collectionSkillChapterCatalogSchema>;
