import { render, screen, within } from "@testing-library/react";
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

const EXPLORE_DATA = {
  kind: "dataset" as const,
  collection: { defaultCanvasPresetKey: "decision-authority" },
  knowledgePresentation: {
    presets: [
      { key: "full-graph", title: "知识全景" },
      { key: "decision-authority", title: "决策权专题" },
    ],
  },
  viewIndex: {
    entries: [
      { type: "canvas", presetKey: "full-graph" },
      { type: "canvas", presetKey: "decision-authority" },
      { type: "method-chain", presetKey: null },
    ],
  },
  chain: null,
};

const SKILL_MANIFEST = {
  schemaVersion: 4 as const,
  key: "negotiation-strategy",
  name: "谈判策略",
  collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  sourceBookKeys: ["advantage", "harvard"],
  skillBrowsePath: `dist/skills/${MULTI_BOOK_ROUTE}`,
  entryFile: "SKILL.md",
  files: [
    { path: "SKILL.md", mediaType: "text/markdown" },
    { path: "agents/openai.yaml", mediaType: "application/yaml" },
    { path: "books/index.md", mediaType: "text/markdown" },
    { path: "catalog.md", mediaType: "text/markdown" },
    { path: "catalog/index.json", mediaType: "application/json" },
    { path: "glossary/index.md", mediaType: "text/markdown" },
    { path: "modules/index.md", mediaType: "text/markdown" },
    { path: "playbooks/index.md", mediaType: "text/markdown" },
    { path: "references/index.json", mediaType: "application/json" },
  ],
  moduleKeys: [],
  modules: [],
  mode: "multi_book" as const,
  capabilities: { fullChapterKnowledge: false, authoredReasoningModules: false, portableSourceQuotes: true, localSourceResolution: true, groundedQuestionAnswering: true, evidenceInsufficiency: true, crossBookRelations: true, crossBookComparison: true },
  catalogPath: "catalog/index.json", moduleIndexPath: "modules/index.md", bookIndexPath: "books/index.md",
  glossaryIndexPath: "glossary/index.md", playbookIndexPath: "playbooks/index.md", sourceIndexPath: "references/index.json",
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
              {
                // Mirrors routes.tsx's real "book-map" id — AppShell looks it up by id to read
                // `book.title` for the nested breadcrumb's second segment.
                id: "book-map",
                path: "books/:bookKey",
                loader: ({ params }) => ({
                  book: { title: params.bookKey === "advantage" ? "优势谈判" : "哈佛商学院谈判课" },
                }),
                element: <div data-testid="child-book" />,
              },
              { path: "connections", element: <div data-testid="child-connections" /> },
              { path: "graph", element: <div data-testid="child-graph" /> },
              { id: "explore-index", path: "explore", element: <div data-testid="child-explore-index" /> },
              {
                id: "explore",
                path: "explore/:viewKey",
                loader: ({ params }) => params.viewKey === "opening-moves"
                  ? { ...EXPLORE_DATA, chain: { title: "从困境诊断到双方体面收场" } }
                  : EXPLORE_DATA,
                element: <div data-testid="child-explore" />,
              },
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
    const workspaceNav = screen.getByRole("navigation", { name: /Collection 导航|Collection navigation/i });
    const labels = [...workspaceNav.querySelectorAll("a")].map((a) => a.textContent);
    // 单书地图只从概览书籍卡进入；工作区导航保留 Collection 级入口。
    expect(labels).toEqual(["概览", "书间关联", "探索", "Collection Skill", "来源"]);
    expect(screen.getByRole("link", { name: /全部 Collections|all Collections/i })).toHaveAttribute(
      "href",
      "/collections",
    );
    expect(screen.queryByRole("link", { name: "Collections" })).toBeNull();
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

    expect(await screen.findByRole("link", { name: "返回全部 Collections" })).toBeTruthy();
    expect(screen.queryByTestId("child-overview")).toBeNull();
  });

  it("returns a 404 route error for an unknown routeKey rather than rendering a blank workspace", async () => {
    stubFetch(() => okResponse({ schemaVersion: 1, collections: [] }));
    renderAt("/collections/does-not-exist--000000");

    expect(await screen.findByRole("link", { name: "返回全部 Collections" })).toBeTruthy();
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

  it("normalizes trailing slashes when marking workspace navigation current", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/graph/`);

    await screen.findByTestId("child-graph");
    expect(screen.getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", "location");
  });

  it("keeps Explore current across canonical explore deep links", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/explore/knowledge-canvas?preset=full-graph`);

    await screen.findByTestId("child-explore");
    expect(screen.getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", "location");
  });

  it("marks the bare Explore index as the workspace page", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/explore`);

    await screen.findByTestId("child-explore-index");
    expect(screen.getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "探索" })).toHaveAttribute("href", `/collections/${MULTI_BOOK_ROUTE}/explore`);
  });

  it("does not render a breadcrumb on an ordinary top-level workspace page", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/connections`);

    await screen.findByTestId("child-connections");
    expect(screen.queryByRole("navigation", { name: /当前位置|Breadcrumb/i })).toBeNull();
  });

  it("renders the Overview breadcrumb link and appends the open book inside its Book Map", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/books/advantage`);

    await screen.findByTestId("child-book");
    const breadcrumb = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(within(breadcrumb).getByRole("link", { name: "概览" })).toHaveAttribute(
      "href",
      `/collections/${MULTI_BOOK_ROUTE}`,
    );
    expect(within(breadcrumb).getByText("优势谈判")).toHaveAttribute("aria-current", "page");
  });

  it("keeps Overview current in the tab row itself while viewing any book's map in a multi-book collection", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/books/advantage`);

    await screen.findByTestId("child-book");
    // Book Map isn't one of the five tabs (it's only reached from a book card on Overview), so
    // without this every tab used to go dark the moment a book was open — Overview staying
    // current here is what tells the user which of the five sections they're still inside.
    const overviewLink = within(screen.getByRole("navigation", { name: /Collection 导航|Collection navigation/i }))
      .getByRole("link", { name: "概览" });
    expect(overviewLink).toHaveAttribute("href", `/collections/${MULTI_BOOK_ROUTE}`);
    expect(overviewLink).toHaveAttribute("aria-current", "location");
  });

  it("marks a guided Canvas preset as nested and renders its breadcrumb", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/explore/knowledge-canvas?preset=decision-authority`);

    await screen.findByTestId("child-explore");
    const breadcrumb = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(breadcrumb).toHaveTextContent("探索");
    expect(breadcrumb).toHaveTextContent("决策权专题");
    expect(within(screen.getByRole("navigation", { name: /Collection 导航|Collection navigation/i }))
      .getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", "location");
  });

  it("marks a MethodChain as nested and renders its authored title", async () => {
    stubFetch((url) => {
      if (url === "/data/index.json") return okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_ENTRY] });
      if (url === `/data/collections/${MULTI_BOOK_ROUTE}/skill.json`) return okResponse(SKILL_MANIFEST);
      return notFoundResponse();
    });
    renderAt(`/collections/${MULTI_BOOK_ROUTE}/explore/opening-moves`);

    await screen.findByTestId("child-explore");
    const breadcrumb = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(breadcrumb).toHaveTextContent("从困境诊断到双方体面收场");
    expect(within(screen.getByRole("navigation", { name: /Collection 导航|Collection navigation/i }))
      .getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", "location");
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
