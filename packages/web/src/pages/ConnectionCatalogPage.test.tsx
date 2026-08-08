import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { ConnectionCatalogPage, loader } from "./ConnectionCatalogPage.js";

beforeAll(async () => {
  await i18nReady;
});

beforeEach(() => {
  stubMatchMedia(true); // desktop by default; the one narrow-viewport test overrides this itself.
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function notFoundResponse(): FakeResponse {
  return { ok: false, status: 404, json: () => Promise.reject(new Error("should not be called")) };
}

const ROUTE_KEY = "negotiation-strategy--a13f2c";

const COLLECTION = {
  id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  name: "谈判策略",
  description: "d",
  slug: "negotiation-strategy",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "negotiation-strategy",
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  bookKeys: ["advantage", "harvard", "getting-to-yes"],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

const SINGLE_BOOK_COLLECTION = { ...COLLECTION, bookKeys: ["advantage"] };

function makeBook(key: string, displayIndex: number, title: string, nodeId: string) {
  return {
    schemaVersion: 2,
    key,
    displayIndex,
    title,
    fullTitle: `${title}完整书名`,
    author: "作者",
    language: "zh-CN",
    focusSummary: "s",
    colorToken: `book-${displayIndex}`,
    localSourceFingerprint: "lsrc_7f21a9",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [],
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

const BOOKS = [
  makeBook("advantage", 1, "优势谈判", "n_a1"),
  makeBook("harvard", 2, "哈佛商学院谈判课", "n_h1"),
  makeBook("getting-to-yes", 3, "谈判力", "n_g1"),
];

function makeNode(id: string, title: string, bookKey: string) {
  return {
    id,
    type: "method",
    title,
    summary: "概要",
    bookKey,
    sourceKeys: [`${bookKey}/s`],
    provenance: "author_explicit",
    titleSource: "author_term",
  };
}

const NODES = [
  makeNode("n_a1", "识别谈判僵局", "advantage"),
  makeNode("n_h1", "聚焦利益而非立场", "harvard"),
  makeNode("n_g1", "扩大蛋糕", "getting-to-yes"),
];

function makeEdge(id: string, from: string, to: string) {
  return {
    id,
    from,
    to,
    type: "supports" as const,
    explanation: "跨书印证。",
    evidenceSourceKeys: ["advantage/s", "harvard/s"],
    provenance: "agent_curated" as const,
    crossBook: true,
  };
}

const EDGES = [makeEdge("e_1", "n_a1", "n_h1"), makeEdge("e_2", "n_h1", "n_g1")];

function connection(overrides: Record<string, unknown>) {
  return {
    connectionKey: "c1",
    edgeId: "e_1",
    title: "困境破局的具体抓手",
    type: "complementary_combination",
    explanation: "互补说明。",
    bookKeys: ["advantage", "harvard"],
    nodeIds: ["n_a1", "n_h1"],
    target: { type: "canvas", viewKey: "knowledge-canvas", presetKey: "decision-authority" },
    ...overrides,
  };
}

const CONNECTIONS = [
  connection({ connectionKey: "c1", edgeId: "e_1", type: "complementary_combination", bookKeys: ["advantage", "harvard"], nodeIds: ["n_a1", "n_h1"] }),
  connection({ connectionKey: "c2", edgeId: "e_2", title: "扩大共同利益", type: "supports", bookKeys: ["harvard", "getting-to-yes"], nodeIds: ["n_h1", "n_g1"], target: null }),
];

const OVERVIEW = {
  schemaVersion: 1,
  routeKey: ROUTE_KEY,
  themeCoverage: [],
  connections: CONNECTIONS,
  recommendedConnectionKeys: ["c1"],
};

function fetchRouter(url: string): FakeResponse {
  if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return okResponse(COLLECTION);
  if (url === `/data/books/advantage.json`) return okResponse(BOOKS[0]);
  if (url === `/data/books/harvard.json`) return okResponse(BOOKS[1]);
  if (url === `/data/books/getting-to-yes.json`) return okResponse(BOOKS[2]);
  if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return okResponse(NODES);
  if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return okResponse(EDGES);
  if (url === `/data/collections/${ROUTE_KEY}/views/overview.json`) return okResponse(OVERVIEW);
  return notFoundResponse();
}

function stubFetch(overrides: Record<string, unknown> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => (url in overrides ? okResponse(overrides[url]) : fetchRouter(url))),
  );
}

function renderAt(initialPath: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/collections/:routeKey/connections",
        Component: ConnectionCatalogPage,
        loader,
        errorElement: <RouteErrorPage />,
      },
      { path: "/collections/:routeKey/books/:bookKey", element: <p>book map</p> },
    ],
    { initialEntries: [initialPath] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("ConnectionCatalogPage", () => {
  it("lists every published connection with its title, node endpoints, and target button", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/connections`);

    const cards = await screen.findAllByTestId("connection-catalog-card");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText("困境破局的具体抓手")).toBeTruthy();
    expect(within(cards[0]!).getByText(/识别谈判僵局/)).toBeTruthy();
    expect(within(cards[0]!).getByText(/聚焦利益而非立场/)).toBeTruthy();
    expect(within(cards[0]!).getByRole("link")).toBeTruthy();
    // c2's target is null — an honest message, never a fake link.
    expect(within(cards[1]!).getByTestId("connection-catalog-no-target")).toBeTruthy();
  });

  it("filters to connections matching ANY selected relation type", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/connections`);
    await screen.findAllByTestId("connection-catalog-card");

    await user.click(screen.getByRole("checkbox", { name: "提供佐证" }));

    await vi.waitFor(() => {
      const cards = screen.getAllByTestId("connection-catalog-card");
      expect(cards).toHaveLength(1);
      expect(within(cards[0]!).getByText("扩大共同利益")).toBeTruthy();
    });
    expect(router.state.location.search).toBe("?type=supports");
  });

  it("filters to connections where EITHER selected book participates", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/connections`);
    await screen.findAllByTestId("connection-catalog-card");

    await user.click(screen.getByRole("checkbox", { name: "优势谈判" }));

    await vi.waitFor(() => {
      const cards = screen.getAllByTestId("connection-catalog-card");
      expect(cards).toHaveLength(1);
      expect(within(cards[0]!).getByText("困境破局的具体抓手")).toBeTruthy();
    });
  });

  it("combines type and book filters with AND, and Back restores the previous filter", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/connections`);
    await screen.findAllByTestId("connection-catalog-card");

    await user.click(screen.getByRole("checkbox", { name: "提供佐证" }));
    await vi.waitFor(() => expect(router.state.location.search).toBe("?type=supports"));

    await user.click(screen.getByRole("checkbox", { name: "优势谈判" }));
    await vi.waitFor(() => {
      // supports ∧ advantage matches neither connection (c1 is advantage but not supports; c2 is
      // supports but not advantage) — an honest empty-filtered state, not a silent fallback.
      expect(screen.queryAllByTestId("connection-catalog-card")).toHaveLength(0);
      expect(screen.getByTestId("connection-catalog-no-matches")).toBeTruthy();
    });

    router.navigate(-1);
    await vi.waitFor(() => expect(router.state.location.search).toBe("?type=supports"));
  });

  it("clearing the filter restores every connection in the original Compiler order", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/connections?type=supports`);
    await vi.waitFor(() => expect(screen.getAllByTestId("connection-catalog-card")).toHaveLength(1));

    await user.click(screen.getByRole("button", { name: "清空筛选" }));

    await vi.waitFor(() => {
      const cards = screen.getAllByTestId("connection-catalog-card");
      expect(cards.map((card) => within(card).getByTestId("connection-catalog-title").textContent)).toEqual([
        "困境破局的具体抓手",
        "扩大共同利益",
      ]);
    });
  });

  it("removes an unrecognized ?type value via replace instead of silently matching nothing", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/connections?type=not-a-real-type`);

    await screen.findAllByTestId("connection-catalog-card");
    await vi.waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("removes a ?book value outside this collection via replace", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/connections?book=not-in-collection`);

    await screen.findAllByTestId("connection-catalog-card");
    await vi.waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("shows an empty state with book navigation, generating no fabricated relations, when there are zero connections", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/views/overview.json`]: { ...OVERVIEW, connections: [], recommendedConnectionKeys: [] } });
    renderAt(`/collections/${ROUTE_KEY}/connections`);

    expect(await screen.findByTestId("connection-catalog-empty")).toBeTruthy();
    expect(screen.queryAllByTestId("connection-catalog-card")).toHaveLength(0);
    // BookSummaryCard's own link text is just "查看单书地图" — the title lives in a sibling
    // heading, so assert on the three book-map links' count and each book's own title heading.
    expect(screen.getByText("优势谈判")).toBeTruthy();
    expect(screen.getByText("哈佛商学院谈判课")).toBeTruthy();
    expect(screen.getByText("谈判力")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "查看单书地图" })).toHaveLength(3);
    expect(screen.queryByText("优势谈判完整书名")).toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("replaces to the lone book's map for a single-book collection instead of rendering the catalogue", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/collection.json`]: SINGLE_BOOK_COLLECTION });
    const router = renderAt(`/collections/${ROUTE_KEY}/connections`);

    expect(await screen.findByText("book map")).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/books/advantage`);
  });

  it("fails closed when a connection references an edge missing from edges.json", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/overview.json`]: {
        ...OVERVIEW,
        connections: [connection({ connectionKey: "bad", edgeId: "e_missing" })],
      },
    });
    renderAt(`/collections/${ROUTE_KEY}/connections`);

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });

  it("degrades to a collapsed filter panel on narrow viewports", async () => {
    stubMatchMedia(false);
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/connections`);
    await screen.findAllByTestId("connection-catalog-card");

    expect(screen.queryByRole("checkbox", { name: "提供佐证" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "筛选" }));
    expect(screen.getByRole("checkbox", { name: "提供佐证" })).toBeTruthy();
  });
});
