import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { resetLocalSourceCache } from "../data/local-source-availability.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { ExplorePage, loader } from "./ExplorePage.js";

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
  bookKeys: ["advantage", "harvard"],
  // Deliberately NOT full-graph, so "missing/invalid ?preset" tests are distinguishable from the
  // separate, hardcoded full-graph target that only the /graph alias uses.
  defaultCanvasPresetKey: "decision-authority",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

const SINGLE_BOOK_COLLECTION = { ...COLLECTION, bookKeys: ["advantage"] };

function makeNode(overrides: Record<string, unknown>) {
  return {
    type: "method",
    summary: "概要",
    sourceKeys: [],
    provenance: "author_explicit",
    titleSource: "author_term",
    ...overrides,
  };
}

const NODES = [
  makeNode({ id: "n_1", title: "识别谈判僵局", bookKey: "advantage", sourceKeys: ["advantage/s1"] }),
  makeNode({ id: "n_2", title: "聚焦利益而非立场", bookKey: "harvard", sourceKeys: ["harvard/s1"] }),
  makeNode({
    id: "n_9",
    title: "两本书共同强调的原则",
    bookKey: null,
    provenance: "ai_synthesis",
    supportedBy: ["n_1", "n_2"],
  }),
];

const EDGES = [
  {
    id: "e_1",
    from: "n_1",
    to: "n_2",
    type: "supports",
    explanation: "两本书在这一点上互相印证。",
    evidenceSourceKeys: ["advantage/s1", "harvard/s1"],
    provenance: "agent_curated",
    crossBook: true,
  },
];

const SOURCES = [
  { key: "advantage/s1", bookKey: "advantage", chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q1", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1 }, referencedByNodeIds: ["n_1"] },
  { key: "harvard/s1", bookKey: "harvard", chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q2", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1 }, referencedByNodeIds: ["n_2"] },
];

function makeBook(key: string, title: string, nodeId: string) {
  return {
    schemaVersion: 3,
    key,
    displayIndex: key === "advantage" ? 1 : 2,
    title,
    fullTitle: `${title}完整书名`,
    author: "作者",
    language: "zh-CN",
    focusSummary: "s",
    colorToken: key === "advantage" ? "book-1" : "book-2",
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

const BOOKS = [makeBook("advantage", "优势谈判", "n_1"), makeBook("harvard", "哈佛谈判术", "n_2")];

function presetGroups() {
  return [
    { id: "g1", key: "book-advantage", bookKey: "advantage", parentGroupId: null, title: "优势谈判", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g1s", key: "theme-a", bookKey: "advantage", parentGroupId: "g1", title: "主题 A", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_1"] },
    { id: "g2", key: "book-harvard", bookKey: "harvard", parentGroupId: null, title: "哈佛谈判术", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g2s", key: "theme-b", bookKey: "harvard", parentGroupId: "g2", title: "主题 B", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_2"] },
    { id: "g3", key: "synthesis", bookKey: null, parentGroupId: null, title: "综合", order: 3, kind: "convergence" as const, placement: null, nodeIds: ["n_9"] },
  ];
}

function makePreset(overrides: Record<string, unknown>) {
  return {
    reason: "r",
    requiredForRelease: true,
    groups: presetGroups(),
    focusNodeIds: [],
    highlightEdgeIds: ["e_1"],
    layoutEdgeIds: ["e_1"],
    supportLinks: [],
    positions: { n_1: { x: 0, y: 0 }, n_2: { x: 400, y: 0 }, n_9: { x: 200, y: 200 } },
    fitNodeIds: ["n_1", "n_2", "n_9"],
    fitPadding: 48,
    dimNonFocus: false,
    quickAccess: true,
    guide: {
      summary: "说明视图。",
      conclusion: "按步骤理解。",
      steps: [{ key: "step", title: "步骤", explanation: "解释。", why: "原因。", how: ["执行"], nodeIds: ["n_1"], edgeIds: [], sourceKeys: ["advantage/s1"] }],
      conditions: [{ text: "条件。", sourceKeys: ["advantage/s1"] }],
      limitations: [{ text: "限制。", sourceKeys: ["advantage/s1"] }],
    },
    ...overrides,
  };
}

const KNOWLEDGE_PRESENTATION = {
  schemaVersion: 2,
  key: "knowledge-canvas",
  type: "canvas",
  routeKey: ROUTE_KEY,
  layoutFingerprint: "lay_abc123",
  presets: [
    makePreset({ key: "full-graph", kind: "full-graph", title: "完整全景", priority: 0, guide: null }),
    makePreset({ key: "decision-authority", kind: "local-bridge", title: "决策权限", priority: 1 }),
  ],
};

const VIEW_INDEX = {
  schemaVersion: 2,
  routeKey: ROUTE_KEY,
  books: BOOKS.map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex })),
  totalNodeCount: NODES.length,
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
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_1", "n_2", "n_9"],
      nodeCount: 3,
      relationTypes: ["supports"],
    },
    {
      viewKey: "knowledge-canvas",
      presetKey: "decision-authority",
      type: "canvas" as const,
      kind: "local-bridge" as const,
      title: "决策权限",
      priority: 1,
      requiredForRelease: false,
      quickAccess: true,
      conclusion: "按步骤理解。",
      reason: "r",
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_1", "n_2", "n_9"],
      nodeCount: 3,
      relationTypes: ["supports"],
    },
    {
      viewKey: "opening-moves",
      presetKey: null,
      type: "method-chain" as const,
      kind: null,
      title: "开局步骤",
      priority: 2,
      requiredForRelease: false,
      quickAccess: false,
      conclusion: "先识别，再行动。",
      reason: "先识别僵局，再回到共同利益。",
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_1", "n_2"],
      nodeCount: 2,
      relationTypes: ["supports"],
    },
  ],
};

const METHOD_CHAIN = {
  schemaVersion: 2,
  type: "method-chain" as const,
  key: "opening-moves",
  title: "开局步骤",
  goal: "先识别僵局，再回到共同利益。",
  requiredForRelease: false,
  entryNodeIds: ["n_1"],
  steps: [
    { nodeId: "n_1", role: "principle" as const },
    { nodeId: "n_2", role: "action" as const },
  ],
  transitions: [{ fromNodeId: "n_1", toNodeId: "n_2", edgeId: "e_1" }],
  branches: [],
  phases: [],
  guide: {
    summary: "说明开局步骤。",
    conclusion: "先识别，再行动。",
    steps: [
      { key: "diagnose", title: "先识别", explanation: "识别问题。", why: "避免误判。", how: ["检查问题"], nodeIds: ["n_1"], edgeIds: [], sourceKeys: ["advantage/s1"] },
      { key: "act", title: "再行动", explanation: "进入行动。", why: "推动进展。", how: ["选择行动"], nodeIds: ["n_2"], edgeIds: ["e_1"], sourceKeys: ["harvard/s1"] },
    ],
    conditions: [{ text: "双方仍愿继续。", sourceKeys: ["advantage/s1"] }],
    limitations: [{ text: "不覆盖真正死胡同。", sourceKeys: ["harvard/s1"] }],
  },
};

function fetchRouter(url: string): FakeResponse {
  if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return okResponse(COLLECTION);
  if (url === `/data/books/advantage.json`) return okResponse(BOOKS[0]);
  if (url === `/data/books/harvard.json`) return okResponse(BOOKS[1]);
  if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return okResponse(NODES);
  if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return okResponse(EDGES);
  if (url === `/data/collections/${ROUTE_KEY}/sources.json`) return okResponse(SOURCES);
  if (url === `/data/collections/${ROUTE_KEY}/knowledge-canvas.json`) return okResponse(KNOWLEDGE_PRESENTATION);
  if (url === `/data/collections/${ROUTE_KEY}/views/index.json`) return okResponse(VIEW_INDEX);
  if (url === `/data/collections/${ROUTE_KEY}/views/opening-moves.json`) return okResponse(METHOD_CHAIN);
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
        path: "/collections/:routeKey/explore/:viewKey",
        Component: ExplorePage,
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ExplorePage — canvas", () => {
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

  // Only this block mounts a real <ReactFlow> — see BookMapPage.test.tsx for why each mock below
  // is needed, and why they stay scoped here instead of a file-wide beforeEach.
  beforeEach(() => {
    resetLocalSourceCache();
    stubMatchMedia(true);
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

  it("renders the collection's defaultCanvasPresetKey when ?preset is missing, normalizing the URL via replace", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas`);

    const canvas = await screen.findByTestId("knowledge-canvas");
    expect(screen.getByRole("heading", { name: "探索", level: 1 })).toBeTruthy();
    expect(canvas).toHaveAttribute("data-preset", "decision-authority");
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=decision-authority"));
  });

  it("renders a specific valid preset via direct deep link, without touching the URL", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);

    const canvas = await screen.findByTestId("knowledge-canvas");
    expect(canvas).toHaveAttribute("data-preset", "full-graph");
    expect(router.state.location.search).toBe("?preset=full-graph");
  });

  it("places the guide and canvas side by side on desktop when the active preset has a guide", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`);
    await screen.findByTestId("knowledge-canvas");

    const grid = document.querySelector(".explore-guide-canvas-grid");
    expect(grid).not.toBeNull();
    expect(within(grid as HTMLElement).getByTestId("knowledge-canvas")).toBeTruthy();
    expect(within(grid as HTMLElement).getByText("说明视图。")).toBeTruthy();
  });

  it("does not split into columns when the active preset has no guide", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-canvas");

    expect(document.querySelector(".explore-guide-canvas-grid")).toBeNull();
  });

  it("keeps the guide stacked above the canvas on narrow viewports instead of splitting into columns", async () => {
    stubMatchMedia(false);
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`);

    expect(await screen.findByTestId("mobile-knowledge-canvas")).toBeTruthy();
    expect(document.querySelector(".explore-guide-canvas-grid")).toBeNull();
  });

  it("normalizes an unknown ?preset value to defaultCanvasPresetKey via replace", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=does-not-exist`);

    const canvas = await screen.findByTestId("knowledge-canvas");
    expect(canvas).toHaveAttribute("data-preset", "decision-authority");
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=decision-authority"));
  });

  it("switches preset via its intent selector using push, so Back restores the previous preset", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-canvas");

    await user.click(screen.getByRole("button", { name: "决策权限" }));
    await vi.waitFor(() => expect(screen.getByTestId("knowledge-canvas")).toHaveAttribute("data-preset", "decision-authority"));

    router.navigate(-1);
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=full-graph"));
  });

  it("degrades to MobileKnowledgeCanvas on narrow viewports instead of mounting .react-flow", async () => {
    stubMatchMedia(false);
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);

    expect(await screen.findByTestId("mobile-knowledge-canvas")).toBeTruthy();
    expect(document.querySelector(".react-flow")).toBeNull();
  });

  it("opens node details via push for a node in another book and for an ai_synthesis node, both by full-collection id", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-canvas");

    // A plain click event, not the full userEvent pointer/mouse sequence — see
    // KnowledgeCanvas.test.tsx for why clicking inside a mounted React Flow pane needs this.
    // findByText (not getByText): the canvas container can mount before React Flow's internal
    // node-measurement effects finish, so the node's own text isn't queryable synchronously yet.
    const originalTrigger = await screen.findByRole("button", { name: /识别谈判僵局/ });
    originalTrigger.focus();
    fireEvent.click(within(originalTrigger).getByText("识别谈判僵局"));
    // setSearchParams() re-runs the route's loader before committing the new location, and this
    // first open also mounts the whole Overlay subtree (portal, focus trap, scroll lock) — under
    // load that can outrun vi.waitFor's 1000ms default, so both the DOM and the URL are asserted
    // together with more headroom.
    await vi.waitFor(
      () => {
        expect(screen.getByTestId("node-details-title")).toHaveTextContent("识别谈判僵局");
        expect(router.state.location.search).toContain("node=n_1");
      },
      { timeout: 3000 },
    );

    await user.click(within(screen.getByTestId("node-details-relations")).getByRole("button", { name: "聚焦利益而非立场" }));
    await vi.waitFor(() => {
      expect(screen.getByTestId("node-details-title")).toHaveTextContent("聚焦利益而非立场");
      expect(router.state.location.search).toContain("node=n_2");
    });

    await user.click(screen.getByRole("button", { name: "关闭" }));
    await vi.waitFor(() => {
      expect(screen.queryByTestId("node-details-title")).toBeNull();
      expect(document.activeElement).toBe(originalTrigger);
    });
  });

  it("removes an invalid ?node value via replace instead of rendering a broken details panel", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph&node=does-not-exist`);
    await screen.findByTestId("knowledge-canvas");

    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph");
      expect(screen.queryByTestId("node-details-title")).toBeNull();
    });
  });

  it("closes node details via replace; Back afterwards does not reopen it", async () => {
    const user = userEvent.setup();
    stubFetch();
    // Open via push (a fresh history entry) rather than starting deep-linked on ?node= — otherwise
    // there is no prior entry for Back to test against, and the assertion below is vacuous.
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-canvas");
    fireEvent.click(await screen.findByRole("button", { name: /识别谈判僵局/ }));
    await screen.findByTestId("node-details-title");

    await user.click(screen.getByRole("button", { name: "关闭" }));
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph");
      expect(screen.queryByTestId("node-details-title")).toBeNull();
    });

    // Close replaced the "node=n_1" entry in place rather than pushing a new one, so Back must
    // land on the state from before the node was ever opened — never revealing it again.
    router.navigate(-1);
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph");
      expect(screen.queryByTestId("node-details-title")).toBeNull();
    });
  });

  it("switching from a canvas preset to the method chain via ViewPicker removes ?preset", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findAllByText(/知识全景|决策权限/);

    await user.click(screen.getByRole("button", { name: "开局步骤" }));

    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/explore/opening-moves`));
    expect(router.state.location.search).toBe("");
  });

  it("normalizes a completely unknown viewKey to the full-graph alias target via replace", async () => {
    // The alias target is itself a real knowledge-canvas view, so this needs the same React Flow
    // mounting mocks as the rest of this block — the redirect doesn't stop at a stub route.
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/not-a-real-view`);

    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/explore/knowledge-canvas`),
    );
    expect(router.state.location.search).toBe("?preset=full-graph");
    expect(await screen.findByTestId("knowledge-canvas")).toBeTruthy();
  });
});

describe("ExplorePage — method chain", () => {
  beforeEach(() => {
    resetLocalSourceCache();
    stubMatchMedia(true);
  });

  it("loads and validates the method chain for a non-canvas viewKey, without mounting a canvas", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/opening-moves`);

    // "开局步骤" also appears as an <option> in ViewPicker's method-path select — assert the
    // heading specifically rather than risk an ambiguous text match.
    expect(await screen.findByRole("heading", { name: "探索", level: 1 })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "开局步骤" })).toBeTruthy();
    expect(screen.queryByTestId("knowledge-canvas")).toBeNull();
    expect(screen.queryByTestId("mobile-knowledge-canvas")).toBeNull();
  });

  it("removes a stale Canvas preset from a direct MethodChain deep link via replace", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/opening-moves?preset=full-graph&node=n_1`);

    expect(await screen.findByRole("heading", { name: "开局步骤" })).toBeTruthy();
    await vi.waitFor(() => expect(router.state.location.search).toBe("?node=n_1"));

    router.navigate(-1);
    await vi.waitFor(() => expect(router.state.location.search).toBe("?node=n_1"));
  });

  it("fails closed (surfaces the generic load-failure page) when the method chain references a node missing from nodes.json", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/views/opening-moves.json`]: { ...METHOD_CHAIN, entryNodeIds: ["n_missing"] },
    });
    renderAt(`/collections/${ROUTE_KEY}/explore/opening-moves`);

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });

  it("opens NodeDetails via push when a method-chain step is activated, wired through ExplorePage's own node-open handler", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/opening-moves`);
    await screen.findByRole("heading", { name: "开局步骤" });

    await user.click(screen.getByRole("button", { name: /识别谈判僵局/ }));

    await vi.waitFor(() => {
      expect(screen.getByTestId("node-details-title")).toHaveTextContent("识别谈判僵局");
      expect(router.state.location.search).toContain("node=n_1");
    });
  });
});

describe("ExplorePage — routing edge cases", () => {
  beforeEach(() => {
    stubMatchMedia(true);
  });

  it("replaces to the book's own graph view for a single-book collection, for any /explore/* deep link", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/collection.json`]: SINGLE_BOOK_COLLECTION });
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);

    expect(await screen.findByText("book map")).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/books/advantage`);
    expect(router.state.location.search).toBe("?view=graph");
  });
});
