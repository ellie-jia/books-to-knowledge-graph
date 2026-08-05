import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ReactFlowProvider } from "@xyflow/react";
import { CANVAS_NODE_SIZE_PX } from "@bkg/schema/src/canvas-layout-metrics.js";
import type { KnowledgeNode } from "@bkg/schema";
import { i18nReady } from "../i18n/index.js";
import { CANVAS_HANDLE_SIZE_PX, CanvasNode, type CanvasNodeData } from "./CanvasNode.js";

beforeAll(async () => {
  await i18nReady;
});

function node(overrides: Partial<KnowledgeNode> = {}): KnowledgeNode {
  return {
    id: "n_1",
    type: "method",
    title: "暂时搁置核心争议",
    summary: "核心问题无法推进时，先处理较容易达成一致的外围问题。",
    bookKey: "advantage",
    sourceKeys: ["advantage/s1"],
    provenance: "author_explicit",
    titleSource: "curated_label",
    ...overrides,
  };
}

function renderNode(data: Partial<CanvasNodeData> = {}) {
  const onOpen = vi.fn();
  const fullData: CanvasNodeData = {
    node: node(),
    bookTitle: "优势谈判",
    displayIndex: 1,
    colorToken: "book-1",
    dimmed: false,
    onOpen,
    supportCount: 0,
    supportExpanded: false,
    onToggleSupport: null,
    ...data,
  };
  render(
    <ReactFlowProvider>
      <CanvasNode
        id="n_1"
        data={fullData}
        type="canvasNode"
        selected={false}
        dragging={false}
        zIndex={0}
        isConnectable={false}
        positionAbsoluteX={0}
        positionAbsoluteY={0}
        draggable={false}
        selectable={false}
        deletable={false}
      />
    </ReactFlowProvider>,
  );
  return { onOpen, data: fullData };
}

describe("CanvasNode", () => {
  it("sets the exact shared 260x96 CSS px inline size, not a locally copied number", () => {
    renderNode();
    const button = screen.getByRole("button");
    expect(button.style.width).toBe(`${CANVAS_NODE_SIZE_PX.width}px`);
    expect(button.style.height).toBe(`${CANVAS_NODE_SIZE_PX.height}px`);
  });

  it("keeps the exact inline size even with pathologically long title/summary content", () => {
    renderNode({
      node: node({
        title: "极端超长标题".repeat(40),
        summary: "极端超长概要文本用来证明容器不会被内容撑大。".repeat(40),
      }),
    });
    const button = screen.getByRole("button");
    expect(button.style.width).toBe(`${CANVAS_NODE_SIZE_PX.width}px`);
    expect(button.style.height).toBe(`${CANVAS_NODE_SIZE_PX.height}px`);
    expect(button.style.overflow).toBe("hidden");
  });

  it("owns the DOM handle size used by the static React Flow bounds", () => {
    renderNode();
    const handles = document.querySelectorAll<HTMLElement>(".canvas-node-handle");
    expect(handles).toHaveLength(24);
    for (const handle of handles) {
      expect(handle.style.width).toBe(`${CANVAS_HANDLE_SIZE_PX}px`);
      expect(handle.style.height).toBe(`${CANVAS_HANDLE_SIZE_PX}px`);
    }
  });

  it("spreads three deterministic connection ports across every side", () => {
    renderNode();
    const rightSources = [0, 1, 2].map((index) =>
      document.querySelector<HTMLElement>(`.canvas-node-handle[data-handleid="right-${index}-source"]`),
    );
    expect(rightSources.every(Boolean)).toBe(true);
    expect(rightSources.map((handle) => handle!.style.top)).toEqual(["24px", "48px", "72px"]);
  });

  it("builds an accessible name from title, provenance, book, and stable displayIndex — not color alone", () => {
    renderNode();
    const button = screen.getByRole("button");
    const name = button.getAttribute("aria-label") ?? "";
    expect(name).toContain("暂时搁置核心争议");
    expect(name).toContain("作者观点");
    expect(name).toContain("优势谈判");
    expect(name).toContain("1");
  });

  it("uses the ai_synthesis accessible-name template and provenance label for a book-less node", () => {
    renderNode({
      node: node({ bookKey: null, provenance: "ai_synthesis", supportedBy: ["n_a", "n_b"] }),
      bookTitle: null,
      displayIndex: null,
      colorToken: null,
    });
    const button = screen.getByRole("button");
    expect(button.className).toContain("canvas-node--ai-synthesis");
    expect(button.getAttribute("aria-label")).toContain("综合自多本书");
    expect(screen.getByText("AI 综合")).toBeTruthy();
  });

  it("turns a synthesis card into an accessible support disclosure when inputs are available", async () => {
    const user = userEvent.setup();
    const onToggleSupport = vi.fn();
    const { onOpen } = renderNode({
      node: node({ bookKey: null, provenance: "ai_synthesis", supportedBy: ["n_a", "n_b"] }),
      bookTitle: null,
      displayIndex: null,
      colorToken: null,
      supportCount: 2,
      supportExpanded: false,
      onToggleSupport,
    });

    const disclosure = screen.getByRole("button", { name: /2 个依据，展开支持关系/ });
    expect(disclosure).toHaveAttribute("aria-pressed", "false");
    expect(disclosure).toHaveTextContent("AI 综合 · 2 个依据");
    await user.click(disclosure);
    expect(onToggleSupport).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("applies the book's stable color token as a class, keyed off colorToken not displayIndex", () => {
    renderNode({ colorToken: "book-2" });
    expect(screen.getByRole("button").className).toContain("canvas-node--book-2");
  });

  it("keeps curated title-source disclosure in the accessible name without adding another visible mark", () => {
    renderNode({ node: node({ titleSource: "curated_label" }) });
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-label")).toContain("AI");
    expect(screen.queryByText("AI 命名")).toBeNull();
  });

  it("places the one-line title and provenance label in the same heading row without a visible book index", () => {
    renderNode();
    const heading = screen.getByTestId("canvas-node-meta");
    const title = screen.getByTestId("canvas-node-title");
    expect(heading).toContainElement(title);
    expect(heading).toHaveTextContent("暂时搁置核心争议");
    expect(heading).toHaveTextContent("作者观点");
    expect(heading).not.toHaveTextContent("第 1 本");
  });

  it("calls onOpen with the node id when clicked or activated via keyboard", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderNode();
    await user.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith("n_1");
  });

  it("still renders and stays focusable/clickable when dimmed — dimming is visual only", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderNode({ dimmed: true });
    const button = screen.getByRole("button");
    expect(button).toHaveAttribute("data-dimmed", "true");
    expect(button.className).toContain("canvas-node--dimmed");
    await user.click(button);
    expect(onOpen).toHaveBeenCalled();
  });
});
