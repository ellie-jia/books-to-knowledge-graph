import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import { ungroupedPlacementSchema } from "./presentation.js";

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

export type CanvasRuntimeGroup = z.infer<typeof canvasRuntimeGroupSchema>;
export type CanvasRuntimeGroupKind = z.infer<typeof canvasRuntimeGroupKindSchema>;
