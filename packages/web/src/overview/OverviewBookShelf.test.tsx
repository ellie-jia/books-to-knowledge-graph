import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { OverviewBookShelf } from "./OverviewBookShelf.js";
import type { OverviewBookModel } from "./collection-overview-model.js";

function makeBook(index: number, overrides: Partial<OverviewBookModel> = {}): OverviewBookModel {
  return {
    key: `book-${index}`,
    displayIndex: index,
    title: `短标题 ${index}`,
    fullTitle: `短标题 ${index}：完整的书名 ${index}`,
    author: `作者 ${index}`,
    colorToken: `book-${index}` as OverviewBookModel["colorToken"],
    focusSummary: `这本书的重点摘要 ${index}。`,
    chapterCount: index + 1,
    nodeCount: index + 2,
    href: `/collections/collection/books/book-${index}`,
    themes: [
      { key: `theme-${index}-a`, title: `主题 ${index}A`, summary: `主题 ${index}A 的作者摘要。`, nodeCount: 2, isConnected: true },
      { key: `theme-${index}-b`, title: `主题 ${index}B`, summary: `主题 ${index}B 的作者摘要。`, nodeCount: 1, isConnected: false },
    ],
    ...overrides,
  };
}

const BOOKS = Array.from({ length: 9 }, (_, index) => makeBook(index + 1));

function renderShelf(books: readonly OverviewBookModel[] = BOOKS) {
  return render(
    <MemoryRouter>
      <OverviewBookShelf books={books} />
    </MemoryRouter>,
  );
}

beforeAll(async () => {
  await i18nReady;
});

describe("OverviewBookShelf", () => {
  it("renders all nine vertical book sheets in source order without carousel semantics", () => {
    const { container } = renderShelf();

    const sheets = screen.getAllByTestId("overview-book-sheet");
    expect(sheets).toHaveLength(9);
    expect(sheets.map((sheet) => sheet.getAttribute("data-book-key"))).toEqual(BOOKS.map((book) => book.key));
    expect(container.querySelector('[role="slider"]')).toBeNull();
    expect(container.querySelector('[aria-orientation="horizontal"]')).toBeNull();
    expect(screen.queryByRole("button", { name: /previous|next|上一本|下一本/i })).toBeNull();
    expect(screen.getByRole("heading", { name: "书架" })).toBeTruthy();
    expect(screen.getByText(/每本书下面是它自己的主题脉络/)).toHaveClass("overview-book-shelf-description");
  });

  it("renders the required book facts and keeps the full title in an accessible tooltip", async () => {
    renderShelf([BOOKS[0]!]);
    const sheet = screen.getByTestId("overview-book-sheet");

    expect(within(sheet).getByLabelText("书籍 1")).toHaveTextContent("1");
    expect(within(sheet).getByRole("heading", { name: "短标题 1" })).toBeTruthy();
    expect(within(sheet).getByText("作者 1")).toBeTruthy();
    expect(within(sheet).getByText("这本书的重点摘要 1。")).toBeTruthy();
    expect(within(sheet).getByText("2 个主题")).toBeTruthy();
    expect(within(sheet).getByText("2 个章节")).toBeTruthy();
    expect(within(sheet).getByText("3 个知识点")).toBeTruthy();
    expect(within(sheet).getByRole("link", { name: "打开《短标题 1》单书地图 →" })).toHaveAttribute("href", BOOKS[0]!.href);

    const shortTitle = within(sheet).getByRole("heading", { name: "短标题 1" });
    const tooltip = within(sheet).getByRole("tooltip");
    expect(tooltip).toHaveTextContent(BOOKS[0]!.fullTitle);
    expect(tooltip).not.toHaveClass("is-visible");
    fireEvent.mouseEnter(shortTitle);
    expect(tooltip).toHaveClass("is-visible");
    fireEvent.mouseLeave(shortTitle);
    expect(tooltip).not.toHaveClass("is-visible");
    fireEvent.focus(shortTitle);
    expect(tooltip).toHaveClass("is-visible");
    fireEvent.keyDown(shortTitle, { key: "Escape" });
    expect(tooltip).not.toHaveClass("is-visible");
  });

  it("keeps the Book Map link as a real 44 by 44 touch target", () => {
    const { container } = renderShelf([BOOKS[0]!]);
    const link = screen.getByRole("link", { name: "打开《短标题 1》单书地图 →" });

    expect(link).toHaveClass("overview-book-map-link");
    expect(link).not.toHaveAttribute("style");
    expect(container.querySelector(".overview-book-map-link")?.tagName).toBe("A");
  });

  it("keeps shelf layout and theme touch targets in CSS instead of inline styles", () => {
    const { container } = renderShelf([BOOKS[0]!]);

    expect(screen.getByTestId("overview-book-shelf-list")).not.toHaveAttribute("style");
    expect(within(screen.getByTestId("overview-book-sheet")).getAllByRole("button")[0]).not.toHaveAttribute("style");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("keeps themes in source order and exposes connected state through accessible labels", () => {
    renderShelf([BOOKS[0]!]);
    const sheet = screen.getByTestId("overview-book-sheet");
    const chips = within(sheet).getAllByRole("button");

    expect(chips.map((chip) => chip.textContent)).toEqual([
      expect.stringContaining("主题 1A"),
      expect.stringContaining("主题 1B"),
    ]);
    expect(chips[0]).toHaveTextContent("2 个知识点");
    expect(chips[1]).toHaveTextContent("1 个知识点");
    expect(chips[0]).not.toHaveTextContent("已连接");
    expect(chips[1]).not.toHaveTextContent("未连接");
    expect(chips[0]).toHaveAttribute("data-connected", "true");
    expect(chips[1]).toHaveAttribute("data-connected", "false");
    expect(chips[0]).toHaveAccessibleName(/已连接/);
    expect(chips[1]).toHaveAccessibleName(/未连接/);
    expect(within(sheet).getByRole("group", { name: "主题" })).toContainElement(chips[0]!);
  });

  it("shows the exact authored summary, replaces it per book, collapses it, and supports keyboard activation", async () => {
    const user = userEvent.setup();
    renderShelf([BOOKS[0]!, BOOKS[1]!]);
    const sheets = screen.getAllByTestId("overview-book-sheet");
    const firstBookThemes = within(sheets[0]!).getAllByRole("button");
    const secondBookThemes = within(sheets[1]!).getAllByRole("button");

    await user.click(firstBookThemes[0]!);
    expect(firstBookThemes[0]).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("主题 1A 的作者摘要。")).toBeVisible();
    expect(screen.queryByText("主题 1B 的作者摘要。")).not.toBeVisible();

    await user.click(firstBookThemes[1]!);
    expect(firstBookThemes[0]).toHaveAttribute("aria-expanded", "false");
    expect(firstBookThemes[1]).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("主题 1B 的作者摘要。")).toBeVisible();
    expect(screen.queryByText("主题 1A 的作者摘要。")).not.toBeVisible();

    await user.click(secondBookThemes[0]!);
    expect(secondBookThemes[0]).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("主题 1B 的作者摘要。")).toBeVisible();
    expect(screen.getByText("主题 2A 的作者摘要。")).toBeVisible();

    await user.click(firstBookThemes[1]!);
    expect(firstBookThemes[1]).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("主题 1B 的作者摘要。")).not.toBeVisible();
    expect(screen.getByText("主题 2A 的作者摘要。")).toBeVisible();

    firstBookThemes[0]!.focus();
    await user.keyboard(" ");
    expect(firstBookThemes[0]).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("主题 1A 的作者摘要。")).toBeVisible();
  });

  it("does not include recommendation copy or badges", () => {
    const { container } = renderShelf();

    expect(container.textContent).not.toMatch(/推荐|recommend/i);
    expect(container.querySelector('[data-testid*="recommend"]')).toBeNull();
  });
});
