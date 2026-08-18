import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { BookRuntime, CanvasRuntimePreset, KnowledgeEdge, KnowledgeNode, ViewIndex } from "@bkg/schema";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { KnowledgePanorama } from "./KnowledgePanorama.js";

beforeAll(async () => {
  await i18nReady;
});

const BOOKS: BookRuntime[] = [
  {
    schemaVersion: 3, key: "book-a", displayIndex: 1, title: "优势谈判", fullTitle: "优势谈判", author: "作者 A", language: "zh-CN", focusSummary: "聚焦问题。", colorToken: "book-1", localSourceFingerprint: "lsrc-a",
    outline: [], themes: [{ key: "focus", title: "聚焦问题", summary: "先看清真正需要解决的问题。", nodeIds: ["n-a", "n-a2"] }], nodeIds: ["n-a", "n-a2"], internalEdgeIds: [], canvas: { layout: "containers", groups: [], positions: {}, edgeIds: [] },
  },
  {
    schemaVersion: 3, key: "book-b", displayIndex: 2, title: "哈佛谈判术", fullTitle: "哈佛谈判术", author: "作者 B", language: "zh-CN", focusSummary: "行动方法。", colorToken: "book-2", localSourceFingerprint: "lsrc-b",
    outline: [], themes: [{ key: "method", title: "行动方法", summary: "把判断变成下一步行动。", nodeIds: ["n-b"] }], nodeIds: ["n-b"], internalEdgeIds: [], canvas: { layout: "containers", groups: [], positions: {}, edgeIds: [] },
  },
];
const NODES: KnowledgeNode[] = [
  { id: "n-a", type: "claim", title: "识别真正问题", summary: "概要 A", bookKey: "book-a", sourceKeys: [], provenance: "author_explicit", titleSource: "curated_label" },
  { id: "n-a2", type: "method", title: "推进下一步", summary: "概要 A2", bookKey: "book-a", sourceKeys: [], provenance: "author_explicit", titleSource: "curated_label" },
  { id: "n-b", type: "claim", title: "形成行动方案", summary: "概要 B", bookKey: "book-b", sourceKeys: [], provenance: "author_explicit", titleSource: "curated_label" },
];
const EDGES: KnowledgeEdge[] = [{ id: "edge-1", from: "n-a", to: "n-b", type: "supports", explanation: "方法支撑问题判断。", evidenceSourceKeys: [], provenance: "agent_curated", crossBook: true }];
const PRESET: CanvasRuntimePreset = {
  key: "full-graph", kind: "full-graph", title: "完整全景", reason: "全量关系。", priority: 0, requiredForRelease: true,
  groups: [
    { id: "container-a", key: "book-a", bookKey: "book-a", parentGroupId: null, title: "优势谈判", order: 1, kind: "book", placement: null, nodeIds: [] },
    { id: "group-a", key: "focus", bookKey: "book-a", parentGroupId: "container-a", title: "聚焦问题", order: 1, kind: "semantic", placement: null, nodeIds: ["n-a", "n-a2"] },
    { id: "container-b", key: "book-b", bookKey: "book-b", parentGroupId: null, title: "哈佛谈判术", order: 2, kind: "book", placement: null, nodeIds: [] },
    { id: "group-b", key: "method", bookKey: "book-b", parentGroupId: "container-b", title: "行动方法", order: 1, kind: "semantic", placement: null, nodeIds: ["n-b"] },
  ],
  focusNodeIds: [], highlightEdgeIds: [], layoutEdgeIds: ["edge-1"], supportLinks: [], positions: { "n-a": { x: 0, y: 0 }, "n-a2": { x: 1, y: 0 }, "n-b": { x: 2, y: 0 } }, fitNodeIds: ["n-a", "n-a2", "n-b"], fitPadding: 48, dimNonFocus: false, quickAccess: true, guide: null,
};
const VIEW_INDEX: ViewIndex = { schemaVersion: 2, routeKey: "negotiation", books: BOOKS.map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex })), totalNodeCount: 3, entries: [] };

describe("KnowledgePanorama", () => {
  it("renders every relation in a selected theme pair without a second-level action", async () => {
    const user = userEvent.setup();
    const onOpenNode = vi.fn();
    render(<MemoryRouter initialEntries={["/collections/negotiation/explore/knowledge-canvas?preset=full-graph"]}><KnowledgePanorama routeKey="negotiation" collectionTitle="谈判知识库" collectionDescription="两本书的共同视角。" sources={[]} viewIndex={VIEW_INDEX} books={BOOKS} nodes={NODES} edges={EDGES} preset={PRESET} topicViewCount={4} coveredNodeCount={2} totalNodeCount={3} onClearNode={vi.fn()} onOpenNode={onOpenNode} /></MemoryRouter>);

    expect(screen.getByTestId("knowledge-panorama")).toBeTruthy();
    expect(screen.queryByTestId("knowledge-canvas")).toBeNull();
    expect(screen.getByRole("heading", { name: "《优势谈判》× 《哈佛谈判术》" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "聚焦问题 × 行动方法：提供佐证" }));
    expect(screen.getByTestId("panorama-relation-details")).toBeTruthy();
    expect(screen.getByText("方法支撑问题判断。")).toBeTruthy();
    expect(screen.getByTestId("panorama-relation-details")).toHaveTextContent("提供佐证");
    expect(screen.getByTestId("panorama-relation-details")).toHaveTextContent("识别真正问题 → 形成行动方案");
    expect(screen.getByTestId("panorama-relation-details")).not.toHaveTextContent("supports");
    expect(screen.getByTestId("panorama-relation-details")).not.toHaveTextContent("n-a");
    expect(screen.getByTestId("panorama-relation-details")).toHaveTextContent("聚焦问题 × 行动方法");
    expect(screen.getByTestId("panorama-relation-details")).toHaveTextContent("这个主题组合下的 1 条跨书关系");
    expect(screen.getByTestId("panorama-relation-details").querySelector("button")).toBeNull();
  });

  it("shows the prompt when only one book is selected and opens theme nodes", async () => {
    const user = userEvent.setup();
    const onOpenNode = vi.fn();
    render(<MemoryRouter initialEntries={["/collections/negotiation/explore/knowledge-canvas?preset=full-graph"]}><KnowledgePanorama routeKey="negotiation" collectionTitle="谈判知识库" collectionDescription="两本书的共同视角。" sources={[]} viewIndex={VIEW_INDEX} books={BOOKS} nodes={NODES} edges={EDGES} preset={PRESET} topicViewCount={4} coveredNodeCount={2} totalNodeCount={3} onClearNode={vi.fn()} onOpenNode={onOpenNode} /></MemoryRouter>);

    await user.click(screen.getByRole("button", { name: "哈佛谈判术" }));
    expect(screen.getByTestId("panorama-comparison-prompt")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^聚焦问题/ }));
    expect(screen.getByTestId("panorama-theme-details")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "识别真正问题" }));
    expect(onOpenNode).toHaveBeenCalledWith("n-a", { initialDisclosure: "sources", sequence: ["n-a", "n-a2"] });
  });

  it("keeps the matrix beside the inspector so a selection stays on screen", () => {
    const { container } = render(<MemoryRouter initialEntries={["/collections/negotiation/explore/knowledge-canvas?preset=full-graph"]}><KnowledgePanorama routeKey="negotiation" collectionTitle="谈判知识库" collectionDescription="两本书的共同视角。" sources={[]} viewIndex={VIEW_INDEX} books={BOOKS} nodes={NODES} edges={EDGES} preset={PRESET} topicViewCount={4} coveredNodeCount={2} totalNodeCount={3} onClearNode={vi.fn()} onOpenNode={vi.fn()} /></MemoryRouter>);

    const main = container.querySelector(".panorama-stage-main")!;
    const inspector = container.querySelector(".panorama-inspector")!;
    const matrixArea = container.querySelector("[data-testid='panorama-comparison-prompt'], .panorama-matrix-section")!;

    // 矩阵和检查器必须同处 .panorama-stage-layout 的两栏里：点一格之后，说明就在
    // 右边同一屏内。曾经把矩阵挪出栅格占满页宽以消掉横滚，结果选中后说明跑到
    // 视口之外——横滚是 matrixDescription 写明的行为，不该拿可见性去换。
    expect(main.contains(matrixArea)).toBe(true);
    expect(main.parentElement).toBe(inspector.parentElement);
    expect(container.querySelector(".panorama-stage-wide")).toBeNull();
  });

  it("uses authored current-theme order for the node sequence", () => {
    render(<MemoryRouter initialEntries={["/collections/negotiation/explore/knowledge-canvas?preset=full-graph&node=n-a2"]}><KnowledgePanorama routeKey="negotiation" collectionTitle="谈判知识库" collectionDescription="两本书的共同视角。" sources={[]} viewIndex={VIEW_INDEX} books={BOOKS} nodes={NODES} edges={EDGES} preset={PRESET} topicViewCount={4} coveredNodeCount={3} totalNodeCount={3} onClearNode={vi.fn()} onOpenNode={vi.fn()} /></MemoryRouter>);

    expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("从书籍或主题开始");
    expect(screen.queryByRole("heading", { name: "在书里的位置" })).toBeNull();
  });
});
