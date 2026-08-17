import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { KnowledgeNode } from "@bkg/schema";
import { i18nReady } from "../i18n/index.js";
import type { PanoramaInspectorModel } from "./panorama-inspector-model.js";
import { PanoramaInspector } from "./PanoramaInspector.js";

beforeAll(async () => { await i18nReady; });

const theme = { id: "theme:book-a:focus", key: "focus", bookKey: "book-a", bookTitle: "优势谈判", title: "聚焦问题", summary: "主题摘要。", nodeIds: ["n_a"] };
const columnTheme = { ...theme, id: "theme:book-b:method", bookKey: "book-b", bookTitle: "哈佛谈判术", title: "行动方法" };
const node: KnowledgeNode = { id: "n_a", type: "claim", title: "识别问题", summary: "节点摘要。", bookKey: "book-a", sourceKeys: [], provenance: "author_explicit", titleSource: "curated_label" };

function renderInspector(model: PanoramaInspectorModel, options: {
  readonly onOpenRelation?: (edgeId: string, bookKeys: readonly [string, string]) => void;
  readonly onClearRelation?: () => void;
} = {}) {
  const relationProps = options.onOpenRelation ? { onOpenRelation: options.onOpenRelation } : {};
  const clearProps = options.onClearRelation ? { onClearRelation: options.onClearRelation } : {};
  return render(<MemoryRouter><PanoramaInspector model={model} routeKey="fixture--f00001" onOpenNode={vi.fn()} onBackToTheme={vi.fn()} {...relationProps} {...clearProps} /></MemoryRouter>);
}

const edgeOne = { id: "e_supports", from: "n_a", to: "n_b", type: "supports" as const, explanation: "方法支撑。", evidenceSourceKeys: [], provenance: "agent_curated" as const, crossBook: true };
const edgeTwo = { id: "e_contradicts", from: "n_b", to: "n_a", type: "contradicts" as const, explanation: "保留不同判断。", evidenceSourceKeys: [], provenance: "agent_curated" as const, crossBook: true };

describe("PanoramaInspector", () => {
  it("renders empty, theme, relation, and node states in one accessible region", async () => {
    const empty = renderInspector({ kind: "empty" });
    const openRelation = vi.fn();
    expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("从书籍或主题开始");
    const sourcedNode = { ...node, sourceKeys: ["book-a/s1"] };
    empty.rerender(<MemoryRouter><PanoramaInspector model={{ kind: "theme", theme, nodes: [sourcedNode], viewReferences: [] }} routeKey="fixture--f00001" onOpenNode={vi.fn()} onBackToTheme={vi.fn()} /></MemoryRouter>);
    expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("优势谈判 · 主题");
    expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("识别问题");
    expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("观点 · 1 来源");
    expect(screen.getByTestId("panorama-theme-details")).toHaveTextContent("节点摘要。");
    empty.rerender(<MemoryRouter><PanoramaInspector model={{ kind: "cell", rowTheme: theme, columnTheme, bookKeys: ["book-a", "book-b"], edges: [
      { edge: edgeOne, fromTitle: "识别问题", toTitle: "形成行动" },
      { edge: edgeTwo, fromTitle: "形成行动", toTitle: "识别问题" },
    ], viewReferences: [] }} routeKey="fixture--f00001" onOpenNode={vi.fn()} onBackToTheme={vi.fn()} onOpenRelation={openRelation} /></MemoryRouter>);
    const relationDetails = screen.getByTestId("panorama-relation-details");
    expect(relationDetails).toHaveTextContent("识别问题 → 形成行动");
    expect(relationDetails).toHaveTextContent("形成行动 → 识别问题");
    expect(relationDetails).toHaveTextContent("保留不同判断。");
    expect(relationDetails).not.toHaveTextContent("n_a");
    const relationActions = within(relationDetails).getAllByRole("button");
    expect(relationActions).toHaveLength(2);
    const user = userEvent.setup();
    await user.click(relationActions[0]!);
    await user.click(relationActions[1]!);
    expect(openRelation).toHaveBeenNthCalledWith(1, "e_supports", ["book-a", "book-b"]);
    expect(openRelation).toHaveBeenNthCalledWith(2, "e_contradicts", ["book-a", "book-b"]);
    empty.rerender(<MemoryRouter><PanoramaInspector model={{ kind: "node", node, bookTitle: "优势谈判", localSourceFingerprint: null, theme, previousNodes: [], nextNodes: [], relations: [], sources: [], viewReferences: [{ key: "canvas:question", title: "如何识别问题？", category: "question", href: "/collections/fixture--f00001/explore/knowledge-canvas?preset=question" }] }} routeKey="fixture--f00001" onOpenNode={vi.fn()} onBackToTheme={vi.fn()} /></MemoryRouter>);
    expect(screen.getByTestId("panorama-inspector")).toHaveTextContent("节点摘要。");
    expect(screen.getByRole("heading", { name: "在书里的位置" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "与其他知识点的关系 · 0" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "来源与原文 · 0" })).toBeVisible();
    expect(screen.getByText("通向的视图（1）")).toBeVisible();
    expect(screen.getByRole("link", { name: "问题 · 如何识别问题？" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "← 返回「聚焦问题」" }));
  });

  it("clears an exact relation through its explicit action without choosing an edge", async () => {
    const clearRelation = vi.fn();
    renderInspector({ kind: "exact-relation", rowTheme: theme, columnTheme, bookKeys: ["book-a", "book-b"], edges: [{ edge: edgeOne, fromTitle: "识别问题", toTitle: "形成行动" }], viewReferences: [] }, { onClearRelation: clearRelation });

    await userEvent.setup().click(screen.getByRole("button", { name: "返回主题" }));

    expect(clearRelation).toHaveBeenCalledTimes(1);
  });
});
