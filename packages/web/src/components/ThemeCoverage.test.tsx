import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { ThemeCoverage, selectThemeCoveragePreview, type ThemeCoverageGroup } from "./ThemeCoverage.js";

const entry = (bookKey: string, displayIndex: number, summary: string) => ({
  bookKey,
  displayIndex,
  colorToken: `book-${((displayIndex - 1) % 6) + 1}`,
  nodeCount: 2,
  summary,
});

beforeAll(async () => {
  await i18nReady;
});

describe("ThemeCoverage", () => {
  it("round-robins collection books before taking another group from the first book", () => {
    const groups: ThemeCoverageGroup[] = [
      { title: "A1", entries: [entry("book-a", 1, "a1。补充说明。")] },
      { title: "A2", entries: [entry("book-a", 1, "a2。补充说明。")] },
      { title: "B1", entries: [entry("book-b", 2, "b1。补充说明。")] },
    ];
    expect(selectThemeCoveragePreview(groups, ["book-a", "book-b"], 3).map((group) => group.title)).toEqual(["A1", "B1", "A2"]);
  });

  it("caps the preview and keeps same-title entries separate by book", () => {
    const groups: ThemeCoverageGroup[] = [
      { title: "核心实践", entries: [entry("soil", 1, "土壤反馈。补充说明。"), entry("urban", 2, "阳台反馈。补充说明。")] },
      ...Array.from({ length: 8 }, (_, index) => ({ title: `主题 ${index}`, entries: [entry("soil", 1, `说明${index}。补充说明。`)] })),
    ];
    expect(selectThemeCoveragePreview(groups, ["soil", "urban"], 6)).toHaveLength(6);
  });

  it("keeps each book's summary and exposes the unchanged full text", () => {
    const soilSummary = "土壤过程说明。它强调先观察反馈再调整。";
    const urbanSummary = "阳台过程说明。它强调根据生长持续调整。";
    render(
      <MemoryRouter>
        <ThemeCoverage
          groups={[{ title: "核心实践", entries: [entry("soil", 1, soilSummary), entry("urban", 2, urbanSummary)] }]}
          bookKeys={["soil", "urban"]}
        />
      </MemoryRouter>,
    );

    expect(screen.getAllByText("土壤过程说明。")[0]).toBeTruthy();
    expect(screen.getAllByText("阳台过程说明。")[0]).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: "查看完整主题说明" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]!);
    expect(buttons[0]).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(soilSummary)).toBeTruthy();
  });

  it("uses the Book colour token rather than deriving it from displayIndex", () => {
    const { container } = render(
      <MemoryRouter>
        <ThemeCoverage
          bookKeys={["book-7"]}
          groups={[{
            title: "共同主题",
            entries: [{ bookKey: "book-7", displayIndex: 7, colorToken: "book-1", nodeCount: 2, summary: "共同主题摘要。" }],
          }]}
        />
      </MemoryRouter>,
    );
    expect(container.querySelector(".theme-coverage-book--book-1")).not.toBeNull();
    expect(container.querySelector(".theme-coverage-book--book-7")).toBeNull();
  });
});
