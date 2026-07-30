import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import { canvasPresetKindSchema, ungroupedPlacementSchema } from "./presentation.js";
import { routeKeySchema } from "./runtime.js";

export const canvasRuntimeGroupKindSchema = z.enum(["semantic", "book", "context", "convergence"]);

/**
 * 编译后的画布分组（决定八）。`id` 是当前预设内全局唯一的运行时标识，React Flow 与 ELK
 * 用它做 group 归属；`key` 只用于显示与诊断，不能当 id 用。
 */
export const canvasRuntimeGroupSchema = z
  .object({
    id: z.string().min(1),
    key: semanticKeySchema,
    /** 书籍容器与 Book Map 主题组有值；custom 分组与系统分组为 null。 */
    bookKey: semanticKeySchema.nullable(),
    /** 表达书籍容器 → Book Map 主题的父子关系；其余情况为 null。 */
    parentGroupId: z.string().min(1).nullable(),
    title: z.string().min(1),
    summary: z.string().min(1).optional(),
    order: z.number().int().positive(),
    kind: canvasRuntimeGroupKindSchema,
    /** 系统生成的分组才有 placement；语义分组（含书籍容器）为 null。 */
    placement: ungroupedPlacementSchema.nullable(),
    /** book 容器为空；semantic/context/convergence 叶子组至少一个节点。 */
    nodeIds: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine((group, ctx) => {
    if (group.kind === "book" && group.nodeIds.length !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "书籍容器不能直接持有知识节点",
        path: ["nodeIds"],
      });
    }
    if (group.kind !== "book" && group.nodeIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "叶子分组至少包含一个知识节点",
        path: ["nodeIds"],
      });
    }
  });

const pointSchema = z.object({ x: z.number().int(), y: z.number().int() }).strict();

/**
 * `supportedBy` 的 Canvas 汇聚投影（决定三）。不是 KnowledgeEdge：不进入 `edges.json`、
 * 关系聚焦或 identity ledger，只服务 common-question 的汇聚布局与连线渲染。
 */
export const supportLinkSchema = z
  .object({
    fromNodeId: z.string().min(1),
    toSynthesisNodeId: z.string().min(1),
  })
  .strict();

/**
 * 编译后的 Canvas 预设。`positions` 覆盖当前预设归组的每一个节点——数量必须恰好等于
 * `groups[].nodeIds` 的总数，不是"≥聚焦节点数"（决定八）。
 */
export const canvasRuntimePresetSchema = z
  .object({
    key: semanticKeySchema,
    kind: canvasPresetKindSchema,
    title: z.string().min(1),
    reason: z.string().min(1),
    priority: z.number().int().nonnegative(),
    requiredForRelease: z.boolean(),
    subject: z.string().min(1).optional(),
    groups: z.array(canvasRuntimeGroupSchema).min(1),
    focusNodeIds: z.array(z.string().min(1)),
    highlightEdgeIds: z.array(z.string().min(1)),
    /** V1「聚焦只改变视觉权重，不删除节点或边」：每个预设携带完整的 KnowledgeEdge id 集合。 */
    layoutEdgeIds: z.array(z.string().min(1)),
    supportLinks: z.array(supportLinkSchema),
    positions: z.record(z.string().min(1), pointSchema),
    fitNodeIds: z.array(z.string().min(1)).min(1),
    fitPadding: z.number().int().positive(),
    dimNonFocus: z.boolean(),
    quickAccess: z.boolean(),
    /** 仅 radial 布局（多视角）：合成中心节点的坐标，不是 KnowledgeNode，不进 positions。 */
    centerPosition: pointSchema.optional(),
  })
  .strict()
  .superRefine((preset, ctx) => {
    const totalGroupedNodes = preset.groups.reduce((total, group) => total + group.nodeIds.length, 0);
    if (Object.keys(preset.positions).length !== totalGroupedNodes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "positions 的条目数必须等于当前预设归组节点总数",
        path: ["positions"],
      });
    }
  });

/** `dist/data/collections/<routeKey>/knowledge-canvas.json` 的完整形状。 */
export const knowledgePresentationSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    key: z.literal("knowledge-canvas"),
    type: z.literal("canvas"),
    routeKey: routeKeySchema,
    layoutFingerprint: z.string().regex(/^lay_[a-z0-9]+$/),
    presets: z.array(canvasRuntimePresetSchema).min(1).max(8),
  })
  .strict();

export type CanvasRuntimeGroup = z.infer<typeof canvasRuntimeGroupSchema>;
export type CanvasRuntimeGroupKind = z.infer<typeof canvasRuntimeGroupKindSchema>;
export type SupportLink = z.infer<typeof supportLinkSchema>;
export type CanvasRuntimePreset = z.infer<typeof canvasRuntimePresetSchema>;
export type KnowledgePresentation = z.infer<typeof knowledgePresentationSchema>;
