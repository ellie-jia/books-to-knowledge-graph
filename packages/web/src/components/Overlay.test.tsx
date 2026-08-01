import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { Overlay } from "./Overlay.js";

beforeAll(async () => {
  await i18nReady;
});

function TwoButtonContent() {
  return (
    <>
      <h2 id="dialog-title">对话框标题</h2>
      <button type="button">第一个按钮</button>
      <button type="button">第二个按钮</button>
    </>
  );
}

describe("Overlay", () => {
  it("focuses the close button when it opens", async () => {
    render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(screen.getByRole("button", { name: "关闭" })).toHaveFocus();
  });

  it("cycles Tab and Shift+Tab within the dialog's focusable elements only", async () => {
    const user = userEvent.setup();
    render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    const closeButton = screen.getByRole("button", { name: "关闭" });
    const first = screen.getByRole("button", { name: "第一个按钮" });
    const second = screen.getByRole("button", { name: "第二个按钮" });

    expect(closeButton).toHaveFocus();
    await user.tab();
    expect(first).toHaveFocus();
    await user.tab();
    expect(second).toHaveFocus();
    // Forward from the last element wraps back to the first (the close button), not out of the dialog.
    await user.tab();
    expect(closeButton).toHaveFocus();
    // Backward from the first element wraps to the last.
    await user.tab({ shift: true });
    expect(second).toHaveFocus();
  });

  it("excludes disabled and hidden descendants from the focus trap", async () => {
    const user = userEvent.setup();
    render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={() => {}}>
        <h2 id="dialog-title">标题</h2>
        <button type="button">可见按钮</button>
        <button type="button" disabled>
          禁用按钮
        </button>
        <button type="button" style={{ display: "none" }}>
          隐藏按钮
        </button>
      </Overlay>,
    );
    const closeButton = screen.getByRole("button", { name: "关闭" });
    const visible = screen.getByRole("button", { name: "可见按钮" });

    await user.tab();
    expect(visible).toHaveFocus();
    // Only two focusable elements exist (close, visible) — Tab again wraps straight back to close.
    await user.tab();
    expect(closeButton).toHaveFocus();
  });

  it("calls onClose on Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={onClose}>
        <TwoButtonContent />
      </Overlay>,
    );
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose on backdrop click but not on dialog content click", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={onClose}>
        <TwoButtonContent />
      </Overlay>,
    );
    void container; // Overlay portals to document.body; query there instead of the mount container.

    await user.click(screen.getByRole("button", { name: "第一个按钮" }));
    expect(onClose).not.toHaveBeenCalled();

    const backdrop = document.querySelector(".overlay-backdrop");
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as Element);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when the close button is clicked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={onClose}>
        <TwoButtonContent />
      </Overlay>,
    );
    await user.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("restores focus to restoreFocusTo when it closes", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "触发器";
    document.body.appendChild(trigger);
    trigger.focus();
    expect(trigger).toHaveFocus();

    const { rerender } = render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={() => {}} restoreFocusTo={trigger}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(trigger).not.toHaveFocus();

    rerender(
      <Overlay placement="side" open={false} labelledBy="dialog-title" onClose={() => {}} restoreFocusTo={trigger}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(trigger).toHaveFocus();

    trigger.remove();
  });

  it("restores focus to restoreFocusTo on unmount, not only on open=false", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "触发器";
    document.body.appendChild(trigger);

    const { unmount } = render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={() => {}} restoreFocusTo={trigger}>
        <TwoButtonContent />
      </Overlay>,
    );
    unmount();
    expect(trigger).toHaveFocus();

    trigger.remove();
  });

  it("locks body scroll while open and restores the original overflow value after unmount", () => {
    document.body.style.overflow = "auto";
    const { unmount } = render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("auto");
  });

  it("restores body scroll after closing via open=false, not only on unmount", () => {
    document.body.style.overflow = "";
    const { rerender } = render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <Overlay placement="side" open={false} labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(document.body.style.overflow).toBe("");
  });

  it("does not render a dialog at all when closed", () => {
    render(
      <Overlay placement="side" open={false} labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
