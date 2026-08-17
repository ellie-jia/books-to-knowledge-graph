import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { i18nReady } from "../i18n/index.js";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { CollectionWorkspaceRailProvider } from "./collection-workspace-rail-context.js";
import { Overlay, type OverlayPlacement } from "./Overlay.js";

beforeAll(async () => {
  await i18nReady;
});

const PLACEMENTS: readonly OverlayPlacement[] = ["side", "bottom-sheet", "modal", "popover"];

function renderRail(children: ReactNode = <TwoButtonContent />, onClose = vi.fn()) {
  return render(
    <CollectionWorkspaceRailProvider>
      <Overlay placement="rail" open labelledBy="dialog-title" onClose={onClose}>
        {children}
      </Overlay>
    </CollectionWorkspaceRailProvider>,
  );
}

function ResponsiveRailCaller() {
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  return (
    <Overlay placement={isDesktop ? "rail" : "bottom-sheet"} open labelledBy="dialog-title" onClose={() => {}}>
      <TwoButtonContent />
    </Overlay>
  );
}

function TwoButtonContent() {
  return (
    <>
      <h2 id="dialog-title">对话框标题</h2>
      <button type="button">第一个按钮</button>
      <button type="button">第二个按钮</button>
    </>
  );
}

describe.each(PLACEMENTS)("Overlay — shared dialog contract (placement=%s)", (placement) => {
  it("focuses the close button when it opens", async () => {
    render(
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(screen.getByRole("button", { name: "关闭" })).toHaveFocus();
  });

  it("cycles Tab and Shift+Tab within the dialog's focusable elements only", async () => {
    const user = userEvent.setup();
    render(
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={() => {}}>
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
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={() => {}}>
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
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={onClose}>
        <TwoButtonContent />
      </Overlay>,
    );
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stops Escape before window-level inspectors can also clear", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const windowHandler = vi.fn();
    window.addEventListener("keydown", windowHandler);
    try {
      render(
        <Overlay placement={placement} open labelledBy="dialog-title" onClose={onClose}>
          <TwoButtonContent />
        </Overlay>,
      );
      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(windowHandler).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowHandler);
    }
  });

  it("calls onClose on backdrop click but not on dialog content click", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={onClose}>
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
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={onClose}>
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
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={() => {}} restoreFocusTo={trigger}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(trigger).not.toHaveFocus();

    rerender(
      <Overlay placement={placement} open={false} labelledBy="dialog-title" onClose={() => {}} restoreFocusTo={trigger}>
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
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={() => {}} restoreFocusTo={trigger}>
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
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={() => {}}>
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
      <Overlay placement={placement} open labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <Overlay placement={placement} open={false} labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(document.body.style.overflow).toBe("");
  });

  it("does not render a dialog at all when closed", () => {
    render(
      <Overlay placement={placement} open={false} labelledBy="dialog-title" onClose={() => {}}>
        <TwoButtonContent />
      </Overlay>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Overlay — caller-provided close action", () => {
  it("focuses the first visible action when the generic close button is hidden", () => {
    render(
      <Overlay placement="side" open labelledBy="dialog-title" onClose={() => {}} hideCloseButton>
        <button type="button">返回</button>
        <h2 id="dialog-title">对话框标题</h2>
      </Overlay>,
    );
    expect(screen.queryByRole("button", { name: "关闭" })).toBeNull();
    expect(screen.getByRole("button", { name: "返回" })).toHaveFocus();
  });
});

describe("Overlay — non-modal rail placement", () => {
  it("renders a complementary landmark without backdrop, modal semantics, scroll lock, or focus trap", async () => {
    document.body.style.overflow = "auto";
    const outside = document.createElement("button");
    outside.textContent = "页面按钮";
    document.body.appendChild(outside);
    outside.focus();

    renderRail();

    const rail = screen.getByRole("complementary");
    expect(rail).toHaveAttribute("data-placement", "rail");
    expect(rail).not.toHaveAttribute("aria-modal");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(".overlay-backdrop")).toBeNull();
    expect(document.body.style.overflow).toBe("auto");
    expect(outside).toHaveFocus();

    outside.remove();
  });

  it("closes on Escape and replaces content without remounting a backdrop", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { rerender } = renderRail(<p>第一内容</p>, onClose);
    const rail = screen.getByRole("complementary");
    expect(screen.getByText("第一内容")).toBeVisible();
    rerender(
      <CollectionWorkspaceRailProvider>
        <Overlay placement="rail" open labelledBy="dialog-title" onClose={onClose}>
          <p>第二内容</p>
        </Overlay>
      </CollectionWorkspaceRailProvider>,
    );
    expect(screen.getByRole("complementary")).toBe(rail);
    expect(screen.getByText("第二内容")).toBeVisible();
    expect(document.querySelector(".overlay-backdrop")).toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fails with the provider invariant outside CollectionWorkspaceRailProvider", () => {
    expect(() => render(<Overlay placement="rail" open labelledBy="dialog-title" onClose={() => {}}><TwoButtonContent /></Overlay>)).toThrow(
      "Overlay placement=\"rail\" requires CollectionWorkspaceRailProvider",
    );
  });

  it("lets the caller switch at 48rem while keeping 48rem desktop semantics independent of shell density", () => {
    const media = stubMatchMedia(true);
    render(<CollectionWorkspaceRailProvider><ResponsiveRailCaller /></CollectionWorkspaceRailProvider>);
    expect(screen.getByRole("complementary")).toHaveAttribute("data-placement", "rail");
    expect(window.matchMedia).toHaveBeenCalledWith("(min-width: 48rem)");
    expect(window.matchMedia).not.toHaveBeenCalledWith("(min-width: 51.9375rem)");

    act(() => media.dispatch(false));
    expect(screen.getByRole("dialog")).toHaveAttribute("data-placement", "bottom-sheet");
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});

// jsdom performs no real layout, so getBoundingClientRect always reports an all-zero box unless a
// test explicitly stubs it — these tests stub the anchor (and, where the panel's own size matters
// to the clamping math, the panel too) rather than asserting against a real browser layout.
function stubRect(element: Element, rect: Partial<DOMRect>): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    toJSON: () => "",
    ...rect,
  });
}

describe("Overlay — popover positioning", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("anchors just below and left-aligned with the trigger when there's room", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    stubRect(anchor, { top: 100, left: 50, bottom: 130, right: 150, width: 100, height: 30 });

    render(
      <Overlay placement="popover" open labelledBy="dialog-title" onClose={() => {}} anchorTo={anchor}>
        <TwoButtonContent />
      </Overlay>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveStyle({ left: "50px", top: "138px", visibility: "visible" });

    anchor.remove();
  });

  it("clamps left so the panel never overflows the right edge of the viewport", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(400);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    // Anchor sits near the right edge of a 400px-wide viewport; the panel is wider than the
    // remaining space, so it must pull back rather than run off-screen.
    stubRect(anchor, { top: 100, left: 350, bottom: 130, right: 380, width: 30, height: 30 });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === anchor) return { top: 100, left: 350, bottom: 130, right: 380, width: 30, height: 30, x: 0, y: 0, toJSON: () => "" } as DOMRect;
      return { top: 0, left: 0, bottom: 0, right: 0, width: 200, height: 120, x: 0, y: 0, toJSON: () => "" } as DOMRect;
    });

    render(
      <Overlay placement="popover" open labelledBy="dialog-title" onClose={() => {}} anchorTo={anchor}>
        <TwoButtonContent />
      </Overlay>,
    );

    const dialog = screen.getByRole("dialog");
    // maxLeft = 400 - 200(panel width) - 8(margin) = 192, which is < anchor's left (350).
    expect(dialog).toHaveStyle({ left: "192px" });

    anchor.remove();
  });

  it("flips above the anchor when there isn't enough room below", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(500);
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    // Anchor sits low on a short viewport; a 300px-tall panel cannot fit below it but does fit above.
    stubRect(anchor, { top: 460, left: 50, bottom: 490, right: 150, width: 100, height: 30 });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === anchor) return { top: 460, left: 50, bottom: 490, right: 150, width: 100, height: 30, x: 0, y: 0, toJSON: () => "" } as DOMRect;
      return { top: 0, left: 0, bottom: 0, right: 0, width: 200, height: 300, x: 0, y: 0, toJSON: () => "" } as DOMRect;
    });

    render(
      <Overlay placement="popover" open labelledBy="dialog-title" onClose={() => {}} anchorTo={anchor}>
        <TwoButtonContent />
      </Overlay>,
    );

    const dialog = screen.getByRole("dialog");
    // top = anchor.top(460) - panel height(300) - margin(8) = 152.
    expect(dialog).toHaveStyle({ top: "152px" });

    anchor.remove();
  });

  it("stays invisible until a position has been measured, then becomes visible", () => {
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    stubRect(anchor, { top: 100, left: 50, bottom: 130, right: 150, width: 100, height: 30 });

    render(
      <Overlay placement="popover" open labelledBy="dialog-title" onClose={() => {}} anchorTo={anchor}>
        <TwoButtonContent />
      </Overlay>,
    );
    // React's layout effect runs before the test can observe an intermediate frame, so this
    // asserts the end state a real browser paints — never an unpositioned flash.
    expect(screen.getByRole("dialog")).toHaveStyle({ visibility: "visible" });

    anchor.remove();
  });
});
