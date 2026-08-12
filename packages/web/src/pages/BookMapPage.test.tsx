import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { resetLocalSourceCache } from "../data/local-source-availability.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { BookMapPage, loader } from "./BookMapPage.js";

// The desktop graph toggle mounts a real `<ReactFlow>` (via BookKnowledgeCanvas); jsdom needs the
// same measurement polyfills as KnowledgeCanvas.test.tsx or every node stays "uninitialized" and
// no edge ever renders. See that file for why each of these is needed.
vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  return { ...actual, useReactFlow: () => ({ fitView: vi.fn() }) };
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

const LOCAL_SOURCE_ROOT_INDEX = { books: [{ bookKey: BOOK_KEY, path: `books/${BOOK_KEY}/index.json` }] };
const LOCAL_SOURCE_BOOK_INDEX = {
  bookKey: BOOK_KEY,
  localSourceFingerprint: "lsrc_7f21a9", // matches BOOK.localSourceFingerprint below — the "ready" happy path.
  chapters: [
    { chapterKey: "ch01", title: "第一章", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` },
    { chapterKey: "ch02", title: "第二章", path: "chapters/ch02.json", sha256: `sha256:${"b".repeat(64)}` },
  ],
};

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
  schemaVersion: 3,
  key: BOOK_KEY,
  displayIndex: 1,
  title: "优势谈判",
  fullTitle: "优势谈判完整书名",
  author: "Roger Dawson",
  language: "zh-CN",
  focusSummary: "s",
  colorToken: "book-1",
  localSourceFingerprint: "lsrc_7f21a9",
  outline: [
    { chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" },
    { chapterKey: "ch02", title: "第二章", order: 2, digestPath: null, digestState: "unavailable" },
  ],
  themes: [
    { key: "opening", title: "开局策略", summary: "开局动作说明。它用于验证单书地图主题摘要。", nodeIds: ["n_2", "n_1"] }, // deliberately not id-sorted
    { key: "deadlock", title: "僵局处理", summary: "僵局处理说明。它用于验证单书地图主题摘要。", nodeIds: ["n_3"] },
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
  if (url === "/local-sources/index.json") return okResponse(LOCAL_SOURCE_ROOT_INDEX);
  if (url === `/local-sources/books/${BOOK_KEY}/index.json`) return okResponse(LOCAL_SOURCE_BOOK_INDEX);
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

beforeEach(() => {
  resetLocalSourceCache();
  stubMatchMedia(true); // desktop placement by default; NodeDetails' own placement logic has dedicated tests.
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
      [`/data/books/${BOOK_KEY}.json`]: { ...BOOK, outline: [...BOOK.outline, { chapterKey: "ch03", title: "第三章", order: 3, digestPath: null, digestState: "unavailable" }] },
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
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("link", { name: /全部 Collections|all Collections/i }))
      .toHaveAttribute("href", "/collections");
    expect(screen.queryByRole("navigation")).toBeNull();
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

  it("fails closed when an edge touching this book's nodes references a node missing from nodes.json", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/edges.json`]: [{ ...EDGES[0], to: "n_missing" }],
    });
    renderPage();

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });
});

describe("BookMapPage — view=cards|graph toggle", () => {
  // Only this block mounts a real <ReactFlow> (via BookKnowledgeCanvas/MobileKnowledgeCanvas), so
  // these measurement polyfills stay scoped here rather than in the file's top-level beforeEach —
  // a blanket offsetWidth/offsetHeight/getBoundingClientRect override on every element in the DOM
  // is exactly the kind of global side effect that can silently change unrelated NodeDetails tests
  // in this same file.
  beforeEach(() => {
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
  });

  const GRAPH_READY_BOOK = {
    ...BOOK,
    internalEdgeIds: ["e_1"],
    canvas: {
      layout: "containers" as const,
      groups: [
        { id: "g1", key: "group-a", bookKey: BOOK_KEY, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
        { id: "g2", key: "theme-a", bookKey: BOOK_KEY, parentGroupId: "g1", title: "主题 A", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_1", "n_2", "n_3"] },
      ],
      positions: { n_1: { x: 0, y: 0 }, n_2: { x: 400, y: 0 }, n_3: { x: 800, y: 0 } },
      edgeIds: ["e_1"],
    },
  };

  it("defaults to the cards view and normalizes an invalid view value away via replace", async () => {
    stubFetch({ [`/data/books/${BOOK_KEY}.json`]: GRAPH_READY_BOOK });
    const router = renderPage(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}?view=not-a-real-view`);

    await screen.findAllByTestId("theme-node-grid");
    expect(router.state.location.search).toBe("");
    expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}`);
  });

  it("gives each view-toggle button a visible hint explaining what it shows, without folding that hint into the button's accessible name", async () => {
    stubFetch({ [`/data/books/${BOOK_KEY}.json`]: GRAPH_READY_BOOK });
    renderPage();

    await screen.findAllByTestId("theme-node-grid");
    const cardsButton = screen.getByRole("button", { name: "主题卡片" });
    const graphButton = screen.getByRole("button", { name: "图形结构" });

    expect(cardsButton).toHaveTextContent("按主题浏览全部知识点");
    expect(graphButton).toHaveTextContent("看知识点之间怎么串起来");
    // The hint is a description, not part of the name — "主题卡片" must stay an exact match on
    // its own, otherwise every getByRole({ name: "主题卡片" }) query above would already be broken.
    expect(cardsButton).toHaveAccessibleDescription("按主题浏览全部知识点");
    expect(graphButton).toHaveAccessibleDescription("看知识点之间怎么串起来");
  });

  it("switches to the graph view on desktop via push, keeping Back available", async () => {
    const user = userEvent.setup();
    stubFetch({ [`/data/books/${BOOK_KEY}.json`]: GRAPH_READY_BOOK });
    const router = renderPage();

    await screen.findAllByTestId("theme-node-grid");
    await user.click(screen.getByRole("button", { name: "图形结构" }));

    // setSearchParams() re-runs the route loader before committing; give that async round trip
    // a tick before asserting on the DOM it produces.
    await vi.waitFor(() => {
      expect(document.querySelector('[data-id="n_1"]')).toBeTruthy();
      expect(screen.queryByTestId("theme-node-grid")).toBeNull();
    });
    expect(router.state.location.search).toBe("?view=graph");

    router.navigate(-1);
    await vi.waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("degrades to the mobile track/relation-card layout instead of mounting .react-flow", async () => {
    const user = userEvent.setup();
    stubMatchMedia(false);
    stubFetch({ [`/data/books/${BOOK_KEY}.json`]: GRAPH_READY_BOOK });
    renderPage();

    await screen.findAllByTestId("theme-node-grid");
    await user.click(screen.getByRole("button", { name: "图形结构" }));

    await vi.waitFor(() => expect(screen.getByTestId("mobile-knowledge-canvas")).toBeTruthy());
    expect(document.querySelector(".react-flow")).toBeNull();
  });

  it("disables the graph toggle and forces the cards view whenever a chapter is selected", async () => {
    stubFetch({ [`/data/books/${BOOK_KEY}.json`]: GRAPH_READY_BOOK });
    const router = renderPage(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}?view=graph&chapter=ch01`);

    // The cards view itself renders on the very first pass (showGraph is already false), but the
    // ?view=graph cleanup is a separate effect-triggered replace() that re-runs the loader — it
    // can still be in flight once the grid appears, so wait for it alongside the DOM.
    await screen.findAllByTestId("theme-node-grid");
    await vi.waitFor(() => expect(router.state.location.search).not.toContain("view=graph"));
    expect(screen.getByRole("button", { name: "图形结构" })).toBeDisabled();
  });

  it("still renders every node with an honest empty relations state when the book has zero internal edges", async () => {
    const user = userEvent.setup();
    stubFetch({
      [`/data/books/${BOOK_KEY}.json`]: {
        ...GRAPH_READY_BOOK,
        internalEdgeIds: [],
        canvas: { ...GRAPH_READY_BOOK.canvas, edgeIds: [] },
      },
    });
    renderPage();

    await screen.findAllByTestId("theme-node-grid");
    await user.click(screen.getByRole("button", { name: "图形结构" }));

    await vi.waitFor(() => {
      expect(document.querySelector('[data-id="n_1"]')).toBeTruthy();
      expect(document.querySelector('[data-id="n_2"]')).toBeTruthy();
      expect(document.querySelector('[data-id="n_3"]')).toBeTruthy();
      expect(screen.getByTestId("canvas-relations-empty")).toBeTruthy();
    });
    expect(document.querySelector(".react-flow__edge")).toBeNull();
  });
});

describe("BookMapPage — NodeDetails", () => {
  it("opens with title, summary, disclaimer, type/provenance/book, a same-book relation, and an immediately visible portable quote", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);

    // The theme grid stays rendered behind the Overlay, so every assertion below is scoped to
    // the dialog — several of these strings (provenance label, book title, node titles) also
    // appear in the underlying KnowledgeNodeCard grid and would otherwise match twice.
    // setSearchParams() re-runs the route's loader before committing the new location, so a bare
    // getByRole here can race ahead of the dialog actually mounting — findByRole waits for it.
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("node-details-title")).toHaveTextContent("开局定价");
    expect(within(dialog).getByTestId("node-details-summary")).toHaveTextContent("开局定价 概要");
    expect(within(dialog).getByText("概要为 AI 生成，不是原文引用。")).toBeTruthy();
    expect(within(dialog).getByText("方法")).toBeTruthy();
    expect(within(dialog).getByText("作者观点")).toBeTruthy();
    expect(within(dialog).getByText("优势谈判")).toBeTruthy();

    // e_1: n_1 --followed_by--> n_2, so opening n_1 shows an outgoing structural relation to n_2.
    const relations = within(dialog).getByTestId("node-details-relations");
    expect(within(relations).getByText("指向")).toBeTruthy();
    expect(within(relations).getByText("书内顺序：接续")).toBeTruthy();
    expect(within(relations).getByText("拒绝首次报价")).toBeTruthy();

    // Portable quote for n_1's only source (advantage/s1) is visible without any extra click.
    expect(within(dialog).getByText("q1")).toBeTruthy();
  });

  it("shows an honest empty state when the open node has zero relations", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderPage();

    const [card] = await screen.findAllByRole("button", { name: /暂时搁置争议/ });
    await user.click(card!);

    expect(await screen.findByTestId("node-details-no-relations")).toHaveTextContent("暂无关联知识点");
  });

  it("clicking a same-book relation swaps to that node's details via push, not replace", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "拒绝首次报价" }));

    // setSearchParams() re-runs the loader before the new location commits, and the dialog itself
    // stays mounted across the swap (same Overlay, new node), so a bare getByRole wouldn't fail —
    // it would just read stale content. Wait for the title to actually catch up alongside the URL.
    await vi.waitFor(() => {
      expect(within(screen.getByRole("dialog")).getByTestId("node-details-title")).toHaveTextContent("拒绝首次报价");
      expect(router.state.location.search).toContain("node=n_2");
    });
  });

  it("closes via the close button using replace", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "关闭" }));

    await vi.waitFor(() => {
      expect(router.state.location.search).not.toContain("node");
      expect(screen.queryByTestId("node-details-title")).toBeNull();
    });
  });

  it("corrects an invalid node param with replace and never renders NodeDetails", async () => {
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}?node=does-not-exist`);

    await screen.findByText("优势谈判");
    expect(screen.queryByTestId("node-details-title")).toBeNull();
    expect(router.state.location.search).toBe("");
  });

  it("history journey: open, Escape, then Back does not reopen it", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);
    await screen.findByTestId("node-details-title");
    await vi.waitFor(() => expect(router.state.location.search).toContain("node=n_1"));

    await user.keyboard("{Escape}");
    await vi.waitFor(() => {
      expect(router.state.location.search).not.toContain("node");
      expect(screen.queryByTestId("node-details-title")).toBeNull();
    });

    router.navigate(-1);
    await vi.waitFor(() => {
      expect(router.state.location.search).not.toContain("node");
      expect(screen.queryByTestId("node-details-title")).toBeNull();
    });
  });

  it("history journey: browser Back after opening closes it naturally", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);
    expect(await screen.findByTestId("node-details-title")).toBeTruthy();

    router.navigate(-1);

    await vi.waitFor(() => expect(screen.queryByTestId("node-details-title")).toBeNull());
    expect(router.state.location.search).not.toContain("node");
  });

  it("history journey: a direct ?node= deep link closes back onto the same book page instead of navigating away", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}?node=n_1`);

    expect(await screen.findByTestId("node-details-title")).toHaveTextContent("开局定价");
    await user.click(screen.getByRole("button", { name: "关闭" }));

    await vi.waitFor(() => expect(screen.queryByTestId("node-details-title")).toBeNull());
    expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}`);
    expect(router.state.location.search).toBe("");
  });

  it("enables both full-text entry points once the local source probe resolves ready", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);

    const expandButton = await screen.findByRole("button", { name: "展开前后文" });
    await vi.waitFor(() => expect(expandButton).toBeEnabled());
    expect(screen.getByRole("link", { name: "查看本章" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/sources?book=${BOOK_KEY}&chapter=ch01&source=advantage%2Fs1`,
    );
  });

  it("disables both full-text entry points and explains why when the local source root is unavailable", async () => {
    const user = userEvent.setup();
    stubFetch({ "/local-sources/index.json": { books: [] } });
    renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);

    await screen.findByText("完整原文仅在本地可用。");
    expect(screen.getByRole("button", { name: "展开前后文" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "查看本章" })).toBeDisabled();
  });

  it("disables both full-text entry points and explains why the local source fingerprint doesn't match", async () => {
    const user = userEvent.setup();
    stubFetch({
      [`/local-sources/books/${BOOK_KEY}/index.json`]: { ...LOCAL_SOURCE_BOOK_INDEX, localSourceFingerprint: "lsrc_stale00" },
    });
    renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);

    await screen.findByText("本地原文版本不匹配，请重新生成。");
    expect(screen.getByRole("button", { name: "展开前后文" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "查看本章" })).toBeDisabled();
  });

  it("disables both full-text entry points and reports corruption, not unavailability, on a malformed local source index", async () => {
    const user = userEvent.setup();
    stubFetch({
      // Violates localSourceBookIndexSchema's cross-field refine (path must equal
      // chapters/<chapterKey>.json) — a genuine schema failure, not just an absent/empty book.
      [`/local-sources/books/${BOOK_KEY}/index.json`]: {
        ...LOCAL_SOURCE_BOOK_INDEX,
        chapters: [{ ...LOCAL_SOURCE_BOOK_INDEX.chapters[0], path: "chapters/wrong-chapter.json" }],
      },
    });
    renderPage();

    const [firstCard] = await screen.findAllByRole("button", { name: /开局定价/ });
    await user.click(firstCard!);

    await screen.findByText("本地来源数据损坏，请重新生成。");
    expect(screen.getByRole("button", { name: "展开前后文" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "查看本章" })).toBeDisabled();
  });
});
