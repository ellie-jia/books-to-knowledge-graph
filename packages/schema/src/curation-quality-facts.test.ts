import { describe, expect, it } from "vitest";
import {
  QUALITY_FACT_CHECK_IDS,
  qualityCheckIdSchema,
  qualityFactsSchema,
  type QualityFactCheckId,
} from "./index.js";
import { qualityCheckIdSchema as legacyQualityCheckIdSchema } from "./curation-quality-review.js";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;

type RawQualityFact = {
  id: string;
  applicability: "applicable" | "not_applicable";
  actualCount: number;
  passed: boolean;
  evidence: string;
};

function fact(id: string, overrides: Partial<RawQualityFact> = {}): RawQualityFact {
  return {
    id,
    applicability: "applicable",
    actualCount: 1,
    passed: true,
    evidence: `derived ${id}`,
    ...overrides,
  };
}

function validFacts(): {
  schemaVersion: 1;
  byId: Record<string, RawQualityFact>;
  candidateHash: string;
  factsHash: string;
} {
  return {
    schemaVersion: 1,
    byId: Object.fromEntries(QUALITY_FACT_CHECK_IDS.map((id) => [id, fact(id)])),
    candidateHash: SHA_A,
    factsHash: SHA_B,
  };
}

describe("curation quality facts schema", () => {
  it("accepts a strict complete facts file without recomputing factsHash", () => {
    const parsed = qualityFactsSchema.parse(validFacts());
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.factsHash).toBe(SHA_B);
  });

  it("keeps public qualityCheckIdSchema aligned with the exact quality fact registry", () => {
    expect(QUALITY_FACT_CHECK_IDS).toEqual(qualityCheckIdSchema.options);
    for (const id of legacyQualityCheckIdSchema.options) {
      expect(QUALITY_FACT_CHECK_IDS, `missing ${id}`).toContain(id);
    }
  });

  it("rejects missing fact ids", () => {
    const value = validFacts();
    delete value.byId["profile-caps"];
    expect(qualityFactsSchema.safeParse(value).success).toBe(false);
  });

  it("rejects extra fact ids", () => {
    const value = validFacts();
    value.byId["unknown-quality-check"] = fact("unknown-quality-check");
    expect(qualityFactsSchema.safeParse(value).success).toBe(false);
  });

  it("rejects extra top-level fields", () => {
    const value = {
      ...validFacts(),
      extra: true,
    };
    expect(qualityFactsSchema.safeParse(value).success).toBe(false);
  });

  it("rejects record keys that do not match fact.id", () => {
    const value = validFacts();
    value.byId["chapter-coverage"] = fact("profile-caps");
    expect(qualityFactsSchema.safeParse(value).success).toBe(false);
  });

  it("requires not_applicable facts to be passed with actualCount 0", () => {
    const failed = validFacts();
    failed.byId["promotion-assessments"] = fact("promotion-assessments", {
      applicability: "not_applicable",
      passed: false,
      actualCount: 0,
    });
    expect(qualityFactsSchema.safeParse(failed).success).toBe(false);

    const counted = validFacts();
    counted.byId["promotion-assessments"] = fact("promotion-assessments", {
      applicability: "not_applicable",
      passed: true,
      actualCount: 1,
    });
    expect(qualityFactsSchema.safeParse(counted).success).toBe(false);
  });

  it("rejects non-sha256 candidateHash and factsHash values", () => {
    expect(qualityFactsSchema.safeParse({ ...validFacts(), candidateHash: "sha256:abc" }).success).toBe(false);
    expect(qualityFactsSchema.safeParse({ ...validFacts(), factsHash: "sha256:abc" }).success).toBe(false);
  });

  it("exports every fact id through the v3 review contract", () => {
    const additional: readonly QualityFactCheckId[] = [
      "book-map-retrieval-quality",
      "connection-candidate-count",
      "connection-accepted-set",
      "book-relation-participation",
    ];
    for (const id of additional) {
      expect(QUALITY_FACT_CHECK_IDS).toContain(id);
      expect(legacyQualityCheckIdSchema.options).toContain(id);
    }
  });
});
