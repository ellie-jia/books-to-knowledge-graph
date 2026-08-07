import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import { canvasPresetKindSchema, ungroupedPlacementSchema } from "./presentation.js";
import { routeKeySchema } from "./runtime.js";
import { viewGuideRuntimeSchema } from "./view-guide.js";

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
    /** 当前预设中两端都已布局的 KnowledgeEdge id 集合；完整关系集合由 full-graph 携带。 */
    layoutEdgeIds: z.array(z.string().min(1)),
    supportLinks: z.array(supportLinkSchema),
    positions: z.record(z.string().min(1), pointSchema),
    fitNodeIds: z.array(z.string().min(1)).min(1),
    fitPadding: z.number().int().positive(),
    dimNonFocus: z.boolean(),
    quickAccess: z.boolean(),
    /** 仅 radial 布局（多视角）：合成中心节点的坐标，不是 KnowledgeNode，不进 positions。 */
    centerPosition: pointSchema.optional(),
    guide: viewGuideRuntimeSchema.nullable(),
  })
  .strict()
  .superRefine((preset, ctx) => {
    const groupIds = new Set<string>();
    const groupedNodeIds = new Set<string>();
    preset.groups.forEach((group, groupIndex) => {
      if (groupIds.has(group.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `分组 id 重复：${group.id}`,
          path: ["groups", groupIndex, "id"],
        });
      }
      groupIds.add(group.id);
      group.nodeIds.forEach((nodeId, nodeIndex) => {
        if (groupedNodeIds.has(nodeId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `知识节点重复归组：${nodeId}`,
            path: ["groups", groupIndex, "nodeIds", nodeIndex],
          });
        }
        groupedNodeIds.add(nodeId);
      });
    });
    preset.groups.forEach((group, groupIndex) => {
      if (group.kind === "book" && group.parentGroupId !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "书籍容器必须是顶层分组",
          path: ["groups", groupIndex, "parentGroupId"],
        });
      }
      if (group.parentGroupId !== null && !groupIds.has(group.parentGroupId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `父分组不存在：${group.parentGroupId}`,
          path: ["groups", groupIndex, "parentGroupId"],
        });
      } else if (group.parentGroupId !== null) {
        const parent = preset.groups.find((candidate) => candidate.id === group.parentGroupId);
        if (parent?.kind !== "book") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `父分组必须是书籍容器：${group.parentGroupId}`,
            path: ["groups", groupIndex, "parentGroupId"],
          });
        }
      }
    });

    const positionedNodeIds = new Set(Object.keys(preset.positions));
    if (
      positionedNodeIds.size !== groupedNodeIds.size ||
      [...positionedNodeIds].some((nodeId) => !groupedNodeIds.has(nodeId))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "positions 必须恰好覆盖每个已归组节点一次",
        path: ["positions"],
      });
    }

    for (const [field, nodeIds] of [
      ["focusNodeIds", preset.focusNodeIds],
      ["fitNodeIds", preset.fitNodeIds],
    ] as const) {
      nodeIds.forEach((nodeId, index) => {
        if (!positionedNodeIds.has(nodeId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${field} 引用了未布局节点：${nodeId}`,
            path: [field, index],
          });
        }
      });
    }
    preset.supportLinks.forEach((link, index) => {
      if (
        !positionedNodeIds.has(link.fromNodeId) ||
        !positionedNodeIds.has(link.toSynthesisNodeId)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "supportLink 的两个端点都必须是当前预设中的已布局节点",
          path: ["supportLinks", index],
        });
      }
    });
    if (preset.kind === "full-graph" && preset.guide !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "full-graph 必须没有 guide", path: ["guide"] });
    }
    if (preset.kind !== "full-graph" && preset.guide === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "作者视图必须有 guide", path: ["guide"] });
    }
  });

/** `dist/data/collections/<routeKey>/knowledge-canvas.json` 的完整形状。 */
export const knowledgePresentationSchema = z
  .object({
    schemaVersion: z.literal(2),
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
