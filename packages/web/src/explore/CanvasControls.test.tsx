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
  it("supports selecting any non-empty book subset and applies it only after confirmation", async () => {
    const user = userEvent.setup();
    const onChange = renderControlled();
    const trigger = screen.getByRole("button", { name: "聚焦书籍：已选 4 本" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "选择聚焦书籍" });

    await user.click(within(dialog).getByRole("button", { name: "取消全选" }));
    expect(within(dialog).getByRole("checkbox", { name: /书籍 1/ })).toBeChecked();
    expect(
      within(dialog)
        .getAllByRole<HTMLInputElement>("checkbox")
        .filter((checkbox) => checkbox.checked),
    ).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("checkbox", { name: /书籍 2/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /书籍 3/ }));
    await user.click(within(dialog).getByRole("button", { name: "确认" }));

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      bookKey: null,
      bookKeys: ["book-1", "book-2", "book-3"],
    }));
    expect(screen.getByRole("button", { name: "聚焦书籍：已选 3 本" })).toBeTruthy();
  });

  it("discards draft changes on cancel and restores focus to the trigger", async () => {
    const user = userEvent.setup();
    const onChange = renderControlled();
    const trigger = screen.getByRole("button", { name: "聚焦关系：全部" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "选择聚焦关系" });
    await user.click(within(dialog).getByRole("radio", { name: "跨书关联" }));
    await user.click(within(dialog).getByRole("button", { name: "取消" }));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "聚焦关系：全部" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "聚焦关系：全部" }));
    const reopened = screen.getByRole("dialog", { name: "选择聚焦关系" });
    expect(within(reopened).getByRole("radio", { name: "全部" })).toBeChecked();
    expect(within(reopened).getByRole("radio", { name: "跨书关联" })).not.toBeChecked();
  });

  it("applies content and relation drafts independently", async () => {
    const user = userEvent.setup();
    const onChange = renderControlled();

    await user.click(screen.getByRole("button", { name: "聚焦立场来源：全部" }));
    let dialog = screen.getByRole("dialog", { name: "选择聚焦立场来源" });
    await user.click(within(dialog).getByRole("radio", { name: "作者观点" }));
    await user.click(within(dialog).getByRole("button", { name: "确认" }));
    expect(screen.getByRole("button", { name: "聚焦立场来源：作者观点" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "聚焦关系：全部" }));
    dialog = screen.getByRole("dialog", { name: "选择聚焦关系" });
    await user.click(within(dialog).getByRole("radio", { name: "提供佐证" }));
    await user.click(within(dialog).getByRole("button", { name: "确认" }));

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      provenance: "author_explicit",
      relation: "supports",
    }));
    expect(screen.getByRole("button", { name: "聚焦关系：提供佐证" })).toBeTruthy();
  });
});
