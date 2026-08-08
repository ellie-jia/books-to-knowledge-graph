import { z } from "zod";
import { chapterKeySchema, semanticKeySchema, sha256Schema } from "./primitives.js";

const chunkCompletionSchema = z
  .object({
    chunkKey: z.string().min(1),
    requestHash: sha256Schema,
    completionHash: sha256Schema,
  })
  .strict();

export const chapterDigestLockEntrySchema = z
  .object({
    chapterKey: chapterKeySchema,
    chapterContentHash: sha256Schema,
    plannerFingerprint: sha256Schema,
    digestContractFingerprint: sha256Schema,
    chunkPlanHash: sha256Schema,
    chunkCount: z.number().int().nonnegative(),
    chunkCompletions: z.array(chunkCompletionSchema),
    mergeReceiptHash: sha256Schema,
    digestHash: sha256Schema,
    sourceRefs: z.array(semanticKeySchema),
    promotedNodeRefs: z.array(semanticKeySchema),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.chunkCompletions.length !== entry.chunkCount) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["chunkCompletions"], message: "chunk completion count mismatch" });
    }
    const keys = entry.chunkCompletions.map((item) => item.chunkKey);
    if (new Set(keys).size !== keys.length || keys.some((key, index) => index > 0 && key < keys[index - 1]!)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["chunkCompletions"], message: "chunk completions must be sorted and unique" });
    }
  });

export const chapterDigestsLockSchema = z
  .object({
    schemaVersion: z.literal(2),
    bookKey: semanticKeySchema,
    entries: z.array(chapterDigestLockEntrySchema),
  })
  .strict()
  .superRefine((lock, ctx) => {
    const keys = lock.entries.map((entry) => entry.chapterKey);
    if (new Set(keys).size !== keys.length || keys.some((key, index) => index > 0 && key < keys[index - 1]!)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["entries"], message: "lock entries must be sorted and unique" });
    }
  });

const coverageChapterSchema = z
  .object({
    chapterKey: chapterKeySchema,
    state: z.enum(["ready", "unavailable"]),
    chunkCount: z.number().int().nonnegative(),
    semanticUnitCount: z.number().int().nonnegative(),
    promotedNodeIds: z.array(z.string().min(1)),
    zeroPromotionReason: z.string().min(1).nullable(),
    digestPath: z.string().min(1).nullable(),
  })
  .strict();

export const chapterCoverageReportSchema = z
  .object({
    schemaVersion: z.literal(1),
    bookKey: semanticKeySchema,
    parsedChapterCount: z.number().int().nonnegative(),
    analyzedChapterCount: z.number().int().nonnegative(),
    semanticUnitCount: z.number().int().nonnegative(),
    promotedNodeCount: z.number().int().nonnegative(),
    unavailableChapterCount: z.number().int().nonnegative(),
    coverageRatio: z.number().finite().min(0).max(1),
    chapters: z.array(coverageChapterSchema),
  })
  .strict();

export type ChapterDigestLockEntry = z.infer<typeof chapterDigestLockEntrySchema>;
export type ChapterDigestsLock = z.infer<typeof chapterDigestsLockSchema>;
export type ChapterCoverageReport = z.infer<typeof chapterCoverageReportSchema>;
