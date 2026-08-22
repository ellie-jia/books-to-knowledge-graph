import { z } from "zod";

/**
 * 跨格式统一后的物理位置摘要，纯展示用。PDF 用页码、DOCX/HTML 用原文档块序号、text 用行号；
 * EPUB 没有稳定物理坐标，取 null。不携带 domPath/href/fragment/part/tableCell 等机器路径 ——
 * 那些字段留在 `book-package.ts` 的 `sourcePositionSchema`（Anchor 身份旁的展示字段），
 * 不进入这个会被发布、跨设备通用的展示层。
 */
export const physicalLocationSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("page"), pageStart: z.number().int().positive(), pageEnd: z.number().int().positive() }).strict(),
    z.object({ kind: z.literal("block"), blockStart: z.number().int().nonnegative(), blockEnd: z.number().int().nonnegative() }).strict(),
    z.object({ kind: z.literal("line"), lineStart: z.number().int().positive(), lineEnd: z.number().int().positive() }).strict(),
  ])
  .nullable();

export type PhysicalLocation = z.infer<typeof physicalLocationSchema>;

/**
 * 纯渲染字段。禁止在 resolver、anchor 迁移、UID 生成或任何定位路径中导入本模块。
 * 由 ESLint no-restricted-imports 规则强制（见根 eslint.config.js）。
 */
export const sourceDisplaySchema = z
  .object({
    chapterLabel: z.string().min(1),
    paragraphStart: z.number().int().nonnegative(),
    paragraphEnd: z.number().int().nonnegative(),
    physicalLocation: physicalLocationSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.paragraphEnd < value.paragraphStart) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "paragraphEnd 不得小于 paragraphStart",
        path: ["paragraphEnd"],
      });
    }
    if (value.physicalLocation) {
      const location = value.physicalLocation;
      const [start, end] =
        location.kind === "page"
          ? [location.pageStart, location.pageEnd]
          : location.kind === "block"
            ? [location.blockStart, location.blockEnd]
            : [location.lineStart, location.lineEnd];
      if (end < start) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "physicalLocation 的结束值不得小于起始值",
          path: ["physicalLocation"],
        });
      }
    }
  });

export type SourceDisplay = z.infer<typeof sourceDisplaySchema>;
