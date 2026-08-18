import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter, type LoaderFunctionArgs } from "react-router-dom";
import type { Collection, ViewIndex } from "@bkg/schema";
import { ExploreIndexPage, loader } from "./ExploreIndexPage.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { i18nReady } from "../i18n/index.js";

beforeAll(async () => { await i18nReady; });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const routeKey = "fixture--f00001";
const collection: Collection = {
  id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  name: "Fixture Collection",
  description: "占位。",
  slug: "fixture",
  routeKey,
  contentLocale: "zh-CN",
  skillName: "fixture",
  skillBrowsePath: `dist/skills/${routeKey}`,
  bookKeys: ["book-a", "book-b"],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 2,
};

function entry(overrides: Partial<ViewIndex["entries"][number]> = {}): ViewIndex["entries"][number] {
  return {
    viewKey: "knowledge-canvas",
    presetKey: "full-graph",
    type: "canvas",
    kind: "full-graph",
    title: "完整全景",
    priority: 0,
    requiredForRelease: true,
    quickAccess: true,
    conclusion: null,
    reason: "完整。",
    bookKeys: ["book-a", "book-b"],
    nodeIds: [],
    nodeCount: 0,
    relationTypes: [],
    ...overrides,
  } as ViewIndex["entries"][number];
}

const viewIndex: ViewIndex = {
  schemaVersion: 2,
  routeKey,
  books: [
    { bookKey: "book-a", title: "Alpha", displayIndex: 1 },
    { bookKey: "book-b", title: "Beta", displayIndex: 2 },
  ],
  totalNodeCount: 6,
  entries: [
    entry(),
    ...Array.from({ length: 6 }, (_, index) => entry({ presetKey: `layered-${index + 1}`, kind: "layered", title: `跨书主题 ${index + 1}`, priority: index + 1, conclusion: "跨书结论。", reason: "跨书比较。", nodeIds: [`n-${index + 1}`], nodeCount: 1 })),
    ...Array.from({ length: 6 }, (_, index) => entry({ presetKey: `question-${index + 1}`, kind: "common-question", title: `问题探索 ${index + 1}`, priority: index + 7, conclusion: "问题结论。", reason: "问题探索。", nodeIds: [`n-${index + 1}`], nodeCount: 1 })),
    ...Array.from({ length: 6 }, (_, index) => entry({ viewKey: `method-${index + 1}`, presetKey: null, type: "method-chain", kind: null, title: `方法路径 ${index + 1}`, priority: index + 13, conclusion: "方法结论。", reason: "方法路径。", bookKeys: ["book-b"], nodeIds: [`n-${index + 1}`], nodeCount: 1, quickAccess: false })),
  ],
};

function ok(body: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function renderPage(path = `/collections/${routeKey}/explore`) {
  const router = createMemoryRouter([
    { path: "/collections/:routeKey/explore", loader, Component: ExploreIndexPage, errorElement: <RouteErrorPage /> },
  ], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

function invokeLoader() {
  return loader({
    params: { routeKey },
    request: new Request(`http://localhost/collections/${routeKey}/explore`),
    context: undefined,
  } as unknown as LoaderFunctionArgs);
}

describe("ExploreIndexPage", () => {
  it("loads only collection.json and views/index.json and keeps facets in the URL", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.endsWith("/collection.json")) return ok(collection);
      if (url.endsWith("/views/index.json")) return ok(viewIndex);
      throw new Error(`unexpected fetch: ${url}`);
    }));
    const router = renderPage();
    expect(await screen.findByTestId("page-explore-index")).toBeTruthy();
    expect(screen.getByTestId("explore-index-view-count")).toHaveTextContent("18");
    expect(screen.getByTestId("explore-index-covered-count")).toHaveTextContent("6 / 6");
    expect(screen.getAllByText("001", { selector: ".explore-topic-row-number" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "重置全部筛选" })).toBeTruthy();
    expect(calls).toEqual([
      `/data/collections/${routeKey}/collection.json`,
      `/data/collections/${routeKey}/views/index.json`,
    ]);
    expect(screen.getAllByRole("link", { name: /跨书主题/ })).toHaveLength(5);
    expect(screen.getAllByRole("link", { name: /问题探索/ })).toHaveLength(5);

    const user = userEvent.setup();
    const crossBookSection = screen.getByRole("heading", { name: "跨书主题" }).closest("section")!;
    await user.click(within(crossBookSection).getByRole("button", { name: "展开其余 1 个" }));
    expect(screen.getAllByRole("link", { name: /跨书主题/ })).toHaveLength(6);
    await user.click(screen.getByRole("button", { name: "收起" }));
    expect(screen.getAllByRole("link", { name: /跨书主题/ })).toHaveLength(5);
    await user.click(screen.getByRole("checkbox", { name: "跨书主题" }));
    expect(router.state.location.search).toBe("?kind=cross-book");
  });

  it("supports URL-backed search, reset focus, and cross-facet intersection", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/collection.json") ? ok(collection) : ok(viewIndex)));
    const router = renderPage(`/collections/${routeKey}/explore?q=跨书&kind=cross-book&book=book-a`);
    expect(await screen.findByText("跨书主题 1")).toBeTruthy();
    expect(screen.getByRole("status")).toHaveTextContent("6");
    expect(screen.getByTestId("explore-index-view-count")).toHaveTextContent("6");
    expect(screen.getByTestId("explore-index-covered-count")).toHaveTextContent("6 / 6");
    const user = userEvent.setup();
    const search = screen.getByPlaceholderText("搜索问题、概念或书名，例如「僵局」「流程」「ICAP」");
    await user.clear(search);
    fireEvent.change(search, { target: { value: "跨书主题 1" } });
    await waitFor(() => expect(screen.getByTestId("explore-index-view-count")).toHaveTextContent("1"));
    expect(screen.getByTestId("explore-index-covered-count")).toHaveTextContent("1 / 6");
    await user.click(screen.getByRole("button", { name: "重置全部筛选" }));
    expect(search).toHaveFocus();
    expect(router.state.location.search).toBe("");
  });

  it("rejects a Collection whose routeKey does not match the URL before redirecting", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/collection.json")
      ? ok({ ...collection, routeKey: "other--f00002", skillBrowsePath: "dist/skills/other--f00002" })
      : ok(viewIndex)));
    await expect(invokeLoader()).rejects.toThrow("collection.json：routeKey 与 URL 不一致");
  });

  it("rejects a ViewIndex whose routeKey does not match the URL", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/collection.json")
      ? ok(collection)
      : ok({ ...viewIndex, routeKey: "other--f00002" })));
    await expect(invokeLoader()).rejects.toThrow("views/index.json：routeKey 与 URL 不一致");
  });
});
