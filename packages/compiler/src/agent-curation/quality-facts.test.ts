import { describe, expect, it } from "vitest";
import {
  qualityCheckIdSchema,
  qualityFactCheckIdSchema,
  type BookMapRetrievalQualityFacts,
  type Connection,
  type ConnectionClosureLock,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import type { BookParticipation } from "./book-participation.js";
import type {
  CandidateBookMapFacts,
  CandidateConnectionFacts,
} from "./candidate-validation.js";
import {
  PRODUCT_INVARIANT_IDS,
  QUALITY_FACT_IDS,
  assertLegacyUnsealedCarriedQualityFactsPass,
  assertQualityFactsPass,
  computeQualityFacts,
  type ProcessAuditInputs,
  type QualityFact,
  type QualityInputs,
} from "./quality-facts.js";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;
const RUN_ID = "run_11111111111111111111111111111111";
const ROUTE_KEY = "fixture-route--a00001";

type ConnectionCountOverrides = Partial<Pick<CandidateConnectionFacts, "candidateCount" | "priorCount">>;

function bookMapFact(bookKey: string): CandidateBookMapFacts {
  return {
    bookKey,
    bookMapSha256: SHA_A,
    themeCount: 2,
    itemCount: 4,
    relationCount: 1,
    duplicateNodeCount: 0,
    unsupportedRelationCount: 0,
    unresolvedRefCount: 0,
  };
}

function retrievalQuality(bookKey: string): BookMapRetrievalQualityFacts {
  return {
    bookKey,
    themeCount: 2,
    itemCount: 4,
    flaggedThemeRefs: [],
    flaggedItemRefs: [],
    largestThemeNodeRatio: 0.5,
    largestThemeChapterRatio: 0.5,
    repeatedNodeClusters: [],
    lowDistinctivenessSummaryItems: [],
    status: "pass",
  };
}

function connection(key: string): Connection {
  return {
    key,
    title: "Shared decision pattern",
    from: "alpha/core-node",
    to: "beta/core-node",
    type: "common_question",
    explanation: "Both books ask how a decision stays grounded.",
    evidenceSourceRefs: ["alpha/core-source", "beta/core-source"],
  };
}

function closureLock(overrides: Required<ConnectionCountOverrides>): ConnectionClosureLock {
  const accepted = connection("shared-decision");
  return {
    schemaVersion: 1,
    routeKey: ROUTE_KEY,
    collectionBookKeys: ["alpha", "beta"],
    bookMapSha256: { alpha: SHA_A, beta: SHA_B },
    connectionsSha256: SHA_A,
    mode: "exhaustive",
    deterministicCandidateSetHash: SHA_A,
    finalCandidateSetHash: SHA_A,
    agentSupplementThemePairs: [],
    priorConnections: Array.from({ length: overrides.priorCount }, (_, index) => ({
      ref: {
        routeKey: ROUTE_KEY,
        connectionKey: `prior-${index}`,
        connectionHash: SHA_A,
      },
      connection: connection(`prior-${index}`),
    })),
    candidateCount: overrides.candidateCount,
    dispositions: Array.from(
      { length: overrides.candidateCount + overrides.priorCount },
      (_, index) => ({
        candidateKey: index < overrides.candidateCount ? `candidate-${index}` : null,
        priorRef: index >= overrides.candidateCount
          ? {
              routeKey: ROUTE_KEY,
              connectionKey: `prior-${index - overrides.candidateCount}`,
            }
          : null,
        supplementThemeRefs: null,
        disposition: "rejected" as const,
        proposedConnection: null,
      }),
    ),
    acceptedConnections: [accepted],
    sourceRunId: RUN_ID,
    lockHash: SHA_A,
  };
}

function connectionFacts(overrides: ConnectionCountOverrides = {}): CandidateConnectionFacts {
  const counts = {
    candidateCount: overrides.candidateCount ?? 3,
    priorCount: overrides.priorCount ?? 1,
  };
  return {
    closureLock: closureLock(counts),
    proofKind: "authority_lock",
    acceptedConnectionKeys: ["shared-decision"],
    candidateCountsByBook: { alpha: 1, beta: 1 },
    candidateCount: counts.candidateCount,
    priorCount: counts.priorCount,
    dispositionSubjectCount: counts.candidateCount + counts.priorCount,
  };
}

function participation(values: {
  readonly byBook: Readonly<Record<string, number>>;
  readonly candidateCountsByBook: Readonly<Record<string, number>>;
  readonly isolatedBookKeys: readonly string[];
  readonly asymmetric: boolean;
}): BookParticipation {
  return values;
}

function processAudit(): ProcessAuditInputs {
  return {
    promotionAssessmentCount: 8,
    expectedPromotionAssessmentCount: 8,
    promotionAssessmentBookKeys: ["alpha", "beta"],
    expectedPromotionAssessmentBookKeys: ["alpha", "beta"],
    finalizationReceiptBookKeys: ["alpha", "beta"],
    commitmentBookKeys: ["alpha", "beta"],
    expectedFinalizationBookKeys: ["alpha", "beta"],
    expectedCommitmentBookKeys: ["alpha", "beta"],
    changedBookKeys: ["alpha", "beta"],
    danglingConvergenceRefCount: 0,
    invalidIdentityTransitionCount: 0,
    promotionCountsByBook: { alpha: 4, beta: 4 },
    themeSummaryAssessmentCount: 4,
    expectedThemeSummaryAssessmentCount: 4,
  };
}

function baseQualityInputs(overrides: ConnectionCountOverrides = {}): QualityInputs {
  return {
    profile: "standard",
    collectionBookKeys: ["alpha", "beta"],
    bookMapFacts: [bookMapFact("alpha"), bookMapFact("beta")],
    bookMapQuality: [retrievalQuality("alpha"), retrievalQuality("beta")],
    connections: connectionFacts(overrides),
    participation: participation({
      byBook: { alpha: 1, beta: 1 },
      candidateCountsByBook: { alpha: 1, beta: 1 },
      isolatedBookKeys: [],
      asymmetric: false,
    }),
    views: {
      unresolvedRefCount: 0,
      guideFieldCount: 6,
      guideFieldsWithoutSourceCount: 0,
      authoredCanvasCount: 1,
      methodChainCount: 1,
    },
    chapterCoverage: [
      { bookKey: "alpha", parsedChapterCount: 5, coveredChapterCount: 5 },
      { bookKey: "beta", parsedChapterCount: 4, coveredChapterCount: 4 },
    ],
    scanHits: {
      raw_text: 0,
      forbidden_path: 0,
      prompt_injection: 0,
      domain_hardcoding: 0,
    },
    portableQuoteBooks: [
      { bookKey: "alpha", quoteGraphemes: 300, maxPortableGraphemes: 400 },
      { bookKey: "beta", quoteGraphemes: 300, maxPortableGraphemes: 400 },
    ],
    processAudit: processAudit(),
    candidateHash: SHA_A,
  };
}

function asymmetricQualityInputs(): QualityInputs {
  return {
    ...baseQualityInputs(),
    participation: participation({
      byBook: { alpha: 1, beta: 0 },
      candidateCountsByBook: { alpha: 1, beta: 1 },
      isolatedBookKeys: ["beta"],
      asymmetric: true,
    }),
  };
}

function allZeroQualityInputs(): QualityInputs {
  return {
    ...baseQualityInputs(),
    participation: participation({
      byBook: { alpha: 0, beta: 0 },
      candidateCountsByBook: { alpha: 0, beta: 0 },
      isolatedBookKeys: ["alpha", "beta"],
      asymmetric: false,
    }),
  };
}

function singleBookQualityInputs(): QualityInputs {
  return {
    ...baseQualityInputs(),
    collectionBookKeys: ["alpha"],
    bookMapFacts: [bookMapFact("alpha")],
    bookMapQuality: [retrievalQuality("alpha")],
    connections: null,
    participation: null,
    chapterCoverage: [
      { bookKey: "alpha", parsedChapterCount: 5, coveredChapterCount: 5 },
    ],
    processAudit: {
      ...processAudit(),
      finalizationReceiptBookKeys: ["alpha"],
      expectedFinalizationBookKeys: ["alpha"],
      expectedCommitmentBookKeys: ["alpha"],
      changedBookKeys: ["alpha"],
      promotionCountsByBook: { alpha: 4 },
      themeSummaryAssessmentCount: 2,
      expectedThemeSummaryAssessmentCount: 2,
    },
  };
}

describe("computeQualityFacts", () => {
  it("produces a fact for every registered check id", () => {
    for (const id of qualityCheckIdSchema.options) {
      expect(QUALITY_FACT_IDS, `缺少 Compiler 事实：${id}`).toContain(id);
    }
    expect(QUALITY_FACT_IDS).toEqual(qualityCheckIdSchema.options);
    expect(QUALITY_FACT_IDS).toEqual(qualityFactCheckIdSchema.options);
  });

  it("keeps product invariants applicable without run-private artifacts", () => {
    const facts = computeQualityFacts({ ...baseQualityInputs(), processAudit: null });
    for (const id of PRODUCT_INVARIANT_IDS) {
      expect(facts.byId[id]!.applicability, id).toBe("applicable");
    }
    expect(facts.byId["promotion-assessments"]!.applicability).toBe("not_applicable");
    expect(facts.byId["theme-summary-grounding"]!.applicability).toBe("not_applicable");
  });

  it("classifies chapter-coverage as a product invariant", () => {
    expect(PRODUCT_INVARIANT_IDS).toContain("chapter-coverage");
  });

  it("fails chapter-coverage when any final chapter projection is uncovered", () => {
    const facts = computeQualityFacts({
      ...baseQualityInputs(),
      chapterCoverage: [
        { bookKey: "alpha", parsedChapterCount: 5, coveredChapterCount: 5 },
        { bookKey: "beta", parsedChapterCount: 4, coveredChapterCount: 3 },
      ],
    });
    expect(facts.byId["chapter-coverage"]!.actualCount).toBe(8);
    expect(facts.byId["chapter-coverage"]!.passed).toBe(false);
  });

  it("rejects a per-book quote overrun even when the collection-wide total is within budget", () => {
    const facts = computeQualityFacts({
      ...baseQualityInputs(),
      portableQuoteBooks: [
        { bookKey: "alpha", quoteGraphemes: 401, maxPortableGraphemes: 400 },
        { bookKey: "beta", quoteGraphemes: 1, maxPortableGraphemes: 400 },
      ],
    });
    expect(facts.byId["portable-quote-budget"]!.actualCount).toBe(402);
    expect(facts.byId["portable-quote-budget"]!.passed).toBe(false);
    expect(facts.byId["portable-quote-budget"]!.evidence).toContain("alpha:401/400");
  });

  it("rejects an equal-count promotion assessment set for the wrong book", () => {
    const baseline = computeQualityFacts(baseQualityInputs());
    const attacked = computeQualityFacts({
      ...baseQualityInputs(),
      processAudit: {
        ...processAudit(),
        promotionAssessmentBookKeys: ["alpha", "unrelated"],
      },
    });
    expect(attacked.byId["promotion-assessments"]!.passed).toBe(false);
    expect(attacked.factsHash).not.toBe(baseline.factsHash);
    expect(() => assertQualityFactsPass(attacked)).toThrow(/promotion-assessments/);
  });

  it("rejects extra unrelated finalization and commitment book keys", () => {
    const attacked = computeQualityFacts({
      ...baseQualityInputs(),
      processAudit: {
        ...processAudit(),
        finalizationReceiptBookKeys: ["alpha", "unrelated"],
        commitmentBookKeys: ["alpha", "unrelated"],
      },
    });
    expect(attacked.byId["finalization-completeness"]!.passed).toBe(false);
  });

  it("accepts complete finalization for an affected book whose Book Map bytes did not change", () => {
    const facts = computeQualityFacts({
      ...baseQualityInputs(),
      processAudit: {
        ...processAudit(),
        changedBookKeys: ["alpha"],
      },
    });
    expect(facts.byId["promotion-assessments"]!.passed).toBe(true);
    expect(facts.byId["finalization-completeness"]!.passed).toBe(true);
    expect(facts.byId["finalization-completeness"]!.evidence).toContain("changed=1");
  });

  it("counts disposition subjects as candidates plus priors", () => {
    const facts = computeQualityFacts(baseQualityInputs({ candidateCount: 47, priorCount: 11 }));
    expect(facts.byId["connection-disposition-closure"]!.actualCount).toBe(58);
    expect(facts.byId["connection-candidate-count"]!.actualCount).toBe(47);
  });

  it("fails book-relation-participation only on asymmetric isolation", () => {
    expect(computeQualityFacts(asymmetricQualityInputs()).byId["book-relation-participation"]!.passed).toBe(false);
    expect(computeQualityFacts(allZeroQualityInputs()).byId["book-relation-participation"]!.passed).toBe(true);
  });

  it("marks connection checks not_applicable for a single-book Collection", () => {
    const facts = computeQualityFacts(singleBookQualityInputs());
    expect(facts.byId["connection-candidate-count"]!.applicability).toBe("not_applicable");
    expect(facts.byId["connection-disposition-closure"]!.applicability).toBe("not_applicable");
    expect(facts.byId["connection-accepted-set"]!.applicability).toBe("not_applicable");
  });

  it("computes factsHash over byId and candidateHash, excluding itself", () => {
    const facts = computeQualityFacts(baseQualityInputs());
    expect(facts.factsHash).toBe(hashCanonical({ byId: facts.byId, candidateHash: facts.candidateHash }));
  });

  it("asserts the factsHash formula and applicable failures", () => {
    const facts = computeQualityFacts(baseQualityInputs());
    expect(() => assertQualityFactsPass(facts)).not.toThrow();

    const mismatchedHash = {
      ...facts,
      factsHash: SHA_B,
    };
    expect(() => assertQualityFactsPass(mismatchedHash)).toThrow(/hash_mismatch/);

    const failedFact: QualityFact = {
      ...facts.byId["duplicate-nodes"]!,
      actualCount: 1,
      passed: false,
      evidence: "bookMaps duplicateNodes=1",
    };
    const failedById = {
      ...facts.byId,
      "duplicate-nodes": failedFact,
    };
    const failed = {
      ...facts,
      byId: failedById,
      factsHash: hashCanonical({
        byId: failedById,
        candidateHash: facts.candidateHash,
      }),
    };
    expect(() => assertQualityFactsPass(failed)).toThrow(/duplicate-nodes/);
  });

  it("limits the legacy unsealed bridge to connection-family fact failures", () => {
    const connectionless = computeQualityFacts({
      ...baseQualityInputs(),
      connections: null,
      participation: null,
      processAudit: null,
    });
    expect(() => assertQualityFactsPass(connectionless)).toThrow(/connection-candidate-count/);
    expect(() => assertLegacyUnsealedCarriedQualityFactsPass(connectionless)).not.toThrow();

    const failedFact: QualityFact = {
      ...connectionless.byId["chapter-coverage"]!,
      actualCount: 8,
      passed: false,
      evidence: "chapters covered=8 parsed=9",
    };
    const failedById = {
      ...connectionless.byId,
      "chapter-coverage": failedFact,
    };
    const failed = {
      ...connectionless,
      byId: failedById,
      factsHash: hashCanonical({
        byId: failedById,
        candidateHash: connectionless.candidateHash,
      }),
    };
    expect(() => assertLegacyUnsealedCarriedQualityFactsPass(failed)).toThrow(/chapter-coverage/);
  });
});
