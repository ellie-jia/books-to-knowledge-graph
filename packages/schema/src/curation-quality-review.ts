import { z } from "zod";
import { curationProfileSchema } from "./curation-profile.js";
import { sha256Schema } from "./primitives.js";
import { agentStageSchema } from "./agent-curation.js";

export const QUALITY_REVIEW_CONTRACT_VERSION = "2.0.0" as const;

export const qualityCheckIdSchema = z.enum([
  "chapter-coverage", "promotion-assessments", "finalization-completeness", "eligibility-selection-convergence",
  "identity-transitions", "promotion-counts", "unresolved-refs", "duplicate-nodes", "unsupported-relations",
  "connection-disposition-closure", "profile-caps", "guide-completeness", "portable-quote-budget", "raw-text-leakage",
  "forbidden-paths", "prompt-injection-shapes", "domain-hardcoding-scan",
  "theme-summary-grounding",
]);

export const qualityCheckResultSchema = z.object({ id: qualityCheckIdSchema, passed: z.boolean(), actualCount: z.number().int().nonnegative(), details: z.string().max(500) }).strict();
export const qualityReviewSchema = z
  .object({
    schemaVersion: z.literal(1),
    profile: curationProfileSchema,
    curationScope: z.enum(["source_changes", "view_guides", "semantic_recuration"]),
    requiredStages: z.array(agentStageSchema),
    requiredQualityChecks: z.array(qualityCheckIdSchema),
    checks: z.array(qualityCheckResultSchema),
    candidateHash: sha256Schema,
    passed: z.boolean(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const required = new Set(value.requiredQualityChecks);
    const actual = new Set(value.checks.map((check) => check.id));
    for (const id of required) if (!actual.has(id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `缺少 required quality check：${id}` });
    if (value.passed && value.checks.some((check) => required.has(check.id) && !check.passed)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "passed=true 时 required check 不得失败" });
  });

export type QualityReview = z.infer<typeof qualityReviewSchema>;
