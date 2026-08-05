import {
  CANVAS_CENTER_NODE_SIZE_PX,
  CANVAS_CONTAINER_PADDING_PX,
  CANVAS_FIT_PADDING_PX,
  CANVAS_GROUP_PADDING_PX,
  CANVAS_NODE_SIZE_PX,
} from "@bkg/schema";
import type { CanvasLayout } from "@bkg/schema";

/**
 * 固定节点尺寸：编译期不做文本测量（依据字体与平台变化，会毁掉逐字节确定性）。
 * 数值来自 `@bkg/schema/src/canvas-layout-metrics.ts`，Web 的 CanvasNode 导入同一常量，
 * 两端都不允许复制这些数字（规格 §6.4「编译期布局」）。
 */
export const NODE_SIZE = CANVAS_NODE_SIZE_PX;
/** 仅用于 radial 布局的合成中心节点（§6.6.4：中心主题不是 KnowledgeNode）。 */
export const CENTER_NODE_SIZE = CANVAS_CENTER_NODE_SIZE_PX;
/** Web 绘制虚线分组边界时使用；与镜头 fit padding 相互独立。 */
export const GROUP_PADDING = CANVAS_GROUP_PADDING_PX;
export const CONTAINER_PADDING = CANVAS_CONTAINER_PADDING_PX;
export const FIT_PADDING = CANVAS_FIT_PADDING_PX;
export const ELK_VERSION = "0.12.0";

/**
 * ELK 探针结论（P0-D2 Task 5）：
 * 1. layered / radial / stress 三种算法都接受本项目的容器化输入形状；
 * 2. 同一输入重复 `elk.layout()` 后，提取出的 {x, y}（累加祖先容器偏移、四舍五入）逐字段相同；
 *    但 elkjs 原始返回对象带有内部字段（如 `$H`），逐次调用间会变化——绝不能把原始返回对象
 *    整体序列化进任何参与确定性判断的产物，只能提取 x/y；
 * 3. `org.eclipse.elk.radial` 在分组层完全无边时不会报错，但会把节点重叠堆叠在同一坐标——
 *    对多视角预设（分组之间没有 KnowledgeEdge，见 §6.6.4）来说这是不可用的退化结果。
 *    因此 radial 布局总是追加一个合成中心节点，向每个顶层分组连一条布局边，做成星形树
 *    （RADIAL_STRATEGY），复合（带子节点的）分组同样适用。
 */
export const RADIAL_STRATEGY = "synthetic-center-star" as const;
export const RADIAL_COMPACTION_STRATEGY = "cap-empty-column-gaps" as const;
export const RADIAL_MAX_COLUMN_GAP_PX = 80;
/** 聚焦视图只布局回答本身；完整 Collection 上下文留在 full-graph。 */
export const FOCUSED_PRESET_NODE_STRATEGY = "focus-support-highlight-endpoints" as const;

/** 每种 CanvasLayout 一个固定根配置对象。改这里任何一项都必须改 layoutFingerprint（决定六）。 */
export const ROOT_LAYOUT_OPTIONS: Record<CanvasLayout, Readonly<Record<string, string>>> = {
  containers: {
    "elk.algorithm": "layered",
    "elk.direction": "RIGHT",
  },
  columns: {
    "elk.algorithm": "layered",
    "elk.direction": "RIGHT",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  },
  "vertical-bands": {
    "elk.algorithm": "layered",
    "elk.direction": "DOWN",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  },
  radial: {
    "elk.algorithm": "radial",
  },
};

/** 组内节点统一使用固定的 layered 配置，与根布局算法无关。 */
export const GROUP_LAYOUT_OPTIONS: Readonly<Record<string, string>> = {
  "elk.algorithm": "layered",
  "elk.direction": "DOWN",
};

/** 主/次布局边的 ELK 优先级：喂给 `elk.priority`，不是注释（决定要求"必须落实"）。 */
export const PRIMARY_EDGE_PRIORITY = 10;
export const CONTEXT_EDGE_PRIORITY = 1;
