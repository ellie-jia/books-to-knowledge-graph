import { describe, expect, it } from "vitest";
import { collectionSkillCatalogIndexSchema, collectionSkillChapterCatalogSchema } from "./collection-skill-catalog.js";

const ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const caps = {
  fullChapterKnowledge: true, authoredReasoningModules: true, portableSourceQuotes: true,
  localSourceResolution: false, groundedQuestionAnswering: false, evidenceInsufficiency: false,
  crossBookRelations: false, crossBookComparison: false,
};

function chapter(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1, collectionId: ID, bookKey: "alpha", chapterKey: "ch01", chapterTitle: "第一章", order: 1,
    entries: [{
      entryKey: "alpha/ch01/concept/idea", kind: "concept", semanticKey: "idea", title: "Idea", locatorText: "Definition",
      promotedNodeIds: [], sourceKeys: ["alpha/source"], documentPath: "books/alpha/chapters/ch01.md", fragment: "idea",
    }],
    ...overrides,
  };
}

describe("collection skill catalog schemas", () => {
  it("accepts a single-book index and forces cross-book capabilities off", () => {
    expect(collectionSkillCatalogIndexSchema.safeParse({
      schemaVersion: 1, collectionId: ID, routeKey: "alpha--123456", mode: "single_book", capabilities: caps,
      books: [{ bookKey: "alpha", title: "Alpha", overviewPath: "books/alpha.md", coreCatalogPath: "catalog/core/alpha.json", coreDocumentPath: "books/alpha/core.md", glossaryPath: "glossary/alpha.md", playbookPath: "playbooks/alpha.md", chapters: [] }],
    }).success).toBe(true);
  });

  it("rejects duplicate or unsorted chapter entries and wrong leaf paths", () => {
    expect(collectionSkillChapterCatalogSchema.safeParse(chapter({ entries: [chapter().entries[0], chapter().entries[0]] })).success).toBe(false);
    expect(collectionSkillChapterCatalogSchema.safeParse(chapter({ entries: [{ ...chapter().entries[0], documentPath: "books/other/chapters/ch01.md" }] })).success).toBe(false);
  });

  it("rejects a ready chapter without a leaf path in the index", () => {
    const index = {
      schemaVersion: 1, collectionId: ID, routeKey: "alpha--123456", mode: "single_book", capabilities: caps,
      books: [{ bookKey: "alpha", title: "Alpha", overviewPath: "books/alpha.md", coreCatalogPath: "catalog/core/alpha.json", coreDocumentPath: "books/alpha/core.md", glossaryPath: "glossary/alpha.md", playbookPath: "playbooks/alpha.md", chapters: [{ bookKey: "alpha", chapterKey: "ch01", chapterTitle: "第一章", order: 1, digestState: "ready", catalogPath: null, documentPath: null, counts: { concepts: 0, methods: 0, mechanisms: 0, conditions: 0, limitations: 0 } }] }],
    };
    expect(collectionSkillCatalogIndexSchema.safeParse(index).success).toBe(false);
  });
});
