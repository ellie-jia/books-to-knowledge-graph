import {
  bookMapSchema,
  collectionCurationSchema,
  collectionSynthesisSchema,
  connectionsSchema,
  type BookKnowledge,
  type BookManifest,
  type CollectionLearningSynthesis,
} from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { buildDistData } from "../emit-dist-data.js";
import {
  TEST_PARSER_DESCRIPTOR,
  TEST_PARSER_FINGERPRINT,
  buildAnchors,
  type BuiltAnchor,
} from "../curation/formal-workspace.test-support.js";
import { adaptSynthesisToCompileInput, routesFor, type PinnedSynthesisBook } from "./synthesis-adapter.js";

function manifestFor(bookSlug: string): BookManifest {
  return {
    bookKey: bookSlug,
    title: bookSlug,
    author: "Test Author",
    language: "zh-CN",
    sourceFile: `data/books/${bookSlug}.epub`,
    sourceSha256: `sha256:${"7".repeat(64)}`,
    sourceFormat: "epub",
    parserProfile: "epub-v1",
    parserFingerprint: TEST_PARSER_FINGERPRINT,
    parserDescriptor: TEST_PARSER_DESCRIPTOR,
    bookPackageSchemaVersion: 4,
    sourceGranularity: "paragraph",
    traceabilityStatus: "ready",
    contentType: "text",
  };
}

function loadedBookFor(bookSlug: string, anchors: readonly BuiltAnchor[]): PinnedSynthesisBook["loadedBook"] {
  return {
    manifest: manifestFor(bookSlug),
    chapters: {
      bookKey: bookSlug,
      chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: anchors.map((a) => a.anchorId) }],
    },
    anchors: {
      bookKey: bookSlug,
      anchors: anchors.map((a) => ({
        anchorId: a.anchorId,
        documentRef: a.documentRef,
        sourcePosition: { kind: "epub" as const, href: a.documentRef, fragment: null },
        textHash: a.textHash,
        occurrenceIndexAmongSameHash: a.occurrenceIndexAmongSameHash,
        previousHash: a.previousHash,
        nextHash: a.nextHash,
        chapterKey: a.chapterKey,
        paragraphOrder: a.paragraphOrder,
      })),
    },
    paragraphs: anchors.map((a) => ({
      anchorId: a.anchorId,
      chapterKey: a.chapterKey,
      order: a.paragraphOrder,
      text: a.text,
    })),
  };
}

const BOOK_A_ANCHORS = buildAnchors([
  {
    documentRef: "text/ch01.xhtml",
    chapterKey: "ch01",
    text: "第一段正文，用较长的篇幅介绍权限核验的具体方法：在正式进入谈判之前，先确认对方是否真的拥有可以拍板的权限，避免在没有决策权的人身上投入过多时间与让步。",
  },
  {
    documentRef: "text/ch01.xhtml",
    chapterKey: "ch01",
    text: "第二段正文，讨论受阻时如何合理升级：当当前对话者明确表示无法继续推进时，应当按照事先约定的路径，礼貌而坚定地请求接触真正有权限的决策者，而不是被动等待。",
  },
]);
const BOOK_B_ANCHORS = buildAnchors([
  {
    documentRef: "text/ch01.xhtml",
    chapterKey: "ch01",
    text: "第一段正文，用较长的篇幅介绍决策链的绘制方法：先列出组织内部所有可能参与决策的角色，再逐一标注他们各自的影响力与利益诉求，最终画出一条清晰可执行的决策路径。",
  },
]);

function bookKnowledgeFor(itemKeys: readonly string[], anchors: readonly BuiltAnchor[]): BookKnowledge {
  const nodes = itemKeys.map((itemKey, index) => ({
    itemKey,
    type: "method" as const,
    title: itemKey,
    titleSource: "curated_label" as const,
    summary: `${itemKey} 的摘要说明。`,
    chapterKey: "ch01",
    evidenceRefs: [{ chapterKey: "ch01", anchorIds: [anchors[index % anchors.length]!.anchorId] }],
  }));
  return {
    schemaVersion: 1,
    packageId: `pkg_${"1".repeat(64)}`,
    chapterDigests: [{ chapterKey: "ch01", summary: "章节摘要。", itemKeys: [...itemKeys] }],
    nodes,
    relations:
      itemKeys.length > 1
        ? [{ type: "supports", fromItemKey: itemKeys[0]!, toItemKey: itemKeys[1]!, explanation: "书内支持关系。" }]
        : [],
    coverage: { chapterCount: 1, coveredChapterCount: 1, nodeCount: nodes.length },
    generator: { contractFingerprint: "x", provider: "anthropic", model: "claude-test", generatedAt: "2026-08-28T00:00:00Z" },
  };
}

const KNOWLEDGE_A = `bk_${"a".repeat(64)}`;
const KNOWLEDGE_B = `bk_${"b".repeat(64)}`;

const BOOK_A: PinnedSynthesisBook = {
  bookSlug: "negotiation-strategy",
  title: "谈判策略",
  author: "Test Author",
  language: "zh-CN",
  knowledgeId: KNOWLEDGE_A,
  knowledge: bookKnowledgeFor(["verify-authority-first", "escalate-when-blocked"], BOOK_A_ANCHORS),
  loadedBook: loadedBookFor("negotiation-strategy", BOOK_A_ANCHORS),
};
const BOOK_B: PinnedSynthesisBook = {
  bookSlug: "harvard-course",
  title: "哈佛谈判术",
  author: "Test Author",
  language: "zh-CN",
  knowledgeId: KNOWLEDGE_B,
  knowledge: bookKnowledgeFor(["map-the-decision-chain"], BOOK_B_ANCHORS),
  loadedBook: loadedBookFor("harvard-course", BOOK_B_ANCHORS),
};

const REF_A1 = { knowledgeId: KNOWLEDGE_A, itemKey: "verify-authority-first" };
const REF_A2 = { knowledgeId: KNOWLEDGE_A, itemKey: "escalate-when-blocked" };
const REF_B1 = { knowledgeId: KNOWLEDGE_B, itemKey: "map-the-decision-chain" };

function synthesis(): CollectionLearningSynthesis {
  return {
    schemaVersion: 1,
    overview: "两本书共同讨论如何在谈判中识别并接触真正有权力做决定的人。",
    themes: [
      {
        key: "authority-verification",
        title: "权限核验",
        summary: "在投入谈判之前先确认对方权限。",
        memberRefs: [REF_A1, REF_B1],
      },
      {
        key: "escalation-paths",
        title: "升级路径",
        summary: "当前对话者无法拍板时如何升级。",
        memberRefs: [REF_A2],
      },
    ],
    bookRoles: [
      { knowledgeId: KNOWLEDGE_A, role: "方法论", strengths: "步骤清晰", boundaries: "案例有限", uniqueMaterial: "权限清单" },
      { knowledgeId: KNOWLEDGE_B, role: "决策链地图", strengths: "可视化", boundaries: "缺少话术", uniqueMaterial: "地图模板" },
    ],
    crossBookRelations: [
      {
        key: "authority-decision-complement",
        type: "complementary_combination",
        explanation: "一本给出识别权限的方法，另一本给出组织决策链的地图。",
        memberRefs: [REF_A1, REF_B1],
      },
    ],
    views: [],
    coverage: {
      baselineRefs: [REF_A2, REF_A1, REF_B1],
      placedRefs: [REF_A2, REF_A1, REF_B1],
      fallbackAssignedRefs: [],
      unreachableRefs: [],
    },
    review: { fallbackNotes: [] },
  };
}

function adapt() {
  return adaptSynthesisToCompileInput({
    routeKey: "negotiation-strategy--f00001",
    collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    collectionName: "谈判合集",
    description: "谈判合集",
    skillName: "negotiation-strategy",
    skillOutputPath: ".agents/skills/negotiation-strategy/",
    sourceInputs: ["data/books"],
    books: [BOOK_A, BOOK_B],
    synthesis: synthesis(),
    curationFingerprint: `sha256:${"9".repeat(64)}`,
  });
}

describe("adaptSynthesisToCompileInput", () => {
  it("produces a Collection that validates against the existing runtime contract", () => {
    const input = adapt();
    const collection = collectionCurationSchema.parse(input.collection);
    expect(collection.bookKeys).toEqual(["harvard-course", "negotiation-strategy"]);
  });

  it("produces a Book Map per book that validates and covers every node in exactly one theme", () => {
    const input = adapt();
    for (const book of input.books) {
      const bookMap = bookMapSchema.parse(book.bookMap);
      const itemKeys = bookMap.items.map((item) => item.key).sort();
      const themeItemKeys = bookMap.themes.flatMap((theme) => theme.itemRefs).sort();
      expect(themeItemKeys).toEqual(itemKeys);
    }
  });

  it("decomposes cross-book relations into pairwise Connections that validate", () => {
    const input = adapt();
    const connections = connectionsSchema.parse(input.connections);
    expect(connections.connections).toHaveLength(1);
    expect(connections.connections[0]!.from.startsWith("negotiation-strategy/")).toBe(true);
    expect(connections.connections[0]!.to.startsWith("harvard-course/")).toBe(true);
  });

  it("promotes a multi-member theme to a Collection synthesis item but not a single-member one", () => {
    const input = adapt();
    const collectionSynthesis = collectionSynthesisSchema.parse(input.synthesis);
    expect(collectionSynthesis.items.map((item) => item.key)).toEqual(["authority-verification"]);
  });

  it("derives the concrete canonical routes for this build", () => {
    const input = adapt();
    expect(routesFor(input)).toEqual([
      "/collections/negotiation-strategy--f00001",
      "/collections/negotiation-strategy--f00001/graph",
      "/collections/negotiation-strategy--f00001/explore",
      "/collections/negotiation-strategy--f00001/skill",
      "/collections/negotiation-strategy--f00001/sources",
      "/collections/negotiation-strategy--f00001/books/negotiation-strategy",
      "/collections/negotiation-strategy--f00001/books/harvard-course",
    ]);
  });

  it("produces a CompileInput the existing dist-data emitter accepts end to end", () => {
    const input = adapt();
    // A hand-written test book's total body text is tiny compared to a real book, so the default
    // 2%-of-body portable-quote ratio (excerpt-policy.ts) would reject even short quote hints here.
    // That ratio is copyright policy already covered by excerpt-budget.test.ts; this test's job is
    // only to prove buildDistData accepts the adapter's shape end to end, so it relaxes the ratio
    // rather than authoring thousands of characters of fake prose to satisfy it.
    const data = buildDistData(input, {
      localSourceFingerprints: { "negotiation-strategy": "lsrc_aaaaaaaaaaaa", "harvard-course": "lsrc_bbbbbbbbbbbb" },
      portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
    });
    expect(data.nodes.length).toBeGreaterThanOrEqual(3);
    expect(data.books.map((book) => book.key).sort()).toEqual(["harvard-course", "negotiation-strategy"]);
  });
});
