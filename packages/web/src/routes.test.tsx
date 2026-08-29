import { render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { routes } from "./routes.js";
import { DIST_DATA_BASE, LOCAL_SOURCES_BASE } from "./data-paths.js";
import { stubMatchMedia } from "./hooks/match-media.test-support.js";
import { i18nReady } from "./i18n/index.js";

beforeAll(async () => {
  await i18nReady;
});

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function notFoundResponse(): FakeResponse {
  return { ok: false, status: 404, json: () => Promise.reject(new Error("should not be called")) };
}

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

class FakeResizeObserver {
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    this.callback(
      [{ target, contentRect: { x: 0, y: 0, width: 1000, height: 700, top: 0, left: 0, bottom: 700, right: 1000, toJSON: () => ({}) } } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}

class FakeDOMMatrixReadOnly {
  m22 = 1;
  constructor(_transform?: string) {}
}

/** Only the one test that mounts a real <ReactFlow> needs these — see KnowledgeCanvas.test.tsx. */
function stubReactFlowMeasurements(): void {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("DOMMatrixReadOnly", FakeDOMMatrixReadOnly);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, width: 260, height: 96, top: 0, left: 0, bottom: 96, right: 260, toJSON: () => ({}),
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    const parsed = Number.parseFloat(this.style.width);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1000;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    const parsed = Number.parseFloat(this.style.height);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 700;
  });
}

describe("routes", () => {
  it("lands on the collection list, backed by a real loader against /data/index.json", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [] })),
    );
    renderAt("/collections");
    expect(await screen.findByTestId("page-collection-list")).toBeTruthy();
    // Empty collections list renders the shared empty state (Task 6), not a blank page.
    expect(await screen.findByText("还没有 Collection")).toBeTruthy();
  });

  it("redirects the root to the collection list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [] })),
    );
    renderAt("/");
    expect(await screen.findByTestId("page-collection-list")).toBeTruthy();
  });

  it("routes the canvas through the unified explore page, nested inside the workspace nav", async () => {
    stubMatchMedia(true);
    stubReactFlowMeasurements();
    const routeKey = "fixture-collection--f00001";
    const book = (key: string, nodeId: string) => ({
      schemaVersion: 3,
      key,
      displayIndex: key === "alpha" ? 1 : 2,
      title: key === "alpha" ? "Alpha" : "Beta",
      fullTitle: key === "alpha" ? "Alpha Full Title" : "Beta Full Title",
      author: "author",
      language: "zh-CN",
      focusSummary: "s",
      colorToken: key === "alpha" ? "book-1" : "book-2",
      localSourceFingerprint: "lsrc_7f21a9",
      outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
      themes: [{
        key: key === "alpha" ? "theme-a" : "theme-b",
        title: key === "alpha" ? "主题 A" : "主题 B",
        summary: key === "alpha" ? "主题 A 摘要。" : "主题 B 摘要。",
        nodeIds: [nodeId],
      }],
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
    });
    const node = (id: string, bookKey: string) => ({
      id,
      type: "method",
      title: id,
      summary: "概要",
      bookKey,
      sourceKeys: [`${bookKey}/s1`],
      provenance: "author_explicit",
      titleSource: "author_term",
    });
    const source = (bookKey: string, nodeId: string) => ({
      key: `${bookKey}/s1`,
      bookKey,
      chapterKey: "ch01",
      anchorIds: ["pa_1"],
      quote: "q",
      display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null },
      referencedByNodeIds: [nodeId],
    });
    const presetGroups = [
      { id: "g1", key: "book-alpha", bookKey: "alpha", parentGroupId: null, title: "Alpha", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
      { id: "g1s", key: "theme-a", bookKey: "alpha", parentGroupId: "g1", title: "主题 A", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_1"] },
      { id: "g2", key: "book-beta", bookKey: "beta", parentGroupId: null, title: "Beta", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
      { id: "g2s", key: "theme-b", bookKey: "beta", parentGroupId: "g2", title: "主题 B", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_2"] },
    ];
    const knowledgePresentation = {
      schemaVersion: 2,
      key: "knowledge-canvas",
      type: "canvas",
      routeKey,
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
          groups: presetGroups,
          focusNodeIds: [],
          highlightEdgeIds: [],
          layoutEdgeIds: [],
          supportLinks: [],
          positions: { n_1: { x: 0, y: 0 }, n_2: { x: 400, y: 0 } },
          fitNodeIds: ["n_1", "n_2"],
          fitPadding: 48,
          dimNonFocus: false,
          quickAccess: true,
        },
      ],
    };
    const viewIndex = {
      schemaVersion: 2,
      routeKey,
      books: [
        { bookKey: "alpha", title: "Alpha", displayIndex: 1 },
        { bookKey: "beta", title: "Beta", displayIndex: 2 },
      ],
      totalNodeCount: 2,
      entries: [
        {
          viewKey: "knowledge-canvas",
          presetKey: "full-graph",
          type: "canvas" as const,
          kind: "full-graph" as const,
          title: "完整全景",
          priority: 0,
          requiredForRelease: true,
          quickAccess: true,
          conclusion: null,
          reason: "r",
          bookKeys: ["alpha", "beta"],
          nodeIds: ["n_1", "n_2"],
          nodeCount: 2,
          relationTypes: [],
        },
      ],
    };
    const fetchRouter: Record<string, unknown> = {
      "/data/index.json": {
        schemaVersion: 1,
        collections: [
          {
            collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
            routeKey,
            name: "Fixture",
            description: "d",
            books: [
              { bookKey: "alpha", title: "Alpha", displayIndex: 1, colorToken: "book-1" },
              { bookKey: "beta", title: "Beta", displayIndex: 2, colorToken: "book-2" },
            ],
            bookCount: 2,
            presentationCount: 1,
            crossBookEdgeCount: 1,
            hasSkill: false,
          },
        ],
      },
      [`/data/collections/${routeKey}/collection.json`]: {
        id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
        name: "Fixture",
        description: "d",
        slug: "fixture-collection",
        routeKey,
        contentLocale: "zh-CN",
        skillName: "fixture-collection",
        skillBrowsePath: "dist/skills/fixture-collection--f00001",
        bookKeys: ["alpha", "beta"],
        defaultCanvasPresetKey: "full-graph",
        sourceMaintenanceStatus: null,
        schemaVersion: 1,
      },
      [`/data/collections/${routeKey}/books/alpha.json`]: book("alpha", "n_1"),
      [`/data/collections/${routeKey}/books/beta.json`]: book("beta", "n_2"),
      [`/data/collections/${routeKey}/nodes.json`]: [node("n_1", "alpha"), node("n_2", "beta")],
      [`/data/collections/${routeKey}/edges.json`]: [],
      [`/data/collections/${routeKey}/sources.json`]: [source("alpha", "n_1"), source("beta", "n_2")],
      [`/data/collections/${routeKey}/knowledge-canvas.json`]: knowledgePresentation,
      [`/data/collections/${routeKey}/views/index.json`]: viewIndex,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url in fetchRouter ? okResponse(fetchRouter[url]) : notFoundResponse())),
    );

    renderAt(`/collections/${routeKey}/explore/knowledge-canvas?preset=full-graph`);
    expect(await screen.findByTestId("page-explore")).toBeTruthy();
    expect(await screen.findByTestId("knowledge-panorama")).toBeTruthy();
    // The workspace nav (parent layout) still renders around the real page.
    expect(screen.getByRole("link", { name: "探索" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "跨书关系" })).toBeNull();
  });

  it("renders RouteErrorPage inside the AppShell chrome when a loader gets a 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => notFoundResponse()),
    );
    renderAt("/collections/does-not-exist--000000");
    expect(await screen.findByRole("banner")).toBeTruthy();
    expect(screen.getByRole("link", { name: /全部 Collections|all Collections/i })).toHaveAttribute(
      "href",
      "/collections",
    );
    expect(screen.queryByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toBeNull();
    expect(screen.queryByRole("navigation", { name: /当前位置|Breadcrumb/i })).toBeNull();
  });

  it("renders RouteErrorPage for a completely unmatched path, still inside AppShell", () => {
    renderAt("/this-path-does-not-exist");
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("link", { name: /全部 Collections|all Collections/i })).toHaveAttribute(
      "href",
      "/collections",
    );
    expect(screen.queryByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toBeNull();
    expect(screen.queryByRole("navigation", { name: /当前位置|Breadcrumb/i })).toBeNull();
  });

  it("renders Not Found in the workspace AppShell for the removed collection connections URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({
        schemaVersion: 1,
        collections: [{
          collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
          routeKey: "test-collection--abc123",
          name: "Test Collection",
          description: "d",
          books: [
            { bookKey: "book-a", title: "Book A", displayIndex: 1, colorToken: "book-1" },
            { bookKey: "book-b", title: "Book B", displayIndex: 2, colorToken: "book-2" },
          ],
          bookCount: 2,
          presentationCount: 0,
          crossBookEdgeCount: 0,
          hasSkill: false,
        }],
      })),
    );
    renderAt("/collections/test-collection--abc123/connections");

    expect(await screen.findByText("找不到这个页面")).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("link", { name: "返回全部 Collections" })).toHaveAttribute("href", "/collections");
    expect(screen.queryByTestId("page-collection-overview")).toBeNull();
    expect(screen.queryByTestId("knowledge-panorama")).toBeNull();
    expect(screen.queryByTestId("page-explore")).toBeNull();
    expect(screen.getByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toBeTruthy();
  });

  it("renders Not Found in the AppShell for the removed top-level connections URL", async () => {
    renderAt("/connections?type=supports&book=book-a");

    expect(await screen.findByText("找不到这个页面")).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("link", { name: "返回全部 Collections" })).toHaveAttribute("href", "/collections");
    expect(screen.queryByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toBeNull();
  });

  it("exposes every spec route", () => {
    const topLevel = routes[0]!.children ?? [];
    const workspace = topLevel.find((route) => route.path === "collections/:routeKey");
    const workspacePaths = (workspace?.children ?? [])
      .map((route) => route.path)
      .filter((path): path is string => path !== undefined)
      .map((path) => `collections/:routeKey/${path}`);
    const paths = [
      ...topLevel.map((route) => route.path).filter((path): path is string => path !== undefined),
      ...workspacePaths,
    ];
    expect(paths).toEqual(
      expect.arrayContaining([
        "collections",
        "collections/:routeKey",
        "collections/:routeKey/books/:bookKey",
        "collections/:routeKey/graph",
        "collections/:routeKey/explore",
        "collections/:routeKey/explore/:viewKey",
        "collections/:routeKey/skill",
        "collections/:routeKey/sources",
      ]),
    );
    expect(paths).not.toContain("collections/:routeKey/connections");
    expect(topLevel.some((route) => route.path === "skill" || route.path === "sources")).toBe(false);
    expect(workspace?.children?.some((route) => route.path === "skill")).toBe(true);
    expect(workspace?.children?.some((route) => route.path === "sources")).toBe(true);
  });

  it("nests the workspace's overview index route under collections/:routeKey", () => {
    const topLevel = routes[0]!.children ?? [];
    const workspace = topLevel.find((route) => route.path === "collections/:routeKey");
    expect(workspace?.children?.some((route) => route.index === true)).toBe(true);
  });

  it("gives the lazy Explore route a stable shell match id", () => {
    const root = routes[0]!;
    const workspace = root.children!.find((route) => route.id === "collection-workspace")!;
    const explore = workspace.children!.find((route) => route.path === "explore/:viewKey");
    expect(explore?.id).toBe("explore");
  });
});

describe("data paths", () => {
  it("separates publishable data from local-only sources", () => {
    expect(DIST_DATA_BASE).toBe("/data");
    expect(LOCAL_SOURCES_BASE).toBe("/local-sources");
    expect(LOCAL_SOURCES_BASE.startsWith(DIST_DATA_BASE)).toBe(false);
  });
});
