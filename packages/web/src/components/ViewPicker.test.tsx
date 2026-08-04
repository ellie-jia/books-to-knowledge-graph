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

describe("ViewPicker", () => {
  it("uses one knowledge-overview button and three intent-based selectors in priority order", () => {
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "知识全景" })).toHaveAttribute("aria-pressed", "true");
    const questions = screen.getByRole("combobox", { name: "问题探索" });
    expect(within(questions).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "选择一个问题",
      "如何重新推进谈判？",
      "谁在影响谈判力量？",
    ]);
    const topics = screen.getByRole("combobox", { name: "跨书主题" });
    expect(within(topics).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "选择一个跨书主题",
      "从重建动力到掌控流程",
      "从情报意识到利益分析",
    ]);
    const methods = screen.getByRole("combobox", { name: "方法路径" });
    expect(within(methods).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "选择一条方法路径",
      "方法链 A",
      "方法链 B",
    ]);
  });

  it("routes each selector to the correct canvas or method-chain callback", async () => {
    const user = userEvent.setup();
    const onSelectCanvas = vi.fn();
    const onSelectMethodChain = vi.fn();
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        onSelectCanvas={onSelectCanvas}
        onSelectMethodChain={onSelectMethodChain}
      />,
    );

    await user.selectOptions(screen.getByRole("combobox", { name: "问题探索" }), "如何重新推进谈判？");
    await user.selectOptions(screen.getByRole("combobox", { name: "跨书主题" }), "从重建动力到掌控流程");
    await user.selectOptions(screen.getByRole("combobox", { name: "方法路径" }), "方法链 B");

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
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "问题探索" }).value).toBe("c:question-b");
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "跨书主题" }).value).toBe("");
    expect(screen.getByRole("button", { name: "知识全景" })).toHaveAttribute("aria-pressed", "false");

    rerender(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="chain-a"
        activePresetKey={null}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "方法路径" }).value).toBe("m:chain-a");
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "问题探索" }).value).toBe("");
  });

  it("always labels the full-graph entry as knowledge overview and selects it by preset key", async () => {
    const user = userEvent.setup();
    const onSelectCanvas = vi.fn();
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="topic-a"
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
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.getByRole("combobox", { name: "问题探索" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "跨书主题" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "方法路径" })).toBeNull();
  });
});
