import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { CanvasLegend } from "./CanvasLegend.js";

beforeAll(async () => {
  await i18nReady;
});

const BOOKS = [
  { bookKey: "advantage", displayIndex: 1, title: "优势谈判", colorToken: "book-1" },
  { bookKey: "harvard", displayIndex: 2, title: "哈佛商学院谈判课", colorToken: "book-2" },
];

describe("CanvasLegend", () => {
  it("identifies each book by its number badge", () => {
    render(<CanvasLegend books={BOOKS} />);
    expect(screen.getByLabelText("第 1 本 · 优势谈判")).toBeInTheDocument();
    expect(screen.getByLabelText("第 2 本 · 哈佛商学院谈判课")).toBeInTheDocument();
  });

  it("keeps the caption legend as an initially open disclosure", () => {
    const { container } = render(<CanvasLegend books={BOOKS} />);
    const disclosure = container.querySelector("details.canvas-legend");
    expect(disclosure).toHaveAttribute("open");
    expect(disclosure?.querySelector(":scope > summary")).not.toBeNull();
  });
});
