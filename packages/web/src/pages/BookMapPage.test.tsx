import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { BookMapPage, loader } from "./BookMapPage.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

const ROUTE_KEY = "negotiation-strategy--a13f2c";
const BOOK_KEY = "advantage";

const COLLECTION = {
  id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  name: "谈判策略",
  description: "d",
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

function makeNode(id: string, title: string, sourceKeys: string[]) {
  return {
    id,
    type: "method",
    title,
    summary: `${title} 概要`,
    bookKey: BOOK_KEY,
    sourceKeys,
    provenance: "author_explicit",
    titleSource: "author_term",
  };
}

const NODES = [
  makeNode("n_1", "开局定价", ["advantage/s1"]),
  makeNode("n_2", "拒绝首次报价", ["advantage/s2"]),
  makeNode("n_3", "暂时搁置争议", ["advantage/s3"]),
];

const EDGES = [
  {
    id: "e_1",
    from: "n_1",
    to: "n_2",
    type: "followed_by",
    explanation: "解释",
    evidenceSourceKeys: ["advantage/s1"],
    provenance: "agent_curated",
    crossBook: false,
  },
];

const SOURCES = [
  { key: "advantage/s1", bookKey: BOOK_KEY, chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q1", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1 }, referencedByNodeIds: ["n_1"] },
  { key: "advantage/s2", bookKey: BOOK_KEY, chapterKey: "ch01", anchorIds: ["pa_2"], quote: "q2", display: { chapterLabel: "第一章", paragraphStart: 2, paragraphEnd: 2 }, referencedByNodeIds: ["n_2"] },
  { key: "advantage/s3", bookKey: BOOK_KEY, chapterKey: "ch02", anchorIds: ["pa_3"], quote: "q3", display: { chapterLabel: "第二章", paragraphStart: 1, paragraphEnd: 1 }, referencedByNodeIds: ["n_3"] },
];

const MINIMAL_CANVAS = {
  layout: "containers" as const,
  groups: [
    { id: "g1", key: "group-a", bookKey: BOOK_KEY, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g2", key: "group-b", bookKey: BOOK_KEY, parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
  ],
  positions: {},
  edgeIds: [],
};

const BOOK = {
  schemaVersion: 1,
  key: BOOK_KEY,
  displayIndex: 1,
  title: "优势谈判",
  author: "Roger Dawson",
  language: "zh-CN",
  focusSummary: "s",
  colorToken: "book-1",
  localSourceFingerprint: "lsrc_7f21a9",
  outline: [
    { chapterKey: "ch01", title: "第一章", order: 1 },
    { chapterKey: "ch02", title: "第二章", order: 2 },
  ],
  themes: [
    { key: "opening", title: "开局策略", nodeIds: ["n_2", "n_1"] }, // deliberately not id-sorted
    { key: "deadlock", title: "僵局处理", nodeIds: ["n_3"] },
  ],
  nodeIds: ["n_1", "n_2", "n_3"],
  internalEdgeIds: [],
  canvas: MINIMAL_CANVAS,
};

function fetchRouter(url: string): FakeResponse {
  if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return okResponse(COLLECTION);
  if (url === `/data/books/${BOOK_KEY}.json`) return okResponse(BOOK);
  if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return okResponse(NODES);
  if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return okResponse(EDGES);
  if (url === `/data/collections/${ROUTE_KEY}/sources.json`) return okResponse(SOURCES);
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

function renderPage(initialPath = `/collections/${ROUTE_KEY}/books/${BOOK_KEY}`) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <AppShell />,
        children: [
          {
            path: "collections/:routeKey/books/:bookKey",
            Component: BookMapPage,
            loader,
            errorElement: <RouteErrorPage />,
          },
          { path: "collections/:routeKey/sources", element: <div data-testid="dest-sources" /> },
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

describe("BookMapPage", () => {
  it("renders every book.nodeIds exactly once, grouped and ordered by themes[].nodeIds", async () => {
    stubFetch();
    renderPage();

    const groups = await screen.findAllByTestId("theme-node-grid");
    expect(groups).toHaveLength(2);

    // First theme group ("开局策略") lists n_2 before n_1, exactly as declared — theme.nodeIds
    // order, not node id order or declaration order in nodes.json.
    const firstGroupTitles = within(groups[0]!)
      .getAllByTestId("node-title")
      .map((el) => el.textContent);
    expect(firstGroupTitles).toEqual(["拒绝首次报价", "开局定价"]);

    const secondGroupTitles = within(groups[1]!)
      .getAllByTestId("node-title")
      .map((el) => el.textContent);
    expect(secondGroupTitles).toEqual(["暂时搁置争议"]);

    // Every book.nodeIds appears exactly once across the whole page.
    const allTitles = screen.getAllByTestId("node-title").map((el) => el.textContent);
    expect(allTitles.sort()).toEqual(["开局定价", "拒绝首次报价", "暂时搁置争议"].sort());
  });

  it("still renders fully when the book has internalEdgeIds, without drawing any lines between cards", async () => {
    stubFetch({
      [`/data/books/${BOOK_KEY}.json`]: { ...BOOK, internalEdgeIds: ["e_1"] },
    });
    renderPage();

    expect(await screen.findAllByTestId("node-title")).toHaveLength(3);
    // No SVG/line-drawing markup of any kind — edges are loaded for Task 11, never rendered here.
    expect(document.querySelector("svg")).toBeNull();
    expect(document.querySelector("[data-edge-id]")).toBeNull();
  });

  it("shows the desktop outline and a mobile outline toggle button", async () => {
    stubFetch();
    renderPage();

    await screen.findByText("优势谈判");
    const outlines = screen.getAllByTestId("book-outline");
    expect(outlines.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "查看原书目录" })).toBeTruthy();
  });

  it("opens the outline overlay on mobile toggle, and selecting a chapter closes it", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderPage();
    await screen.findByText("优势谈判");

    await user.click(screen.getByRole("button", { name: "查看原书目录" }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    const chapterButtonsInDialog = within(screen.getByRole("dialog")).getAllByRole("button", { name: "第一章" });
    await user.click(chapterButtonsInDialog[0]!);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("filters to matching cards, in theme order, when a chapter is selected via the URL", async () => {
    stubFetch();
    renderPage(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}?chapter=ch01`);

    const titles = await screen.findAllByTestId("node-title");
    expect(titles.map((el) => el.textContent)).toEqual(["拒绝首次报价", "开局定价"]);
    expect(screen.getByTestId("chapter-title")).toHaveTextContent("第一章");
  });

  it("updates the URL to ?chapter=<key> when a chapter is clicked in the outline", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage();
    await screen.findByText("优势谈判");

    const desktopOutline = screen.getAllByTestId("book-outline")[0]!;
    await user.click(within(desktopOutline).getByRole("button", { name: "第二章" }));

    expect(router.state.location.search).toBe("?chapter=ch02");
  });

  it("shows an honest empty state for a chapter with no matching knowledge cards, but still offers the full-chapter link", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/sources.json`]: SOURCES.map((source) =>
        source.chapterKey === "ch02" ? { ...source, chapterKey: "ch01" } : source,
      ),
      [`/data/books/${BOOK_KEY}.json`]: { ...BOOK, outline: [...BOOK.outline, { chapterKey: "ch03", title: "第三章", order: 3 }] },
    });
    renderPage(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}?chapter=ch03`);

    expect(await screen.findByTestId("theme-node-grid-empty")).toHaveTextContent("本章暂无已策展知识点");
    expect(screen.getByRole("link", { name: "查看完整章节" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/sources?book=${BOOK_KEY}&chapter=ch03`,
    );
  });

  it("corrects an invalid chapter param with replace, shows a one-time notice, and never fetches local sources", async () => {
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}?chapter=does-not-exist`);

    expect(await screen.findByTestId("invalid-chapter-notice")).toBeTruthy();
    // All three nodes show, matching "cleared filter" behaviour.
    expect(await screen.findAllByTestId("node-title")).toHaveLength(3);
    expect(router.state.location.search).toBe("");
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0] as string);
    expect(fetchCalls.some((url) => url.startsWith("/local-sources"))).toBe(false);
  });

  it("sets ?node=<id> when a knowledge card is opened", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage();
    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);

    expect(router.state.location.search).toContain("node=n_1");
  });

  it("rejects a bookKey that fetches fine on its own but is not a member of this collection, with a 404 inside AppShell", async () => {
    // A book that resolves successfully (unlike a completely unknown key, which would already
    // fail earlier at the fetch itself) but was never declared in this Collection's bookKeys —
    // e.g. a book published under a different Collection. Only the explicit membership check
    // catches this.
    const orphanBook = { ...BOOK, key: "orphan-book" };
    stubFetch({ "/data/books/orphan-book.json": orphanBook });
    renderPage(`/collections/${ROUTE_KEY}/books/orphan-book`);

    expect(await screen.findByText("找不到这个页面")).toBeTruthy();
    expect(screen.getByRole("navigation")).toBeTruthy();
  });

  it("fails closed when book.nodeIds references a node missing from nodes.json", async () => {
    stubFetch({
      [`/data/books/${BOOK_KEY}.json`]: { ...BOOK, nodeIds: [...BOOK.nodeIds, "n_missing"] },
    });
    renderPage();

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });

  it("fails closed when a node's sourceKeys reference a source missing from sources.json", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/nodes.json`]: [
        ...NODES.slice(0, 2),
        makeNode("n_3", "暂时搁置争议", ["advantage/does-not-exist"]),
      ],
    });
    renderPage();

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });
});
