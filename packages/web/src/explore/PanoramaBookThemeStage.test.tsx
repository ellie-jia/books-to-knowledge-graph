import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import type { PanoramaBook, PanoramaTheme } from "./knowledge-panorama-model.js";
import { PanoramaBookThemeStage } from "./PanoramaBookThemeStage.js";

beforeAll(async () => { await i18nReady; });

const books: PanoramaBook[] = Array.from({ length: 9 }, (_, index) => ({ key: `book-${index + 1}`, title: `第 ${index + 1} 本书`, displayIndex: index + 1, colorToken: `book-${(index % 5) + 1}`, themeCount: 1 }));
const themesByBook: Record<string, PanoramaTheme[]> = Object.fromEntries(books.map((book) => [book.key, [{ id: `theme:${book.key}:main`, key: "main", bookKey: book.key, bookTitle: book.title, title: `主题 ${book.displayIndex}`, summary: "摘要。", nodeIds: [`n-${book.key}`] }]]));

describe("PanoramaBookThemeStage", () => {
  it("renders every book and theme and keeps selection semantic", async () => {
    const onSelectBook = vi.fn();
    const onSelectTheme = vi.fn();
    render(<PanoramaBookThemeStage books={books} themesByBook={themesByBook} selectedBookKeys={["book-1", "book-2"]} relationCountByBookKey={{ "book-1": 2 }} activeThemeId={null} onSelectBook={onSelectBook} onSelectTheme={onSelectTheme} />);
    const list = screen.getByRole("list", { name: "可比较书籍" });
    expect(screen.getAllByRole("listitem")).toHaveLength(9);
    expect(screen.getByRole("button", { name: "第 9 本书" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /主题 9/ })).toBeTruthy();
    expect(list).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: "上一组书籍" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "下一组书籍" })).toBeTruthy();
    const scrollTo = vi.fn();
    Object.defineProperty(list, "scrollTo", { configurable: true, value: scrollTo });
    const user = userEvent.setup();
    await user.click(list);
    await user.keyboard("{End}");
    expect(scrollTo).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "第 9 本书" }));
    expect(onSelectBook).toHaveBeenCalledWith("book-9");
    await user.click(screen.getByRole("button", { name: /主题 9/ }));
    expect(onSelectTheme).toHaveBeenCalledWith("theme:book-9:main");
    fireEvent.scroll(list);
  });

  it("keeps the rail controls out of compact collections", () => {
    render(<PanoramaBookThemeStage books={books.slice(0, 4)} themesByBook={themesByBook} selectedBookKeys={["book-1", "book-2"]} relationCountByBookKey={{}} activeThemeId={null} onSelectBook={vi.fn()} onSelectTheme={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "上一组书籍" })).toBeNull();
    expect(screen.queryByRole("button", { name: "下一组书籍" })).toBeNull();
  });
});
