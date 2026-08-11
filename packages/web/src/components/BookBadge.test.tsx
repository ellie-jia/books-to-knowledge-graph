import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { BookBadge } from "./BookBadge.js";

beforeAll(async () => {
  await i18nReady;
});

describe("BookBadge", () => {
  it("shows the display index as the visible identity", () => {
    render(<BookBadge displayIndex={7} colorToken="book-1" title="决断力" />);
    expect(screen.getByText("7")).toBeInTheDocument();
  });

  it("carries book and title in the accessible name", () => {
    render(<BookBadge displayIndex={2} colorToken="book-2" title="影响力" />);
    expect(screen.getByLabelText("第 2 本 · 影响力")).toBeInTheDocument();
  });

  it("uses the authoritative colour token supplied by Book data", () => {
    const { container } = render(<BookBadge displayIndex={7} colorToken="book-1" title="决断力" />);
    expect(container.querySelector(".book-badge--book-1")).not.toBeNull();
    expect(container.querySelector(".book-badge--book-7")).toBeNull();
  });

  it("omits the title from the accessible name when there is none", () => {
    render(<BookBadge displayIndex={3} colorToken="book-3" title={null} />);
    expect(screen.getByLabelText("第 3 本")).toBeInTheDocument();
  });
});
