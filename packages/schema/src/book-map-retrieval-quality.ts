import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";

/** Bounds shared by the private review contract and its compiler-side checks. */
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS = 512;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_THEMES = 256;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS = 512;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS = 256;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS = 16;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_SIGNAL_CODES = 3;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS = 6;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_SUMMARY_BYTES = 262_144;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_ITEM_BYTES = 1_048_576;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES = 4_096;

export const bookMapRiskSignalCodeSchema = z.enum([
  "too_few_unique_features",
  "repeated_boilerplate",
  "title_only_restatement",
]);

export const bookMapRetrievalQualityFactsSchema = z
  .object({
    bookKey: semanticKeySchema,
    themeCount: z.number().int().nonnegative().max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_THEMES),
    itemCount: z.number().int().nonnegative().max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS),
    flaggedThemeRefs: z.array(semanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    flaggedItemRefs: z.array(semanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    largestThemeNodeRatio: z.number().min(0).max(1),
    largestThemeChapterRatio: z.number().min(0).max(1),
    repeatedNodeClusters: z.array(z.object({
      itemRefs: z.array(semanticKeySchema).min(2).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
      normalizedSignature: z.string().min(1),
      differingFields: z.array(z.string()).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS),
    }).strict()).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS),
    lowDistinctivenessSummaryItems: z.array(z.object({
      itemRef: semanticKeySchema,
      signalCodes: z.array(bookMapRiskSignalCodeSchema).min(1).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_SIGNAL_CODES),
      similarItemRefs: z.array(semanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    }).strict()).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS),
    status: z.enum(["pass", "review_required"]),
  })
  .strict();

const utf8ByteLength = (value: string): number => new TextEncoder().encode(value).byteLength;

export const bookMapRetrievalQualityDecisionSchema = z
  .object({
    bookKey: semanticKeySchema,
    status: z.enum(["pass", "recuration_required"]),
    reviewedThemeRefs: z.array(semanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    reviewedItemRefs: z.array(semanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    reasons: z.array(z.string().min(1).max(500)).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS),
  })
  .strict()
  .superRefine((value, ctx) => {
    const totalReasonBytes = value.reasons.reduce((total, reason) => total + utf8ByteLength(reason), 0);
    if (totalReasonBytes > MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_big,
        type: "array",
        maximum: MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES,
        inclusive: true,
        message: `reasons total UTF-8 bytes must be <= ${MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES}`,
        path: ["reasons"],
      });
    }
  });

export type BookMapRetrievalQualityFacts = z.infer<typeof bookMapRetrievalQualityFactsSchema>;
export type BookMapRetrievalQualityDecision = z.infer<typeof bookMapRetrievalQualityDecisionSchema>;
