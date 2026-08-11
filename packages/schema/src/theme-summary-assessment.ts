import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { runIdSchema, sortedUniqueArray } from "./workflow-run.js";
import { sha256Schema, semanticKeySchema } from "./primitives.js";

export const THEME_SUMMARY_ASSESSMENT_SCHEMA_VERSION = 1 as const;
export const THEME_SUMMARY_ASSESSMENT_NOTES_MIN_GRAPHEMES = 40 as const;
export const THEME_SUMMARY_ASSESSMENT_NOTES_MAX_GRAPHEMES = 500 as const;

const boundedNotesSchema = z.string().refine(
  (value) => {
    const count = countGraphemes(value);
    return count >= THEME_SUMMARY_ASSESSMENT_NOTES_MIN_GRAPHEMES
      && count <= THEME_SUMMARY_ASSESSMENT_NOTES_MAX_GRAPHEMES;
  },
  { message: "theme summary assessment notes 必须是 40-500 个 grapheme" },
);

export const themeSummaryAssessmentEntrySchema = z.object({
  bookKey: semanticKeySchema,
  themeKey: semanticKeySchema,
  summaryHash: sha256Schema,
  sourceRefs: z.array(semanticKeySchema),
  scopeExplained: z.literal(true),
  unifyingLogicExplained: z.literal(true),
  boundaryReviewed: z.literal(true),
  grounded: z.literal(true),
  notes: boundedNotesSchema,
}).strict();

export const themeSummaryAssessmentFileSchema = z.object({
  schemaVersion: z.literal(THEME_SUMMARY_ASSESSMENT_SCHEMA_VERSION),
  runId: runIdSchema,
  requestHash: sha256Schema,
  entries: sortedUniqueArray(
    themeSummaryAssessmentEntrySchema,
    (entry) => `${entry.bookKey}\u0000${entry.themeKey}`,
  ),
}).strict();

export type ThemeSummaryAssessmentEntry = z.infer<typeof themeSummaryAssessmentEntrySchema>;
export type ThemeSummaryAssessmentFile = z.infer<typeof themeSummaryAssessmentFileSchema>;
