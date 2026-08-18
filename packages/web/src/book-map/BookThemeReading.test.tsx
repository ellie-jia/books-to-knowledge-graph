import type { BookRuntime } from "@bkg/schema";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import type { BookMapThemeSection } from "./book-map-model.js";
import { BookThemeReading } from "./BookThemeReading.js";

const READY_CHAPTER: BookRuntime["outline"][number] = {
  chapterKey: "ch01",
  title: "先定目标",
  order: 1,
  digestPath: "books/advantage/chapter-digests/ch01.json",
  digestState: "ready",
};

const THEME: BookMapThemeSection = {
  key: "anchoring",
  title: "设定锚点",
  summary: "先建立谈判起点。",
  nodeCount: 2,
  chapterCount: 2,
  coverageRuns: [{ startOrder: 1, endOrder: 1 }, { startOrder: 3, endOrder: 3 }],
  nodeIds: ["n_anchor", "n_target"],
  rows: [
    {
      kind: "chapter",
      chapterKey: READY_CHAPTER.chapterKey,
      title: READY_CHAPTER.title,
      order: READY_CHAPTER.order,
      digest: READY_CHAPTER,
      nodeIds: ["n_anchor", "n_target"],
      nodes: [
        {
          nodeId: "n_anchor",
          title: "目标区间",
          summary: "先确定可接受的范围。",
          type: "claim",
          spansChapters: ["ch01"],
          sourceLocations: [{ sourceKey: "advantage/ch01/p2", chapterKey: "ch01", chapterTitle: "先定目标", paragraphStart: 2, paragraphEnd: 4 }],
          relationAnnotations: [{ edgeId: "e_anchor", fromNodeId: "n_anchor", toNodeId: "n_other", otherNodeId: "n_other", otherNodeTitle: "推进方案", otherBookTitle: "另一种谈判方法", explanation: "目标框架为推进方案提供判断起点。", type: "supports", direction: "from", href: "/collections/route-a/explore/knowledge-canvas?preset=full-graph&book=advantage&book=other&relation=e_anchor" }],
        },
        {
          nodeId: "n_target",
          title: "理想目标",
          summary: "目标应当高于底线。",
          type: "claim",
          spansChapters: ["ch01"],
          sourceLocations: [],
          relationAnnotations: [],
        },
      ],
      relationAnnotations: [],
    },
    { kind: "gap", fromChapterKey: "ch01", toChapterKey: "ch03", missingChapterKeys: ["ch02"] },
    {
      kind: "chapter",
      chapterKey: "ch03",
      title: "交换条件",
      order: 3,
      digest: { chapterKey: "ch03", digestState: "unavailable", digestPath: null },
      nodeIds: [],
      nodes: [],
      relationAnnotations: [],
    },
  ],
};

const DIGEST = {
  schemaVersion: 1,
  bookKey: "advantage",
  chapterKey: "ch01",
  summary: { text: "先建立判断框架。", sourceKeys: ["advantage/ch01/p2"] },
  concepts: [], methods: [], mechanisms: [], conditions: [], limitations: [],
};

function okResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("BookThemeReading", () => {
  beforeAll(async () => {
    await i18nReady;
  });

  it("renders chapter/node reading rows, gaps, routed evidence, relation links, and authored views", async () => {
    const onOpenNode = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => okResponse(DIGEST)));
    render(<MemoryRouter><BookThemeReading
      theme={THEME}
      bookKey="advantage"
      routeKey="route-a"
      authoredViewLinks={[{ viewKey: "knowledge-canvas", type: "canvas", title: "谈判方法图", conclusion: "从目标开始。", href: "/collections/route-a/explore/knowledge-canvas?preset=authored-view", bookKeys: ["advantage"], nodeIds: ["n_anchor"] }]}
      onOpenNode={onOpenNode}
    /></MemoryRouter>);

    expect(screen.getByRole("heading", { level: 2, name: "设定锚点" })).toBeTruthy();
    expect(screen.getByText("先定目标")).toBeTruthy();
    expect(screen.getByRole("button", { name: /先定目标/ })).toHaveTextContent("目标区间 · 理想目标");
    expect(screen.getByText(/跳过/)).toBeTruthy();
    expect(screen.getByText("交换条件")).toBeTruthy();
    expect(screen.queryByText("n_anchor")).toBeNull();
    expect(screen.queryByText(/graph/i)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /展开先定目标/ }));
    expect(screen.getAllByRole("link", { name: /第 2–4 段/ })[0]).toHaveAttribute("href", "/collections/route-a/sources?book=advantage&chapter=ch01&source=advantage%2Fch01%2Fp2");
    const crossBookCard = screen.getByText("跨书连接 · 提供佐证").closest(".book-theme-reading__cross-book")!;
    expect(crossBookCard).toHaveTextContent("推进方案");
    expect(crossBookCard).toHaveTextContent("另一种谈判方法");
    expect(screen.getByText("目标框架为推进方案提供判断起点。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "在全景里看这一格 →" })).toHaveAttribute("href", "/collections/route-a/explore/knowledge-canvas?preset=full-graph&book=advantage&book=other&relation=e_anchor");
    expect(screen.queryByRole("heading", { name: "本章进入知识图谱" })).toBeNull();
    expect(screen.getByRole("link", { name: "打开谈判方法图" })).toHaveAttribute("href", "/collections/route-a/explore/knowledge-canvas?preset=authored-view");
    await userEvent.click(screen.getByRole("button", { name: /打开知识点：目标区间/ }));
    expect(onOpenNode).toHaveBeenCalledWith("n_anchor");
    await userEvent.click(screen.getByRole("button", { name: /收起先定目标/ }));
    expect(screen.queryByTestId("book-theme-reading-detail-ch01")).toBeNull();
  });

  it("does not fetch before expansion and aborts a loading digest when collapsed", async () => {
    let signal: AbortSignal | undefined;
    const fetchSpy = vi.fn(async (_path: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    });
    vi.stubGlobal("fetch", fetchSpy);
    render(<MemoryRouter><BookThemeReading theme={{ ...THEME, rows: [THEME.rows[0]!] }} bookKey="advantage" routeKey="route-a" /></MemoryRouter>);
    expect(fetchSpy).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /先定目标/ }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("chapter-digest-loading")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /先定目标/ }));
    await waitFor(() => expect(signal?.aborted).toBe(true));
  });

  it("does not request an unavailable descriptor", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<MemoryRouter><BookThemeReading theme={{ ...THEME, rows: [THEME.rows[2]!] }} bookKey="advantage" routeKey="route-a" /></MemoryRouter>);
    await userEvent.click(screen.getByRole("button", { name: /交换条件/ }));
    expect(screen.getByTestId("chapter-digest-unavailable")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("marks a collapsed chapter row that has a cross-book relation, and only that one", () => {
    render(<MemoryRouter><BookThemeReading theme={THEME} bookKey="advantage" routeKey="route-a" /></MemoryRouter>);
    // ch01 的 n_anchor 有一条 href 非空的关系（跨书才会生成 panorama URL，见
    // book-map-model.ts 的 relationUrl 计算），ch03 没有任何节点。折叠状态下就要能看出差别。
    expect(screen.getByRole("button", { name: /先定目标/ })).toHaveAccessibleName(/含跨书关联/);
    expect(screen.getByRole("button", { name: /交换条件/ })).not.toHaveAccessibleName(/含跨书关联/);
  });

  it("renders multiple authored Canvas presets with unique identities", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<MemoryRouter><BookThemeReading
      theme={THEME}
      bookKey="advantage"
      routeKey="route-a"
      authoredViewLinks={[
        { viewKey: "knowledge-canvas", type: "canvas", title: "全图", conclusion: null, href: "/collections/route-a/explore/knowledge-canvas?preset=full-graph", bookKeys: ["advantage"], nodeIds: ["n_anchor"] },
        { viewKey: "knowledge-canvas", type: "canvas", title: "策展路径", conclusion: "从目标开始。", href: "/collections/route-a/explore/knowledge-canvas?preset=authored-view", bookKeys: ["advantage"], nodeIds: ["n_anchor"] },
      ]}
    /></MemoryRouter>);

    expect(screen.getByRole("link", { name: "打开全图" })).toHaveAttribute("href", "/collections/route-a/explore/knowledge-canvas?preset=full-graph");
    expect(screen.getByRole("link", { name: "打开策展路径" })).toHaveAttribute("href", "/collections/route-a/explore/knowledge-canvas?preset=authored-view");
    expect(consoleError.mock.calls.some(([message]) => typeof message === "string" && message.includes("unique \"key\""))).toBe(false);
    consoleError.mockRestore();
  });
});
