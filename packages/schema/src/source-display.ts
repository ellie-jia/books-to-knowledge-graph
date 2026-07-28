import { z } from "zod";

/**
 * 纯渲染字段。禁止在 resolver、anchor 迁移、UID 生成或任何定位路径中导入本模块。
 * 由 ESLint no-restricted-imports 规则强制（见根 eslint.config.js）。
 */
export const sourceDisplaySchema = z
  .object({
    chapterLabel: z.string().min(1),
    paragraphStart: z.number().int().nonnegative(),
    paragraphEnd: z.number().int().nonnegative(),
  })
  .strict()
  .refine((value) => value.paragraphEnd >= value.paragraphStart, {
    message: "paragraphEnd 不得小于 paragraphStart",
  });

export type SourceDisplay = z.infer<typeof sourceDisplaySchema>;
