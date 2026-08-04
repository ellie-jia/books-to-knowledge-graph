import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

export type OverlayPlacement = "side" | "bottom-sheet" | "modal";

export type OverlayProps = {
  open: boolean;
  placement: OverlayPlacement;
  labelledBy: string;
  onClose(): void;
  restoreFocusTo?: HTMLElement | null;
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
 * 桌面右侧 Drawer 与移动底部全屏 sheet 是**同一个组件**的两种呈现，只有 `placement` 不同、
 * JSX 内容只有一份。打开时锁 body 滚动并把焦点移入关闭按钮，Tab/Shift+Tab 留在 dialog 内，
 * Escape 和背景点击关闭，关闭后恢复调用方传入的触发器焦点。Overlay 只发出关闭意图
 * （`onClose`），URL history 的 push/replace 合同由页面自己管理（规格 §6.7）。
 */
export function Overlay({ open, placement, labelledBy, onClose, restoreFocusTo, children }: OverlayProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Focus management: move into the dialog on open, restore the trigger on close/unmount.
  useEffect(() => {
    if (!open) return undefined;
    closeButtonRef.current?.focus();
    return () => {
      restoreFocusTo?.focus();
    };
  }, [open, restoreFocusTo]);

  // Body scroll lock: applied only while open, always released on close or unmount (including
  // React StrictMode's mount→cleanup→mount double-invoke in development).
  useEffect(() => {
    if (!open) return undefined;
    lockBodyScroll();
    return () => {
      unlockBodyScroll();
    };
  }, [open]);

  // Escape closes; Tab/Shift+Tab wrap at the ends of the currently-visible focusable set instead
  // of leaving the dialog.
  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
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
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <>
      <div className={`overlay-backdrop overlay-backdrop--${placement}`} onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        data-placement={placement}
        className={`overlay overlay--${placement}`}
      >
        <button
          type="button"
          className="overlay-close"
          aria-label={t("common:overlay.close")}
          onClick={onClose}
          ref={closeButtonRef}
        >
          <span aria-hidden="true">&times;</span>
        </button>
        {children}
      </div>
    </>,
    document.body,
  );
}
