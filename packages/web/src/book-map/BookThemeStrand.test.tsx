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
