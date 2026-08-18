import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { KnowledgeEdge } from "@bkg/schema";
import { i18nReady } from "../i18n/index.js";
import type { PanoramaMatrix } from "./knowledge-panorama-model.js";
import { ThemeRelationMatrix } from "./ThemeRelationMatrix.js";

beforeAll(async () => {
  await i18nReady;
});

const rowTheme = { id: "theme:book-a:focus", key: "focus", bookKey: "book-a", bookTitle: "优势谈判", title: "聚焦问题", summary: "摘要 A", nodeIds: ["n-a"] };
const columnTheme = { id: "theme:book-b:method", key: "method", bookKey: "book-b", bookTitle: "哈佛谈判术", title: "行动方法", summary: "摘要 B", nodeIds: ["n-b"] };
const MATRIX: PanoramaMatrix = {
  rowBook: { key: "book-a", title: "优势谈判", displayIndex: 1, colorToken: "book-1", themeCount: 1 },
  columnBook: { key: "book-b", title: "哈佛谈判术", displayIndex: 2, colorToken: "book-2", themeCount: 1 },
  rowThemes: [rowTheme],
  columnThemes: [columnTheme],
  cells: [{ rowThemeId: rowTheme.id, columnThemeId: columnTheme.id, edgeIds: ["edge-1"], relationTypes: ["supports"] }],
};
const EDGE: KnowledgeEdge = {
  id: "edge-1",
  from: "n-a",
  to: "n-b",
  type: "supports",
  explanation: "方法支撑问题判断。",
  evidenceSourceKeys: [],
  provenance: "agent_curated",
  crossBook: true,
};

describe("ThemeRelationMatrix", () => {
  it("exposes theme headers and relation cells as keyboard targets", async () => {
    const user = userEvent.setup();
    const onSelectTheme = vi.fn();
    const onSelectCell = vi.fn();
    render(<ThemeRelationMatrix matrix={MATRIX} edges={[EDGE]} onSelectTheme={onSelectTheme} onSelectCell={onSelectCell} />);

    expect(screen.getByRole("rowheader", { name: /聚焦问题\s*1 个知识点/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "聚焦问题 × 行动方法：提供佐证" }));
    expect(onSelectCell).toHaveBeenCalledWith(MATRIX.cells[0]);
    await user.click(screen.getByRole("columnheader", { name: /行动方法/ }).querySelector("button")!);
    expect(onSelectTheme).toHaveBeenCalledWith(columnTheme.id);
  });

  it("renders empty relation cells as non-interactive hatched text", () => {
    const emptyMatrix: PanoramaMatrix = { ...MATRIX, cells: [{ ...MATRIX.cells[0]!, edgeIds: [], relationTypes: [] }] };
    render(<ThemeRelationMatrix matrix={emptyMatrix} edges={[EDGE]} onSelectTheme={vi.fn()} onSelectCell={vi.fn()} />);
    expect(screen.getByLabelText("聚焦问题 × 行动方法：暂无关系")).not.toHaveAttribute("role", "button");
    expect(screen.queryByRole("button", { name: "聚焦问题 × 行动方法：暂无关系" })).toBeNull();
    expect(screen.getByLabelText("聚焦问题 × 行动方法：暂无关系")).toHaveTextContent("");
  });

  it("reports isolated themes beneath a sparse matrix", () => {
    const sparse: PanoramaMatrix = { ...MATRIX, rowThemes: [rowTheme, { ...rowTheme, id: "theme:book-a:other", title: "孤立主题" }], cells: [MATRIX.cells[0]!, { rowThemeId: "theme:book-a:other", columnThemeId: columnTheme.id, edgeIds: [], relationTypes: [] }] };
    render(<ThemeRelationMatrix matrix={sparse} edges={[EDGE]} onSelectTheme={vi.fn()} onSelectCell={vi.fn()} />);
    expect(screen.getByTestId("panorama-matrix-isolated")).toHaveTextContent("1");
  });
});
