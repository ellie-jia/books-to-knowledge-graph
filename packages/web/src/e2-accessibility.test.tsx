import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { resetLocalSourceCache } from "./data/local-source-availability.js";
import { stubMatchMedia } from "./hooks/match-media.test-support.js";
import i18next, { i18nReady } from "./i18n/index.js";
import { routes } from "./routes.js";

type FakeResponse = {
  readonly ok: boolean;
  readonly status: number;
  readonly json: () => Promise<unknown>;
};

function okJson(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

async function expectNoAxeViolations(): Promise<void> {
  const result = (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void });
  result.toHaveNoViolations();
}

function renderApp(initialPath = `/collections/${ROUTE_KEY}`) {
  const router = createMemoryRouter(routes, { initialEntries: [initialPath] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeAll(async () => {
  await i18nReady;
});

beforeEach(() => {
  resetLocalSourceCache();
  stubMatchMedia(true);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await i18next.changeLanguage("zh-CN");
});

const ROUTE_KEY = "e2-a11y-overview--f00003";
const BOOK_A = "e2-a11y-book-a";
const BOOK_B = "e2-a11y-book-b";
const COLLECTION_ID = "019d3a30-0000-7000-8000-000000000003";
const STYLES = readFileSync("packages/web/src/styles.css", "utf8");

const COLLECTION = {
  id: COLLECTION_ID,
  name: "概览无障碍样例",
  description: "只用于 Collection 概览无障碍审计。",
  slug: "e2-a11y-overview",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "e2-a11y-overview",
  skillBrowsePath: `dist/skills/${ROUTE_KEY}`,
  bookKeys: [BOOK_A, BOOK_B],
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

const BOOKS = [
  makeBook(BOOK_A, 1, "样例书 A", ["n_a1", "n_a2"]),
  makeBook(BOOK_B, 2, "样例书 B", ["n_b1", "n_b2"]),
];

const NODES = [
  { id: "n_a1", type: "method" as const, title: "识别问题", summary: "概要 A1。", bookKey: BOOK_A, sourceKeys: [`${BOOK_A}/s1`], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_a2", type: "claim" as const, title: "建立准备", summary: "概要 A2。", bookKey: BOOK_A, sourceKeys: [`${BOOK_A}/s2`], provenance: "author_implied" as const, titleSource: "curated_label" as const },
  { id: "n_b1", type: "method" as const, title: "重建流程", summary: "概要 B1。", bookKey: BOOK_B, sourceKeys: [`${BOOK_B}/s1`], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_b2", type: "claim" as const, title: "验证关系", summary: "概要 B2。", bookKey: BOOK_B, sourceKeys: [`${BOOK_B}/s2`], provenance: "author_implied" as const, titleSource: "curated_label" as const },
];

const EDGES = [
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
  evidenceSourceKeys: [`${BOOK_A}/s1`, `${BOOK_B}/s1`],
  provenance: "agent_curated" as const,
  crossBook: true,
}));

const CONNECTIONS = EDGES.map((edge, index) => ({
  connectionKey: `a11y-relationship-${index + 1}`,
  edgeId: edge.id,
  title: `概览关系 ${index + 1}`,
  type: edge.type,
  explanation: edge.explanation,
  bookKeys: [BOOK_A, BOOK_B],
  nodeIds: [edge.from, edge.to],
  target: index === EDGES.length - 1
    ? null
    : { type: "canvas" as const, viewKey: "knowledge-canvas" as const, presetKey: `a11y-path-${index + 1}` },
}));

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
  connections: CONNECTIONS,
  recommendedConnectionKeys: ["a11y-relationship-5"],
};

const DIST_INDEX = {
  schemaVersion: 1,
  collections: [{
    collectionId: COLLECTION_ID,
    routeKey: ROUTE_KEY,
    name: COLLECTION.name,
    description: COLLECTION.description,
    books: BOOKS.map((book) => ({ bookKey: book.key, title: book.title })),
    bookCount: BOOKS.length,
    presentationCount: 0,
    crossBookEdgeCount: EDGES.length,
    hasSkill: false,
  }],
};

function fetchRouter(url: string, overview = OVERVIEW): FakeResponse {
  if (url === "/data/index.json") return okJson(DIST_INDEX);
  if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return okJson(COLLECTION);
  if (url === `/data/books/${BOOK_A}.json`) return okJson(BOOKS[0]);
  if (url === `/data/books/${BOOK_B}.json`) return okJson(BOOKS[1]);
  if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return okJson(NODES);
  if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return okJson(EDGES);
  if (url === `/data/collections/${ROUTE_KEY}/views/overview.json`) return okJson(overview);
  throw new Error(`unexpected fetch: ${url}`);
}

function stubFetch(overview = OVERVIEW): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => fetchRouter(url, overview)));
}

async function renderOverview(overview = OVERVIEW): Promise<void> {
  stubFetch(overview);
  renderApp();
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
      CONNECTIONS.map((connection) => connection.connectionKey),
    );
    await expectNoAxeViolations();
  });

  it("renders an honest zero-relationship state without leaving stale controls", async () => {
    await renderOverview({ ...OVERVIEW, connections: [], recommendedConnectionKeys: [] });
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
