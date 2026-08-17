import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";

/** Bounds shared by the private review contract and its compiler-side checks. */
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS = 512;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_THEMES = 256;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS = 512;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_SOURCES = 512;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_STEPS = 64;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS = 256;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS = 16;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_SIGNAL_CODES = 3;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS = 6;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_SUMMARY_BYTES = 262_144;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_ITEM_BYTES = 1_048_576;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES = 4_096;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE = 8_192;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES = 1_048_576;

export const bookMapRetrievalQualityNormalizedFieldSchema = z.enum([
  "type",
  "title",
  "summary",
  "steps",
  "when_to_use",
  "limitations",
]);

function boundedArray<T extends z.ZodTypeAny>(element: T, maximum: number, minimum = 0) {
  return z.preprocess((value, ctx) => {
    if (Array.isArray(value) && value.length > maximum) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_big,
        type: "array",
        maximum,
        inclusive: true,
        message: `array length must be <= ${maximum}`,
      });
      return z.NEVER;
    }
    return value;
  }, z.array(element).min(minimum).max(maximum));
}

const utf8ByteLength = (value: string): number => new TextEncoder().encode(value).byteLength;
const boundedSemanticKeySchema = semanticKeySchema.refine(
  (value) => utf8ByteLength(value) <= MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE,
  { message: `semantic ref UTF-8 bytes must be <= ${MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE}` },
);

export const bookMapRiskSignalCodeSchema = z.enum([
  "too_few_unique_features",
  "repeated_boilerplate",
  "title_only_restatement",
]);

export const bookMapRetrievalQualityFactsSchema = z
  .object({
    bookKey: boundedSemanticKeySchema,
    themeCount: z.number().int().nonnegative().max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_THEMES),
    itemCount: z.number().int().nonnegative().max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS),
    flaggedThemeRefs: boundedArray(boundedSemanticKeySchema, MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    flaggedItemRefs: boundedArray(boundedSemanticKeySchema, MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    largestThemeNodeRatio: z.number().min(0).max(1),
    largestThemeChapterRatio: z.number().min(0).max(1),
    repeatedNodeClusters: boundedArray(z.object({
      itemRefs: boundedArray(boundedSemanticKeySchema, MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, 2),
      normalizedSignature: z.string().min(1).refine(
        (value) => utf8ByteLength(value) <= MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE,
        { message: `normalizedSignature UTF-8 bytes must be <= ${MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE}` },
      ),
      differingFields: boundedArray(bookMapRetrievalQualityNormalizedFieldSchema, MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS),
    }).strict(), MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS),
    lowDistinctivenessSummaryItems: boundedArray(z.object({
      itemRef: boundedSemanticKeySchema,
      signalCodes: boundedArray(bookMapRiskSignalCodeSchema, MAX_BOOK_MAP_RETRIEVAL_QUALITY_SIGNAL_CODES, 1),
      similarItemRefs: boundedArray(boundedSemanticKeySchema, MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    }).strict(), MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS),
    status: z.enum(["pass", "review_required"]),
  })
  .strict()
  .superRefine((value, ctx) => {
    let refBytes = utf8ByteLength(value.bookKey);
    for (const ref of value.flaggedThemeRefs) refBytes += utf8ByteLength(ref);
    for (const ref of value.flaggedItemRefs) refBytes += utf8ByteLength(ref);
    for (const cluster of value.repeatedNodeClusters) {
      for (const ref of cluster.itemRefs) refBytes += utf8ByteLength(ref);
    }
    for (const item of value.lowDistinctivenessSummaryItems) {
      refBytes += utf8ByteLength(item.itemRef);
      for (const ref of item.similarItemRefs) refBytes += utf8ByteLength(ref);
    }
    if (refBytes > MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "semantic refs exceed the shared UTF-8 byte budget", path: ["flaggedItemRefs"] });
    }
    let signatureBytes = 0;
    for (const cluster of value.repeatedNodeClusters) signatureBytes += utf8ByteLength(cluster.normalizedSignature);
    if (signatureBytes > MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "normalizedSignature values exceed the shared UTF-8 byte budget", path: ["repeatedNodeClusters"] });
    }
  });

export const bookMapRetrievalQualityDecisionSchema = z
  .object({
    bookKey: boundedSemanticKeySchema,
    status: z.enum(["pass", "recuration_required"]),
    reviewedThemeRefs: boundedArray(boundedSemanticKeySchema, MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    reviewedItemRefs: boundedArray(boundedSemanticKeySchema, MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    reasons: boundedArray(z.string().min(1).max(500), MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS),
  })
  .strict()
  .superRefine((value, ctx) => {
    let refBytes = utf8ByteLength(value.bookKey);
    for (const ref of value.reviewedThemeRefs) refBytes += utf8ByteLength(ref);
    for (const ref of value.reviewedItemRefs) refBytes += utf8ByteLength(ref);
    if (refBytes > MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "semantic refs exceed the shared UTF-8 byte budget", path: ["reviewedItemRefs"] });
    }
    let totalReasonBytes = 0;
    for (const reason of value.reasons) totalReasonBytes += utf8ByteLength(reason);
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
