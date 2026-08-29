import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter, type LoaderFunctionArgs } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { BookMapPage, loader } from "./BookMapPage.js";

const ROUTE_KEY = "negotiation-strategy--a13f2c";
const COLLECTION = {
  id: "019d02d4-8a10-7a68-bc37-12825b7b3caa", name: "谈判策略", description: "两本书的共同视角。", slug: "negotiation-strategy",
  routeKey: ROUTE_KEY, contentLocale: "zh-CN", skillName: "negotiation-strategy", skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  bookKeys: ["advantage", "harvard"], defaultCanvasPresetKey: "full-graph", sourceMaintenanceStatus: null, schemaVersion: 1,
};
const ADVANTAGE = {
  schemaVersion: 3, key: "advantage", displayIndex: 1, title: "优势谈判", fullTitle: "优势谈判完整书名", author: "Roger Dawson", language: "zh-CN", focusSummary: "看清问题，再决定行动。", colorToken: "book-1", localSourceFingerprint: "lsrc_a",
  outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" as const }, { chapterKey: "ch02", title: "第二章", order: 2, digestPath: null, digestState: "unavailable" as const }, { chapterKey: "ch99", title: "第九十九章", order: 99, digestPath: null, digestState: "unavailable" as const }],
  themes: [{ key: "opening", title: "开局策略", summary: "先确定谈判的真正问题。", nodeIds: ["n_1", "n_2"] }, { key: "deadlock", title: "僵局处理", summary: "在僵局中保留行动空间。", nodeIds: ["n_3"] }],
  nodeIds: ["n_1", "n_2", "n_3"], internalEdgeIds: ["e_1"], canvas: { layout: "containers" as const, groups: [{ id: "adv-root", key: "advantage", bookKey: "advantage", parentGroupId: null, title: "优势谈判", order: 1, kind: "book" as const, placement: null, nodeIds: [] }, { id: "adv-theme", key: "opening", bookKey: "advantage", parentGroupId: "adv-root", title: "开局策略", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_1", "n_2"] }], positions: {}, edgeIds: ["e_1"] },
};
const HARVARD = {
  ...ADVANTAGE, key: "harvard", displayIndex: 2, title: "哈佛谈判术", fullTitle: "哈佛谈判术完整书名", author: "作者 B", focusSummary: "把判断变成行动。", colorToken: "book-2", localSourceFingerprint: "lsrc_b",
  outline: [{ chapterKey: "ch01", title: "准备", order: 1, digestPath: null, digestState: "unavailable" as const }],
  themes: [{ key: "method", title: "行动方法", summary: "把判断变成下一步。", nodeIds: ["n_4"] }], nodeIds: ["n_4"], internalEdgeIds: [], canvas: { layout: "containers" as const, groups: [{ id: "har-root", key: "harvard", bookKey: "harvard", parentGroupId: null, title: "哈佛谈判术", order: 2, kind: "book" as const, placement: null, nodeIds: [] }, { id: "har-theme", key: "method", bookKey: "harvard", parentGroupId: "har-root", title: "行动方法", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_4"] }], positions: {}, edgeIds: [] },
};
const NODES = [
  { id: "n_1", type: "method" as const, title: "开局定价", summary: "先提出可讨论的锚点。", bookKey: "advantage", sourceKeys: ["advantage/s1"], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_2", type: "method" as const, title: "拒绝首次报价", summary: "不要过早接受对方的锚点。", bookKey: "advantage", sourceKeys: ["advantage/s2"], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_3", type: "method" as const, title: "暂时搁置争议", summary: "保留后续回旋空间。", bookKey: "advantage", sourceKeys: ["advantage/s3"], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_4", type: "claim" as const, title: "形成行动方案", summary: "把判断转成行动。", bookKey: "harvard", sourceKeys: ["harvard/s1"], provenance: "author_explicit" as const, titleSource: "author_term" as const },
];
const EDGES = [{ id: "e_1", from: "n_1", to: "n_2", type: "followed_by" as const, explanation: "先定锚，再回应。", evidenceSourceKeys: ["advantage/s1"], provenance: "agent_curated" as const, crossBook: false }];
const SOURCES = [
  { key: "advantage/s1", bookKey: "advantage", chapterKey: "ch01", anchorIds: ["pa_1"], quote: "来源一", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_1"] },
  { key: "advantage/s2", bookKey: "advantage", chapterKey: "ch01", anchorIds: ["pa_2"], quote: "来源二", display: { chapterLabel: "第一章", paragraphStart: 2, paragraphEnd: 2, physicalLocation: null }, referencedByNodeIds: ["n_2"] },
  { key: "advantage/s3", bookKey: "advantage", chapterKey: "ch02", anchorIds: ["pa_3"], quote: "来源三", display: { chapterLabel: "第二章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_3"] },
  { key: "harvard/s1", bookKey: "harvard", chapterKey: "ch01", anchorIds: ["pa_4"], quote: "方法来源", display: { chapterLabel: "准备", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_4"] },
];
const FULL_GRAPH = { viewKey: "knowledge-canvas", presetKey: "full-graph", type: "canvas" as const, kind: "full-graph" as const, title: "完整全景", priority: 0, requiredForRelease: true, quickAccess: true, conclusion: null, reason: "全量关系", bookKeys: ["advantage", "harvard"], nodeIds: ["n_1", "n_2", "n_3", "n_4"], nodeCount: 4, relationTypes: ["followed_by"] };
const AUTHORED = { viewKey: "knowledge-canvas", presetKey: "question", type: "canvas" as const, kind: "common-question" as const, title: "共同问题", priority: 1, requiredForRelease: false, quickAccess: true, conclusion: "先识别问题。", reason: "便于阅读", bookKeys: ["advantage"], nodeIds: ["n_1", "n_2"], nodeCount: 2, relationTypes: [] };
const VIEW_INDEX = { schemaVersion: 2 as const, routeKey: ROUTE_KEY, books: [{ bookKey: "advantage", title: "优势谈判", displayIndex: 1 }, { bookKey: "harvard", title: "哈佛谈判术", displayIndex: 2 }], totalNodeCount: 4, entries: [FULL_GRAPH, AUTHORED] };
const VIEW_INDEX_URL = `/data/collections/${ROUTE_KEY}/views/index.json`;

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };
const response = (body: unknown): FakeResponse => ({ ok: true, status: 200, json: () => Promise.resolve(body) });

function stubFetch(overrides: Record<string, unknown> = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, _init?: RequestInit) => {
    if (url in overrides) return response(overrides[url]);
    if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return response(COLLECTION);
    if (url === `/data/collections/${ROUTE_KEY}/books/advantage.json`) return response(ADVANTAGE);
    if (url === `/data/collections/${ROUTE_KEY}/books/harvard.json`) return response(HARVARD);
    if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return response(NODES);
    if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return response(EDGES);
    if (url === `/data/collections/${ROUTE_KEY}/sources.json`) return response(SOURCES);
    if (url === `/data/collections/${ROUTE_KEY}/views/index.json`) return response(VIEW_INDEX);
    throw new Error(`unexpected fetch: ${url}`);
  }));
}

function renderPage(initialPath = `/collections/${ROUTE_KEY}/books/advantage`) {
  const router = createMemoryRouter([{ path: "/", element: <AppShell />, children: [{ path: "collections/:routeKey/books/:bookKey", Component: BookMapPage, loader, errorElement: <RouteErrorPage /> }] }], { initialEntries: [initialPath] });
  render(<RouterProvider router={router} />);
  return router;
}

function invokeLoader(request = new Request(`http://localhost/collections/${ROUTE_KEY}/books/advantage`)) {
  return loader({ params: { routeKey: ROUTE_KEY, bookKey: "advantage" }, request, context: undefined } as unknown as LoaderFunctionArgs);
}

beforeAll(async () => { await i18nReady; });
beforeEach(() => { stubFetch(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("BookMapPage delivery-first reading view", () => {
  it("renders header, theme strand, chapters and authored node rows without legacy graph surfaces", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByTestId("book-map-header")).toBeTruthy();
    expect(screen.getByTestId("book-theme-strand")).toBeTruthy();
    expect(screen.getByTestId("book-theme-reading")).toBeTruthy();
    expect(screen.getAllByText("开局策略").length).toBeGreaterThan(0);
    expect(screen.getByText("第一章")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /第一章/ }));
    expect((await screen.findAllByText("开局定价")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("theme-node-grid")).toBeNull();
    expect(screen.queryByText("图形结构")).toBeNull();
  });

  it("defaults to the first theme and replaces invalid theme/chapter params", async () => {
    const router = renderPage(`/collections/${ROUTE_KEY}/books/advantage?theme=missing&chapter=missing`);
    expect(await screen.findByTestId("invalid-chapter-notice")).toBeTruthy();
    await vi.waitFor(() => expect(router.state.location.search).toBe("") );
    expect(screen.getByTestId("book-theme-reading")).toHaveTextContent("开局策略");
  });

  it("removes the legacy graph query while preserving unrelated params", async () => {
    const router = renderPage(`/collections/${ROUTE_KEY}/books/advantage?view=graph&keep=1`);
    await screen.findByTestId("book-theme-reading");
    await vi.waitFor(() => expect(router.state.location.search).toBe("?keep=1"));
    expect(screen.queryByText("图形结构")).toBeNull();
  });

  it("selects a cross-theme chapter, and closing it removes only chapter", async () => {
    const user = userEvent.setup();
    const router = renderPage(`/collections/${ROUTE_KEY}/books/advantage?theme=opening&chapter=ch02&foo=keep`);
    await screen.findByTestId("book-theme-reading");
    await vi.waitFor(() => {
      expect(router.state.location.search).toContain("theme=deadlock");
      expect(router.state.location.search).toContain("chapter=ch02");
    });
    await user.click(screen.getByRole("button", { name: /第二章/ }));
    await vi.waitFor(() => expect(router.state.location.search).toContain("foo=keep"));
    expect(router.state.location.search).not.toContain("chapter=");
  });

  it("opens a valid outline chapter with no curated theme row as an empty chapter", async () => {
    const router = renderPage(`/collections/${ROUTE_KEY}/books/advantage?theme=opening&chapter=ch99`);
    await screen.findByTestId("book-theme-reading");
    expect(router.state.location.search).toContain("chapter=ch99");
    expect(screen.getByText("第九十九章")).toBeTruthy();
    expect(screen.getByTestId("book-theme-reading-detail-ch99")).toBeTruthy();
  });

  it("opens a valid node and replaces a foreign node without guessing", async () => {
    const router = renderPage(`/collections/${ROUTE_KEY}/books/advantage?node=n_1`);
    expect(await screen.findByTestId("node-details-title")).toHaveTextContent("开局定价");
    router.navigate(`/collections/${ROUTE_KEY}/books/advantage?node=n_4`);
    await vi.waitFor(() => expect(router.state.location.search).toBe("") );
    expect(screen.queryByTestId("node-details-title")).toBeNull();
  });

  it("restores focus to the original full-node action after replacing the rail node", async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await user.click(await screen.findByRole("button", { name: /第一章/ }));
    const trigger = await screen.findByRole("button", { name: "打开知识点：开局定价" });
    trigger.focus();
    await user.click(trigger);
    expect(await screen.findByTestId("node-details-title")).toHaveTextContent("开局定价");

    await user.click(screen.getByTestId("node-details-disclosure-relations").querySelector("summary") as HTMLElement);
    await user.click(screen.getByRole("button", { name: "拒绝首次报价" }));
    await vi.waitFor(() => {
      expect(screen.getByTestId("node-details-title")).toHaveTextContent("拒绝首次报价");
      expect(router.state.location.search).toContain("node=n_2");
    });

    await user.click(document.querySelector<HTMLButtonElement>(".node-details-back")!);
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("loads the complete roster, ViewIndex and collection evidence", async () => {
    renderPage();
    await screen.findByTestId("book-theme-reading");
    const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map(([url]) => url as string);
    expect(calls).toEqual(expect.arrayContaining([`/data/collections/${ROUTE_KEY}/books/advantage.json`, `/data/collections/${ROUTE_KEY}/books/harvard.json`, `/data/collections/${ROUTE_KEY}/views/index.json`, `/data/collections/${ROUTE_KEY}/nodes.json`, `/data/collections/${ROUTE_KEY}/edges.json`, `/data/collections/${ROUTE_KEY}/sources.json`]));
    expect(calls.filter((url) => url === `/data/collections/${ROUTE_KEY}/books/advantage.json`)).toHaveLength(1);
  });

  it("passes the page loader's exact AbortSignal to every roster book request", async () => {
    const request = new Request(`http://localhost/collections/${ROUTE_KEY}/books/advantage`);
    const bookSignals: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `/data/collections/${ROUTE_KEY}/books/advantage.json` || url === `/data/collections/${ROUTE_KEY}/books/harvard.json`) {
        expect(init?.signal).toBe(request.signal);
        bookSignals.push(init?.signal as AbortSignal);
      }
      if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return response(COLLECTION);
      if (url === `/data/collections/${ROUTE_KEY}/books/advantage.json`) return response(ADVANTAGE);
      if (url === `/data/collections/${ROUTE_KEY}/books/harvard.json`) return response(HARVARD);
      if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return response(NODES);
      if (url === `/data/collections/${ROUTE_KEY}/edges.json`) return response(EDGES);
      if (url === `/data/collections/${ROUTE_KEY}/sources.json`) return response(SOURCES);
      if (url === VIEW_INDEX_URL) return response(VIEW_INDEX);
      throw new Error(`unexpected fetch: ${url}`);
    }));

    await invokeLoader(request);

    expect(bookSignals).toHaveLength(COLLECTION.bookKeys.length);
    expect(new Set(bookSignals)).toEqual(new Set([request.signal]));
  });

  it.each([
    ["missing book", { collection: { ...COLLECTION, bookKeys: ["advantage"] } }, /ViewIndex\.books/],
    ["extra book", { harvard: { ...HARVARD, key: "other-book" } }, /roster 顺序/],
    ["duplicate book", { harvard: ADVANTAGE }, /不得重复/],
    ["reordered roster", { advantage: HARVARD, harvard: ADVANTAGE }, /roster 顺序/],
  ])("rejects %s roster identity at the page loader boundary", async (_label, overrides, error) => {
    stubFetch(Object.fromEntries(Object.entries(overrides).map(([key, value]) => {
      const url = key === "collection" ? `/data/collections/${ROUTE_KEY}/collection.json` : `/data/collections/${ROUTE_KEY}/books/${key}.json`;
      return [url, value];
    })));

    await expect(invokeLoader()).rejects.toThrow(error);
  });

  it("fails closed when ViewIndex roster identity does not match", async () => {
    stubFetch({ [VIEW_INDEX_URL]: { ...VIEW_INDEX, books: [{ ...VIEW_INDEX.books[0], title: "错误书名" }, VIEW_INDEX.books[1]] } });
    renderPage();
    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });

  it("preserves source links and NodeDetails behavior", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /第一章/ }));
    expect(screen.getByRole("link", { name: "第一章 · 第 1–1 段" })).toHaveAttribute("href", expect.stringContaining("chapter=ch01"));
  });
});
