import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { resetLocalSourceCache } from "./data/local-source-availability.js";
import { stubMatchMedia } from "./hooks/match-media.test-support.js";
import { i18nReady } from "./i18n/index.js";
import { routes } from "./routes.js";

/**
 * 规格的 Definition of Done 明确要求"对四个 E1 页面在正常、空、degraded/unavailable
 * 状态运行 axe"和一条纯键盘 journey——这两件事分散在各页面自己的测试文件里已经覆盖了大部分
 * 交互行为，但没有一个地方能一眼确认四个页面 × 状态矩阵是完整的。这个文件只做审计，
 * 不重复各页面自己已经测过的行为断言。
 */

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

async function expectNoAxeViolations(): Promise<void> {
  const result = (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void });
  result.toHaveNoViolations();
}

function renderApp(initialPath: string) {
  const router = createMemoryRouter(routes, { initialEntries: [initialPath] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeAll(async () => {
  await i18nReady;
});

beforeEach(() => {
  resetLocalSourceCache();
  stubMatchMedia(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 多书 Collection：CollectionListPage（populated）与 CollectionOverviewPage
// （normal / degraded）需要它——单书 Collection 会直接从列表跳过概览。
// ---------------------------------------------------------------------------
const MULTI_ROUTE_KEY = "a11y-multi--f00001";
const MULTI_BOOK_A = "a11y-book-a";
const MULTI_BOOK_B = "a11y-book-b";

const DIST_INDEX_MULTI = {
  schemaVersion: 2,
  collections: [
    {
      collectionId: "019d3a20-0000-7000-8000-000000000001",
      routeKey: MULTI_ROUTE_KEY,
      name: "无障碍审计多书样例",
      description: "跨四个页面复用的多书 Collection。",
      books: [
        { bookKey: MULTI_BOOK_A, title: "样例书 A" },
        { bookKey: MULTI_BOOK_B, title: "样例书 B" },
      ],
      bookCount: 2,
      presentationCount: 1,
      crossBookEdgeCount: 0,
      hasSkill: false,
    },
  ],
};

const DIST_INDEX_EMPTY = { schemaVersion: 1, collections: [] };

function collectionMulti(degraded: boolean) {
  return {
    id: "019d3a20-0000-7000-8000-000000000001",
    name: "无障碍审计多书样例",
    description: "跨四个页面复用的多书 Collection。",
    slug: "a11y-multi",
    routeKey: MULTI_ROUTE_KEY,
    contentLocale: "zh-CN",
    skillName: "a11y-multi",
    skillBrowsePath: "dist/skills/a11y-multi--f00001",
    bookKeys: [MULTI_BOOK_A, MULTI_BOOK_B],
    defaultCanvasPresetKey: "full-graph",
    sourceMaintenanceStatus: degraded
      ? { state: "degraded" as const, isolatedNodeCount: 2, messageKey: "collection.sourceChanged" }
      : null,
    schemaVersion: 1,
  };
}

function bookRuntime(key: string, title: string, displayIndex: number) {
  const nodeId = `n_a11y_${displayIndex}`;
  const themeKey = `theme-${displayIndex}`;
  const themeTitle = `${title}主题`;
  const themeSummary = `${themeTitle}的作者摘要。`;
  return {
    schemaVersion: 3,
    key,
    displayIndex,
    title,
    fullTitle: `${title}完整书名`,
    author: "Fixture Author",
    language: "zh-CN",
    focusSummary: `${title} 的重点摘要。`,
    colorToken: `book-${displayIndex}` as const,
    localSourceFingerprint: "lsrc_a11y0001",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [{ key: themeKey, title: themeTitle, summary: themeSummary, nodeIds: [nodeId] }],
    nodeIds: [nodeId],
    internalEdgeIds: [],
    canvas: {
      layout: "containers" as const,
      groups: [
        { id: "g1", key: "group-a", bookKey: key, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
        { id: "g2", key: "group-b", bookKey: key, parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
      ],
      positions: {},
      edgeIds: [],
    },
  };
}

const OVERVIEW_MULTI = {
  schemaVersion: 2,
  routeKey: MULTI_ROUTE_KEY,
  themeCoverage: [
    {
      bookKey: MULTI_BOOK_A,
      key: "theme-1",
      title: "样例书 A主题",
      summary: "样例书 A主题的作者摘要。",
      nodeCount: 1,
      nodeIds: ["n_a11y_1"],
    },
    {
      bookKey: MULTI_BOOK_B,
      key: "theme-2",
      title: "样例书 B主题",
      summary: "样例书 B主题的作者摘要。",
      nodeCount: 1,
      nodeIds: ["n_a11y_2"],
    },
  ],
  connections: [],
  recommendedConnectionKeys: [],
};

const NODES_MULTI = [
  {
    id: "n_a11y_1",
    type: "method",
    title: "样例书 A知识点",
    summary: "样例书 A知识点的摘要。",
    bookKey: MULTI_BOOK_A,
    sourceKeys: [`${MULTI_BOOK_A}/s1`],
    provenance: "author_explicit",
    titleSource: "author_term",
  },
  {
    id: "n_a11y_2",
    type: "principle",
    title: "样例书 B知识点",
    summary: "样例书 B知识点的摘要。",
    bookKey: MULTI_BOOK_B,
    sourceKeys: [`${MULTI_BOOK_B}/s1`],
    provenance: "author_explicit",
    titleSource: "author_term",
  },
];

const SOURCES_MULTI = [
  {
    key: `${MULTI_BOOK_A}/s1`,
    bookKey: MULTI_BOOK_A,
    chapterKey: "ch01",
    anchorIds: ["pa_a11ya01"],
    quote: "样例书 A 的来源引用。",
    display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1 },
    referencedByNodeIds: ["n_a11y_1"],
  },
  {
    key: `${MULTI_BOOK_B}/s1`,
    bookKey: MULTI_BOOK_B,
    chapterKey: "ch01",
    anchorIds: ["pa_a11yb01"],
    quote: "样例书 B 的来源引用。",
    display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1 },
    referencedByNodeIds: ["n_a11y_2"],
  },
];

describe("E1 accessibility — axe across the four pages and their normal/empty/degraded states", () => {
  describe("CollectionListPage", () => {
    it("normal (populated)", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => okResponse(DIST_INDEX_MULTI)));
      renderApp("/collections");
      await screen.findByText("无障碍审计多书样例");
      await expectNoAxeViolations();
    });

    it("empty", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => okResponse(DIST_INDEX_EMPTY)));
      renderApp("/collections");
      await screen.findByText("还没有 Collection");
      await expectNoAxeViolations();
    });

    it("filtered empty", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => okResponse(DIST_INDEX_MULTI)));
      renderApp("/collections?q=不存在的书单");
      await screen.findByText("没有匹配的书单");
      await expectNoAxeViolations();
    });
  });

  describe("CollectionOverviewPage", () => {
    it("normal", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          if (url === "/data/index.json") return okResponse(DIST_INDEX_MULTI);
          if (url === `/data/collections/${MULTI_ROUTE_KEY}/collection.json`) return okResponse(collectionMulti(false));
          if (url === `/data/collections/${MULTI_ROUTE_KEY}/views/overview.json`) return okResponse(OVERVIEW_MULTI);
          if (url === `/data/collections/${MULTI_ROUTE_KEY}/nodes.json`) return okResponse(NODES_MULTI);
          if (url === `/data/collections/${MULTI_ROUTE_KEY}/edges.json`) return okResponse([]);
          if (url === `/data/books/${MULTI_BOOK_A}.json`) return okResponse(bookRuntime(MULTI_BOOK_A, "样例书 A", 1));
          if (url === `/data/books/${MULTI_BOOK_B}.json`) return okResponse(bookRuntime(MULTI_BOOK_B, "样例书 B", 2));
          throw new Error(`unexpected fetch: ${url}`);
        }),
      );
      renderApp(`/collections/${MULTI_ROUTE_KEY}`);
      // The name now also appears in the workspace nav's own title (Task 6); scope to the page's
      // h1 to keep asserting "the overview page itself rendered", not just any occurrence.
      await screen.findByRole("heading", { level: 1, name: "无障碍审计多书样例" });
      await expectNoAxeViolations();
    });

    it("degraded (source-changed banner)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          if (url === "/data/index.json") return okResponse(DIST_INDEX_MULTI);
          if (url === `/data/collections/${MULTI_ROUTE_KEY}/collection.json`) return okResponse(collectionMulti(true));
          if (url === `/data/collections/${MULTI_ROUTE_KEY}/views/overview.json`) return okResponse(OVERVIEW_MULTI);
          if (url === `/data/collections/${MULTI_ROUTE_KEY}/nodes.json`) return okResponse(NODES_MULTI);
          if (url === `/data/collections/${MULTI_ROUTE_KEY}/edges.json`) return okResponse([]);
          if (url === `/data/books/${MULTI_BOOK_A}.json`) return okResponse(bookRuntime(MULTI_BOOK_A, "样例书 A", 1));
          if (url === `/data/books/${MULTI_BOOK_B}.json`) return okResponse(bookRuntime(MULTI_BOOK_B, "样例书 B", 2));
          throw new Error(`unexpected fetch: ${url}`);
        }),
      );
      renderApp(`/collections/${MULTI_ROUTE_KEY}`);
      await screen.findByText(/知识点因原文来源变化暂时不可用/);
      await expectNoAxeViolations();
    });
  });
});

// ---------------------------------------------------------------------------
// 单书 Collection：BookMapPage、SourceBrowserPage 的 axe 状态和整条键盘 journey
// 共用同一份夹具——从 Collection 列表直接进入单书地图，最短路径覆盖两个页面。
// ---------------------------------------------------------------------------
const SOLO_ROUTE_KEY = "a11y-solo--f00002";
const SOLO_BOOK = "a11y-solo-book";
const SOLO_FINGERPRINT = "lsrc_a11ysolo";

const DIST_INDEX_SOLO = {
  schemaVersion: 1,
  collections: [
    {
      collectionId: "019d3a20-0000-7000-8000-000000000002",
      routeKey: SOLO_ROUTE_KEY,
      name: "无障碍审计单书样例",
      description: "键盘 journey 与单书页面 axe 共用的单书 Collection。",
      books: [{ bookKey: SOLO_BOOK, title: "单书样例" }],
      bookCount: 1,
      presentationCount: 1,
      crossBookEdgeCount: 0,
      hasSkill: false,
    },
  ],
};

const COLLECTION_SOLO = {
  id: "019d3a20-0000-7000-8000-000000000002",
  name: "无障碍审计单书样例",
  description: "键盘 journey 与单书页面 axe 共用的单书 Collection。",
  slug: "a11y-solo",
  routeKey: SOLO_ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "a11y-solo",
  skillBrowsePath: "dist/skills/a11y-solo--f00002",
  bookKeys: [SOLO_BOOK],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

const BOOK_SOLO = {
  schemaVersion: 3,
  key: SOLO_BOOK,
  displayIndex: 1,
  title: "单书样例",
  fullTitle: "单书样例完整书名",
  author: "Fixture Author",
  language: "zh-CN",
  focusSummary: "键盘 journey 用的示例书。",
  colorToken: "book-1",
  localSourceFingerprint: SOLO_FINGERPRINT,
  outline: [
    { chapterKey: "ch01", title: "第一章：示例章节", order: 1, digestPath: null, digestState: "unavailable" },
    { chapterKey: "ch02", title: "第二章：空章节", order: 2, digestPath: null, digestState: "unavailable" },
  ],
  themes: [{ key: "theme-a", title: "示例主题", summary: "示例主题说明。它用于验证单书页面摘要。", nodeIds: ["n_1"] }],
  nodeIds: ["n_1"],
  internalEdgeIds: [],
  canvas: {
    layout: "containers" as const,
    groups: [
      { id: "g1", key: "group-a", bookKey: SOLO_BOOK, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
      { id: "g2", key: "group-b", bookKey: SOLO_BOOK, parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
    ],
    positions: {},
    edgeIds: [],
  },
};

const NODE_SOLO = {
  id: "n_1",
  type: "method",
  title: "示例知识点",
  summary: "示例知识点的概要文字。",
  bookKey: SOLO_BOOK,
  sourceKeys: [`${SOLO_BOOK}/s1`],
  provenance: "author_explicit",
  titleSource: "author_term",
};

const SOURCE_SOLO = {
  key: `${SOLO_BOOK}/s1`,
  bookKey: SOLO_BOOK,
  chapterKey: "ch01",
  anchorIds: ["pa_a11y02"],
  quote: "这是可携带的限长引用示例文本。",
  display: { chapterLabel: "第一章：示例章节", paragraphStart: 2, paragraphEnd: 2 },
  referencedByNodeIds: ["n_1"],
};

const LOCAL_ROOT_SOLO = { books: [{ bookKey: SOLO_BOOK, path: `books/${SOLO_BOOK}/index.json` }] };
const LOCAL_BOOK_INDEX_SOLO = {
  bookKey: SOLO_BOOK,
  localSourceFingerprint: SOLO_FINGERPRINT,
  chapters: [{ chapterKey: "ch01", title: "第一章：示例章节", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` }],
};
const CHAPTER_01_SOLO = {
  bookKey: SOLO_BOOK,
  chapterKey: "ch01",
  title: "第一章：示例章节",
  paragraphs: [
    { anchorId: "pa_a11y01", order: 1, text: "示例章节第一段。" },
    { anchorId: "pa_a11y02", order: 2, text: "这是可携带的限长引用示例文本。" },
    { anchorId: "pa_a11y03", order: 3, text: "示例章节第三段。" },
  ],
};

function soloRouter(url: string): FakeResponse {
  if (url === "/data/index.json") return okResponse(DIST_INDEX_SOLO);
  if (url === `/data/collections/${SOLO_ROUTE_KEY}/collection.json`) return okResponse(COLLECTION_SOLO);
  if (url === `/data/books/${SOLO_BOOK}.json`) return okResponse(BOOK_SOLO);
  if (url === `/data/collections/${SOLO_ROUTE_KEY}/nodes.json`) return okResponse([NODE_SOLO]);
  if (url === `/data/collections/${SOLO_ROUTE_KEY}/edges.json`) return okResponse([]);
  if (url === `/data/collections/${SOLO_ROUTE_KEY}/sources.json`) return okResponse([SOURCE_SOLO]);
  if (url === "/local-sources/index.json") return okResponse(LOCAL_ROOT_SOLO);
  if (url === `/local-sources/books/${SOLO_BOOK}/index.json`) return okResponse(LOCAL_BOOK_INDEX_SOLO);
  if (url === `/local-sources/books/${SOLO_BOOK}/chapters/ch01.json`) return okResponse(CHAPTER_01_SOLO);
  throw new Error(`unexpected fetch: ${url}`);
}

describe("E1 accessibility — BookMapPage", () => {
  it("normal (node open, with sources)", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => soloRouter(url)));
    renderApp(`/collections/${SOLO_ROUTE_KEY}/books/${SOLO_BOOK}`);

    const card = await screen.findByRole("button", { name: /示例知识点/ });
    await user.click(card);
    await screen.findByTestId("node-details-title");
    await expectNoAxeViolations();
  });

  it("empty (chapter filter matches nothing)", async () => {
    // ch02 is a real chapter in BOOK_SOLO's outline, but SOURCE_SOLO's chapterKey is ch01 — so
    // filtering to ch02 honestly yields zero cards without breaking the loader's own dangling
    // sourceKey check (wiping sources.json outright would trip that check instead).
    vi.stubGlobal("fetch", vi.fn(async (url: string) => soloRouter(url)));
    renderApp(`/collections/${SOLO_ROUTE_KEY}/books/${SOLO_BOOK}?chapter=ch02`);

    await screen.findByTestId("theme-node-grid-empty");
    await expectNoAxeViolations();
  });
});

describe("E1 accessibility — SourceBrowserPage", () => {
  it("normal (chapter loaded, source highlighted)", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => soloRouter(url)));
    renderApp(`/collections/${SOLO_ROUTE_KEY}/sources?book=${SOLO_BOOK}&chapter=ch01&source=${encodeURIComponent(`${SOLO_BOOK}/s1`)}`);

    await screen.findByTestId("chapter-reader");
    await expectNoAxeViolations();
  });

  it("unavailable (no ready book)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url === "/local-sources/index.json" ? okResponse({ books: [] }) : soloRouter(url))),
    );
    renderApp(`/collections/${SOLO_ROUTE_KEY}/sources`);

    await screen.findByText("这个 Collection 暂无可用的本地原文。");
    await expectNoAxeViolations();
  });

  it("evidence mode (multiple books, portable only)", async () => {
    const multiBookRouter = (url: string): FakeResponse => {
      if (url === "/data/index.json") return okResponse(DIST_INDEX_MULTI);
      if (url === `/data/collections/${MULTI_ROUTE_KEY}/collection.json`) return okResponse(collectionMulti(false));
      if (url === `/data/books/${MULTI_BOOK_A}.json`) return okResponse(bookRuntime(MULTI_BOOK_A, "样例书 A", 1));
      if (url === `/data/books/${MULTI_BOOK_B}.json`) return okResponse(bookRuntime(MULTI_BOOK_B, "样例书 B", 2));
      if (url === `/data/collections/${MULTI_ROUTE_KEY}/nodes.json`) return okResponse(NODES_MULTI);
      if (url === `/data/collections/${MULTI_ROUTE_KEY}/sources.json`) return okResponse(SOURCES_MULTI);
      throw new Error(`unexpected fetch: ${url}`);
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => multiBookRouter(url)));
    renderApp(`/collections/${MULTI_ROUTE_KEY}/sources?mode=evidence`);
    await screen.findByTestId("source-coverage");
    expect(screen.getAllByTestId("source-coverage-row")).toHaveLength(2);
    expect(screen.queryByTestId("chapter-reader")).toBeNull();
    await expectNoAxeViolations();
  });
});

describe("E1 keyboard journey — skip link → Collection → book → node → quote → view chapter → back to node", () => {
  it("completes the whole journey using only the keyboard", async () => {
    const user = userEvent.setup();
    // CollectionListPage's single-book card links straight to the book map (Task 6), but
    // BookMapPage's own loader still fetches collection.json to validate bookKey membership —
    // so every soloRouter path, including /data/index.json, must stay live for this whole journey.
    vi.stubGlobal("fetch", vi.fn(async (url: string) => soloRouter(url)));
    const router = renderApp("/collections");

    // 1) Skip link is the very first Tab stop.
    await user.tab();
    expect(screen.getByRole("link", { name: "跳到主要内容" })).toHaveFocus();

    // 2) Tab to the Collection card link and activate it with Enter — single-book Collection,
    // so this lands directly on the book map (established Task 6 contract).
    let guard = 0;
    while (document.activeElement?.getAttribute("href") !== `/collections/${SOLO_ROUTE_KEY}/books/${SOLO_BOOK}`) {
      await user.tab();
      guard += 1;
      if (guard > 10) throw new Error("could not reach the Collection card via Tab");
    }
    await user.keyboard("{Enter}");
    await screen.findByTestId("page-book");
    expect(router.state.location.pathname).toBe(`/collections/${SOLO_ROUTE_KEY}/books/${SOLO_BOOK}`);

    // 3) Tab to the knowledge node card and open it with Enter — portable quote must already be
    // visible with zero further interaction ("两步内" contract).
    guard = 0;
    while (document.activeElement?.getAttribute("aria-label")?.includes("示例知识点") !== true) {
      await user.tab();
      guard += 1;
      if (guard > 15) throw new Error("could not reach the knowledge node card via Tab");
    }
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("这是可携带的限长引用示例文本。")).toBeTruthy();

    // 4) Tab to "查看本章" and activate it via keyboard.
    guard = 0;
    while (document.activeElement?.textContent !== "查看本章") {
      await user.tab();
      guard += 1;
      if (guard > 15) throw new Error("could not reach 查看本章 via Tab");
    }
    await user.keyboard("{Enter}");
    await screen.findByTestId("chapter-reader");
    expect(router.state.location.pathname).toBe(`/collections/${SOLO_ROUTE_KEY}/sources`);

    // 5) Back to the node via the browser's own history, keyboard-only (no click anywhere above).
    router.navigate(-1);
    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe(`/collections/${SOLO_ROUTE_KEY}/books/${SOLO_BOOK}`);
      expect(screen.getByTestId("node-details-title")).toHaveTextContent("示例知识点");
    });
  });
});
