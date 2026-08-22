import { describe, expect, it } from "vitest";
import { collectionSchema, bookSchema, distIndexSchema } from "./runtime.js";
import { localSourceBookIndexSchema, localSourceChapterSchema } from "./local-source.js";

const collection = {
  id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  name: "Fixture Collection",
  description: "两本虚构样书的互补方法比较，仅用于测试。",
  slug: "fixture-collection",
  routeKey: "fixture-collection--f00001",
  contentLocale: "zh-CN",
  skillName: "fixture-collection",
  skillBrowsePath: "dist/skills/fixture-collection--f00001",
  bookKeys: ["fixture-alpha", "fixture-beta"],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

describe("collectionSchema", () => {
  it("accepts a healthy collection", () => {
    expect(collectionSchema.parse(collection)).toBeTruthy();
  });

  it("accepts a degraded source maintenance status", () => {
    const degraded = {
      ...collection,
      sourceMaintenanceStatus: {
        state: "degraded",
        isolatedNodeCount: 3,
        messageKey: "collection.sourceChanged",
      },
    };
    expect(collectionSchema.parse(degraded)).toBeTruthy();
  });

  it("rejects confidence-shaped fields in the maintenance status", () => {
    const bad = {
      ...collection,
      sourceMaintenanceStatus: { state: "degraded", isolatedNodeCount: 3, messageKey: "k", confidence: 0.8 },
    };
    expect(collectionSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a routeKey without a short id", () => {
    expect(collectionSchema.safeParse({ ...collection, routeKey: "fixture-collection" }).success).toBe(false);
  });

  it("rejects machine-local build paths in the portable collection object", () => {
    expect(
      collectionSchema.safeParse({
        ...collection,
        sourceInputs: ["data/books"],
        sourceManifestPath: "compiled/collections/x/source-manifest.json",
      }).success,
    ).toBe(false);
  });

  it("accepts UUIDv7 but rejects UUIDv4", () => {
    expect(collectionSchema.safeParse({ ...collection, id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a" }).success).toBe(true);
    // v4：版本位为 4
    expect(collectionSchema.safeParse({ ...collection, id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" }).success).toBe(false);
    // variant 位非 [89ab]
    expect(collectionSchema.safeParse({ ...collection, id: "019c1e7a-4db2-7a68-1c37-12825b7b3c9a" }).success).toBe(false);
  });

  it("requires a non-empty description so the list page never falls back to blank cards", () => {
    const { description: _omitted, ...withoutDescription } = collection;
    expect(collectionSchema.safeParse(withoutDescription).success).toBe(false);
    expect(collectionSchema.safeParse({ ...collection, description: "" }).success).toBe(false);
  });
});

describe("bookSchema", () => {
  it("requires a local source fingerprint for pairing", () => {
    const book = {
      key: "fixture-alpha",
      displayIndex: 1,
      title: "Fixture Alpha",
      author: "Fixture Author A",
      language: "zh-CN",
      focusSummary: "示例书 A 的关注点。",
      colorToken: "book-1",
      localSourceFingerprint: "lsrc_7f21a9",
    };
    expect(bookSchema.parse(book)).toBeTruthy();
    const { localSourceFingerprint: _omitted, ...withoutFingerprint } = book;
    expect(bookSchema.safeParse(withoutFingerprint).success).toBe(false);
    expect(bookSchema.safeParse({ ...book, sourceFile: "data/books/a.epub" }).success).toBe(false);
  });

  it("supports stable generated color tokens beyond six books", () => {
    const seventh = {
      key: "fixture-alpha",
      displayIndex: 1,
      title: "Fixture Alpha",
      author: "A",
      language: "zh-CN",
      focusSummary: "y",
      colorToken: "book-7",
      localSourceFingerprint: "lsrc_7f21a9",
    };
    expect(bookSchema.safeParse(seventh).success).toBe(true);
    expect(bookSchema.safeParse({ ...seventh, colorToken: "book-0" }).success).toBe(false);
  });
});

describe("distIndexSchema", () => {
  const entry = {
    collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    routeKey: "fixture-collection--f00001",
    name: "Fixture Collection",
    description: "两本虚构样书的互补方法比较，仅用于测试。",
    books: [
      { bookKey: "fixture-alpha", title: "Fixture Alpha", displayIndex: 1, colorToken: "book-1" },
      { bookKey: "fixture-beta", title: "Fixture Beta", displayIndex: 2, colorToken: "book-2" },
    ],
    bookCount: 2,
    presentationCount: 1,
    crossBookEdgeCount: 1,
    hasSkill: true,
  };

  it("accepts a collection listing entry", () => {
    const index = { schemaVersion: 1, collections: [entry] };
    expect(distIndexSchema.parse(index)).toBeTruthy();
  });

  it("requires a collectionId so resolve --collection <uuid> can find the route", () => {
    /** resolve 的公开合同收 UUID（规格 §14），产物路径用 routeKey；映射必须在 index.json 里。 */
    const { collectionId: _omitted, ...withoutCollectionId } = entry;
    const index = { schemaVersion: 1, collections: [withoutCollectionId] };
    expect(distIndexSchema.safeParse(index).success).toBe(false);
  });

  it("rejects a collectionId that is not a UUIDv7", () => {
    const index = {
      schemaVersion: 1,
      collections: [{ ...entry, collectionId: "not-a-uuid" }],
    };
    expect(distIndexSchema.safeParse(index).success).toBe(false);
  });

  it("requires a non-empty description so the list page has card copy without a fan-out request", () => {
    const { description: _omitted, ...withoutDescription } = entry;
    const index = { schemaVersion: 1, collections: [withoutDescription] };
    expect(distIndexSchema.safeParse(index).success).toBe(false);
    expect(
      distIndexSchema.safeParse({
        schemaVersion: 1,
        collections: [{ ...entry, description: "" }],
      }).success,
    ).toBe(false);
  });

  it("requires at least one book summary", () => {
    const index = { schemaVersion: 1, collections: [{ ...entry, books: [] }] };
    expect(distIndexSchema.safeParse(index).success).toBe(false);
  });

  it("rejects a book summary missing a title", () => {
    const index = {
      schemaVersion: 1,
      collections: [{ ...entry, books: [{ bookKey: "fixture-alpha" }] }],
    };
    expect(distIndexSchema.safeParse(index).success).toBe(false);
  });

  it("rejects bookCount that disagrees with the number of published book summaries", () => {
    const index = { schemaVersion: 1, collections: [{ ...entry, bookCount: 3 }] };
    const result = distIndexSchema.safeParse(index);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes("bookCount"))).toBe(true);
    }
  });

  it("does not accept a generatedAt timestamp on the deterministic portable index", () => {
    const index = { schemaVersion: 1, generatedAt: new Date().toISOString(), collections: [entry] };
    expect(distIndexSchema.safeParse(index).success).toBe(false);
  });
});

describe("local sources", () => {
  it("accepts a book index that pairs by fingerprint", () => {
    const index = {
      bookKey: "fixture-alpha",
      localSourceFingerprint: "lsrc_7f21a9",
      chapters: [
        {
          chapterKey: "ch01",
          title: "Fixture Alpha 第一章",
          path: "chapters/ch01.json",
          sha256: `sha256:${"c".repeat(64)}`,
        },
      ],
    };
    expect(localSourceBookIndexSchema.parse(index)).toBeTruthy();
  });

  it("rejects a compile-time availability boolean", () => {
    const bad = {
      bookKey: "fixture-alpha",
      localSourceFingerprint: "lsrc_7f21a9",
      chapters: [],
      available: true,
    };
    expect(localSourceBookIndexSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts a chapter shard with ordered paragraphs", () => {
    const chapter = {
      bookKey: "fixture-alpha",
      chapterKey: "ch01",
      title: "Fixture Alpha 第一章",
      paragraphs: [
        {
          anchorId: "pa_alpha01",
          order: 1,
          text: "完整段落正文。",
          sourcePosition: { kind: "epub", href: "text/ch01.xhtml", fragment: null },
        },
      ],
    };
    expect(localSourceChapterSchema.parse(chapter)).toBeTruthy();
  });
});
