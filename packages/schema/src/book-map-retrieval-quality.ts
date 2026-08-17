import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";

export const bookMapRiskSignalCodeSchema = z.enum([
  "too_few_unique_features",
  "repeated_boilerplate",
  "title_only_restatement",
]);

export const bookMapRetrievalQualityFactsSchema = z
  .object({
    bookKey: semanticKeySchema,
    themeCount: z.number().int().nonnegative(),
    itemCount: z.number().int().nonnegative(),
    largestThemeNodeRatio: z.number().min(0).max(1),
    largestThemeChapterRatio: z.number().min(0).max(1),
    repeatedNodeClusters: z.array(z.object({
      itemRefs: z.array(semanticKeySchema).min(2),
      normalizedSignature: z.string().min(1),
      differingFields: z.array(z.string()),
    }).strict()),
    lowDistinctivenessSummaryItems: z.array(z.object({
      itemRef: semanticKeySchema,
      signalCodes: z.array(bookMapRiskSignalCodeSchema).min(1),
      similarItemRefs: z.array(semanticKeySchema),
    }).strict()),
    status: z.enum(["pass", "review_required"]),
  })
  .strict();

export const bookMapRetrievalQualityDecisionSchema = z
  .object({
    bookKey: semanticKeySchema,
    status: z.enum(["pass", "recuration_required"]),
    reviewedThemeRefs: z.array(semanticKeySchema),
    reviewedItemRefs: z.array(semanticKeySchema),
    reasons: z.array(z.string().min(1).max(500)),
  })
  .strict();

export type BookMapRetrievalQualityFacts = z.infer<typeof bookMapRetrievalQualityFactsSchema>;
export type BookMapRetrievalQualityDecision = z.infer<typeof bookMapRetrievalQualityDecisionSchema>;
