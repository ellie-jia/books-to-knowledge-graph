import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import type { BookMapReadingBook } from "./book-map-model.js";
import { BookMapHeader } from "./BookMapHeader.js";

const BOOK: BookMapReadingBook = {
  bookKey: "advantage",
  title: "优势谈判",
  author: "罗杰·道森",
  displayIndex: 1,
  colorToken: "book-1",
  focusSummary: "用策略和节奏处理复杂谈判。",
  chapterCount: 12,
  nodeCount: 8,
  themeCount: 3,
};

describe("BookMapHeader", () => {
  beforeAll(async () => {
    await i18nReady;
  });

  it("renders the editorial header hierarchy and book tally", () => {
    render(<MemoryRouter><BookMapHeader book={BOOK} backHref="/collections/route-a" /></MemoryRouter>);

    expect(screen.getByRole("link")).toHaveAttribute("href", "/collections/route-a");
    expect(screen.getByRole("heading", { level: 1, name: "优势谈判" })).toBeTruthy();
    expect(screen.getByText("罗杰·道森")).toBeTruthy();
    expect(screen.getByText("用策略和节奏处理复杂谈判。")).toBeTruthy();
    expect(screen.getByTestId("book-map-tally")).toHaveTextContent("3");
    expect(screen.getByTestId("book-map-header")).toHaveClass("book-map-header");
  });
});
