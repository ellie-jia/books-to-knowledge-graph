import { z } from "zod";
import { chapterKeySchema } from "./primitives.js";
import { anchorIdSchema } from "./source.js";

const sha256Schema = z.string().regex(/^sha256:[a-f0-9]+$/);

/**
 * 本地来源索引。刻意不含"是否可用"的编译期布尔值：
 * 浏览器必须以实际请求结果和逐书指纹判断当前环境是否可用。见规格 §8.7。
 */
export const localSourceBookIndexSchema = z
  .object({
    bookKey: z.string().min(1),
    localSourceFingerprint: z.string().regex(/^lsrc_[a-z0-9]+$/),
    chapters: z
      .array(
        z
          .object({
            chapterKey: chapterKeySchema,
            title: z.string().min(1),
            path: z.string().regex(/^chapters\/[a-z0-9-]+\.json$/),
            sha256: sha256Schema,
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export const localSourceChapterSchema = z
  .object({
    bookKey: z.string().min(1),
    chapterKey: chapterKeySchema,
    title: z.string().min(1),
    paragraphs: z
      .array(
        z
          .object({
            anchorId: anchorIdSchema,
            order: z.number().int().positive(),
            text: z.string().min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const localSourceRootIndexSchema = z
  .object({
    books: z
      .array(
        z
          .object({
            bookKey: z.string().min(1),
            path: z.string().regex(/^books\/[a-z0-9-]+\/index\.json$/),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export type LocalSourceBookIndex = z.infer<typeof localSourceBookIndexSchema>;
export type LocalSourceChapter = z.infer<typeof localSourceChapterSchema>;
