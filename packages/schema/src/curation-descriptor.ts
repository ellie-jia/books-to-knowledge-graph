import { z } from "zod";
import { curationProfileSchema } from "./curation-profile.js";
import { collectionIdSchema, routeKeySchema } from "./runtime.js";
import { sha256Schema, semanticKeySchema } from "./primitives.js";

export const CURATION_DESCRIPTOR_SCHEMA_VERSION = 1 as const;
export const CURATION_DESCRIPTOR_CONTRACT_VERSION = "1.0.0" as const;

const semverSchema = z.string().regex(/^\d+\.\d+\.\d+$/, "必须是 semver 版本");
const stageSchema = z.enum([
  "chapter-digests",
  "book-maps",
  "connections",
  "presentations",
  "guides",
  "quality-review",
]);

const dependencyScopeSchema = z.array(stageSchema).superRefine((values, ctx) => {
  if (new Set(values).size !== values.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "dependency scope 不得重复" });
  }
});

const dependencyScopesSchema = z
  .object({
    curationProfile: dependencyScopeSchema,
    chapterDigest: dependencyScopeSchema,
    bookMap: dependencyScopeSchema,
    connections: dependencyScopeSchema,
    presentations: dependencyScopeSchema,
    viewGuide: dependencyScopeSchema,
    qualityReview: dependencyScopeSchema,
  })
  .strict();

export const curationDescriptorSchema = z
  .object({
    schemaVersion: z.literal(CURATION_DESCRIPTOR_SCHEMA_VERSION),
    collectionId: collectionIdSchema,
    routeKey: routeKeySchema,
    profile: curationProfileSchema,
    agentSkill: z
      .object({
        name: z.literal("curate-book-collection"),
        skillVersion: semverSchema,
        treeHash: sha256Schema,
      })
      .strict(),
    contracts: z
      .object({
        curationProfile: semverSchema,
        chapterDigest: semverSchema,
        bookMap: semverSchema,
        connections: semverSchema,
        presentations: semverSchema,
        viewGuide: semverSchema,
        qualityReview: semverSchema,
      })
      .strict(),
    promptVersions: z
      .object({
        chapterDigest: semverSchema,
        bookMap: semverSchema,
        connections: semverSchema,
        presentations: semverSchema,
        viewGuide: semverSchema,
        qualityReview: semverSchema,
      })
      .strict(),
    dependencyScopes: dependencyScopesSchema,
    fingerprint: sha256Schema,
  })
  .strict();

export const promotionCommitmentSchema = z
  .object({
    bookKey: semanticKeySchema,
    assessmentSetHash: sha256Schema,
    finalizationReceiptHash: sha256Schema,
    bookMapHash: sha256Schema,
    digestSetHash: sha256Schema,
  })
  .strict();

export const curationLockSchema = z
  .object({
    schemaVersion: z.literal(CURATION_DESCRIPTOR_SCHEMA_VERSION),
    descriptor: curationDescriptorSchema,
    promotionCommitments: z.array(promotionCommitmentSchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    const keys = value.promotionCommitments.map((commitment) => commitment.bookKey);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "promotionCommitments 的 bookKey 不得重复" });
    }
    if (keys.some((key, index) => index > 0 && keys[index - 1]! >= key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "promotionCommitments 必须按 bookKey 排序" });
    }
  });

export type CurationDescriptor = z.infer<typeof curationDescriptorSchema>;
export type PromotionCommitment = z.infer<typeof promotionCommitmentSchema>;
export type CurationLock = z.infer<typeof curationLockSchema>;
