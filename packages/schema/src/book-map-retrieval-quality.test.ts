import { describe, expect, it } from "vitest";
import {
  bookMapRetrievalQualityDecisionSchema,
  bookMapRetrievalQualityFactsSchema,
} from "./book-map-retrieval-quality.js";

const facts = {
  bookKey: "negotiation",
  themeCount: 1,
  itemCount: 12,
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
});
