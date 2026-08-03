import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ViewIndex } from "@bkg/schema/src/view-index.js";
import { i18nReady } from "../i18n/index.js";
import { ViewPicker } from "./ViewPicker.js";

beforeAll(async () => {
  await i18nReady;
});

function canvasEntry(
  presetKey: string,
  title: string,
  priority: number,
  quickAccess: boolean,
): ViewIndex["entries"][number] {
  return {
    viewKey: "knowledge-canvas",
    presetKey,
    type: "canvas",
    kind: presetKey === "full-graph" ? "full-graph" : "local-bridge",
    title,
    priority,
    requiredForRelease: true,
    quickAccess,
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

// 6 quickAccess canvas presets (only the top 5 by priority show up top) + 1 non-quick canvas
// preset + 2 method chains — exercises every bucketing rule in one fixture.
const ENTRIES: ViewIndex["entries"] = [
  canvasEntry("full-graph", "完整全景", 0, true),
  canvasEntry("decision-authority", "决策权限", 1, true),
  canvasEntry("common-question-x", "共同问题", 2, true),
  canvasEntry("layered-y", "层级 Y", 3, true),
  canvasEntry("multi-perspective-z", "多视角 Z", 4, true),
  canvasEntry("local-bridge-w", "桥接 W", 5, true),
  canvasEntry("obscure-preset", "冷门预设", 6, false),
  chainEntry("chain-a", "方法链 A", 7),
  chainEntry("chain-b", "方法链 B", 8),
];

describe("ViewPicker", () => {
  it("shows only the top 5 quickAccess entries, ordered by priority, as pressable buttons", () => {
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    const quickGroup = screen.getByRole("group", { name: /快捷|quick/i });
    const buttons = within(quickGroup).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "完整全景",
      "决策权限",
      "共同问题",
      "层级 Y",
      "多视角 Z",
    ]);
  });

  it("marks the active canvas preset's quick-access button as pressed", () => {
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="decision-authority"
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "决策权限" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "完整全景" })).toHaveAttribute("aria-pressed", "false");
  });

  it("calls onSelectCanvas with the preset key when a quick-access button is clicked", async () => {
    const user = userEvent.setup();
    const onSelectCanvas = vi.fn();
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        onSelectCanvas={onSelectCanvas}
        onSelectMethodChain={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "决策权限" }));
    expect(onSelectCanvas).toHaveBeenCalledWith("decision-authority");
  });

  it("lists every entry beyond the top 5 — the 6th quickAccess preset, the non-quick preset, and both chains — in the more-views select", () => {
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    const select = screen.getByRole("combobox", { name: /更多视图|more views/i });
    // First option is the disabled "choose a view" placeholder, not a real entry.
    const [, ...optionLabels] = within(select)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(optionLabels).toEqual(["桥接 W", "冷门预设", "方法链 A", "方法链 B"]);
  });

  it("calls onSelectMethodChain with the viewKey when a chain is chosen from more views", async () => {
    const user = userEvent.setup();
    const onSelectMethodChain = vi.fn();
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={onSelectMethodChain}
      />,
    );

    await user.selectOptions(screen.getByRole("combobox", { name: /更多视图|more views/i }), "方法链 A");
    expect(onSelectMethodChain).toHaveBeenCalledWith("chain-a");
  });

  it("calls onSelectCanvas when a non-quick preset is chosen from more views", async () => {
    const user = userEvent.setup();
    const onSelectCanvas = vi.fn();
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        onSelectCanvas={onSelectCanvas}
        onSelectMethodChain={vi.fn()}
      />,
    );

    await user.selectOptions(screen.getByRole("combobox", { name: /更多视图|more views/i }), "冷门预设");
    expect(onSelectCanvas).toHaveBeenCalledWith("obscure-preset");
  });

  it("reflects an active method-chain view as the more-views select's current value", () => {
    render(
      <ViewPicker
        entries={ENTRIES}
        activeViewKey="chain-b"
        activePresetKey={null}
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: /更多视图|more views/i }).value).toBe(
      "m:chain-b",
    );
    // Nothing in the quick row can be "pressed" while a chain view is active.
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("omits the more-views control entirely when every entry fits in quick access", () => {
    render(
      <ViewPicker
        entries={ENTRIES.slice(0, 3)}
        activeViewKey="knowledge-canvas"
        activePresetKey="full-graph"
        onSelectCanvas={vi.fn()}
        onSelectMethodChain={vi.fn()}
      />,
    );

    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
