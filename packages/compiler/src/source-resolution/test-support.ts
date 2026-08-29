import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { hashCanonical } from "../fingerprint.js";

export const TEST_COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
export const TEST_ROUTE_KEY = "resolver-test--a13f2c";
export const TEST_BOOK_KEY = "book-a";
export const TEST_CHAPTER_KEY = "ch01";
export const TEST_SOURCE_KEY = "book-a/source-a";
export const TEST_FINGERPRINT = "lsrc_abc123def456";

export type SourceResolutionTestWorkspace = {
  readonly root: string;
  readonly shardPath: string;
  readonly bookIndexPath: string;
  readonly cleanup: () => Promise<void>;
};

export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value)}\n`, "utf8");
}

export async function createSourceResolutionTestWorkspace(): Promise<SourceResolutionTestWorkspace> {
  const root = await mkdtemp(join(tmpdir(), "bkg-source-resolution-"));
  const shardPath = join(root, `local-sources/collections/${TEST_ROUTE_KEY}/books/${TEST_BOOK_KEY}/chapters/${TEST_CHAPTER_KEY}.json`);
  const bookIndexPath = join(root, `local-sources/collections/${TEST_ROUTE_KEY}/books/${TEST_BOOK_KEY}/index.json`);
  const shard = {
    bookKey: TEST_BOOK_KEY,
    chapterKey: TEST_CHAPTER_KEY,
    title: "Chapter One",
    // Deliberately store the records out of order: the resolver contract promises source order,
    // not whatever incidental array order a local projection happens to use.
    paragraphs: [
      { anchorId: "pa_b", order: 2, text: "second paragraph", sourcePosition: { kind: "text", lineStart: 3, lineEnd: 4 } },
      { anchorId: "pa_a", order: 1, text: "first paragraph", sourcePosition: { kind: "text", lineStart: 1, lineEnd: 2 } },
    ],
  };

  await writeJson(join(root, "dist/data/index.json"), {
    schemaVersion: 1,
    collections: [{
      collectionId: TEST_COLLECTION_ID,
      routeKey: TEST_ROUTE_KEY,
      name: "Resolver Test",
      description: "Resolver test collection",
      books: [{ bookKey: TEST_BOOK_KEY, displayIndex: 1, title: "Book A", colorToken: "book-1" }],
      bookCount: 1,
      presentationCount: 0,
      crossBookEdgeCount: 0,
      hasSkill: true,
    }],
  });
  await writeJson(join(root, `dist/data/collections/${TEST_ROUTE_KEY}/collection.json`), {
    id: TEST_COLLECTION_ID,
    name: "Resolver Test",
    description: "Resolver test collection",
    slug: "resolver-test",
    routeKey: TEST_ROUTE_KEY,
    contentLocale: "en-US",
    skillName: "resolver-test",
    skillBrowsePath: `dist/skills/${TEST_ROUTE_KEY}`,
    bookKeys: [TEST_BOOK_KEY],
    defaultCanvasPresetKey: "full-graph",
    sourceMaintenanceStatus: null,
    schemaVersion: 1,
  });
  await writeJson(join(root, `dist/data/collections/${TEST_ROUTE_KEY}/sources.json`), [{
    key: TEST_SOURCE_KEY,
    bookKey: TEST_BOOK_KEY,
    chapterKey: TEST_CHAPTER_KEY,
    anchorIds: ["pa_a", "pa_b"],
    quote: "first paragraph",
    display: { chapterLabel: "Chapter One", paragraphStart: 1, paragraphEnd: 2, physicalLocation: { kind: "line", lineStart: 1, lineEnd: 4 } },
    referencedByNodeIds: ["n_a"],
  }]);
  await writeJson(join(root, `dist/data/collections/${TEST_ROUTE_KEY}/books/${TEST_BOOK_KEY}.json`), {
    schemaVersion: 3,
    key: TEST_BOOK_KEY,
    displayIndex: 1,
    title: "Book A",
    fullTitle: "Book A Full Title",
    author: "Author A",
    language: "en",
    focusSummary: "A resolver test book.",
    colorToken: "book-1",
    localSourceFingerprint: TEST_FINGERPRINT,
    outline: [{ chapterKey: TEST_CHAPTER_KEY, title: "Chapter One", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [],
    nodeIds: ["n_a"],
    internalEdgeIds: [],
    canvas: {
      layout: "containers",
      groups: [
        { id: "book/book-a", key: "book-a", bookKey: TEST_BOOK_KEY, parentGroupId: null, title: "Book A", order: 1, kind: "book", placement: null, nodeIds: [] },
        { id: "book-a/theme-a", key: "theme-a", bookKey: TEST_BOOK_KEY, parentGroupId: "book/book-a", title: "Theme A", order: 2, kind: "semantic", placement: null, nodeIds: ["n_a"] },
      ],
      positions: { n_a: { x: 0, y: 0 } },
      edgeIds: [],
    },
  });
  await writeJson(join(root, `local-sources/collections/${TEST_ROUTE_KEY}/index.json`), {
    books: [{ bookKey: TEST_BOOK_KEY, path: `books/${TEST_BOOK_KEY}/index.json` }],
  });
  await writeJson(bookIndexPath, {
    bookKey: TEST_BOOK_KEY,
    localSourceFingerprint: TEST_FINGERPRINT,
    chapters: [{ chapterKey: TEST_CHAPTER_KEY, title: "Chapter One", path: `chapters/${TEST_CHAPTER_KEY}.json`, sha256: hashCanonical(shard) }],
  });
  await writeJson(shardPath, shard);

  return {
    root,
    shardPath,
    bookIndexPath,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}
