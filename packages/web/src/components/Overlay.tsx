import type { ReactNode } from "react";

/**
 * 桌面右侧 Drawer 与移动底部全屏 sheet 是**同一个组件**的两种呈现，不是两个组件。
 *
 * P0-A 只固化两件事：
 *   1. `placement` 是组件入参，不是两套实现；
 *   2. dialog 语义（role / aria-modal / aria-labelledby）从第一版就正确。
 *
 * 焦点陷阱、关闭后焦点恢复、Escape 关闭和背景滚动锁定**属于 P0-E1**——它们需要真实的
 * 打开/关闭交互和可聚焦内容才能实现与测试，P0-A 没有任何页面会打开这个 Overlay。
 * 在这里写一个没有测试覆盖的半成品焦点管理，比明确推迟更糟。见规格 §5.3。
 */
export type OverlayPlacement = "side" | "bottom-sheet";

export function Overlay({
  placement,
  open,
  labelledBy,
  children,
}: {
  placement: OverlayPlacement;
  open: boolean;
  labelledBy: string;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      data-placement={placement}
      className={`overlay overlay--${placement}`}
    >
      {children}
    </div>
  );
}
