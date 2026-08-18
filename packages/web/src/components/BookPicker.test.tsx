import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BookPicker } from "./BookPicker.js";

const BOOKS = [
  { key: "book-1", displayIndex: 1, title: "第一本" },
  { key: "book-2", displayIndex: 2, title: "第二本" },
  { key: "book-3", displayIndex: 3, title: "第三本" },
];

describe("BookPicker", () => {
  it("uses segmented controls for a short book list", () => {
    render(
      <BookPicker
        books={BOOKS}
        activeBookKey="book-1"
        label="书籍"
        searchPlaceholder="搜索书籍"
        placement="desktop"
        onSelectBook={vi.fn()}
      />,
    );

    expect(screen.getByRole("group", { name: "书籍" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "第一本" })).toHaveAttribute("aria-pressed", "true");
  });

  it("uses a searchable combobox when the list grows", async () => {
    const user = userEvent.setup();
    const onSelectBook = vi.fn();
    const books = [...BOOKS, { key: "book-4", displayIndex: 4, title: "第四本" }];
    render(
      <BookPicker
        books={books}
        activeBookKey="book-1"
        label="书籍"
        searchPlaceholder="搜索书籍"
        placement="desktop"
        onSelectBook={onSelectBook}
      />,
    );

    const picker = screen.getByRole("combobox", { name: "书籍" });
    await user.clear(picker);
    await user.type(picker, "4. 第四本");

    expect(onSelectBook).toHaveBeenCalledWith("book-4");
  });

  it("keeps same-title books independently selectable in the searchable picker", async () => {
    const user = userEvent.setup();
    const onSelectBook = vi.fn();
    const books = [
      ...BOOKS,
      { key: "book-4", displayIndex: 4, title: "第一本" },
    ];
    render(
      <BookPicker
        books={books}
        activeBookKey="book-1"
        label="书籍"
        searchPlaceholder="搜索书籍"
        placement="desktop"
        onSelectBook={onSelectBook}
      />,
    );

    const picker = screen.getByRole("combobox", { name: "书籍" });
    await user.clear(picker);
    await user.type(picker, "4. 第一本");

    expect(onSelectBook).toHaveBeenCalledWith("book-4");
  });

  it.each([1, 3, 4])("renders a %s-book strip as one horizontal pressed-button group", async (count) => {
    const user = userEvent.setup();
    const onSelectBook = vi.fn();
    const books = BOOKS.slice(0, Math.min(count, 3)).concat(
      count === 4 ? [{ key: "book-4", displayIndex: 4, title: "第四本" }] : [],
    );
    render(
      <BookPicker
        books={books}
        activeBookKey="book-1"
        label="书籍"
        searchPlaceholder="搜索书籍"
        placement="desktop"
        variant="strip"
        onSelectBook={onSelectBook}
      />,
    );

    const group = screen.getByRole("group", { name: "书籍" });
    expect(within(group).getAllByRole("button")).toHaveLength(count);
    expect(within(group).getByRole("button", { name: "第一本" })).toHaveAttribute("aria-pressed", "true");
    await user.tab();
    await user.keyboard("{Enter}");
    expect(onSelectBook).toHaveBeenCalledWith("book-1");
  });
});
