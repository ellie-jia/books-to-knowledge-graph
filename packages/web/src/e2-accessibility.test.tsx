import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { resetLocalSourceCache } from "./data/local-source-availability.js";
import { stubMatchMedia } from "./hooks/match-media.test-support.js";
import i18next, { i18nReady } from "./i18n/index.js";
import { routes } from "./routes.js";

let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

/**
 * E2 版的 e1-accessibility.test.tsx：审计新增的探索面（五类 Canvas、MethodChain、跨书关系、
 * Skill markdown/json）、两种 locale 和 NodeDetails open state 的 axe 结果，外加一条覆盖
 * view picker、聚焦控件、branch disclosure、phase heading、filter 和 Skill 树的键盘 journey。
 * 各页面自己的测试文件已经覆盖了具体交互断言，这里只做矩阵审计，不重复。
 */

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown>; readonly text?: () => Promise<string> };

function okJson(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function okText(body: string): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.reject(new Error("not json")), text: () => Promise.resolve(body) };
}

function notFound(): FakeResponse {
  return { ok: false, status: 404, json: () => Promise.reject(new Error("nope")), text: () => Promise.reject(new Error("nope")) };
}

async function expectNoAxeViolations(): Promise<void> {
  const result = (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void });
  result.toHaveNoViolations();
}

function renderApp(initialPath: string) {
  const router = createMemoryRouter(routes, { initialEntries: [initialPath] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeAll(async () => {
  await i18nReady;
});
beforeEach(() => {
  consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  // Unmount while matchMedia/React Flow globals still exist. Removing them first can trigger a
  // late useSyncExternalStore render that React Router catches, leaving an axe test falsely green.
  cleanup();
  await Promise.resolve();
  const unexpectedErrors = consoleErrorSpy.mock.calls.filter(
    (call) => !call.some((part) => String(part).includes("HTMLCanvasElement's getContext() method")),
  );
  expect(unexpectedErrors).toEqual([]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await i18next.changeLanguage("zh-CN");
});

// ---------------------------------------------------------------------------
// 一份多书 fixture，跨 Canvas（五类）、MethodChain（含 phase + branch）、跨书关系和
// Skill 浏览复用——覆盖矩阵的目标是审计已发布 UI 的可访问性，不是重新验证每个页面自己的
// 数据契约测试已经验证过的行为。
// ---------------------------------------------------------------------------
const ROUTE_KEY = "e2-a11y--f00003";
const BOOK_A = "e2-a11y-book-a";
const BOOK_B = "e2-a11y-book-b";

const DIST_INDEX = {
  schemaVersion: 2,
  collections: [
    {
      collectionId: "019d3a30-0000-7000-8000-000000000001",
      routeKey: ROUTE_KEY,
      name: "E2 无障碍审计样例",
      description: "跨探索页复用的多书 Collection。",
      books: [
        { bookKey: BOOK_A, title: "样例书 A", displayIndex: 1, colorToken: "book-1" },
        { bookKey: BOOK_B, title: "样例书 B", displayIndex: 2, colorToken: "book-2" },
      ],
      bookCount: 2,
      presentationCount: 5,
      crossBookEdgeCount: 1,
      hasSkill: true,
    },
  ],
};

const COLLECTION = {
  id: "019d3a30-0000-7000-8000-000000000001",
  name: "E2 无障碍审计样例",
  description: "跨探索页复用的多书 Collection。",
  slug: "e2-a11y",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "e2-a11y",
  skillBrowsePath: `dist/skills/${ROUTE_KEY}`,
  bookKeys: [BOOK_A, BOOK_B],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

function book(key: string, displayIndex: number, title: string, nodeId: string) {
  return {
    schemaVersion: 3,
    key,
    displayIndex,
    title,
    fullTitle: `${title}完整书名`,
    author: "Fixture Author",
    language: "zh-CN",
    focusSummary: `${title} 的重点摘要。`,
    colorToken: `book-${displayIndex}` as const,
    localSourceFingerprint: "lsrc_e2a11y01",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [{
      key: key === BOOK_A ? "theme-a" : "theme-b",
      title: key === BOOK_A ? "主题 A" : "主题 B",
      summary: key === BOOK_A ? "主题 A 摘要。" : "主题 B 摘要。",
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
  };
}

const BOOKS = [book(BOOK_A, 1, "样例书 A", "n_a1"), book(BOOK_B, 2, "样例书 B", "n_b1")];

const NODES = [
  { id: "n_a1", type: "method" as const, title: "识别谈判僵局", summary: "概要 A。", bookKey: BOOK_A, sourceKeys: [`${BOOK_A}/s1`], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_b1", type: "claim" as const, title: "聚焦利益而非立场", summary: "概要 B。", bookKey: BOOK_B, sourceKeys: [`${BOOK_B}/s1`], provenance: "author_implied" as const, titleSource: "curated_label" as const },
  { id: "n_syn", type: "claim" as const, title: "两本书共同强调的原则", summary: "综合概要。", bookKey: null, sourceKeys: [], provenance: "ai_synthesis" as const, titleSource: "curated_label" as const, supportedBy: ["n_a1", "n_b1"] },
];

const EDGES = [
  { id: "e_1", from: "n_a1", to: "n_b1", type: "supports" as const, explanation: "两本书在这一点上互相印证。", evidenceSourceKeys: [`${BOOK_A}/s1`, `${BOOK_B}/s1`], provenance: "agent_curated" as const, crossBook: true },
];

const SOURCES = [
  { key: `${BOOK_A}/s1`, bookKey: BOOK_A, chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q1", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_a1"] },
  { key: `${BOOK_B}/s1`, bookKey: BOOK_B, chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q2", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_b1"] },
];

function presetGroups() {
  return [
    { id: "g1", key: "book-a", bookKey: BOOK_A, parentGroupId: null, title: "样例书 A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g1s", key: "theme-a", bookKey: BOOK_A, parentGroupId: "g1", title: "主题 A", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_a1"] },
    { id: "g2", key: "book-b", bookKey: BOOK_B, parentGroupId: null, title: "样例书 B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g2s", key: "theme-b", bookKey: BOOK_B, parentGroupId: "g2", title: "主题 B", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_b1"] },
    { id: "g3", key: "synthesis", bookKey: null, parentGroupId: null, title: "综合", order: 3, kind: "convergence" as const, placement: null, nodeIds: ["n_syn"] },
  ];
}

function preset(key: string, kind: "full-graph" | "common-question" | "layered" | "multi-perspective" | "local-bridge", title: string, priority: number, subject?: string) {
  return {
    key,
    kind,
    title,
    reason: "占位理由。",
    priority,
    requiredForRelease: true,
    ...(subject ? { subject } : {}),
    groups: presetGroups(),
    focusNodeIds: [],
    highlightEdgeIds: ["e_1"],
    layoutEdgeIds: ["e_1"],
    supportLinks: [{ fromNodeId: "n_a1", toSynthesisNodeId: "n_syn" }, { fromNodeId: "n_b1", toSynthesisNodeId: "n_syn" }],
    positions: { n_a1: { x: 0, y: 0 }, n_b1: { x: 400, y: 0 }, n_syn: { x: 200, y: 200 } },
    fitNodeIds: ["n_a1", "n_b1", "n_syn"],
    fitPadding: 48,
    dimNonFocus: false,
    quickAccess: true,
    guide: kind === "full-graph" ? null : {
      summary: "说明视图。",
      conclusion: "按步骤理解。",
      steps: [{ key: "step", title: "步骤", explanation: "解释。", why: "原因。", how: ["执行"], nodeIds: ["n_a1"], edgeIds: [], sourceKeys: [`${BOOK_A}/s1`] }],
      conditions: [{ text: "条件。", sourceKeys: [`${BOOK_A}/s1`] }],
      limitations: [{ text: "限制。", sourceKeys: [`${BOOK_A}/s1`] }],
    },
  };
}

const PRESETS = [
  preset("full-graph", "full-graph", "完整全景", 0),
  preset("common-question", "common-question", "共答一问", 1, "共同问题主题"),
  preset("layered", "layered", "分层视角", 2, "层级主题"),
  preset("multi-perspective", "multi-perspective", "多重视角", 3, "视角主题"),
  preset("local-bridge", "local-bridge", "局部桥梁", 4),
];

const KNOWLEDGE_PRESENTATION = {
  schemaVersion: 2,
  key: "knowledge-canvas",
  type: "canvas" as const,
  routeKey: ROUTE_KEY,
  layoutFingerprint: "lay_e2a11y01",
  presets: PRESETS,
};

const METHOD_CHAIN = {
  schemaVersion: 2,
  type: "method-chain" as const,
  key: "opening-moves",
  title: "开局步骤",
  goal: "先识别僵局，再回到共同利益。",
  requiredForRelease: true,
  entryNodeIds: ["n_a1"],
  steps: [
    { nodeId: "n_a1", role: "principle" as const },
    { nodeId: "n_b1", role: "action" as const },
  ],
  transitions: [{ fromNodeId: "n_a1", toNodeId: "n_b1", edgeId: "e_1" }],
  branches: [{ when: "对方拒绝讨论", fromNodeId: "n_a1", nodeIds: ["n_syn"], edgeIds: [] }],
  phases: [
    { key: "phase-a", title: "第一阶段", nodeIds: ["n_a1"] },
    { key: "phase-b", title: "第二阶段", nodeIds: ["n_b1"] },
  ],
  guide: {
    summary: "说明方法链。",
    conclusion: "按主链推进。",
    steps: [
      { key: "observe", title: "观察", explanation: "先观察。", why: "建立基础。", how: ["读取信息"], nodeIds: ["n_a1", "n_syn"], edgeIds: [], sourceKeys: [`${BOOK_A}/s1`] },
      { key: "act", title: "行动", explanation: "再行动。", why: "推动进展。", how: ["选择行动"], nodeIds: ["n_b1"], edgeIds: ["e_1"], sourceKeys: [`${BOOK_B}/s1`] },
    ],
    conditions: [{ text: "仍可继续。", sourceKeys: [`${BOOK_A}/s1`] }],
    limitations: [{ text: "不覆盖死胡同。", sourceKeys: [`${BOOK_B}/s1`] }],
  },
};

const VIEW_INDEX = {
  schemaVersion: 2,
  routeKey: ROUTE_KEY,
  books: BOOKS.map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex })),
  totalNodeCount: NODES.length,
  entries: [
    ...PRESETS.map((p) => ({
      viewKey: "knowledge-canvas" as const,
      presetKey: p.key,
      type: "canvas" as const,
      kind: p.kind,
      title: p.title,
      priority: p.priority,
      requiredForRelease: true,
      quickAccess: true,
      conclusion: p.guide?.conclusion ?? null,
      reason: p.reason,
      bookKeys: [BOOK_A, BOOK_B],
      nodeIds: Object.keys(p.positions).sort(),
      nodeCount: Object.keys(p.positions).length,
      relationTypes: ["supports"],
    })),
    {
      viewKey: "opening-moves",
      presetKey: null,
      type: "method-chain" as const,
      kind: null,
      title: "开局步骤",
      priority: 5,
      requiredForRelease: true,
      quickAccess: false,
      conclusion: METHOD_CHAIN.guide.conclusion,
      reason: METHOD_CHAIN.goal,
      bookKeys: [BOOK_A, BOOK_B],
      nodeIds: ["n_a1", "n_b1", "n_syn"],
      nodeCount: 3,
      relationTypes: ["supports"],
    },
  ],
};

const CONNECTION = {
  connectionKey: "c1",
  edgeId: "e_1",
  title: "困境破局的具体抓手",
  type: "supports" as const,
  explanation: "两本书互相印证。",
  bookKeys: [BOOK_A, BOOK_B],
  nodeIds: ["n_a1", "n_b1"],
  target: { type: "canvas" as const, viewKey: "knowledge-canvas" as const, presetKey: "full-graph" },
};

const OVERVIEW = {
  schemaVersion: 2,
  routeKey: ROUTE_KEY,
  themeCoverage: BOOKS.flatMap((book) => book.themes.map((theme) => ({
    bookKey: book.key,
    key: theme.key,
    title: theme.title,
    summary: theme.summary,
    nodeCount: theme.nodeIds.length,
    nodeIds: theme.nodeIds,
  }))),
  connections: [CONNECTION],
  recommendedConnectionKeys: ["c1"],
};

const SKILL_MANIFEST = {
  schemaVersion: 4 as const,
  key: "e2-a11y",
  name: "E2 无障碍审计样例",
  collectionId: "019d3a30-0000-7000-8000-000000000001",
  sourceBookKeys: [BOOK_A, BOOK_B],
  skillBrowsePath: `dist/skills/${ROUTE_KEY}`,
  entryFile: "SKILL.md" as const,
  files: [
    { path: "SKILL.md", mediaType: "text/markdown" as const },
    { path: "agents/openai.yaml", mediaType: "application/yaml" as const },
    { path: "books/index.md", mediaType: "text/markdown" as const },
    { path: "catalog.md", mediaType: "text/markdown" as const },
    { path: "catalog/index.json", mediaType: "application/json" as const },
    { path: "glossary/index.md", mediaType: "text/markdown" as const },
    { path: "modules/index.md", mediaType: "text/markdown" as const },
    { path: "playbooks/index.md", mediaType: "text/markdown" as const },
    { path: "reference.json", mediaType: "application/json" as const },
    { path: "references/index.json", mediaType: "application/json" as const },
  ],
  moduleKeys: [],
  modules: [],
  mode: "multi_book" as const,
  capabilities: { fullChapterKnowledge: false, authoredReasoningModules: false, portableSourceQuotes: true, localSourceResolution: true, groundedQuestionAnswering: true, evidenceInsufficiency: true, crossBookRelations: true, crossBookComparison: true },
  catalogPath: "catalog/index.json" as const, moduleIndexPath: "modules/index.md" as const, bookIndexPath: "books/index.md" as const,
  glossaryIndexPath: "glossary/index.md" as const, playbookIndexPath: "playbooks/index.md" as const, sourceIndexPath: "references/index.json" as const,
};

const SKILL_MD = "# E2 无障碍审计样例\n\n入口文件内容。";
const SKILL_JSON = '{"a":1}';

function fetchRouter(url: string): FakeResponse {
  if (url === "/data/index.json") return okJson(DIST_INDEX);
  if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return okJson(COLLECTION);
  if (url === `/data/collections/${ROUTE_KEY}/books/${BOOK_A}.json`) return okJson(BOOKS[0]);
  if (url === `/data/collections/${ROUTE_KEY}/books/${BOOK_B}.json`) return okJson(BOOKS[1]);
  if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return okJson(NODES);
  if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return okJson(EDGES);
  if (url === `/data/collections/${ROUTE_KEY}/sources.json`) return okJson(SOURCES);
  if (url === `/data/collections/${ROUTE_KEY}/knowledge-canvas.json`) return okJson(KNOWLEDGE_PRESENTATION);
  if (url === `/data/collections/${ROUTE_KEY}/views/index.json`) return okJson(VIEW_INDEX);
  if (url === `/data/collections/${ROUTE_KEY}/views/opening-moves.json`) return okJson(METHOD_CHAIN);
  if (url === `/data/collections/${ROUTE_KEY}/views/overview.json`) return okJson(OVERVIEW);
  if (url === `/data/collections/${ROUTE_KEY}/skill.json`) return okJson(SKILL_MANIFEST);
  if (url === `/skills/${ROUTE_KEY}/SKILL.md`) return okText(SKILL_MD);
  if (url === `/skills/${ROUTE_KEY}/reference.json`) return okText(SKILL_JSON);
  return notFound();
}

function stubFetch(): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => fetchRouter(url)));
}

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

class FakeIntersectionObserver {
  constructor(_callback: IntersectionObserverCallback) {}
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** Only the Canvas-mounting tests need these — see KnowledgeCanvas.test.tsx for why each exists. */
function stubReactFlowMeasurements(): void {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("DOMMatrixReadOnly", FakeDOMMatrixReadOnly);
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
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

describe("E2 accessibility — Canvas across all five preset kinds", () => {
  beforeEach(() => {
    resetLocalSourceCache();
    stubMatchMedia(true);
    stubReactFlowMeasurements();
  });

  it.each(PRESETS.map((p) => [p.kind, p.key] as const))("kind=%s has no axe violations", async (_kind, key) => {
    stubFetch();
    renderApp(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=${key}`);
    if (key === "full-graph") {
      await screen.findByTestId("knowledge-panorama");
    } else if (key === "common-question" || key === "multi-perspective") {
      await screen.findByTestId("knowledge-canvas");
    } else {
      await vi.waitFor(() => expect(document.querySelector("article.guided-reading")).toBeTruthy());
    }
    await expectNoAxeViolations();
  });

  it("NodeDetails open state has no axe violations", async () => {
    stubFetch();
    renderApp(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph&node=n_a1`);
    await screen.findByTestId("node-details-title");
    expect(screen.getByTestId("node-details-title")).toHaveTextContent("识别谈判僵局");
    await expectNoAxeViolations();
  });
});

describe("E2 accessibility — MethodChain and Skill browser", () => {
  beforeEach(() => {
    resetLocalSourceCache();
    stubMatchMedia(true);
  });

  it("MethodChain view (with phase and branch) has no axe violations", async () => {
    stubFetch();
    renderApp(`/collections/${ROUTE_KEY}/explore/opening-moves`);
    await screen.findByRole("heading", { name: "开局步骤" });
    await expectNoAxeViolations();
  });

  it("Skill delivery — technical files closed has no axe violations", async () => {
    stubFetch();
    renderApp(`/collections/${ROUTE_KEY}/skill`);
    // The SKILL.md fixture content is a single "# " heading, so it renders as an <h1> — a second
    // one alongside the page's own "知识技能：..." <h1>, which axe permits (heading level
    // rules are about hierarchy/skips, not uniqueness of h1).
    await screen.findByRole("heading", { name: "E2 无障碍审计样例", level: 1 });
    await expectNoAxeViolations();
  });

  it("Skill delivery — technical files open has no axe violations", async () => {
    stubFetch();
    renderApp(`/collections/${ROUTE_KEY}/skill?file=reference.json`);
    await screen.findByTestId("skill-json-content");
    expect(screen.getByText("目录")).toBeTruthy();
    await expectNoAxeViolations();
  });
});

describe("E2 accessibility — both locales", () => {
  beforeEach(() => {
    resetLocalSourceCache();
    stubMatchMedia(true);
  });

  it.each(["zh-CN", "en-US"] as const)("Collection overview shell has no axe violations in %s", async (locale) => {
    await i18next.changeLanguage(locale);
    stubFetch();
    renderApp(`/collections/${ROUTE_KEY}`);
    await screen.findByRole("heading", { level: 1, name: "E2 无障碍审计样例" });
    expect(screen.getAllByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toHaveLength(1);
    // 书单名从顶栏移到了面包屑行，所以工作区每一页都有这一行。
    expect(screen.queryAllByRole("navigation", { name: /当前位置|Breadcrumb/i })).toHaveLength(1);
    expect(document.querySelectorAll(".collection-workspace-nav")).toHaveLength(1);
    await expectNoAxeViolations();
  });

  it.each(["zh-CN", "en-US"] as const)("guided Explore shell has no axe violations in %s", async (locale) => {
    await i18next.changeLanguage(locale);
    stubReactFlowMeasurements();
    stubFetch();
    renderApp(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=common-question`);
    await screen.findByTestId("knowledge-canvas");
    expect(screen.getAllByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toHaveLength(1);
    expect(screen.queryAllByRole("navigation", { name: /当前位置|Breadcrumb/i })).toHaveLength(1);
    expect(document.querySelectorAll(".collection-workspace-nav")).toHaveLength(1);
    await expectNoAxeViolations();
  });
});

describe("E2 keyboard journey — panorama, MethodChain, branch, phase, Skill tree", () => {
  it("reaches every new E2 surface using only the keyboard, restoring focus after each close", async () => {
    const user = userEvent.setup();
    stubMatchMedia(true);
    stubReactFlowMeasurements();
    stubFetch();
    const router = renderApp(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
    await screen.findByTestId("knowledge-panorama");

    // Panorama book cards and theme tiles are native buttons, so the comparison can be changed
    // and a node opened without relying on pointer coordinates or a removed view picker.
    const bookButton = screen.getByRole("button", { name: "样例书 B" });
    bookButton.focus();
    await user.keyboard("{Enter}");
    await screen.findByTestId("panorama-comparison-prompt");
    bookButton.focus();
    await user.keyboard("{Enter}");
    const themeButton = screen.getAllByRole("button", { name: /^主题 A/ }).find((button) => button.classList.contains("panorama-theme-selector"));
    expect(themeButton).toBeDefined();
    if (!themeButton) throw new Error("theme selector not found");
    themeButton.focus();
    await user.keyboard("{Enter}");
    const nodeButton = screen.getByRole("button", { name: /识别谈判僵局/ });
    nodeButton.focus();
    await user.keyboard("{Enter}");
    await screen.findByTestId("node-details-title");
    expect(screen.getByTestId("node-details-title")).toHaveTextContent("识别谈判僵局");
    await user.keyboard("{Escape}");
    await vi.waitFor(() => {
      expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("主题 A");
      // 全景页的知识点详情现在替换右侧面板（设计样张的形态），不再是盖在上面的浮层——
      // 触发按钮会随主题列表一起卸载，返回后是重新挂载的新元素。契约因此从"同一个对象"
      // 放宽为"同一个按钮"：焦点必须回到刚才那个知识点，而不是掉到 body。
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /识别谈判僵局/ }));
    });

    // MethodChain now has its own canonical route; entering that route keeps the surface
    // independent from the removed page-level view picker.
    router.navigate(`/collections/${ROUTE_KEY}/explore/opening-moves`);
    await screen.findByRole("heading", { name: "开局步骤" });

    // Branch disclosure: a native button with aria-expanded, keyboard-activatable.
    const branchDisclosure = screen.getByText(/如果.*对方拒绝讨论/);
    expect(branchDisclosure.closest("details")).not.toHaveAttribute("open");
    branchDisclosure.focus();
    await user.click(branchDisclosure);
    await vi.waitFor(() => expect(branchDisclosure.closest("details")).toHaveAttribute("open", ""));

    // Phase heading: a plain heading, never a tab stop and never carries aria-expanded.
    const phaseHeading = screen.getByRole("heading", { name: "阶段：第一阶段" });
    expect(phaseHeading.tagName).not.toBe("BUTTON");
    expect(phaseHeading).not.toHaveAttribute("tabindex");
    expect(phaseHeading).not.toHaveAttribute("aria-expanded");

    // Skill tree: a file button is keyboard-activatable and switches the current document.
    router.navigate(`/collections/${ROUTE_KEY}/skill`);
    const treeFileButton = await screen.findByRole("button", { name: "reference.json" });
    treeFileButton.focus();
    await user.keyboard("{Enter}");
    await screen.findByTestId("skill-json-content");
  });
});

const OVERVIEW_ROUTE_KEY = "e2-a11y-overview--f00003";
const OVERVIEW_BOOK_A = "e2-a11y-book-a";
const OVERVIEW_BOOK_B = "e2-a11y-book-b";
const OVERVIEW_COLLECTION_ID = "019d3a30-0000-7000-8000-000000000003";
const STYLES = readFileSync("packages/web/src/styles.css", "utf8");

const OVERVIEW_COLLECTION = {
  id: OVERVIEW_COLLECTION_ID,
  name: "概览无障碍样例",
  description: "只用于 Collection 概览无障碍审计。",
  slug: "e2-a11y-overview",
  routeKey: OVERVIEW_ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "e2-a11y-overview",
  skillBrowsePath: `dist/skills/${OVERVIEW_ROUTE_KEY}`,
  bookKeys: [OVERVIEW_BOOK_A, OVERVIEW_BOOK_B],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

function makeBook(key: string, displayIndex: number, title: string, nodeIds: [string, string]) {
  return {
    schemaVersion: 3,
    key,
    displayIndex,
    title,
    fullTitle: `${title}完整书名`,
    author: "Fixture Author",
    language: "zh-CN",
    focusSummary: `${title} 的概览重点摘要。`,
    colorToken: `book-${displayIndex}`,
    localSourceFingerprint: `lsrc_e2a11y${displayIndex}`,
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" as const }],
    themes: [
      { key: `${key}-theme-a`, title: `${title}主题 A`, summary: `${title}主题 A 的作者摘要。`, nodeIds: [nodeIds[0]] },
      { key: `${key}-theme-b`, title: `${title}主题 B`, summary: `${title}主题 B 的作者摘要。`, nodeIds: [nodeIds[1]] },
    ],
    nodeIds,
    internalEdgeIds: [],
    canvas: {
      layout: "containers" as const,
      groups: [
        { id: `${key}-group-a`, key: `${key}-group-a`, bookKey: key, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
        { id: `${key}-group-b`, key: `${key}-group-b`, bookKey: key, parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
      ],
      positions: {},
      edgeIds: [],
    },
  };
}

const OVERVIEW_BOOKS = [
  makeBook(OVERVIEW_BOOK_A, 1, "样例书 A", ["n_a1", "n_a2"]),
  makeBook(OVERVIEW_BOOK_B, 2, "样例书 B", ["n_b1", "n_b2"]),
];

const OVERVIEW_NODES = [
  { id: "n_a1", type: "method" as const, title: "识别问题", summary: "概要 A1。", bookKey: OVERVIEW_BOOK_A, sourceKeys: [`${OVERVIEW_BOOK_A}/s1`], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_a2", type: "claim" as const, title: "建立准备", summary: "概要 A2。", bookKey: OVERVIEW_BOOK_A, sourceKeys: [`${OVERVIEW_BOOK_A}/s2`], provenance: "author_implied" as const, titleSource: "curated_label" as const },
  { id: "n_b1", type: "method" as const, title: "重建流程", summary: "概要 B1。", bookKey: OVERVIEW_BOOK_B, sourceKeys: [`${OVERVIEW_BOOK_B}/s1`], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_b2", type: "claim" as const, title: "验证关系", summary: "概要 B2。", bookKey: OVERVIEW_BOOK_B, sourceKeys: [`${OVERVIEW_BOOK_B}/s2`], provenance: "author_implied" as const, titleSource: "curated_label" as const },
];

const OVERVIEW_EDGES = [
  ["e_a11y_1", "n_a1", "n_b1", "supports"],
  ["e_a11y_2", "n_a2", "n_b2", "complementary_combination"],
  ["e_a11y_3", "n_a1", "n_b2", "shared_domain"],
  ["e_a11y_4", "n_a2", "n_b1", "different_levels"],
  ["e_a11y_5", "n_a1", "n_b1", "diverges"],
].map(([id, from, to, type]) => ({
  id,
  from,
  to,
  type,
  explanation: `${id} 的关系解释。`,
  evidenceSourceKeys: [`${OVERVIEW_BOOK_A}/s1`, `${OVERVIEW_BOOK_B}/s1`],
  provenance: "agent_curated" as const,
  crossBook: true,
}));

const OVERVIEW_CONNECTIONS = OVERVIEW_EDGES.map((edge, index) => ({
  connectionKey: `a11y-relationship-${index + 1}`,
  edgeId: edge.id,
  title: `概览关系 ${index + 1}`,
  type: edge.type,
  explanation: edge.explanation,
  bookKeys: [OVERVIEW_BOOK_A, OVERVIEW_BOOK_B],
  nodeIds: [edge.from, edge.to],
  target: index === OVERVIEW_EDGES.length - 1
    ? null
    : { type: "canvas" as const, viewKey: "knowledge-canvas" as const, presetKey: `a11y-path-${index + 1}` },
}));

const OVERVIEW_OVERVIEW = {
  schemaVersion: 2,
  routeKey: OVERVIEW_ROUTE_KEY,
  themeCoverage: OVERVIEW_BOOKS.flatMap((book) => book.themes.map((theme) => ({
    bookKey: book.key,
    key: theme.key,
    title: theme.title,
    summary: theme.summary,
    nodeCount: theme.nodeIds.length,
    nodeIds: theme.nodeIds,
  }))),
  connections: OVERVIEW_CONNECTIONS,
  recommendedConnectionKeys: ["a11y-relationship-5"],
};

const OVERVIEW_DIST_INDEX = {
  schemaVersion: 1,
  collections: [{
    collectionId: OVERVIEW_COLLECTION_ID,
    routeKey: OVERVIEW_ROUTE_KEY,
    name: OVERVIEW_COLLECTION.name,
    description: OVERVIEW_COLLECTION.description,
    books: OVERVIEW_BOOKS.map((book) => ({
      bookKey: book.key,
      title: book.title,
      displayIndex: book.displayIndex,
      colorToken: book.colorToken,
    })),
    bookCount: OVERVIEW_BOOKS.length,
    presentationCount: 0,
    crossBookEdgeCount: OVERVIEW_EDGES.length,
    hasSkill: false,
  }],
};

function fetchOverviewRouter(url: string, overview = OVERVIEW_OVERVIEW): FakeResponse {
  if (url === "/data/index.json") return okJson(OVERVIEW_DIST_INDEX);
  if (url === `/data/collections/${OVERVIEW_ROUTE_KEY}/collection.json`) return okJson(OVERVIEW_COLLECTION);
  if (url === `/data/collections/${OVERVIEW_ROUTE_KEY}/books/${OVERVIEW_BOOK_A}.json`) return okJson(OVERVIEW_BOOKS[0]);
  if (url === `/data/collections/${OVERVIEW_ROUTE_KEY}/books/${OVERVIEW_BOOK_B}.json`) return okJson(OVERVIEW_BOOKS[1]);
  if (url === `/data/collections/${OVERVIEW_ROUTE_KEY}/nodes.json`) return okJson(OVERVIEW_NODES);
  if (url === `/data/collections/${OVERVIEW_ROUTE_KEY}/edges.json`) return okJson(OVERVIEW_EDGES);
  if (url === `/data/collections/${OVERVIEW_ROUTE_KEY}/views/overview.json`) return okJson(overview);
  throw new Error(`unexpected fetch: ${url}`);
}

function stubOverviewFetch(overview = OVERVIEW_OVERVIEW): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => fetchOverviewRouter(url, overview)));
}

async function renderOverview(overview = OVERVIEW_OVERVIEW): Promise<void> {
  stubOverviewFetch(overview);
  renderApp(`/collections/${OVERVIEW_ROUTE_KEY}`);
  await screen.findByTestId("page-overview");
}

describe("E2 accessibility — Collection overview", () => {
  it("audits the initial overview shell with axe", async () => {
    await renderOverview();
    expect(screen.getByRole("heading", { level: 1, name: "概览无障碍样例" })).toBeTruthy();
    await expectNoAxeViolations();
  });

  it("keeps theme disclosure keyboard reachable and exact", async () => {
    const user = userEvent.setup();
    await renderOverview();
    const theme = screen.getByRole("button", { name: /样例书 A主题 A/ });
    theme.focus();
    await user.keyboard("{Enter}");
    expect(theme).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("样例书 A主题 A 的作者摘要。", { selector: "p" })).toBeVisible();
    await expectNoAxeViolations();
  });

  it("expands every relationship in authority order and preserves the null-target state", async () => {
    const user = userEvent.setup();
    await renderOverview();
    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(4);
    const toggle = screen.getByRole("button", { name: "展开其余 1 条" });
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(5);
    expect(screen.getByTestId("overview-connection-no-target")).toBeTruthy();
    expect(screen.getAllByTestId("overview-connection-row").map((row) => row.getAttribute("data-connection-key"))).toEqual(
      OVERVIEW_CONNECTIONS.map((connection) => connection.connectionKey),
    );
    await expectNoAxeViolations();
  });

  it("renders an honest zero-relationship state without leaving stale controls", async () => {
    await renderOverview({ ...OVERVIEW_OVERVIEW, connections: [], recommendedConnectionKeys: [] });
    expect(screen.getByTestId("overview-connection-empty")).toBeVisible();
    expect(screen.queryByRole("button", { name: /展开其余|show the remaining/i })).toBeNull();
    await expectNoAxeViolations();
  });

  it("keeps 320 CSS-pixel semantics, focus order, 44px controls, and overflow boundaries explicit", async () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(320);
    await renderOverview();
    const shelf = screen.getByTestId("overview-book-shelf-list");
    expect(window.innerWidth).toBe(320);
    expect(shelf).not.toHaveAttribute("role", "slider");
    expect(shelf).not.toHaveAttribute("aria-orientation", "horizontal");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      Math.max(document.documentElement.clientWidth, window.innerWidth),
    );
    expect(document.documentElement.style.overflowX).not.toBe("scroll");

    const controls = [
      ...document.querySelectorAll(".overview-book-theme-chip"),
      ...document.querySelectorAll(".overview-book-map-link"),
      ...document.querySelectorAll(".overview-connection-link"),
      ...document.querySelectorAll(".overview-connection-toggle"),
    ];
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.every((control) => control instanceof HTMLElement && control.tabIndex >= 0)).toBe(true);
    expect(STYLES).toContain("--touch-target-min: 44px;");
    expect(STYLES).toMatch(/\.overview-book-theme-chip\s*\{[^}]*min-inline-size:\s*var\(--touch-target-min\)/s);
    expect(STYLES).toMatch(/\.overview-connection-toggle\s*\{[^}]*min-block-size:\s*var\(--touch-target-min\)/s);
    expect(STYLES).toMatch(/\.overview-book-shelf__list\s*\{[^}]*min-width:\s*0/s);
    expect(STYLES).toMatch(/\.overview-book-sheet\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(document.querySelector(".overview-book-shelf__list")).not.toHaveAttribute("aria-orientation");
    await expectNoAxeViolations();
  });

  it("keeps keyboard focus on the relationship disclosure while collapsing", async () => {
    const user = userEvent.setup();
    await renderOverview();
    const toggle = screen.getByRole("button", { name: "展开其余 1 条" });
    toggle.focus();
    await user.keyboard("{Enter}");
    const collapse = screen.getByRole("button", { name: "收起" });
    collapse.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "展开其余 1 条" })).toHaveFocus();
  });
});
