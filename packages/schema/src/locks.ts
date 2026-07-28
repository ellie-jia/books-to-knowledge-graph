import { z } from "zod";
import { anchorMigrationStatusSchema, semanticKeySchema } from "./primitives.js";
import { anchorIdSchema } from "./source.js";

const sha256Schema = z.string().regex(/^sha256:[a-f0-9]+$/);

/** 需要隔离的迁移状态：这些状态下不得声称已解析到锚点。 */
const ISOLATED_STATUSES = new Set(["changed", "ambiguous", "missing"]);

export const anchorLockEntrySchema = z
  .object({
    resolvedAnchorIds: z.array(anchorIdSchema),
    resolvedDisplayRange: z.string().min(1).nullable(),
    status: anchorMigrationStatusSchema,
    sourceSha256: sha256Schema,
    parserFingerprint: z.string().min(1),
    anchorResolverFingerprint: z.string().min(1),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (ISOLATED_STATUSES.has(entry.status) && entry.resolvedAnchorIds.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `status=${entry.status} 时不得保留 resolvedAnchorIds，必须隔离后由 Agent 修复`,
        path: ["resolvedAnchorIds"],
      });
    }
    if (!ISOLATED_STATUSES.has(entry.status) && entry.resolvedAnchorIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `status=${entry.status} 必须至少解析到一个 anchorId`,
        path: ["resolvedAnchorIds"],
      });
    }
  });

export const anchorsLockSchema = z.record(semanticKeySchema, anchorLockEntrySchema);

const publishedKeyEntrySchema = z
  .object({
    status: z.enum(["active", "retired"]),
    firstPublishedManifestHash: sha256Schema,
  })
  .strict();

export const identityLockSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    publishedKeys: z
      .object({
        items: z.record(semanticKeySchema, publishedKeyEntrySchema),
        relations: z.record(semanticKeySchema, publishedKeyEntrySchema),
        sources: z.record(semanticKeySchema, publishedKeyEntrySchema),
        presentations: z.record(semanticKeySchema, publishedKeyEntrySchema),
      })
      .strict(),
  })
  .strict();

export type AnchorsLock = z.infer<typeof anchorsLockSchema>;
export type IdentityLock = z.infer<typeof identityLockSchema>;
