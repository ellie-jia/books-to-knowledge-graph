import { z } from "zod";
import { sha256Schema } from "./primitives.js";
import { qualityCheckIdSchema as legacyQualityCheckIdSchema } from "./curation-quality-review.js";

export const ADDITIONAL_QUALITY_FACT_IDS = [
  "book-map-retrieval-quality",
  "connection-candidate-count",
  "connection-accepted-set",
  "book-relation-participation",
] as const;

export const QUALITY_FACT_CHECK_IDS = [
  "chapter-coverage",
  "promotion-assessments",
  "finalization-completeness",
  "eligibility-selection-convergence",
  "identity-transitions",
  "promotion-counts",
  "unresolved-refs",
  "duplicate-nodes",
  "unsupported-relations",
  "connection-disposition-closure",
  "profile-caps",
  "guide-completeness",
  "portable-quote-budget",
  "raw-text-leakage",
  "forbidden-paths",
  "prompt-injection-shapes",
  "domain-hardcoding-scan",
  "theme-summary-grounding",
  ...ADDITIONAL_QUALITY_FACT_IDS,
] as const;

export const qualityCheckIdSchema = z.enum(QUALITY_FACT_CHECK_IDS);
export const qualityFactCheckIdSchema = qualityCheckIdSchema;

function canonicalKeyList(keys: readonly string[]): string {
  return JSON.stringify([...keys].sort());
}

export const qualityFactSchema = z
  .object({
    id: qualityFactCheckIdSchema,
    applicability: z.enum(["applicable", "not_applicable"]),
    actualCount: z.number().int().nonnegative(),
    passed: z.boolean(),
    evidence: z.string().min(1).max(1_000),
  })
  .strict();

export const qualityFactsSchema = z
  .object({
    schemaVersion: z.literal(1),
    byId: z.record(qualityCheckIdSchema, qualityFactSchema),
    candidateHash: sha256Schema,
    factsHash: sha256Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const registered = new Set(legacyQualityCheckIdSchema.options);
    const qualityFactIds = new Set(QUALITY_FACT_CHECK_IDS);
    for (const id of registered) {
      if (!qualityFactIds.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["byId"],
          message: `quality fact registry 缺少 qualityCheckIdSchema id：${id}`,
        });
      }
    }

    const expected = canonicalKeyList(QUALITY_FACT_CHECK_IDS);
    const actual = canonicalKeyList(Object.keys(value.byId));
    if (actual !== expected) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["byId"],
        message: "byId 必须精确覆盖全部 quality fact id",
      });
    }

    for (const [id, fact] of Object.entries(value.byId)) {
      if (fact.id !== id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["byId", id, "id"],
          message: "fact.id 与 record key 不一致",
        });
      }
      if (fact.applicability === "not_applicable" && (!fact.passed || fact.actualCount !== 0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["byId", id],
          message: "not_applicable 必须 passed=true 且 actualCount=0",
        });
      }
    }
  });

export type QualityFactCheckId = z.infer<typeof qualityFactCheckIdSchema>;
export type QualityFact = z.infer<typeof qualityFactSchema>;
export type QualityFacts = z.infer<typeof qualityFactsSchema>;
