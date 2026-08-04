import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { CollectionOverviewPage, loader } from "./CollectionOverviewPage.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

const ROUTE_KEY = "negotiation-strategy--a13f2c";

const COLLECTION = {
  id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  name: "谈判策略",
  description: "比较两本谈判经典在策略节奏、利益分析、信息获取与决策结构上的互补方法。",
  slug: "negotiation-strategy",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "negotiation-strategy",
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  bookKeys: ["advantage", "harvard"],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

const NODES = [
  { id: "n_a1", type: "method", title: "开局定价", summary: "s", bookKey: "advantage", sourceKeys: ["advantage/s1"], provenance: "author_explicit", titleSource: "author_term" },
  { id: "n_a2", type: "method", title: "拒绝首次报价", summary: "s", bookKey: "advantage", sourceKeys: ["advantage/s2"], provenance: "author_explicit", titleSource: "author_term" },
  { id: "n_h1", type: "principle", title: "区分立场与利益", summary: "s", bookKey: "harvard", sourceKeys: ["harvard/s1"], provenance: "author_explicit", titleSource: "author_term" },
  { id: "n_h2", type: "principle", title: "创造共赢方案", summary: "s", bookKey: "harvard", sourceKeys: ["harvard/s2"], provenance: "author_explicit", titleSource: "author_term" },
];

function makeEdge(id: string, from: string, to: string, type: string) {
  return {
    id,
    from,
    to,
    type,
    explanation: "解释文本",
    evidenceSourceKeys: ["advantage/s1", "harvard/s1"],
    provenance: "agent_curated",
    crossBook: true,
  };
}

const EDGES = [
  makeEdge("e_1", "n_a1", "n_h1", "complementary_combination"),
  makeEdge("e_2", "n_a1", "n_h2", "shared_domain"),
  makeEdge("e_3", "n_a2", "n_h1", "supports"),
  makeEdge("e_4", "n_a2", "n_h2", "diverges"),
];

const OVERVIEW = {
  schemaVersion: 1,
  routeKey: ROUTE_KEY,
  themeCoverage: [
    { bookKey: "advantage", key: "opening", title: "开局策略", nodeCount: 2, nodeIds: ["n_a1", "n_a2"] },
    { bookKey: "harvard", key: "interests", title: "利益分析", nodeCount: 2, nodeIds: ["n_h1", "n_h2"] },
  ],
  connections: [
    {
      connectionKey: "c1",
      edgeId: "e_1",
      title: "标题一",
      type: "complementary_combination",
      explanation: "互补说明 1",
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_a1", "n_h1"],
      target: { type: "canvas", viewKey: "knowledge-canvas", presetKey: "bridge-1" },
    },
    {
      connectionKey: "c2",
      edgeId: "e_2",
      title: "标题二",
      type: "shared_domain",
      explanation: "互补说明 2",
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_a1", "n_h2"],
      target: null,
    },
    {
      connectionKey: "c3",
      edgeId: "e_3",
      title: "标题三",
      type: "supports",
      explanation: "互补说明 3",
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_a2", "n_h1"],
      target: { type: "method-chain", viewKey: "some-chain", presetKey: null },
    },
    {
      connectionKey: "c4",
      edgeId: "e_4",
      title: "标题四",
      type: "diverges",
      explanation: "互补说明 4",
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_a2", "n_h2"],
      target: null,
    },
  ],
  recommendedConnectionKeys: ["c3", "c1"],
};

const DIST_INDEX = {
  schemaVersion: 1,
  collections: [
    {
      collectionId: COLLECTION.id,
      routeKey: ROUTE_KEY,
      name: COLLECTION.name,
      description: COLLECTION.description,
      books: [
        { bookKey: "advantage", title: "优势谈判" },
        { bookKey: "harvard", title: "哈佛商学院谈判课" },
      ],
      bookCount: 2,
      presentationCount: 8,
      crossBookEdgeCount: 4,
      hasSkill: true,
    },
  ],
};

const MINIMAL_CANVAS = {
  layout: "containers" as const,
  groups: [
    { id: "g1", key: "group-a", bookKey: "advantage", parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g2", key: "group-b", bookKey: "harvard", parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
  ],
  positions: {},
  edgeIds: [],
};

function makeBook(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    schemaVersion: 1,
    key: "advantage",
    displayIndex: 1,
    title: "优势谈判",
    fullTitle: "优势谈判：适用于任何场景的谈判经典",
    author: "Roger Dawson",
    language: "zh-CN",
    focusSummary: "通过策略、节奏、信息和让步设计影响谈判过程。",
    colorToken: "book-1",
    localSourceFingerprint: "lsrc_7f21a9",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1 }],
    themes: [],
    nodeIds: ["n_a1", "n_a2"],
    internalEdgeIds: [],
    canvas: MINIMAL_CANVAS,
    ...overrides,
  };
}

const BOOK_ADVANTAGE = makeBook();
const BOOK_HARVARD = makeBook({
  key: "harvard",
  displayIndex: 2,
  title: "哈佛商学院谈判课",
  fullTitle: "哈佛商学院谈判课：三大关键法则解决谈判难题",
  author: "哈佛谈判项目组",
  colorToken: "book-2",
  focusSummary: "以利益、决策与组织约束为核心的谈判框架。",
  nodeIds: ["n_h1", "n_h2"],
});

function fetchRouter(url: string): FakeResponse {
  if (url === "/data/index.json") return okResponse(DIST_INDEX);
  if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return okResponse(COLLECTION);
  if (url === `/data/collections/${ROUTE_KEY}/views/overview.json`) return okResponse(OVERVIEW);
  if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return okResponse(NODES);
  if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return okResponse(EDGES);
  if (url === "/data/books/advantage.json") return okResponse(BOOK_ADVANTAGE);
  if (url === "/data/books/harvard.json") return okResponse(BOOK_HARVARD);
  throw new Error(`unexpected fetch: ${url}`);
}

function stubFetch(overrides: Partial<Record<string, unknown>> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url in overrides) return okResponse(overrides[url]);
      return fetchRouter(url);
    }),
  );
}

function renderPage(initialPath = `/collections/${ROUTE_KEY}`) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <AppShell />,
        children: [
          { path: "collections/:routeKey", Component: CollectionOverviewPage, loader, errorElement: <RouteErrorPage /> },
          { path: "collections/:routeKey/books/:bookKey", element: <div data-testid="dest-book" /> },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  render(<RouterProvider router={router} />);
}

beforeAll(async () => {
  await i18nReady;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CollectionOverviewPage", () => {
  it("labels each book card with its stable Collection book number", async () => {
    stubFetch();
    renderPage();

    expect(await screen.findByText("优势谈判")).toBeTruthy();
    expect(screen.getByTestId("book-summary-label-advantage")).toHaveTextContent("book1");
    expect(screen.getByTestId("book-summary-label-harvard")).toHaveTextContent("book2");
    expect(screen.getByText("通过策略、节奏、信息和让步设计影响谈判过程。")).toBeTruthy();
    const counts = screen.getAllByTestId("book-summary-node-count").map((el) => el.textContent);
    expect(counts).toContain("2 个核心知识点");
  });

  it("renders theme coverage as plain book labels and knowledge counts without progress bars", async () => {
    stubFetch();
    renderPage();

    const entries = await screen.findAllByTestId("theme-coverage-entry");
    expect(entries).toHaveLength(2);
    expect(entries[0]).toHaveTextContent("book1");
    expect(entries[0]).toHaveTextContent("2 个知识点");
    expect(entries[1]).toHaveTextContent("book2");
    expect(entries[1]).toHaveTextContent("2 个知识点");
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows at most 3 recommended connections, strictly in recommendedConnectionKeys order", async () => {
    stubFetch();
    renderPage();

    const cards = await screen.findAllByTestId("connection-summary-card");
    expect(cards).toHaveLength(2); // OVERVIEW only recommends 2 keys here
    expect(cards[0]).toHaveTextContent("互补说明 3"); // c3 first
    expect(cards[1]).toHaveTextContent("互补说明 1"); // c1 second
  });

  it("renders the relation type as translated text, never a raw i18next key", async () => {
    stubFetch();
    renderPage();

    // c3's type is "supports" → relations:supports → "提供佐证". A raw, untranslated key would
    // read "relations.supports" or "relations:supports" verbatim instead.
    const meta = await screen.findAllByTestId("connection-summary-meta");
    expect(meta.some((el) => el.textContent?.includes("提供佐证"))).toBe(true);
    expect(meta.some((el) => el.textContent?.includes("relations."))).toBe(false);
    expect(meta.some((el) => el.textContent?.includes("relations:"))).toBe(false);
  });

  it("caps recommended cards at 3 even when recommendedConnectionKeys lists more", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: {
        ...OVERVIEW,
        recommendedConnectionKeys: ["c1", "c2", "c3", "c4"],
      },
    });
    renderPage();

    const cards = await screen.findAllByTestId("connection-summary-card");
    expect(cards).toHaveLength(3);
  });

  it("shows the total count and points to the connection directory, not fabricated cards, when there are connections but no recommendations", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: { ...OVERVIEW, recommendedConnectionKeys: [] },
    });
    renderPage();

    const notice = await screen.findByTestId("connections-unrecommended-total");
    expect(notice).toHaveTextContent("4");
    expect(notice).toHaveTextContent("查看全部关联");
    expect(screen.queryByTestId("connection-summary-card")).toBeNull();
  });

  it("shows an honest 'no reliable connections' state when there are none, without hiding the book cards", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: { ...OVERVIEW, connections: [], recommendedConnectionKeys: [] },
    });
    renderPage();

    expect(await screen.findByTestId("no-reliable-connections")).toBeTruthy();
    expect(screen.getByText("优势谈判")).toBeTruthy();
    expect(screen.getByText("哈佛商学院谈判课")).toBeTruthy();
  });

  it("shows short book names and exposes full names from the collection book headings", async () => {
    stubFetch();
    renderPage();

    const shortTitle = await screen.findByRole("heading", { name: "优势谈判" });
    expect(shortTitle).toHaveAttribute("tabindex", "0");
    expect(shortTitle).toHaveAttribute("aria-describedby", `book-full-title-${BOOK_ADVANTAGE.key}`);
    const tooltip = screen.getByText(BOOK_ADVANTAGE.fullTitle).closest('[role="tooltip"]');
    expect(tooltip).not.toBeNull();
    expect(tooltip).toHaveTextContent(BOOK_ADVANTAGE.fullTitle);
    expect(tooltip).not.toHaveClass("is-visible");

    fireEvent.mouseEnter(shortTitle);
    expect(tooltip).toHaveClass("is-visible");
    fireEvent.mouseLeave(shortTitle);
    expect(tooltip).not.toHaveClass("is-visible");

    fireEvent.focus(shortTitle);
    expect(tooltip).toHaveClass("is-visible");
    fireEvent.keyDown(shortTitle, { key: "Escape" });
    expect(tooltip).not.toHaveClass("is-visible");
  });

  it("shows the degraded banner as an honest isolated-count fact, never node titles or scores", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/collection.json`]: {
        ...COLLECTION,
        sourceMaintenanceStatus: { state: "degraded", isolatedNodeCount: 3, messageKey: "collection.sourceChanged" },
      },
    });
    renderPage();

    const banner = await screen.findByText(/3 个知识点因原文来源变化暂时不可用/);
    expect(banner).toBeTruthy();
    expect(screen.queryByText(/passed|failed|候选|评分/i)).toBeNull();
  });

  it("shows real 展示知识图谱/查看全部关联/浏览 Skill entries linking to their published routes", async () => {
    stubFetch();
    renderPage();
    await screen.findByText("优势谈判");

    expect(screen.getByRole("link", { name: "展示知识图谱" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/graph`,
    );
    expect(screen.getByRole("link", { name: "查看全部关联" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/connections`,
    );
    expect(screen.getByRole("link", { name: "浏览 Skill" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/skill`,
    );
  });

  it("hides 浏览 Skill when the dist index reports no Skill for this route", async () => {
    stubFetch({ "/data/index.json": { ...DIST_INDEX, collections: [{ ...DIST_INDEX.collections[0], hasSkill: false }] } });
    renderPage();
    await screen.findByText("优势谈判");

    expect(screen.queryByRole("link", { name: "浏览 Skill" })).toBeNull();
    expect(screen.getByRole("link", { name: "展示知识图谱" })).toBeTruthy();
  });

  it("links each recommended card to its Compiler-provided explore target, using the curated title", async () => {
    stubFetch();
    renderPage();

    const titles = await screen.findAllByTestId("connection-summary-title");
    expect(titles.map((el) => el.textContent)).toEqual(["标题三", "标题一"]); // c3 then c1, per recommendedConnectionKeys

    const links = screen.getAllByTestId("connection-summary-link");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", `/collections/${ROUTE_KEY}/explore/some-chain`);
    expect(links[1]).toHaveAttribute("href", `/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=bridge-1`);
  });

  it("shows an honest no-target state instead of a fake link when a recommended connection has target: null", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: {
        ...OVERVIEW,
        recommendedConnectionKeys: ["c2"],
      },
    });
    renderPage();

    const card = await screen.findByTestId("connection-summary-card");
    expect(card).toHaveTextContent("互补说明 2");
    expect(screen.queryByTestId("connection-summary-link")).toBeNull();
    expect(screen.getByTestId("connection-summary-no-target")).toBeTruthy();
  });

  it("redirects a single-book collection straight to its book map, never rendering this page", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/collection.json`]: { ...COLLECTION, bookKeys: ["advantage"] },
    });
    renderPage();

    expect(await screen.findByTestId("dest-book")).toBeTruthy();
    expect(screen.queryByTestId("page-overview")).toBeNull();
  });

  it("fails closed with a generic data-load error when themeCoverage references a node outside nodes.json", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: {
        ...OVERVIEW,
        themeCoverage: [{ bookKey: "advantage", key: "bad", title: "坏主题", nodeCount: 1, nodeIds: ["n_does_not_exist"] }],
      },
    });
    renderPage();

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
    // AppShell chrome must survive the error, same contract as Task 5.
    expect(screen.getByRole("navigation")).toBeTruthy();
  });

  it("has no axe violations", async () => {
    stubFetch();
    renderPage();
    await screen.findByText("优势谈判");

    (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void }).toHaveNoViolations();
  });
});
