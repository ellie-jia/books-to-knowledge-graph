/**
 * Compiler 与 Web 共用的 browser-safe 画布尺寸常量（规格 §6.4「编译期布局」）。
 *
 * 这个文件不导入任何 `node:*` builtin：Compiler 的 ELK 输入、layout fingerprint 和 Web 的
 * CanvasNode inline size、group bounds 全部从这里导入，禁止在任一端复制这些数字。
 */
export const CANVAS_NODE_SIZE_PX = { width: 260, height: 96 } as const;
export const CANVAS_CENTER_NODE_SIZE_PX = { width: 160, height: 64 } as const;
/** Visual breathing room inside dashed group boundaries; independent from camera fitting. */
export const CANVAS_GROUP_PADDING_PX = 20 as const;
/** Extra expansion around a union of child groups; kept smaller to preserve sibling spacing. */
export const CANVAS_CONTAINER_PADDING_PX = 12 as const;
export const CANVAS_FIT_PADDING_PX = 48 as const;
