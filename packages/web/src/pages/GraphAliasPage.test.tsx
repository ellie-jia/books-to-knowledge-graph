import { render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { GraphAliasPage, loader } from "./GraphAliasPage.js";

beforeAll(async () => {
  await i18nReady;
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

const MULTI_BOOK_COLLECTION = {
  id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  name: "谈判策略",
  description: "d",
  slug: "negotiation-strategy",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "negotiation-strategy",
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  bookKeys: ["advantage", "harvard"],
  defaultCanvasPresetKey: "decision-authority",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

const SINGLE_BOOK_COLLECTION = { ...MULTI_BOOK_COLLECTION, bookKeys: ["advantage"] };

const KNOWLEDGE_PRESENTATION = {
  schemaVersion: 2,
  key: "knowledge-canvas",
  type: "canvas",
  routeKey: ROUTE_KEY,
  layoutFingerprint: "lay_abc123",
  presets: [
    {
      key: "full-graph",
      kind: "full-graph",
      guide: null,
      title: "完整全景",
      reason: "r",
      priority: 0,
      requiredForRelease: true,
      groups: [
        { id: "g1", key: "book-advantage", bookKey: "advantage", parentGroupId: null, title: "b", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
        { id: "g2", key: "t", bookKey: "advantage", parentGroupId: "g1", title: "t", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_1"] },
      ],
      focusNodeIds: [],
      highlightEdgeIds: [],
      layoutEdgeIds: [],
      supportLinks: [],
      positions: { n_1: { x: 0, y: 0 } },
      fitNodeIds: ["n_1"],
      fitPadding: 48,
      dimNonFocus: false,
      quickAccess: true,
    },
  ],
};

function stubFetch(overrides: Record<string, unknown> = {}) {
  const routes: Record<string, unknown> = {
    [`/data/collections/${ROUTE_KEY}/collection.json`]: MULTI_BOOK_COLLECTION,
    [`/data/collections/${ROUTE_KEY}/knowledge-canvas.json`]: KNOWLEDGE_PRESENTATION,
    ...overrides,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => (url in routes ? okResponse(routes[url]) : notFoundResponse())),
  );
}

function renderAliasAt(initialEntries: string[], initialIndex = initialEntries.length - 1) {
  const router = createMemoryRouter(
    [
      { path: "/prior", element: <p>prior page</p> },
      {
        path: "/collections/:routeKey/graph",
        errorElement: <RouteErrorPage />,
        loader,
        Component: GraphAliasPage,
      },
      { path: "/collections/:routeKey/books/:bookKey", element: <p>book map</p> },
      { path: "/collections/:routeKey/explore/:viewKey", element: <p>explore page</p> },
    ],
    { initialEntries, initialIndex },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("GraphAliasPage", () => {
  it("replaces to the lone book's graph view for a single-book collection", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/collection.json`]: SINGLE_BOOK_COLLECTION });
    const router = renderAliasAt([`/collections/${ROUTE_KEY}/graph`]);

    expect(await screen.findByText("book map")).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/books/advantage`);
    expect(router.state.location.search).toBe("?view=graph");
  });

  it("replaces to the full-graph preset for a multi-book collection, even though defaultCanvasPresetKey points elsewhere", async () => {
    stubFetch();
    const router = renderAliasAt([`/collections/${ROUTE_KEY}/graph`]);

    expect(await screen.findByText("explore page")).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/explore/knowledge-canvas`);
    expect(router.state.location.search).toBe("?preset=full-graph");
  });

  it("uses history replace: Back from the alias returns to the page before it, not to /graph", async () => {
    stubFetch();
    const router = renderAliasAt(["/prior", `/collections/${ROUTE_KEY}/graph`], 1);
    await screen.findByText("explore page");

    router.navigate(-1);
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/prior"));
  });

  it("fails closed inside RouteErrorPage when the collection route key doesn't exist", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/collection.json`]: undefined });
    vi.stubGlobal("fetch", vi.fn(async () => notFoundResponse()));
    renderAliasAt([`/collections/${ROUTE_KEY}/graph`]);

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });
});
