import { z } from "zod";
import { curationProfileSchema } from "./curation-profile.js";
import { sha256Schema } from "./primitives.js";

export const QUALITY_REVIEW_CONTRACT_VERSION = "3.0.0" as const;

export const qualityCheckIdSchema = z.enum([
  "chapter-coverage", "promotion-assessments", "finalization-completeness", "eligibility-selection-convergence",
  "identity-transitions", "promotion-counts", "unresolved-refs", "duplicate-nodes", "unsupported-relations",
  "connection-disposition-closure", "profile-caps", "guide-completeness", "portable-quote-budget", "raw-text-leakage",
  "forbidden-paths", "prompt-injection-shapes", "domain-hardcoding-scan",
  "theme-summary-grounding",
  "book-map-retrieval-quality", "connection-candidate-count", "connection-accepted-set",
  "book-relation-participation",
]);

export const qualityReviewNoteSchema = z.object({
  id: qualityCheckIdSchema,
  details: z.string().min(1).max(500),
}).strict();

export const qualityReviewSchema = z
  .object({
    schemaVersion: z.literal(2),
    profile: curationProfileSchema,
    factsHash: sha256Schema,
    notes: z.array(qualityReviewNoteSchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ids = value.notes.map((note) => note.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["notes"], message: "notes.id 必须唯一" });
    }
    const sorted = [...ids].sort();
    if (ids.some((id, index) => id !== sorted[index])) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["notes"], message: "notes 必须按 id 排序" });
    }
  });

export type QualityReview = z.infer<typeof qualityReviewSchema>;
