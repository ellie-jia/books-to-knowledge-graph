import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import type { BookMapThemeSection } from "./book-map-model.js";
import { BookThemeStrand } from "./BookThemeStrand.js";

const THEMES: readonly BookMapThemeSection[] = [
  { key: "anchoring", title: "设定锚点", summary: "先建立谈判起点。", nodeCount: 2, chapterCount: 3, coverageRuns: [{ startOrder: 1, endOrder: 3 }], rows: [], nodeIds: ["n_anchor", "n_target"] },
  { key: "concessions", title: "让步节奏", summary: "让步需要交换。", nodeCount: 1, chapterCount: 2, coverageRuns: [{ startOrder: 2, endOrder: 2 }, { startOrder: 5, endOrder: 5 }], rows: [], nodeIds: ["n_trade"] },
];

describe("BookThemeStrand coverage bar", () => {
  beforeAll(async () => {
    await i18nReady;
  });

  it("draws one segment per coverage run, positioned against the whole book", () => {
    const { container } = render(<BookThemeStrand themes={THEMES} chapterCount={20} />);
    // 覆盖条按整本书的章节数定位，所以断开的主题在条上直接看得见断开，
    // 不必读「分 2 段」这行文字。
    const bars = [...container.querySelectorAll(".book-theme-strand__coverage-bar")];
    expect(bars).toHaveLength(THEMES.length);

    // 「设定锚点」覆盖第 1–3 章：从 0% 起，占 20 章里的 3 章。
    const contiguous = [...bars[0]!.querySelectorAll<HTMLElement>("i")];
    expect(contiguous).toHaveLength(1);
    expect(contiguous[0]!.style.insetInlineStart).toBe("0%");
    expect(contiguous[0]!.style.width).toBe("15%");

    // 「让步节奏」断成两段（第 2 章、第 5 章），条上必须是两截。
    const broken = [...bars[1]!.querySelectorAll<HTMLElement>("i")];
    expect(broken).toHaveLength(2);
    expect(broken[0]!.style.insetInlineStart).toBe("5%");
    expect(broken[1]!.style.insetInlineStart).toBe("20%");
  });

  it("omits the bar when the caller cannot supply the book length", () => {
    const { container } = render(<BookThemeStrand themes={THEMES} />);
    expect(container.querySelector(".book-theme-strand__coverage-bar")).toBeNull();
  });
});

describe("BookThemeStrand", () => {
  beforeAll(async () => {
    await i18nReady;
  });

  it("keeps authored themes in order with an accessible current item and progress", async () => {
    const onSelectTheme = vi.fn();
    render(<BookThemeStrand themes={THEMES} activeThemeKey="concessions" onSelectTheme={onSelectTheme} />);

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("设定锚点");
    expect(items[1]).toHaveTextContent("让步节奏");
    expect(items[1]).toHaveAttribute("aria-current", "true");
    expect(items[1]).toHaveTextContent("2");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");

    await userEvent.click(screen.getByRole("button", { name: /设定锚点/ }));
    expect(onSelectTheme).toHaveBeenCalledWith("anchoring");
  });
});
