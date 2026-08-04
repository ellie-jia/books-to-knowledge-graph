import { render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { AppShell } from "./AppShell.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "../pages/RouteErrorPage.js";
import { CollectionWorkspaceLayout, loader } from "./CollectionWorkspaceLayout.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function notFoundResponse(): FakeResponse {
  return { ok: false, status: 404, json: () => Promise.reject(new Error("should not be called")) };
}

const MULTI_BOOK_ROUTE = "negotiation-strategy--a13f2c";
const SINGLE_BOOK_ROUTE = "single-book--f00009";

const MULTI_BOOK_ENTRY = {
  collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  routeKey: MULTI_BOOK_ROUTE,
  name: "谈判策略",
  description: "d",
  books: [
    { bookKey: "advantage", title: "优势谈判" },
    { bookKey: "harvard", title: "哈佛商学院谈判课" },
  ],
  bookCount: 2,
  presentationCount: 8,
  crossBookEdgeCount: 4,
  hasSkill: true,
};

const SINGLE_BOOK_ENTRY = {
  ...MULTI_BOOK_ENTRY,
  routeKey: SINGLE_BOOK_ROUTE,
  books: [{ bookKey: "advantage", title: "优势谈判" }],
  bookCount: 1,
  crossBookEdgeCount: 0,
  hasSkill: false,
};

const SKILL_MANIFEST = {
  key: "negotiation-strategy",
  name: "谈判策略",
  collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  sourceBookKeys: ["advantage", "harvard"],
  skillBrowsePath: `dist/skills/${MULTI_BOOK_ROUTE}`,
  entryFile: "SKILL.md",
  files: [{ path: "SKILL.md", mediaType: "text/markdown" }],
  moduleKeys: [],
};

function stubFetch(router: (url: string) => FakeResponse) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => router(url)),
  );
}

function renderAt(initialPath: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <AppShell />,
        children: [
          {
            id: "collection-workspace",
            path: "collections/:routeKey",
            Component: CollectionWorkspaceLayout,
            loader,
            errorElement: <RouteErrorPage />,
            children: [
              { index: true, element: <div data-testid="child-overview" /> },
              { path: "books/:bookKey", element: <div data-testid="child-book" /> },
              { path: "connections", element: <div data-testid="child-connections" /> },
              { path: "graph", element: <div data-testid="child-graph" /> },
              { path: "explore/:viewKey", element: <div data-testid="child-explore" /> },
              { path: "skill", element: <div data-testid="child-skill" /> },
              { path: "sources", element: <div data-testid="child-sources" /> },
            ],
          },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

beforeAll(async () => {
  await i18nReady;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CollectionWorkspaceLayout", () => {
  it("renders the fixed nav order and the Outlet's child content for a multi-book collection", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}`);

    expect(await screen.findByTestId("child-overview")).toBeTruthy();
    const workspaceNav = screen.getByRole("group", { name: /Collection 导航|Collection navigation/i });
    const primaryNav = screen.getByRole("navigation", { name: /主导航|Primary navigation/i });
    const labels = [...workspaceNav.querySelectorAll("a")].map((a) => a.textContent);
    // 单书地图只从概览书籍卡进入；工作区导航保留 Collection 级入口。
    expect(labels).toEqual(["概览", "书间关联", "探索", "Collection Skill", "来源"]);
    expect(primaryNav).toContainElement(workspaceNav);
    expect([...primaryNav.querySelectorAll("a")].map((a) => a.textContent)).toEqual([
      "Collections",
      "概览",
      "书间关联",
      "探索",
      "Collection Skill",
      "来源",
    ]);
    expect(workspaceNav).not.toHaveTextContent("谈判策略");
    expect(workspaceNav).not.toHaveTextContent("优势谈判");
    expect(workspaceNav).not.toHaveTextContent("哈佛商学院谈判课");
  });

  it("uses the canonical Book Map as the current home item for a single-book collection", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [SINGLE_BOOK_ENTRY] });
      return notFoundResponse();
    });
    renderAt(`/collections/${SINGLE_BOOK_ROUTE}/books/advantage`);

    await screen.findByTestId("child-book");
    expect(screen.queryByRole("link", { name: "书间关联" })).toBeNull();
    expect(screen.queryByRole("link", { name: "探索" })).toBeNull();
    expect(screen.queryByRole("link", { name: "优势谈判" })).toBeNull();
    expect(screen.queryByRole("link", { name: "概览" })).toBeNull();
    expect(screen.getByRole("link", { name: "单书知识地图" })).toHaveAttribute(
      "href",
      `/collections/${SINGLE_BOOK_ROUTE}/books/advantage`,
    );
    expect(screen.getByRole("link", { name: "单书知识地图" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "来源" })).toBeTruthy();
  });

  it("hides the Skill nav item when hasSkill is false", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [SINGLE_BOOK_ENTRY] });
      return notFoundResponse();
    });
    renderAt(`/collections/${SINGLE_BOOK_ROUTE}`);

    await screen.findByTestId("child-overview");
    expect(screen.queryByRole("link", { name: "Collection Skill" })).toBeNull();
  });

  it("reports corruption rather than silently hiding Skill when hasSkill is true but skill.json fails to load", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      return notFoundResponse(); // skill.json 404s even though hasSkill=true
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}`);

    expect(await screen.findByRole("link", { name: "返回 Collections" })).toBeTruthy();
    expect(screen.queryByTestId("child-overview")).toBeNull();
  });

  it("returns a 404 route error for an unknown routeKey rather than rendering a blank workspace", async () => {
    stubFetch(() => okResponse({ schemaVersion: 1, collections: [] }));
    renderAt("/collections/does-not-exist--000000");

    expect(await screen.findByRole("link", { name: "返回 Collections" })).toBeTruthy();
  });

  it("marks the active nav item with aria-current=page", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/connections`);

    await screen.findByTestId("child-connections");
    expect(screen.getByRole("link", { name: "书间关联" })).toHaveAttribute("aria-current", "page");
  });

  it("keeps Explore current across canonical explore deep links", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/explore/knowledge-canvas`);

    await screen.findByTestId("child-explore");
    expect(screen.getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", "page");
  });

  it("does not render a dead explore link when a multi-book entry has zero presentations", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") {
        return okResponse({ schemaVersion: 1, collections: [{ ...MULTI_BOOK_ENTRY, presentationCount: 0 }] });
      }
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}`);

    await screen.findByTestId("child-overview");
    expect(screen.queryByRole("link", { name: "探索" })).toBeNull();
    // Connections stays independent of presentationCount — it has its own honest empty state.
    expect(screen.getByRole("link", { name: "书间关联" })).toBeTruthy();
  });
});
