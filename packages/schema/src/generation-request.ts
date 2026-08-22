import { z } from "zod";
import { sha256Schema, semanticKeySchema, sourceGranularitySchema, traceabilityStatusSchema } from "./primitives.js";
import { sourceFormatSchema } from "./book-package.js";
import { chapterTransferManifestSchema } from "./chapter-transfer.js";
import { curationProfileSchema } from "./curation-profile.js";
import { curationTransferManifestSchema } from "./curation-transfer.js";
import {
  executionModeSchema,
  generationDepthSchema,
  generationPurposeSchema,
  skillConflictChoiceSchema,
  skillConflictRequestSchema,
  recurationContextSchema,
  sortedUniqueArray,
  workflowInputSnapshotSchema,
  workspaceRelativePathSchema,
} from "./workflow-run.js";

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
    /** Task 8: the format this book was actually parsed from — the confirmation display must
     * show real facts ("PDF · 218 页 · 24 章"), not assume every candidate is EPUB. */
    sourceFormat: sourceFormatSchema,
    /** The deterministic parsing-backend identifier (e.g. "pdf-text-v1") — distinct from
     * `curationProfile` (quick/standard/deep semantic curation budget); never abbreviate either
     * to a shared "profile" term (product-spec §8.2). */
    parserProfile: z.string().min(1),
    /** This source's physical unit count in its own format's terms: EPUB linear spine items,
     * PDF pages, DOCX/HTML/text always 1 (single logical document). */
    physicalUnitCount: z.number().int().nonnegative(),
    /** Where this book's structure/chapter boundaries came from — format-flavored values (EPUB:
     * ncx/nav/none; PDF: outline/single_document; DOCX/HTML/text: headings/single_document). */
    structureSource: z.string().min(1),
  })
  .strict();

export const generationConfirmationDefaultsSchema = z
  .object({
    bookKeys: sortedUniqueArray(semanticKeySchema, (key) => key, 1),
    collectionName: z.string().trim().min(1),
    skillName: semanticKeySchema,
    skillOutputPath: workspaceRelativePathSchema,
    purpose: generationPurposeSchema,
    depth: generationDepthSchema,
    curationProfile: curationProfileSchema,
  })
  .strict();

export const generationRequestInputSchema = z
  .object({
    candidateBooks: z.array(candidateBookSummarySchema).min(1),
    recurationContext: recurationContextSchema.nullable(),
    anchorResolverFingerprint: z.string().min(1),
    inputSnapshot: workflowInputSnapshotSchema,
    confirmationDefaults: generationConfirmationDefaultsSchema,
    chapterTransferManifest: chapterTransferManifestSchema.nullable(),
    curationTransferManifest: curationTransferManifestSchema.nullable(),
    skillConflict: skillConflictRequestSchema.nullable(),
    skillConflictChoice: skillConflictChoiceSchema.nullable(),
  })
  .strict();

export const generationRequestSchema = z
  .object({
    candidateBooks: z.array(candidateBookSummarySchema).min(1),
    recurationContext: recurationContextSchema.nullable(),
    anchorResolverFingerprint: z.string().min(1),
    inputSnapshot: workflowInputSnapshotSchema,
    confirmationDefaults: generationConfirmationDefaultsSchema,
    chapterTransferManifest: chapterTransferManifestSchema.nullable(),
    curationTransferManifest: curationTransferManifestSchema.nullable(),
    skillConflict: skillConflictRequestSchema.nullable(),
    skillConflictChoice: skillConflictChoiceSchema.nullable(),
    requestHash: sha256Schema,
  })
  .strict();

export type CandidateBookSummary = z.infer<typeof candidateBookSummarySchema>;
export type GenerationConfirmationDefaults = z.infer<typeof generationConfirmationDefaultsSchema>;
export type GenerationRequestInput = z.infer<typeof generationRequestInputSchema>;
export type GenerationRequest = z.infer<typeof generationRequestSchema>;

/** `executionModeSchema` is re-exported here purely for callers that only import from this module. */
export { executionModeSchema };
