import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { resetLocalSourceCache } from "../data/local-source-availability.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { ExplorePage, loader } from "./ExplorePage.js";
import { CollectionWorkspaceRailProvider } from "../components/collection-workspace-rail-context.js";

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
  { key: "advantage/s1", bookKey: "advantage", chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q1", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_1"] },
  { key: "harvard/s1", bookKey: "harvard", chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q2", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_2"] },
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
    themes: [
      {
        key: key === "advantage" ? "theme-a" : "theme-b",
        title: key === "advantage" ? "主题 A" : "主题 B",
        summary: key === "advantage" ? "主题 A 摘要。" : "主题 B 摘要。",
        nodeIds: [nodeId],
      },
    ],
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
      requiredForRelease: true,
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
  if (url === `/data/collections/${ROUTE_KEY}/books/advantage.json`) return okResponse(BOOKS[0]);
  if (url === `/data/collections/${ROUTE_KEY}/books/harvard.json`) return okResponse(BOOKS[1]);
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
  render(<CollectionWorkspaceRailProvider><RouterProvider router={router} /></CollectionWorkspaceRailProvider>);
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

    const reading = await screen.findByRole("article");
    expect(screen.getByRole("heading", { name: "探索", level: 1 })).toBeTruthy();
    expect(reading).toHaveClass("guided-reading--cross-book");
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=decision-authority"));
  });

  it("renders a specific valid preset via direct deep link, without touching the URL", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);

    expect(await screen.findByTestId("knowledge-panorama")).toBeTruthy();
    expect(screen.queryByTestId("knowledge-canvas")).toBeNull();
    expect(router.state.location.search).toBe("?preset=full-graph");
  });

  it("restores URL-selected books without requiring a relation", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph&book=harvard`);
    await screen.findByTestId("knowledge-panorama");
    expect(router.state.location.search).toBe("?preset=full-graph&book=harvard");
    expect(screen.getByRole("button", { name: "优势谈判" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "哈佛谈判术" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clears panorama parameters when the active preset is not full-graph", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority&book=advantage&book=harvard&relation=e_1&keep=1`);
    await screen.findByRole("article");
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=decision-authority&keep=1"));
  });

  it.each([
    ["stale relation", "?preset=full-graph&book=advantage&book=harvard&relation=missing", undefined],
    ["non-cross-book relation", "?preset=full-graph&book=advantage&book=harvard&relation=e_internal", [
      { ...EDGES[0], id: "e_internal", crossBook: false },
    ]],
    ["wrong book pair", "?preset=full-graph&book=advantage&relation=e_1", undefined],
  ])("replaces an invalid %s panorama relation without guessing another edge", async (_label, search, edges) => {
    stubFetch(edges ? { [`/data/collections/${ROUTE_KEY}/edges.json`]: [...EDGES, ...edges] } : {});
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas${search}&keep=1`);

    await screen.findByTestId("knowledge-panorama");
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph&keep=1");
      expect(router.state.historyAction).toBe("REPLACE");
    });
    expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("从书籍或主题开始");
    expect(screen.queryByTestId("panorama-relation-details")).toBeNull();
  });

  it("restores an exact relation by repeated canonical books and clears only relation", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph&book=harvard&book=advantage&relation=e_1`);
    await screen.findByTestId("panorama-relation-details");
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=full-graph&book=advantage&book=harvard&relation=e_1"));
    expect(screen.getByTestId("panorama-relation-details")).toHaveTextContent("识别谈判僵局");
    await user.click(screen.getByRole("button", { name: "返回主题" }));
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph&book=advantage&book=harvard");
      expect(screen.getByTestId("panorama-relation-details")).toBeTruthy();
    });
  });

  it("clears relation when exact browsing switches to a theme or matrix cell", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph&book=advantage&book=harvard&relation=e_1`);
    await screen.findByTestId("panorama-relation-details");

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-panorama-theme-id="theme:advantage:theme-a"]')!);
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph&book=advantage&book=harvard");
      expect(screen.getByTestId("panorama-theme-details")).toBeTruthy();
    });

    router.navigate(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph&book=advantage&book=harvard&relation=e_1`);
    await screen.findByTestId("panorama-relation-details");
    fireEvent.click(screen.getByRole("button", { name: /主题 A × 主题 B/ }));
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph&book=advantage&book=harvard");
      expect(screen.getByTestId("panorama-relation-details")).toBeTruthy();
    });

    router.navigate(-1);
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=full-graph&book=advantage&book=harvard"));
    router.navigate(1);
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=full-graph&book=advantage&book=harvard"));
  });

  it("renders a guided cross-book reading surface for an authored bridge", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`);
    const reading = await screen.findByRole("article");
    expect(reading).toHaveClass("guided-reading--cross-book");
    expect(screen.getByText("说明视图。")).toBeTruthy();
    expect(document.querySelector(".explore-guide-canvas-grid")).toBeNull();
  });

  it("does not split into columns when the active preset has no guide", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-panorama");

    expect(document.querySelector(".explore-guide-canvas-grid")).toBeNull();
  });

  it("keeps the guided bridge as one reading column on narrow viewports", async () => {
    stubMatchMedia(false);
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`);

    expect(await screen.findByRole("article")).toHaveClass("guided-reading--cross-book");
    expect(screen.queryByTestId("mobile-knowledge-canvas")).toBeNull();
    expect(document.querySelector(".explore-guide-canvas-grid")).toBeNull();
  });

  it("normalizes an unknown ?preset value to defaultCanvasPresetKey via replace", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=does-not-exist`);

    expect(await screen.findByRole("article")).toHaveClass("guided-reading--cross-book");
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=decision-authority"));
  });

  it("switches from the full panorama to an authored preset via its canonical route", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-panorama");
    router.navigate(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`);
    await screen.findByRole("article");
    router.navigate(-1);
    await screen.findByTestId("knowledge-panorama");
  });

  it("degrades to MobileKnowledgeCanvas on narrow viewports instead of mounting .react-flow", async () => {
    stubMatchMedia(false);
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);

    expect(await screen.findByTestId("knowledge-panorama")).toBeTruthy();
    expect(document.querySelector(".react-flow")).toBeNull();
  });

  it("opens full-graph node details in the shared responsive surface via push", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-panorama");

    const originalTrigger = document.querySelector<HTMLButtonElement>('[data-panorama-theme-id="theme:advantage:theme-a"]')!;
    originalTrigger.focus();
    fireEvent.click(originalTrigger);
    fireEvent.click(await screen.findByRole("button", { name: "识别谈判僵局" }));
    await vi.waitFor(
      () => {
        expect(screen.getByTestId("node-details-title")).toHaveTextContent("识别谈判僵局");
        expect(router.state.location.search).toContain("node=n_1");
      },
      { timeout: 3000 },
    );

    await user.click(screen.getByTestId("node-details-disclosure-relations").querySelector("summary") as HTMLElement);
    await user.click(screen.getByRole("button", { name: "聚焦利益而非立场" }));
    await vi.waitFor(() => {
      expect(screen.getByTestId("node-details-title")).toHaveTextContent("聚焦利益而非立场");
      expect(router.state.location.search).toContain("node=n_2");
    });

    await user.click(document.querySelector<HTMLButtonElement>(".node-details-back")!);
    await vi.waitFor(() => {
      expect(screen.getByTestId("panorama-inspector")).toHaveTextContent(/主题 [AB]/);
      expect(router.state.location.search).not.toContain("node=");
    });
  });

  it("reconstructs an authored Panorama sequence from a deep link and browser history", async () => {
    stubFetch();
    const basePath = `/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`;
    const router = renderAt(`${basePath}&node=n_1`);

    expect(await screen.findByTestId("node-details-title")).toHaveTextContent("识别谈判僵局");
    expect(screen.getByRole("heading", { name: "在书里的位置" })).toBeVisible();

    await router.navigate(basePath);
    await vi.waitFor(() => expect(screen.queryByTestId("node-details-title")).toBeNull());
    await router.navigate(-1);

    expect(await screen.findByTestId("node-details-title")).toHaveTextContent("识别谈判僵局");
    expect(screen.getByRole("heading", { name: "在书里的位置" })).toBeVisible();
  });

  it("removes an invalid ?node value via replace instead of rendering a broken details panel", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph&node=does-not-exist`);
    await screen.findByTestId("knowledge-panorama");

    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph");
      expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("从书籍或主题开始");
    });
  });

  it("closes node details via replace; Back afterwards does not reopen it", async () => {
    const user = userEvent.setup();
    stubFetch();
    // Open via push (a fresh history entry) rather than starting deep-linked on ?node= — otherwise
    // there is no prior entry for Back to test against, and the assertion below is vacuous.
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-panorama");
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-panorama-theme-id="theme:advantage:theme-a"]')!);
    fireEvent.click(await screen.findByRole("button", { name: "识别谈判僵局" }));
    expect(await screen.findByTestId("node-details-title")).toHaveTextContent("识别谈判僵局");
    await vi.waitFor(() => expect(router.state.location.search).toBe("?preset=full-graph&node=n_1"));

    await user.click(document.querySelector<HTMLButtonElement>(".node-details-back")!);
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph");
      expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("主题 A");
    });

    // Close replaced the "node=n_1" entry in place rather than pushing a new one, so Back must
    // land on the state from before the node was ever opened — never revealing it again.
    router.navigate(-1);
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?preset=full-graph");
      expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("主题 A");
    });
  });

  it("switches from the full panorama to an authored preset via its canonical route", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-panorama");
    router.navigate(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`);
    await screen.findByRole("article");
    router.navigate(-1);
    await screen.findByTestId("knowledge-panorama");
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
    expect(await screen.findByTestId("knowledge-panorama")).toBeTruthy();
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

    await user.click(document.querySelector<HTMLButtonElement>(".guided-path-node-button")!);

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

  it("replaces to the canonical Book Map for a single-book collection, for any /explore/* deep link", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/collection.json`]: SINGLE_BOOK_COLLECTION });
    const router = renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);

    expect(await screen.findByText("book map")).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/collections/${ROUTE_KEY}/books/advantage`);
    expect(router.state.location.search).toBe("");
  });
});
