import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useCollectionWorkspaceRail } from "./collection-workspace-rail-context.js";

export type OverlayPlacement = "side" | "bottom-sheet" | "modal" | "popover" | "rail";

export type OverlayProps = {
  open: boolean;
  placement: OverlayPlacement;
  labelledBy: string;
  onClose(): void;
  restoreFocusTo?: HTMLElement | null;
  /** Hide the generic close control when the content supplies its own visible close/back action. */
  hideCloseButton?: boolean;
  /** Required for `placement="popover"` — the trigger the panel anchors itself under. */
  anchorTo?: HTMLElement | null;
  children: ReactNode;
};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function isVisible(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

/** Only elements a user could actually reach — hidden/disabled descendants never join the trap. */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(isVisible);
}

const POPOVER_VIEWPORT_MARGIN_PX = 8;

/** Clamped to the viewport so a trigger near an edge never pushes the panel off-screen. */
function computePopoverPosition(anchor: HTMLElement, panel: HTMLElement): { top: number; left: number } {
  const anchorRect = anchor.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const maxLeft = window.innerWidth - panelRect.width - POPOVER_VIEWPORT_MARGIN_PX;
  const left = Math.min(Math.max(POPOVER_VIEWPORT_MARGIN_PX, anchorRect.left), Math.max(POPOVER_VIEWPORT_MARGIN_PX, maxLeft));
  const spaceBelow = window.innerHeight - anchorRect.bottom - POPOVER_VIEWPORT_MARGIN_PX;
  const top = spaceBelow >= panelRect.height || spaceBelow >= anchorRect.top
    ? anchorRect.bottom + POPOVER_VIEWPORT_MARGIN_PX
    : Math.max(POPOVER_VIEWPORT_MARGIN_PX, anchorRect.top - panelRect.height - POPOVER_VIEWPORT_MARGIN_PX);
  return { top, left };
}

// Reference-counted so nested/StrictMode-doubled mounts never let one Overlay's cleanup unlock
// scroll while another is still open; body overflow is restored only once the count returns to 0.
let bodyScrollLockCount = 0;
let bodyOverflowBeforeLock = "";

function lockBodyScroll(): void {
  if (bodyScrollLockCount === 0) {
    bodyOverflowBeforeLock = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  } else {
    // A second Overlay opening while one is already open is a caller bug — spec says this must
    // never happen; scroll-lock stays correct regardless, but surface it during development.
    console.warn("Overlay: another Overlay is already open. Only one Overlay may be open at a time.");
  }
  bodyScrollLockCount += 1;
}

function unlockBodyScroll(): void {
  bodyScrollLockCount = Math.max(0, bodyScrollLockCount - 1);
  if (bodyScrollLockCount === 0) {
    document.body.style.overflow = bodyOverflowBeforeLock;
  }
}

/**
 * 桌面右侧 Drawer、移动底部全屏 sheet、锚定触发按钮的 popover 是**同一个组件**的三种呈现，
 * 只有 `placement` 不同、JSX 内容只有一份。打开时锁 body 滚动并把焦点移入关闭按钮，
 * Tab/Shift+Tab 留在 dialog 内，Escape 和背景点击关闭，关闭后恢复调用方传入的触发器焦点——
 * popover 复用这一整套合同，唯一的区别是背景透明、且面板紧贴 `anchorTo` 定位而不是贴视口
 * 边缘或居中。Overlay 只发出关闭意图（`onClose`），URL history 的 push/replace 合同由页面
 * 自己管理（规格 §6.7）。
 */
export function Overlay({ open, placement, labelledBy, onClose, restoreFocusTo, hideCloseButton = false, anchorTo, children }: OverlayProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties | undefined>(undefined);
  const railContext = useCollectionWorkspaceRail();
  const registerRail = railContext?.registerRail;
  const isRail = placement === "rail";

  // Body scroll lock: applied only while open, always released on close or unmount (including
  // React StrictMode's mount→cleanup→mount double-invoke in development).
  useEffect(() => {
    if (!open || isRail) return undefined;
    lockBodyScroll();
    return () => {
      unlockBodyScroll();
    };
  }, [isRail, open]);

  useLayoutEffect(() => {
    if (!open || !isRail) return undefined;
    if (!registerRail) throw new Error("Overlay placement=\"rail\" requires CollectionWorkspaceRailProvider");
    return registerRail();
  }, [isRail, open, registerRail]);

  // Escape closes; Tab/Shift+Tab wrap at the ends of the currently-visible focusable set instead
  // of leaving the dialog.
  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab" || isRail) return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = getFocusableElements(dialog);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isRail, open, onClose]);

  // Popover position: measured from the real rendered panel size, in a layout effect so the
  // corrected position lands before the browser ever paints the unpositioned frame — the panel
  // stays invisible until a position is available, so there is nothing to flash regardless.
  useLayoutEffect(() => {
    if (!open || placement !== "popover") {
      setPopoverStyle(undefined);
      return;
    }
    const anchor = anchorTo;
    const panel = dialogRef.current;
    // No anchor to measure against is a caller bug (every real usage passes one) — fall back to
    // the unpositioned default rather than leaving the panel hidden with no way to recover.
    setPopoverStyle(anchor && panel ? computePopoverPosition(anchor, panel) : {});
  }, [open, placement, anchorTo]);

  // Move focus only once the panel is visible. Popovers need one layout pass to calculate their
  // position, so focusing before `popoverStyle` exists would target a visibility:hidden control.
  useLayoutEffect(() => {
    if (!open || isRail || (placement === "popover" && !popoverStyle)) return;
    const dialog = dialogRef.current;
    const closeButton = closeButtonRef.current;
    if (closeButton && isVisible(closeButton)) closeButton.focus();
    else if (dialog) getFocusableElements(dialog)[0]?.focus();
  }, [hideCloseButton, isRail, open, placement, popoverStyle]);

  // Restore the caller-provided trigger when an open panel closes or unmounts. This is separate
  // from initial focus so the popover's positioning rerender cannot restore focus prematurely.
  useEffect(() => {
    if (!open) return undefined;
    return () => {
      restoreFocusTo?.focus();
    };
  }, [open, restoreFocusTo]);

  if (!open) return null;

  return createPortal(
    <>
      {isRail ? null : <div className={`overlay-backdrop overlay-backdrop--${placement}`} onClick={onClose} aria-hidden="true" />}
      <div
        ref={dialogRef}
        role={isRail ? "complementary" : "dialog"}
        aria-modal={isRail ? undefined : "true"}
        aria-labelledby={labelledBy}
        data-placement={placement}
        className={`overlay overlay--${placement}`}
        style={placement === "popover" ? { ...popoverStyle, visibility: popoverStyle ? "visible" : "hidden" } : undefined}
      >
        {hideCloseButton ? null : (
          <button
            type="button"
            className="overlay-close"
            aria-label={t("common:overlay.close")}
            onClick={onClose}
            ref={closeButtonRef}
          >
            <span aria-hidden="true">&times;</span>
          </button>
        )}
        {children}
      </div>
    </>,
    document.body,
  );
}
