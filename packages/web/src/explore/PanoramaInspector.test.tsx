import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { KnowledgeNode } from "@bkg/schema";
import { i18nReady } from "../i18n/index.js";
import type { PanoramaInspectorModel } from "./panorama-inspector-model.js";
import { PanoramaInspector } from "./PanoramaInspector.js";

beforeAll(async () => { await i18nReady; });

const theme = { id: "theme:book-a:focus", key: "focus", bookKey: "book-a", bookTitle: "优势谈判", title: "聚焦问题", summary: "主题摘要。", nodeIds: ["n_a"] };
const node: KnowledgeNode = { id: "n_a", type: "claim", title: "识别问题", summary: "节点摘要。", bookKey: "book-a", sourceKeys: [], provenance: "author_explicit", titleSource: "curated_label" };

function renderInspector(model: PanoramaInspectorModel) {
  return render(<MemoryRouter><PanoramaInspector model={model} routeKey="fixture--f00001" onOpenNode={vi.fn()} onBackToTheme={vi.fn()} /></MemoryRouter>);
}

describe("PanoramaInspector", () => {
  it("renders empty, theme, relation, and node states in one accessible region", async () => {
    const empty = renderInspector({ kind: "empty" });
    expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("从书籍或主题开始");
    const sourcedNode = { ...node, sourceKeys: ["book-a/s1"] };
    empty.rerender(<MemoryRouter><PanoramaInspector model={{ kind: "theme", theme, nodes: [sourcedNode], viewReferences: [] }} routeKey="fixture--f00001" onOpenNode={vi.fn()} onBackToTheme={vi.fn()} /></MemoryRouter>);
    expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("优势谈判 · 主题");
    expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("识别问题");
    expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("观点 · 1 来源");
    expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("节点摘要。");
    empty.rerender(<MemoryRouter><PanoramaInspector model={{ kind: "relation", rowTheme: theme, columnTheme: { ...theme, id: "theme:book-b:method", bookKey: "book-b", bookTitle: "哈佛谈判术", title: "行动方法" }, edges: [{ edge: { id: "e_supports", from: "n_a", to: "n_b", type: "supports", explanation: "方法支撑。", evidenceSourceKeys: [], provenance: "agent_curated", crossBook: true }, fromTitle: "识别问题", toTitle: "形成行动" }], viewReferences: [] }} routeKey="fixture--f00001" onOpenNode={vi.fn()} onBackToTheme={vi.fn()} /></MemoryRouter>);
    expect(screen.getByTestId("panorama-relation-details")).toHaveTextContent("识别问题 → 形成行动");
    expect(screen.getByTestId("panorama-relation-details")).not.toHaveTextContent("n_a");
    empty.rerender(<MemoryRouter><PanoramaInspector model={{ kind: "node", node, bookTitle: "优势谈判", localSourceFingerprint: null, theme, previousNodes: [], nextNodes: [], relations: [], sources: [], viewReferences: [{ key: "canvas:question", title: "如何识别问题？", category: "question", href: "/collections/fixture--f00001/explore/knowledge-canvas?preset=question" }] }} routeKey="fixture--f00001" onOpenNode={vi.fn()} onBackToTheme={vi.fn()} /></MemoryRouter>);
    expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("节点摘要。");
    expect(screen.getByRole("heading", { name: "在书里的位置" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "与其他知识点的关系 · 0" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "来源与原文 · 0" })).toBeVisible();
    expect(screen.getByText("通向的视图（1）")).toBeVisible();
    expect(screen.getByRole("link", { name: "问题 · 如何识别问题？" })).toBeVisible();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "← 返回「聚焦问题」" }));
  });
});
