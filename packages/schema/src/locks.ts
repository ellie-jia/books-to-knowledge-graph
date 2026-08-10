import { z } from "zod";
import {
  anchorMigrationStatusSchema,
  semanticKeySchema,
  sha256Schema,
} from "./primitives.js";
import { anchorIdSchema } from "./source.js";

/** 已确认锚定中的一个锚点。对象数组保证字段天然对齐。 */
const confirmedAnchorSchema = z
  .object({
    anchorId: anchorIdSchema,
    textHash: sha256Schema,
    previousHash: sha256Schema.nullable(),
    nextHash: sha256Schema.nullable(),
  })
  .strict();

/**
 * 最后一次被确认的锚定。
 * `changed / ambiguous / missing` 时它**原样保留**——否则 lock 会丢掉唯一的迁移依据，
 * 下次运行既无法重试也解释不了候选来源。
 */
const confirmedAnchoringSchema = z
  .object({
    anchors: z.array(confirmedAnchorSchema).min(1),
    sourceSha256: sha256Schema,
    parserFingerprint: z.string().min(1),
  })
  .strict();

/** `changed` 候选的推断依据。V1 不做语义相似度。 */
export const candidateBasisSchema = z.enum([
  "exact_hash",
  "context_disambiguation",
  "between_surviving_neighbours",
  "quote_hint_mismatch",
  "span_structure_mismatch",
  "none",
]);

/** 单个已确认锚点的迁移结果。逐 anchor 记录，避免多段 span 的候选被平铺后自相矛盾。 */
const anchorOutcomeSchema = z
  .object({
    /** 迁移前的 anchorId，用于把结果对回 confirmed.anchors */
    anchorId: anchorIdSchema,
    status: anchorMigrationStatusSchema,
    candidateAnchorIds: z.array(anchorIdSchema),
    candidateBasis: candidateBasisSchema,
    /** 诊断输出被截断。只影响本条记录的可读性，不改变 status。 */
    candidatesTruncated: z.boolean(),
  })
  .strict()
  .superRefine((outcome, ctx) => {
    if (outcome.status === "missing" && outcome.candidateAnchorIds.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "missing 表示没有任何候选",
        path: ["candidateAnchorIds"],
      });
    }
    if (outcome.status !== "missing" && outcome.candidateAnchorIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `status=${outcome.status} 必须至少给出一个候选`,
        path: ["candidateAnchorIds"],
      });
    }
    // 逐 anchor 才谈得上"恰好一个候选"；span 级聚合状态不受此约束
    if (
      ["unchanged", "moved", "changed"].includes(outcome.status) &&
      outcome.candidateAnchorIds.length !== 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${outcome.status} 表示恰好一个候选；多个候选必须是 ambiguous`,
        path: ["candidateAnchorIds"],
      });
    }
  });

const migrationAttemptSchema = z
  .object({
    /** span 级聚合状态：取所有 anchorOutcomes 中最严重的一个。 */
    status: anchorMigrationStatusSchema,
    anchorOutcomes: z.array(anchorOutcomeSchema).min(1),
    sourceSha256: sha256Schema,
    parserFingerprint: z.string().min(1),
    anchorResolverFingerprint: z.string().min(1),
  })
  .strict()
  .superRefine((attempt, ctx) => {
    const severity = ["unchanged", "moved", "changed", "ambiguous", "missing"];
    const worst = attempt.anchorOutcomes.reduce(
      (acc, outcome) =>
        severity.indexOf(outcome.status) > severity.indexOf(acc) ? outcome.status : acc,
      "unchanged" as (typeof severity)[number],
    );
    if (attempt.status !== worst) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `span 级 status 必须等于最严重的 anchorOutcome（期望 ${worst}）`,
        path: ["status"],
      });
    }

    const seen = new Set<string>();
    for (const outcome of attempt.anchorOutcomes) {
      if (seen.has(outcome.anchorId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `anchorOutcomes 中 anchorId 重复：${outcome.anchorId}`,
          path: ["anchorOutcomes"],
        });
      }
      seen.add(outcome.anchorId);

      if (new Set(outcome.candidateAnchorIds).size !== outcome.candidateAnchorIds.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "candidateAnchorIds 不得重复",
          path: ["anchorOutcomes"],
        });
      }
    }
  });

export const anchorLockEntrySchema = z
  .object({
    confirmed: confirmedAnchoringSchema,
    migration: migrationAttemptSchema,
  })
  .strict()
  .superRefine((entry, ctx) => {
    const confirmed = entry.confirmed.anchors.map((anchor) => anchor.anchorId);
    const reported = entry.migration.anchorOutcomes.map((outcome) => outcome.anchorId);

    // 逐 anchor 记录必须覆盖每个已确认锚点：不多、不少。
    if (confirmed.length !== reported.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `anchorOutcomes 有 ${reported.length} 条，confirmed.anchors 有 ${confirmed.length} 个`,
        path: ["migration", "anchorOutcomes"],
      });
      return;
    }

    // `anchorOutcomes[].anchorId` 是**迁移前**的地址。
    // 隔离状态下 confirmed 未被提升，两者必须逐一相等；
    // unchanged / moved 已提升为新地址，此时只约束数量与顺序。
    const isolated = ["changed", "ambiguous", "missing"].includes(entry.migration.status);
    if (isolated && confirmed.some((id, index) => id !== reported[index])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "隔离状态下 confirmed 未提升，anchorOutcomes 必须逐一对应原 anchorId",
        path: ["migration", "anchorOutcomes"],
      });
    }
  });

export const anchorsLockSchema = z.record(semanticKeySchema, anchorLockEntrySchema);

export const publishedKeyEntryV1Schema = z
  .object({
    status: z.enum(["active", "retired"]),
    firstPublishedManifestHash: sha256Schema,
  })
  .strict();

const publishedBookItemV2Schema = z.discriminatedUnion("status", [
  z.object({
    status: z.enum(["active", "profile_inactive"]),
    firstPublishedManifestHash: sha256Schema,
    promotionOriginHash: sha256Schema,
    nodeContentHash: sha256Schema,
  }).strict(),
  z.object({
    status: z.literal("retired"),
    firstPublishedManifestHash: sha256Schema,
    promotionOriginHash: sha256Schema.nullable(),
    nodeContentHash: sha256Schema.nullable(),
  }).strict(),
]);

export const identityLockV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    publishedKeys: z
      .object({
        items: z.record(semanticKeySchema, publishedKeyEntryV1Schema),
        relations: z.record(semanticKeySchema, publishedKeyEntryV1Schema),
        sources: z.record(semanticKeySchema, publishedKeyEntryV1Schema),
        presentations: z.record(semanticKeySchema, publishedKeyEntryV1Schema),
      })
      .strict(),
  })
  .strict();

export const bookIdentityLockV2Schema = z.object({
  schemaVersion: z.literal(2),
  scope: z.literal("book"),
  publishedKeys: z.object({
    items: z.record(semanticKeySchema, publishedBookItemV2Schema),
    relations: z.record(semanticKeySchema, publishedKeyEntryV1Schema),
    sources: z.record(semanticKeySchema, publishedKeyEntryV1Schema),
    presentations: z.record(semanticKeySchema, publishedKeyEntryV1Schema),
  }).strict(),
}).strict();

export const identityLockSchema = z.union([identityLockV1Schema, bookIdentityLockV2Schema]);

export type AnchorsLock = z.infer<typeof anchorsLockSchema>;
export type IdentityLock = z.infer<typeof identityLockSchema>;
export type IdentityLockV1 = z.infer<typeof identityLockV1Schema>;
export type BookIdentityLockV2 = z.infer<typeof bookIdentityLockV2Schema>;
