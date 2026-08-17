import { describe, expect, it } from "vitest";
import {
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE,
  bookMapRetrievalQualityDecisionSchema,
  bookMapRetrievalQualityFactsSchema,
} from "./book-map-retrieval-quality.js";

const facts = {
  bookKey: "negotiation",
  themeCount: 1,
  itemCount: 12,
  flaggedThemeRefs: ["all-methods"],
  flaggedItemRefs: ["anchor-one", "anchor-two"],
  largestThemeNodeRatio: 1,
  largestThemeChapterRatio: 1,
  repeatedNodeClusters: [{
    itemRefs: ["anchor-one", "anchor-two"],
    normalizedSignature: "method|anchor|独立判断依据",
    differingFields: ["title", "summary"],
  }],
  lowDistinctivenessSummaryItems: [{
    itemRef: "anchor-one",
    signalCodes: ["title_only_restatement"],
    similarItemRefs: ["anchor-two"],
  }],
  status: "review_required" as const,
};

describe("book map retrieval quality schemas", () => {
  it("accepts deterministic retrieval facts", () => {
    expect(bookMapRetrievalQualityFactsSchema.parse(facts)).toEqual(facts);
  });

  it("accepts a focused review decision", () => {
    expect(bookMapRetrievalQualityDecisionSchema.parse({
      bookKey: "negotiation",
      status: "recuration_required",
      reviewedThemeRefs: ["all-methods"],
      reviewedItemRefs: ["anchor-one", "anchor-two"],
      reasons: ["需要拆分过宽主题并重写重复摘要"],
    })).toMatchObject({ status: "recuration_required" });
  });

  it("rejects unknown risk signals and extra fields", () => {
    expect(bookMapRetrievalQualityFactsSchema.safeParse({
      ...facts,
      lowDistinctivenessSummaryItems: [{
        ...facts.lowDistinctivenessSummaryItems[0],
        signalCodes: ["semantic_duplicate"],
      }],
    }).success).toBe(false);
    expect(bookMapRetrievalQualityDecisionSchema.safeParse({
      bookKey: "negotiation",
      status: "pass",
      reviewedThemeRefs: [],
      reviewedItemRefs: [],
      reasons: [],
      extra: true,
    }).success).toBe(false);
  });

  it("rejects oversized fact arrays, refs, and decision reasons", () => {
    expect(bookMapRetrievalQualityFactsSchema.safeParse({
      ...facts,
      repeatedNodeClusters: Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS + 1 }, (_, index) => ({
        itemRefs: [`anchor-${index}`, `peer-${index}`], normalizedSignature: `signature-${index}`, differingFields: [],
      })),
    }).success).toBe(false);
    expect(bookMapRetrievalQualityFactsSchema.safeParse({
      ...facts,
      lowDistinctivenessSummaryItems: Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS + 1 }, (_, index) => ({
        itemRef: `anchor-${index}`, signalCodes: ["too_few_unique_features"], similarItemRefs: [],
      })),
    }).success).toBe(false);
    expect(bookMapRetrievalQualityFactsSchema.safeParse({
      ...facts, itemCount: MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS + 1,
    }).success).toBe(false);
    expect(bookMapRetrievalQualityFactsSchema.safeParse({
      ...facts,
      repeatedNodeClusters: [{ ...facts.repeatedNodeClusters[0], itemRefs: Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS + 1 }, (_, index) => `ref-${index}`) }],
    }).success).toBe(false);
    expect(bookMapRetrievalQualityDecisionSchema.safeParse({
      bookKey: "negotiation", status: "recuration_required",
      reviewedThemeRefs: [], reviewedItemRefs: [],
      reasons: Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS + 1 }, () => "重复审查理由"),
    }).success).toBe(false);
    expect(bookMapRetrievalQualityFactsSchema.safeParse({
      ...facts,
      repeatedNodeClusters: [{ ...facts.repeatedNodeClusters[0], normalizedSignature: "s".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE + 1) }],
    }).success).toBe(false);
    expect(bookMapRetrievalQualityFactsSchema.safeParse({
      ...facts,
      repeatedNodeClusters: [{
        ...facts.repeatedNodeClusters[0],
        differingFields: Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS + 1 }, () => "title"),
      }],
    }).success).toBe(false);
    expect(bookMapRetrievalQualityFactsSchema.safeParse({
      ...facts,
      repeatedNodeClusters: [{ ...facts.repeatedNodeClusters[0], differingFields: ["unknown-field"] }],
    }).success).toBe(false);
    expect(bookMapRetrievalQualityDecisionSchema.safeParse({
      bookKey: "negotiation", status: "pass", reviewedThemeRefs: ["r".repeat(MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE + 1)], reviewedItemRefs: [], reasons: [],
    }).success).toBe(false);
    expect(bookMapRetrievalQualityDecisionSchema.safeParse({
      bookKey: "negotiation", status: "recuration_required",
      reviewedThemeRefs: Array.from({ length: MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS + 1 }, (_, index) => `theme-${index}`),
      reviewedItemRefs: [], reasons: [],
    }).success).toBe(false);
    const reasonCount = Math.ceil((MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES + 1) / 500);
    expect(bookMapRetrievalQualityDecisionSchema.safeParse({
      bookKey: "negotiation", status: "recuration_required", reviewedThemeRefs: [], reviewedItemRefs: [],
      reasons: Array.from({ length: reasonCount }, () => "r".repeat(500)),
    }).success).toBe(false);
  });
});
