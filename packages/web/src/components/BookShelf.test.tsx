import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { BookShelf } from "./BookShelf.js";

const BOOK = {
  schemaVersion: 3 as const,
  key: "book-1",
  displayIndex: 1,
  title: "第一本书",
  fullTitle: "第一本书的完整书名",
  author: "作者",
  language: "zh-CN",
  focusSummary: "书籍摘要",
  colorToken: "book-1",
  localSourceFingerprint: "lsrc_123456",
  outline: [],
  themes: [],
  nodeIds: ["node-1"],
  internalEdgeIds: [],
  canvas: { layout: "containers" as const, groups: [], positions: {}, edgeIds: [] },
};

describe("BookShelf", () => {
  beforeAll(async () => {
    await i18nReady;
  });

  it("keeps book order and exposes one whole-card map link per book", () => {
    render(
      <MemoryRouter>
        <BookShelf books={[BOOK, { ...BOOK, key: "book-2", title: "第二本书", displayIndex: 2 }]} routeKey="collection" />
      </MemoryRouter>,
    );

    const cards = screen.getAllByTestId("book-summary-card-item");
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent("第一本书");
    expect(cards[1]).toHaveTextContent("第二本书");
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows overflow controls and advances the shelf by one card", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <BookShelf books={[BOOK, { ...BOOK, key: "book-2", title: "第二本书", displayIndex: 2 }]} routeKey="collection" />
      </MemoryRouter>,
    );

    const shelf = screen.getByTestId("book-summary-list");
    Object.defineProperties(shelf, {
      clientWidth: { configurable: true, value: 320 },
      scrollWidth: { configurable: true, value: 700 },
      scrollLeft: { configurable: true, writable: true, value: 0 },
    });
    vi.spyOn(shelf.firstElementChild!, "getBoundingClientRect").mockReturnValue({ width: 280 } as DOMRect);
    fireEvent.scroll(shelf);

    const next = await screen.findByRole("button", { name: "下一本书" });
    expect(screen.getByRole("button", { name: "上一本书" })).toBeDisabled();
    await user.click(next);
    expect(shelf.scrollLeft).toBeGreaterThan(0);
  });
});
