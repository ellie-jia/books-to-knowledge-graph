import { z } from "zod";
import { sha256Schema, semanticKeySchema, sourceGranularitySchema, traceabilityStatusSchema } from "./primitives.js";
import { executionModeSchema, generationDepthSchema, skillConflictChoiceSchema, skillConflictRequestSchema, workflowInputSnapshotSchema } from "./workflow-run.js";

/**
 * `.work/collections/<runId>/generation-request.json` — the machine-verifiable confirmation
 * summary shown to the Agent before generation, and the record `generationDecision.requestHash`
 * must reference. Strict on every level: a request whose on-disk bytes don't match this shape
 * exactly is rejected before any hash comparison even runs.
 */

export const candidateBookSummarySchema = z
  .object({
    bookKey: semanticKeySchema,
    title: z.string().min(1),
    chapterCount: z.number().int().nonnegative(),
    paragraphCount: z.number().int().nonnegative(),
    sourceGranularity: sourceGranularitySchema,
    traceabilityStatus: traceabilityStatusSchema,
    parserFingerprint: z.string().min(1),
  })
  .strict();

export const generationDefaultConfigSchema = z
  .object({
    purpose: z.literal("synthesis"),
    depth: generationDepthSchema,
  })
  .strict();

export const generationRequestInputSchema = z
  .object({
    candidateBooks: z.array(candidateBookSummarySchema).min(1),
    anchorResolverFingerprint: z.string().min(1),
    inputSnapshot: workflowInputSnapshotSchema,
    defaultConfig: generationDefaultConfigSchema,
    skillConflict: skillConflictRequestSchema.nullable(),
    skillConflictChoice: skillConflictChoiceSchema.nullable(),
  })
  .strict();

export const generationRequestSchema = z
  .object({
    candidateBooks: z.array(candidateBookSummarySchema).min(1),
    anchorResolverFingerprint: z.string().min(1),
    inputSnapshot: workflowInputSnapshotSchema,
    defaultConfig: generationDefaultConfigSchema,
    skillConflict: skillConflictRequestSchema.nullable(),
    skillConflictChoice: skillConflictChoiceSchema.nullable(),
    requestHash: sha256Schema,
  })
  .strict();

export type CandidateBookSummary = z.infer<typeof candidateBookSummarySchema>;
export type GenerationDefaultConfig = z.infer<typeof generationDefaultConfigSchema>;
export type GenerationRequestInput = z.infer<typeof generationRequestInputSchema>;
export type GenerationRequest = z.infer<typeof generationRequestSchema>;

/** `executionModeSchema` is re-exported here purely for callers that only import from this module. */
export { executionModeSchema };
