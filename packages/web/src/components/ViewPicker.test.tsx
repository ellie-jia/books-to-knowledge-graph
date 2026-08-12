import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ViewIndex } from "@bkg/schema/src/view-index.js";
import type { CanvasPresetKind } from "@bkg/schema/src/presentation.js";
import { i18nReady } from "../i18n/index.js";
import { ViewPicker } from "./ViewPicker.js";

beforeAll(async () => {
  await i18nReady;
});

function canvasEntry(
  presetKey: string,
  kind: CanvasPresetKind,
  title: string,
  priority: number,
): ViewIndex["entries"][number] {
  return {
    viewKey: "knowledge-canvas",
    presetKey,
    type: "canvas",
    kind,
    title,
    priority,
    requiredForRelease: true,
    quickAccess: priority < 5,
    conclusion: presetKey === "full-graph" ? null : "结论。",
    reason: "查看这一视图。",
    bookKeys: ["book-a"],
    nodeIds: ["node-a"],
    nodeCount: 1,
    relationTypes: [],
  };
}

function chainEntry(viewKey: string, title: string, priority: number): ViewIndex["entries"][number] {
  return {
    viewKey,
    presetKey: null,
    type: "method-chain",
    kind: null,
    title,
    priority,
    requiredForRelease: false,
    quickAccess: false,
    conclusion: "方法结论。",
    reason: "执行这一方法。",
    bookKeys: ["book-a"],
    nodeIds: ["node-a"],
    nodeCount: 1,
    relationTypes: [],
  };
}

const ENTRIES: ViewIndex["entries"] = [
  canvasEntry("full-graph", "full-graph", "完整全景", 0),
  canvasEntry("question-a", "common-question", "如何重新推进谈判？", 1),
  canvasEntry("question-b", "multi-perspective", "谁在影响谈判力量？", 2),
  canvasEntry("topic-a", "local-bridge", "从重建动力到掌控流程", 3),
  canvasEntry("topic-b", "layered", "从情报意识到利益分析", 4),
  chainEntry("chain-a", "方法链 A", 5),
  chainEntry("chain-b", "方法链 B", 6),
];

const NO_PREVIEWS: ReadonlyMap<string, string> = new Map();

describe("ViewPicker", () => {
  it("uses one knowledge-overview button and three category disclosures in priority order", () => {
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "知识全景" })).toHaveAttribute("aria-pressed", "true");

    const questionPanel = screen.getByText("问题探索").closest("details")!;
    expect(within(questionPanel).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "如何重新推进谈判？",
      "谁在影响谈判力量？",
    ]);

    const topicPanel = screen.getByText("跨书主题").closest("details")!;
    expect(within(topicPanel).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "从重建动力到掌控流程",
      "从情报意识到利益分析",
    ]);

    const methodPanel = screen.getByText("方法路径").closest("details")!;
    expect(within(methodPanel).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "方法链 A",
      "方法链 B",
    ]);
  });

  it("routes each card to the correct canvas or method-chain callback", async () => {
    const user = userEvent.setup();
    const onSelectCanvas = vi.fn();
    const onSelectMethodChain = vi.fn();
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={onSelectCanvas}
        onSelectMethodChain={onSelectMethodChain}
      />,
    );

    await user.click(screen.getByRole("button", { name: "如何重新推进谈判？" }));
    await user.click(screen.getByRole("button", { name: "从重建动力到掌控流程" }));
    await user.click(screen.getByRole("button", { name: "方法链 B" }));

    expect(onSelectCanvas).toHaveBeenNthCalledWith(1, "question-a");
    expect(onSelectCanvas).toHaveBeenNthCalledWith(2, "topic-a");
    expect(onSelectMethodChain).toHaveBeenCalledWith("chain-b");
  });

  it("reflects the active entry only in its own category and leaves knowledge overview unpressed", () => {
    const { rerender } = render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="question-b"
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "谁在影响谈判力量？" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "如何重新推进谈判？" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "从重建动力到掌控流程" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "知识全景" })).toHaveAttribute("aria-pressed", "false");

    rerender(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="chain-a"
        activePresetKey={null}
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "方法链 A" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "如何重新推进谈判？" })).toHaveAttribute("aria-pressed", "false");
  });

  it("always labels the full-graph entry as knowledge overview and selects it by preset key", async () => {
    const user = userEvent.setup();
    const onSelectCanvas = vi.fn();
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="topic-a"
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={onSelectCanvas}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "完整全景" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "知识全景" }));
    expect(onSelectCanvas).toHaveBeenCalledWith("full-graph");
  });

  it("omits only categories that have no published entries", () => {
    render(
      <ViewPicker
        entries={[ENTRIES[0]!, ENTRIES[1]!]}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.getByText("问题探索")).toBeTruthy();
    expect(screen.queryByText("跨书主题")).toBeNull();
    expect(screen.queryByText("方法路径")).toBeNull();
  });

  it("shows a canvas card's reason as a preview when one is available, and nothing extra when it isn't", () => {
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        previewByPresetKey={new Map([["question-a", "先判断停滞程度，再选择对应动作。"]])}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    const previewedCard = screen.getByRole("button", { name: "如何重新推进谈判？" });
    expect(previewedCard).toHaveTextContent("先判断停滞程度，再选择对应动作。");
    const unpreviewedCard = screen.getByRole("button", { name: "谁在影响谈判力量？" });
    expect(unpreviewedCard.textContent).toBe("谁在影响谈判力量？");
  });

  it("tracks recently selected views as chips, excluding whichever one is currently active", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.queryByRole("group", { name: "最近浏览" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "如何重新推进谈判？" }));
    rerender(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="question-a"
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );
    // The view just visited is now the active one, so it must not also show up as "recent".
    expect(screen.queryByRole("group", { name: "最近浏览" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "从重建动力到掌控流程" }));
    rerender(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="topic-a"
        previewByPresetKey={NO_PREVIEWS}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    const recent = screen.getByRole("group", { name: "最近浏览" });
    expect(within(recent).getByRole("button", { name: "如何重新推进谈判？" })).toBeTruthy();
  });
});
