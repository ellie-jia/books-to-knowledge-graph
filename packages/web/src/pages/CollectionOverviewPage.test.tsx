import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { graphAliasTarget } from "../explore/explore-routing.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { CollectionOverviewPage, loader } from "./CollectionOverviewPage.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

const ROUTE_KEY = "negotiation-strategy--a13f2c";
const BOOK_KEYS = Array.from({ length: 9 }, (_, index) => `book-${index + 1}`);

const COLLECTION = {
  id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  name: "谈判策略",
  description: "比较九本谈判书在策略节奏、利益分析、信息获取与决策结构上的互补方法。",
  slug: "negotiation-strategy",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "negotiation-strategy",
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  bookKeys: BOOK_KEYS,
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 2,
};

const NODES = BOOK_KEYS.map((bookKey, index) => ({
  id: `n_node_${index + 1}`,
  type: index % 2 === 0 ? "method" : "principle",
  title: `知识点 ${index + 1}`,
  summary: `知识点 ${index + 1} 的摘要。`,
  bookKey,
  sourceKeys: [`${bookKey}/s1`],
  provenance: "author_explicit",
  titleSource: "author_term",
}));

function makeEdge(index: number, from: string, to: string, type: string) {
  return {
    id: `e_${index}`,
    from,
    to,
    type,
    explanation: `关系 ${index} 的解释。`,
    evidenceSourceKeys: ["book-1/s1", "book-2/s1"],
    provenance: "agent_curated",
    crossBook: true,
  };
}

const EDGES = [
  makeEdge(1, "n_node_1", "n_node_2", "complementary_combination"),
  makeEdge(2, "n_node_3", "n_node_4", "shared_domain"),
  makeEdge(3, "n_node_5", "n_node_6", "supports"),
  makeEdge(4, "n_node_7", "n_node_8", "diverges"),
  makeEdge(5, "n_node_1", "n_node_2", "supports"),
  makeEdge(6, "n_node_1", "n_node_2", "supports"),
];

const OVERVIEW = {
  schemaVersion: 2,
  routeKey: ROUTE_KEY,
  themeCoverage: BOOK_KEYS.map((bookKey, index) => ({
    bookKey,
    key: `theme-${index + 1}`,
    title: `主题 ${index + 1}`,
    summary: `主题 ${index + 1} 的作者摘要。`,
    nodeCount: 1,
    nodeIds: [`n_node_${index + 1}`],
  })),
  connections: [
    {
      connectionKey: "connection-1",
      edgeId: "e_1",
      title: "关系标题 1",
      type: "complementary_combination",
      explanation: "关系解释 1。",
      bookKeys: ["book-1", "book-2"],
      nodeIds: ["n_node_1", "n_node_2"],
      target: { type: "canvas", viewKey: "knowledge-canvas", presetKey: "bridge-1" },
    },
    {
      connectionKey: "connection-2",
      edgeId: "e_2",
      title: "关系标题 2",
      type: "shared_domain",
      explanation: "关系解释 2。",
      bookKeys: ["book-3", "book-4"],
      nodeIds: ["n_node_3", "n_node_4"],
      target: null,
    },
    {
      connectionKey: "connection-3",
      edgeId: "e_3",
      title: "关系标题 3",
      type: "supports",
      explanation: "关系解释 3。",
      bookKeys: ["book-5", "book-6"],
      nodeIds: ["n_node_5", "n_node_6"],
      target: { type: "method-chain", viewKey: "opening-moves", presetKey: null },
    },
    {
      connectionKey: "connection-4",
      edgeId: "e_4",
      title: "关系标题 4",
      type: "diverges",
      explanation: "关系解释 4。",
      bookKeys: ["book-7", "book-8"],
      nodeIds: ["n_node_7", "n_node_8"],
      target: null,
    },
  ],
  // The overview page must not use this field for presentation order.
  recommendedConnectionKeys: ["connection-4", "connection-3"],
};

const MINIMAL_CANVAS = {
  layout: "containers" as const,
  groups: [
    { id: "g_a", key: "group-a", bookKey: "book-1", parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g_b", key: "group-b", bookKey: "book-2", parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
  ],
  positions: {},
  edgeIds: [],
};

function makeBook(index: number, overrides: Partial<Record<string, unknown>> = {}) {
  const key = BOOK_KEYS[index - 1]!;
  return {
    schemaVersion: 3,
    key,
    displayIndex: index,
    title: `短标题 ${index}`,
    fullTitle: `短标题 ${index}：完整的书名 ${index}`,
    author: `作者 ${index}`,
    language: "zh-CN",
    focusSummary: `这本书的重点摘要 ${index}。`,
    colorToken: `book-${index}`,
    localSourceFingerprint: `lsrc_book${index}`,
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [{ key: `theme-${index}`, title: `主题 ${index}`, summary: `主题 ${index} 的作者摘要。`, nodeIds: [`n_node_${index}`] }],
    nodeIds: [`n_node_${index}`],
    internalEdgeIds: [],
    canvas: MINIMAL_CANVAS,
    ...overrides,
  };
}

const BOOKS = BOOK_KEYS.map((_, index) => makeBook(index + 1));

function fetchRouter(url: string): FakeResponse {
  if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return okResponse(COLLECTION);
  if (url === `/data/collections/${ROUTE_KEY}/views/overview.json`) return okResponse(OVERVIEW);
  if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return okResponse(NODES);
  if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return okResponse(EDGES);
  const bookMatch = url.match(new RegExp(`^/data/collections/${ROUTE_KEY}/books/(book-[1-9])\\.json$`));
  if (bookMatch) return okResponse(BOOKS[Number(bookMatch[1]!.slice(5)) - 1]);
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
  it("renders a fixed reading order for all nine books without horizontal pagination", async () => {
    stubFetch();
    renderPage();

    const shelf = await screen.findByTestId("overview-book-shelf");
    const sheets = within(shelf).getAllByTestId("overview-book-sheet");
    expect(sheets).toHaveLength(9);
    expect(sheets.map((sheet) => sheet.getAttribute("data-book-key"))).toEqual(BOOK_KEYS);
    expect(shelf.querySelector('[role="slider"]')).toBeNull();
    expect(shelf.querySelector('[aria-orientation="horizontal"]')).toBeNull();
    expect(within(shelf).queryByRole("button", { name: /上一本|下一本|previous|next/i })).toBeNull();
  });

  it("uses the strict overview model instead of accepting an ad hoc-valid payload", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: {
        ...OVERVIEW,
        themeCoverage: OVERVIEW.themeCoverage.map((theme, index) => index === 0 ? { ...theme, summary: "绕过模型的摘要" } : theme),
      },
    });
    renderPage();

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
    expect(screen.queryByTestId("page-overview")).toBeNull();
  });

  it("composes the hero in reading order with model-derived tally and canonical panorama link", async () => {
    stubFetch();
    renderPage();

    const page = await screen.findByTestId("page-overview");
    expect(within(page).getByText("概览")).toBeTruthy();
    expect(within(page).getByRole("heading", { name: "谈判策略" })).toBeTruthy();
    expect(within(page).getByRole("heading", { name: "这些书为什么放在一起" })).toBeTruthy();
    expect(within(page).getByTestId("collection-overview-tally")).toHaveTextContent("9");
    expect(within(page).getByTestId("collection-overview-tally")).toHaveTextContent("9 个知识点");
    expect(within(page).getByRole("link", { name: /知识全景/ })).toHaveAttribute("href", graphAliasTarget(ROUTE_KEY));
  });

  it("shows degraded status as an isolated-count fact", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/collection.json`]: {
        ...COLLECTION,
        sourceMaintenanceStatus: { state: "degraded", isolatedNodeCount: 3, messageKey: "collection.sourceChanged" },
      },
    });
    renderPage();

    expect(await screen.findByText(/3 个知识点因原文来源变化暂时不可用/)).toBeTruthy();
    expect(screen.queryByText(/passed|failed|候选|评分/i)).toBeNull();
  });

  it("keeps theme disclosure inline, exact, and independently collapsible per book", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderPage();

    const firstSheet = (await screen.findAllByTestId("overview-book-sheet"))[0]!;
    const theme = within(firstSheet).getByRole("button", { name: /主题 1/ });
    expect(within(firstSheet).queryByText("主题 1 的作者摘要。", { selector: "p" })).not.toBeVisible();

    await user.click(theme);
    expect(theme).toHaveAttribute("aria-expanded", "true");
    expect(within(firstSheet).getByText("主题 1 的作者摘要。", { selector: "p" })).toBeVisible();

    await user.click(theme);
    expect(theme).toHaveAttribute("aria-expanded", "false");
    expect(within(firstSheet).getByText("主题 1 的作者摘要。", { selector: "p" })).not.toBeVisible();
  });

  it("renders the first four relationships in authority order, not recommendation order", async () => {
    stubFetch();
    renderPage();

    const rows = await screen.findAllByTestId("overview-connection-row");
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.getAttribute("data-connection-key"))).toEqual([
      "connection-1",
      "connection-2",
      "connection-3",
      "connection-4",
    ]);
    expect(screen.queryByRole("link", { name: /Connections/i })).toBeNull();
  });

  it("expands and collapses a relationship preview after four rows", async () => {
    const user = userEvent.setup();
    const extraConnections = Array.from({ length: 2 }, (_, index) => ({
      connectionKey: `connection-${index + 5}`,
      edgeId: `e_${index + 5}`,
      title: `关系标题 ${index + 5}`,
      type: "supports",
      explanation: `关系解释 ${index + 5}。`,
      bookKeys: ["book-1", "book-2"],
      nodeIds: ["n_node_1", "n_node_2"],
      target: null,
    }));
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: {
        ...OVERVIEW,
        connections: [...OVERVIEW.connections, ...extraConnections],
      },
    });
    renderPage();

    expect(await screen.findAllByTestId("overview-connection-row")).toHaveLength(4);
    const expand = screen.getByRole("button", { name: "展开其余 2 条" });
    await user.click(expand);
    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(6);
    const collapse = screen.getByRole("button", { name: "收起" });
    await user.click(collapse);
    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(4);
  });

  it("uses exact curated targets and leaves null targets without fabricated links", async () => {
    stubFetch();
    renderPage();

    const rows = await screen.findAllByTestId("overview-connection-row");
    expect(within(rows[0]!).getByRole("link", { name: /关系标题 1/ })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=bridge-1`,
    );
    expect(within(rows[1]!).queryByRole("link")).toBeNull();
    expect(within(rows[1]!).getByTestId("overview-connection-no-target")).toBeTruthy();
  });

  it("shows the honest empty relationship state", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: { ...OVERVIEW, connections: [] },
    });
    renderPage();

    expect(await screen.findByTestId("overview-connection-empty")).toHaveTextContent("暂无可靠的跨书关系。");
    expect(screen.getAllByTestId("overview-book-sheet")).toHaveLength(9);
  });

  it("redirects a single-book collection to its book map and never renders the overview", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/collection.json`]: { ...COLLECTION, bookKeys: ["book-1"] },
    });
    renderPage();

    expect(await screen.findByTestId("dest-book")).toBeTruthy();
    expect(screen.queryByTestId("page-overview")).toBeNull();
  });

  it("has no axe violations", async () => {
    stubFetch();
    renderPage();
    await screen.findByTestId("page-overview");

    (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void }).toHaveNoViolations();
  });
});
