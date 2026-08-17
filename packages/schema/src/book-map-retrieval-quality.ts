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
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE = 8_192;
export const MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES = 1_048_576;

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
    flaggedThemeRefs: z.array(boundedSemanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    flaggedItemRefs: z.array(boundedSemanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    largestThemeNodeRatio: z.number().min(0).max(1),
    largestThemeChapterRatio: z.number().min(0).max(1),
    repeatedNodeClusters: z.array(z.object({
      itemRefs: z.array(boundedSemanticKeySchema).min(2).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
      normalizedSignature: z.string().min(1).refine(
        (value) => utf8ByteLength(value) <= MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE,
        { message: `normalizedSignature UTF-8 bytes must be <= ${MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE}` },
      ),
      differingFields: z.array(z.string()).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS),
    }).strict()).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS),
    lowDistinctivenessSummaryItems: z.array(z.object({
      itemRef: boundedSemanticKeySchema,
      signalCodes: z.array(bookMapRiskSignalCodeSchema).min(1).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_SIGNAL_CODES),
      similarItemRefs: z.array(boundedSemanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    }).strict()).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS),
    status: z.enum(["pass", "review_required"]),
  })
  .strict()
  .superRefine((value, ctx) => {
    const refValues = [
      value.bookKey,
      ...value.flaggedThemeRefs,
      ...value.flaggedItemRefs,
      ...value.repeatedNodeClusters.flatMap((cluster) => cluster.itemRefs),
      ...value.lowDistinctivenessSummaryItems.flatMap((item) => [item.itemRef, ...item.similarItemRefs]),
    ];
    const refBytes = refValues.reduce((total, ref) => total + utf8ByteLength(ref), 0);
    if (refBytes > MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "semantic refs exceed the shared UTF-8 byte budget", path: ["flaggedItemRefs"] });
    }
    const signatureBytes = value.repeatedNodeClusters.reduce(
      (total, cluster) => total + utf8ByteLength(cluster.normalizedSignature),
      0,
    );
    if (signatureBytes > MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "normalizedSignature values exceed the shared UTF-8 byte budget", path: ["repeatedNodeClusters"] });
    }
  });

export const bookMapRetrievalQualityDecisionSchema = z
  .object({
    bookKey: boundedSemanticKeySchema,
    status: z.enum(["pass", "recuration_required"]),
    reviewedThemeRefs: z.array(boundedSemanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    reviewedItemRefs: z.array(boundedSemanticKeySchema).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS),
    reasons: z.array(z.string().min(1).max(500)).max(MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS),
  })
  .strict()
  .superRefine((value, ctx) => {
    const refBytes = [value.bookKey, ...value.reviewedThemeRefs, ...value.reviewedItemRefs]
      .reduce((total, ref) => total + utf8ByteLength(ref), 0);
    if (refBytes > MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "semantic refs exceed the shared UTF-8 byte budget", path: ["reviewedItemRefs"] });
    }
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
