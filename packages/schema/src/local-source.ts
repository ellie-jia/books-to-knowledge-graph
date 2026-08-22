import { z } from "zod";
import { sourcePositionSchema } from "./book-package.js";
import { chapterKeySchema, sha256Schema } from "./primitives.js";
import { anchorIdSchema } from "./source.js";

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
  .strict()
  .superRefine((index, ctx) => {
    const seen = new Set<string>();
    index.chapters.forEach((chapter, position) => {
      const expectedPath = `chapters/${chapter.chapterKey}.json`;
      if (chapter.path !== expectedPath) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `path 必须等于 ${expectedPath}`,
          path: ["chapters", position, "path"],
        });
      }
      if (seen.has(chapter.chapterKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `重复的 chapterKey：${chapter.chapterKey}`,
          path: ["chapters", position, "chapterKey"],
        });
      }
      seen.add(chapter.chapterKey);
    });
  });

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
            // 由 emit-local-sources.ts 从同一 anchorId 在 anchors.json 中对应的已验证 Anchor
            // 逐字复制，never 重新推导；本地浏览器据此显示原文档物理位置。
            sourcePosition: sourcePositionSchema,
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
  .strict()
  .superRefine((index, ctx) => {
    const seen = new Set<string>();
    index.books.forEach((book, position) => {
      const expectedPath = `books/${book.bookKey}/index.json`;
      if (book.path !== expectedPath) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `path 必须等于 ${expectedPath}`,
          path: ["books", position, "path"],
        });
      }
      if (seen.has(book.bookKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `重复的 bookKey：${book.bookKey}`,
          path: ["books", position, "bookKey"],
        });
      }
      seen.add(book.bookKey);
    });
  });

export type LocalSourceBookIndex = z.infer<typeof localSourceBookIndexSchema>;
export type LocalSourceChapter = z.infer<typeof localSourceChapterSchema>;
export type LocalSourceRootIndex = z.infer<typeof localSourceRootIndexSchema>;
