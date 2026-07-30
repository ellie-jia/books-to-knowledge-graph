import { z } from "zod";
import { anchorIdSchema } from "./source.js";
import {
  chapterKeySchema,
  sha256Schema,
  sourceGranularitySchema,
  traceabilityStatusSchema,
} from "./primitives.js";

export const bookManifestSchema = z
  .object({
    bookKey: z.string().min(1),
    title: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    sourceFile: z.string().min(1),
    sourceSha256: sha256Schema,
    parserFingerprint: z.string().min(1),
    bookPackageSchemaVersion: z.number().int().positive(),
    sourceGranularity: sourceGranularitySchema,
    traceabilityStatus: traceabilityStatusSchema,
    contentType: z.enum(["text", "technical"]),
  })
  .strict();

export const chapterSchema = z
  .object({
    chapterKey: chapterKeySchema,
    title: z.string().min(1),
    order: z.number().int().positive(),
    anchorIds: z.array(anchorIdSchema).min(1, "每个规范化章节至少包含 1 个段落"),
  })
  .strict();

export const chaptersFileSchema = z
  .object({
    bookKey: z.string().min(1),
    chapters: z.array(chapterSchema).min(1),
  })
  .strict();

export const paragraphRecordSchema = z
  .object({
    anchorId: anchorIdSchema,
    chapterKey: chapterKeySchema,
    order: z.number().int().positive(),
    text: z.string().min(1),
  })
  .strict();

export const anchorRecordSchema = z
  .object({
    anchorId: anchorIdSchema,
    spineHref: z.string().min(1),
    fragment: z.string().min(1).nullable(),
    textHash: sha256Schema,
    occurrenceIndexAmongSameHash: z.number().int().nonnegative(),
    previousHash: sha256Schema.nullable(),
    nextHash: sha256Schema.nullable(),
    chapterKey: chapterKeySchema,
    paragraphOrder: z.number().int().positive(),
  })
  .strict();

export const anchorsFileSchema = z
  .object({
    bookKey: z.string().min(1),
    anchors: z.array(anchorRecordSchema).min(1),
  })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const anchor of file.anchors) {
      if (seen.has(anchor.anchorId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `anchorId 碰撞：${anchor.anchorId}`,
          path: ["anchors"],
        });
      }
      seen.add(anchor.anchorId);
    }
  });

export type BookManifest = z.infer<typeof bookManifestSchema>;
export type ChaptersFile = z.infer<typeof chaptersFileSchema>;
export type ParagraphRecord = z.infer<typeof paragraphRecordSchema>;
export type AnchorRecord = z.infer<typeof anchorRecordSchema>;
export type AnchorsFile = z.infer<typeof anchorsFileSchema>;
