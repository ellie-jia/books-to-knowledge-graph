import { z } from "zod";
import { chapterKeySchema, semanticKeySchema } from "./primitives.js";
import { colorTokenSchema } from "./runtime.js";
import { canvasRuntimeGroupSchema } from "./canvas-runtime.js";

/**
 * 章节目录条目。只有导航字段——**没有** paragraphs、没有 anchorIds、没有正文。
 * `.strict()` 是这条边界的执行者：任何人想把正文塞进单书页都会在这里失败。
 * 目录标题属于导航元数据，不计入 portableExcerptPolicy 引文预算（见 P0-D1 计划开头的说明）。
 */
const outlineEntrySchema = z
  .object({
    chapterKey: chapterKeySchema,
    title: z.string().min(1),
    order: z.number().int().positive(),
    digestPath: z.string().min(1).nullable(),
    digestState: z.enum(["ready", "unavailable"]),
  })
  .strict();

const runtimeThemeSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    summary: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
  })
  .strict();

const pointSchema = z.object({ x: z.number().int(), y: z.number().int() }).strict();

export const bookCanvasSchema = z
  .object({
    layout: z.literal("containers"),
    groups: z.array(canvasRuntimeGroupSchema).min(2),
    positions: z.record(z.string().min(1), pointSchema),
    edgeIds: z.array(z.string().min(1)),
  })
  .strict();

export const BOOK_RUNTIME_SCHEMA_VERSION = 3;

export const bookRuntimeSchema = z
  .object({
    schemaVersion: z.literal(BOOK_RUNTIME_SCHEMA_VERSION),
    key: z.string().min(1),
    displayIndex: z.number().int().positive(),
    /** 所有页面可见位置统一使用的策展短名称。 */
    title: z.string().min(1),
    /** Parser 原始完整书名，仅供 Collection 详情页的辅助提示。 */
    fullTitle: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    focusSummary: z.string().min(1),
    colorToken: colorTokenSchema,
    localSourceFingerprint: z.string().regex(/^lsrc_[a-z0-9]+$/),
    outline: z.array(outlineEntrySchema).min(1),
    themes: z.array(runtimeThemeSchema).default([]),
    nodeIds: z.array(z.string().min(1)).min(1),
    internalEdgeIds: z.array(z.string().min(1)).default([]),
    canvas: bookCanvasSchema,
  })
  .strict()
  .superRefine((book, ctx) => {
    const own = new Set(book.nodeIds);
    for (const theme of book.themes) {
      for (const nodeId of theme.nodeIds) {
        if (!own.has(nodeId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `主题 ${theme.key} 引用了不属于本书的节点：${nodeId}`,
            path: ["themes"],
          });
        }
      }
    }
    const orders = book.outline.map((entry) => entry.order);
    if (new Set(orders).size !== orders.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "outline 的 order 不得重复",
        path: ["outline"],
      });
    }
  });

export type BookRuntime = z.infer<typeof bookRuntimeSchema>;
export type BookCanvas = z.infer<typeof bookCanvasSchema>;
