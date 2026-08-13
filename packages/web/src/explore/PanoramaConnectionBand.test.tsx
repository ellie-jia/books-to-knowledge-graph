import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { PanoramaBook } from "./knowledge-panorama-model.js";
import { PanoramaConnectionBand } from "./PanoramaConnectionBand.js";

const books: PanoramaBook[] = [1, 2, 3].map((index) => ({ key: `book-${index}`, title: `书 ${index}`, displayIndex: index, colorToken: "book-1", themeCount: 1 }));

describe("PanoramaConnectionBand", () => {
  it("renders a quiet selected-pair silhouette without interaction", () => {
    render(<PanoramaConnectionBand books={books} selectedBookKeys={["book-1", "book-2"]} relationCountByBookPair={{ "book-1|book-2": 4 }} />);
    expect(screen.getByTestId("panorama-connection-band")).toBeTruthy();
    expect(screen.getByTestId("panorama-connection-band").querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("panorama-connection-band").querySelector(".is-selected")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("hides the band for many books", () => {
    const many = [...books, { ...books[0]!, key: "book-4", displayIndex: 4 }, { ...books[0]!, key: "book-5", displayIndex: 5 }];
    const { container } = render(<PanoramaConnectionBand books={many} selectedBookKeys={[]} relationCountByBookPair={{}} />);
    expect(container.firstChild).toBeNull();
  });
});
