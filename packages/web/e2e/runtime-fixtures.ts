import type { Page } from "@playwright/test";

/**
 * Gate 3a 布局回归专用的最小合成数据集：只需要通过 @bkg/schema 校验，不依赖开发机已经
 * 发布过的正式书。单书 Collection（列表直接进入单书地图），覆盖单书地图、节点详情、
 * 来源浏览三个页面需要的全部字段，另加一个 unavailable-chapter 场景所需的本地来源缺口。
 */
export const ROUTE_KEY = "e2e-fixture--f00e2e";
export const BOOK_KEY = "e2e-book";
export const FINGERPRINT = "lsrc_e2efix00";

export const DIST_INDEX = {
  schemaVersion: 1,
  collections: [
    {
      collectionId: "019d3a10-0000-7000-8000-000000000001",
      routeKey: ROUTE_KEY,
      name: "E2E 布局回归夹具",
      description: "只用于 Playwright 布局回归的合成数据。",
      books: [{ bookKey: BOOK_KEY, title: "E2E 示例书" }],
      bookCount: 1,
      presentationCount: 1,
      crossBookEdgeCount: 0,
      hasSkill: false,
    },
  ],
};

export const COLLECTION = {
  id: "019d3a10-0000-7000-8000-000000000001",
  name: "E2E 布局回归夹具",
  description: "只用于 Playwright 布局回归的合成数据。",
  slug: "e2e-fixture",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "e2e-fixture",
  skillBrowsePath: "dist/skills/e2e-fixture--f00e2e",
  bookKeys: [BOOK_KEY],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

export const BOOK = {
  schemaVersion: 1,
  key: BOOK_KEY,
  displayIndex: 1,
  title: "E2E 示例书",
  author: "Fixture Author",
  language: "zh-CN",
  focusSummary: "布局回归用的最小示例书。",
  colorToken: "book-1",
  localSourceFingerprint: FINGERPRINT,
  outline: [
    { chapterKey: "ch01", title: "第一章：示例章节", order: 1 },
    { chapterKey: "ch02", title: "第二章：另一个示例章节", order: 2 },
  ],
  themes: [
    { key: "theme-a", title: "示例主题", nodeIds: ["n_1", "n_2"] },
  ],
  nodeIds: ["n_1", "n_2"],
  internalEdgeIds: ["e_1"],
  canvas: {
    layout: "containers" as const,
    groups: [
      { id: "g1", key: "group-a", bookKey: BOOK_KEY, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
      { id: "g2", key: "group-b", bookKey: BOOK_KEY, parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
    ],
    positions: {},
    edgeIds: [],
  },
};

export const NODES = [
  {
    id: "n_1",
    type: "method",
    title: "示例知识点一",
    summary: "这是第一个示例知识点的概要文字，用来验证布局与截断行为。",
    bookKey: BOOK_KEY,
    sourceKeys: [`${BOOK_KEY}/s1`],
    provenance: "author_explicit",
    titleSource: "author_term",
  },
  {
    id: "n_2",
    type: "claim",
    title: "示例知识点二",
    summary: "这是第二个示例知识点的概要文字，同样用于布局回归。",
    bookKey: BOOK_KEY,
    sourceKeys: [`${BOOK_KEY}/s2`],
    provenance: "author_implied",
    titleSource: "curated_label",
  },
];

export const EDGES = [
  {
    id: "e_1",
    from: "n_1",
    to: "n_2",
    type: "followed_by",
    explanation: "示例知识点一之后接续示例知识点二，仅用于布局回归。",
    evidenceSourceKeys: [`${BOOK_KEY}/s1`],
    provenance: "agent_curated",
    crossBook: false,
  },
];

export const SOURCES = [
  {
    key: `${BOOK_KEY}/s1`,
    bookKey: BOOK_KEY,
    chapterKey: "ch01",
    anchorIds: ["pa_e2e02"],
    quote: "这是可携带的限长引用示例文本。",
    display: { chapterLabel: "第一章：示例章节", paragraphStart: 2, paragraphEnd: 2 },
    referencedByNodeIds: ["n_1"],
  },
  {
    key: `${BOOK_KEY}/s2`,
    bookKey: BOOK_KEY,
    chapterKey: "ch01",
    anchorIds: ["pa_e2e04"],
    quote: "这是第二条可携带引用示例文本。",
    display: { chapterLabel: "第一章：示例章节", paragraphStart: 4, paragraphEnd: 4 },
    referencedByNodeIds: ["n_2"],
  },
];

export const OVERVIEW = {
  schemaVersion: 1,
  routeKey: ROUTE_KEY,
  themeCoverage: [{ bookKey: BOOK_KEY, key: "theme-a", title: "示例主题", nodeCount: 2, nodeIds: ["n_1", "n_2"] }],
  connections: [],
  recommendedConnectionKeys: [],
};

export const LOCAL_SOURCE_ROOT_INDEX = { books: [{ bookKey: BOOK_KEY, path: `books/${BOOK_KEY}/index.json` }] };

export const LOCAL_SOURCE_BOOK_INDEX = {
  bookKey: BOOK_KEY,
  localSourceFingerprint: FINGERPRINT,
  chapters: [
    { chapterKey: "ch01", title: "第一章：示例章节", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` },
  ],
};

export const CHAPTER_01 = {
  bookKey: BOOK_KEY,
  chapterKey: "ch01",
  title: "第一章：示例章节",
  paragraphs: [
    { anchorId: "pa_e2e01", order: 1, text: "示例章节第一段，用于填充正文长度以观察折行效果。" },
    { anchorId: "pa_e2e02", order: 2, text: "这是可携带的限长引用示例文本。" },
    { anchorId: "pa_e2e03", order: 3, text: "示例章节第三段，同样是填充文字。" },
    { anchorId: "pa_e2e04", order: 4, text: "这是第二条可携带引用示例文本。" },
    { anchorId: "pa_e2e05", order: 5, text: "示例章节第五段，收尾用的填充文字。" },
  ],
};

async function jsonRoute(page: Page, path: string, body: unknown): Promise<void> {
  await page.route(path, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) }));
}

/**
 * 一次性挂好本夹具集覆盖的全部 /data 与 /local-sources 路由；调用方仍可以在这之后
 * 用更具体的 page.route() 覆盖单个路径，制造 unavailable/mismatch/损坏等场景。
 */
export async function registerRuntimeFixtures(page: Page): Promise<void> {
  await jsonRoute(page, "**/data/index.json", DIST_INDEX);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/collection.json`, COLLECTION);
  await jsonRoute(page, `**/data/books/${BOOK_KEY}.json`, BOOK);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/nodes.json`, NODES);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/edges.json`, EDGES);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/sources.json`, SOURCES);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/views/overview.json`, OVERVIEW);
  await jsonRoute(page, "**/local-sources/index.json", LOCAL_SOURCE_ROOT_INDEX);
  await jsonRoute(page, `**/local-sources/books/${BOOK_KEY}/index.json`, LOCAL_SOURCE_BOOK_INDEX);
  await jsonRoute(page, `**/local-sources/books/${BOOK_KEY}/chapters/ch01.json`, CHAPTER_01);
}
