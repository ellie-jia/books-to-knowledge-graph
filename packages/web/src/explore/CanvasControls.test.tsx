import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { CanvasControls, type CanvasControlsBook } from "./CanvasControls.js";
import type { CanvasFocus } from "./focus-model.js";

beforeAll(async () => {
  await i18nReady;
});

const BOOKS: CanvasControlsBook[] = [1, 2, 3, 4].map((index) => ({
  bookKey: `book-${index}`,
  displayIndex: index,
  title: `书籍 ${index}`,
  colorToken: `book-${index}`,
}));

const ALL_FOCUS: CanvasFocus = {
  bookKey: null,
  bookKeys: null,
  provenance: null,
  relation: null,
};

function renderControlled(onChange = vi.fn()) {
  function Harness() {
    const [focus, setFocus] = useState(ALL_FOCUS);
    return (
      <CanvasControls
        focus={focus}
        books={BOOKS}
        relationTypes={["supports"]}
        onChange={(next) => {
          setFocus(next);
          onChange(next);
        }}
      />
    );
  }
  render(<Harness />);
  return onChange;
}

describe("CanvasControls", () => {
  it("applies a book selection immediately per checkbox, keeping the dialog open and at least one book selected", async () => {
    const user = userEvent.setup();
    const onChange = renderControlled();
    const trigger = screen.getByRole("button", { name: "聚焦书籍：已选 4 本" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "选择聚焦书籍" });

    await user.click(within(dialog).getByRole("checkbox", { name: /书籍 2/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      bookKey: null,
      bookKeys: ["book-1", "book-3", "book-4"],
    }));
    expect(screen.getByRole("button", { name: "聚焦书籍：已选 3 本" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "选择聚焦书籍" })).toBeTruthy();

    await user.click(within(dialog).getByRole("checkbox", { name: /书籍 1/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /书籍 3/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ bookKeys: ["book-4"] }));

    // Only "书籍 4" is left selected — unchecking it must be a no-op, never zero books.
    await user.click(within(dialog).getByRole("checkbox", { name: /书籍 4/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ bookKeys: ["book-4"] }));
    expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: /书籍 4/ }).checked).toBe(true);
  });

  it("applies the select-all and clear-selection bulk actions immediately", async () => {
    const user = userEvent.setup();
    const onChange = renderControlled();
    await user.click(screen.getByRole("button", { name: "聚焦书籍：已选 4 本" }));
    const dialog = screen.getByRole("dialog", { name: "选择聚焦书籍" });

    await user.click(within(dialog).getByRole("button", { name: "取消全选" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ bookKeys: ["book-1"] }));
    expect(
      within(dialog)
        .getAllByRole<HTMLInputElement>("checkbox")
        .filter((checkbox) => checkbox.checked)
        .map((checkbox) => checkbox.closest("label")?.textContent),
    ).toEqual(["1书籍 1"]);

    await user.click(within(dialog).getByRole("button", { name: "全选" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ bookKeys: null }));
    expect(screen.getByRole("button", { name: "聚焦书籍：已选 4 本" })).toBeTruthy();
  });

  it("applies a viewpoint-source selection immediately and closes its dialog", async () => {
    const user = userEvent.setup();
    const onChange = renderControlled();

    await user.click(screen.getByRole("button", { name: "聚焦立场来源：全部" }));
    const dialog = screen.getByRole("dialog", { name: "选择聚焦立场来源" });
    await user.click(within(dialog).getByRole("radio", { name: "作者观点" }));

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ provenance: "author_explicit" }));
    expect(screen.getByRole("button", { name: "聚焦立场来源：作者观点" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("applies content and relation selections independently, each closing only its own dialog", async () => {
    const user = userEvent.setup();
    const onChange = renderControlled();

    await user.click(screen.getByRole("button", { name: "聚焦立场来源：全部" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("radio", { name: "作者观点" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "聚焦关系：全部" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("radio", { name: "提供佐证" }));

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      provenance: "author_explicit",
      relation: "supports",
    }));
    expect(screen.getByRole("button", { name: "聚焦立场来源：作者观点" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "聚焦关系：提供佐证" })).toBeTruthy();
  });
});
