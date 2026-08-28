import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  QUALITY_FACT_CHECK_IDS,
  countGraphemes,
  getCurationProfileContract,
  qualityFactsSchema,
  type BookMapRetrievalQualityFacts,
  type CurationProfile,
  type QualityFact as SchemaQualityFact,
  type QualityFactCheckId,
  type QualityFacts as SchemaQualityFacts,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import {
  LARGEST_THEME_NODE_RATIO_LIMIT,
  OVERBROAD_MIN_ITEM_COUNT,
} from "./book-map-retrieval-quality.js";
import type { BookParticipation } from "./book-participation.js";
import type {
  CandidateBookMapFacts,
  CandidateConnectionFacts,
} from "./candidate-validation.js";
import { computeBookMapRetrievalQuality } from "./book-map-retrieval-quality.js";
import { computeBookParticipation } from "./book-participation.js";
import type { LoadedCuration } from "../curation/load-curation.js";
import { computeCandidateBookMapFacts, validateLoadedViewsAndGuides } from "./candidate-validation.js";
import { collectPortableAuthorityDocuments } from "../publication/portable-authority-documents.js";
import { scanPortableAuthority } from "../publication/artifact-scan.js";

export type QualityCheckId = QualityFactCheckId;
export type QualityFact = SchemaQualityFact;
export type QualityFacts = SchemaQualityFacts;

export type CandidateViewFacts = {
  readonly unresolvedRefCount: number;
  readonly guideFieldCount: number;
  readonly guideFieldsWithoutSourceCount: number;
  readonly authoredCanvasCount: number;
  readonly methodChainCount: number;
};

export type QualityInputs = {
  readonly profile: CurationProfile;
  readonly collectionBookKeys: readonly string[];
  readonly bookMapFacts: readonly CandidateBookMapFacts[];
  readonly bookMapQuality: readonly BookMapRetrievalQualityFacts[];
  readonly connections: CandidateConnectionFacts | null;
  readonly participation: BookParticipation | null;
  readonly views: CandidateViewFacts;
  readonly chapterCoverage: readonly {
    readonly bookKey: string;
    readonly parsedChapterCount: number;
    readonly coveredChapterCount: number;
  }[];
  readonly scanHits: Readonly<Record<"raw_text" | "forbidden_path" | "prompt_injection" | "domain_hardcoding", number>>;
  readonly portableQuoteBooks: readonly {
    readonly bookKey: string;
    readonly quoteGraphemes: number;
    readonly maxPortableGraphemes: number;
  }[];
  readonly processAudit: ProcessAuditInputs | null;
  /** hashCanonical of canonical logical product paths→sha256, sorted; excludes proof/control files. */
  readonly candidateHash: string;
};

export type ProcessAuditInputs = {
  readonly promotionAssessmentCount: number;
  readonly expectedPromotionAssessmentCount: number;
  readonly promotionAssessmentBookKeys: readonly string[];
  readonly expectedPromotionAssessmentBookKeys: readonly string[];
  readonly finalizationReceiptBookKeys: readonly string[];
  readonly commitmentBookKeys: readonly string[];
  /** Books whose complete assessment/finalization closure this run must prove. */
  readonly expectedFinalizationBookKeys: readonly string[];
  /** Finalized books that remain members of the published Collection and need durable commitments. */
  readonly expectedCommitmentBookKeys: readonly string[];
  /** Subset whose durable Book Map bytes actually differ from authority. */
  readonly changedBookKeys: readonly string[];
  readonly danglingConvergenceRefCount: number;
  readonly invalidIdentityTransitionCount: number;
  readonly promotionCountsByBook: Readonly<Record<string, number>>;
  readonly themeSummaryAssessmentCount: number;
  readonly expectedThemeSummaryAssessmentCount: number;
};

function countGuideFields(loaded: LoadedCuration): { guideFieldCount: number; guideFieldsWithoutSourceCount: number } {
  let guideFieldCount = 0;
  let guideFieldsWithoutSourceCount = 0;
  const guides = [
    ...loaded.views.presets.map((preset) => preset.guide),
    ...loaded.views.methodChains.map((chain) => chain.guide),
  ].filter((guide): guide is NonNullable<typeof guide> => guide !== null);
  for (const guide of guides) {
    for (const step of guide.steps) {
      guideFieldCount += 1;
      if (step.sourceRefs.length === 0) guideFieldsWithoutSourceCount += 1;
    }
    for (const statement of [...guide.conditions, ...guide.limitations]) {
      guideFieldCount += 1;
      if (statement.sourceRefs.length === 0) guideFieldsWithoutSourceCount += 1;
    }
  }
  return { guideFieldCount, guideFieldsWithoutSourceCount };
}

/** Converts an already strongly-loaded product view into the shared quality fact inputs. */
export async function collectLoadedQualityInputs(input: {
  readonly loaded: LoadedCuration;
  readonly profile: CurationProfile;
  readonly connections: CandidateConnectionFacts | null;
  readonly processAudit?: ProcessAuditInputs | null;
  readonly candidateHash?: string;
  readonly normalizedBodyGraphemeCounts?: ReadonlyMap<string, number>;
}): Promise<QualityInputs> {
  const { loaded } = input;
  const candidateHash = input.candidateHash ?? hashCanonical({
    collection: loaded.collection,
    books: loaded.books.map((book) => ({
      bookKey: book.manifest.bookKey,
      bookMap: book.bookMap,
      chapterDigests: book.chapterDigests?.durable.digests ?? [],
    })),
    connections: loaded.connections,
    synthesis: loaded.synthesis,
    views: {
      presets: loaded.views.presets,
      methodChains: loaded.views.methodChains,
      overview: loaded.views.overview,
    },
  });
  const bookMapFacts: CandidateBookMapFacts[] = loaded.books.map(({ manifest, bookMap }) =>
    computeCandidateBookMapFacts(manifest.bookKey, bookMap, hashCanonical(bookMap)),
  );
  const participation = input.connections
    ? computeBookParticipation({
        collectionBookKeys: loaded.collection.bookKeys,
        acceptedConnections: loaded.connections.connections,
        candidateCountsByBook: input.connections.candidateCountsByBook,
      })
    : null;
  const guide = countGuideFields(loaded);
  const validatedViews = await validateLoadedViewsAndGuides(loaded);
  const scan = scanPortableAuthority(collectPortableAuthorityDocuments([loaded])
    .filter((document) => document.kind !== "chapter-digests-lock"));
  const scanHits = { raw_text: 0, forbidden_path: 0, prompt_injection: 0, domain_hardcoding: 0 };
  for (const finding of scan.findings.filter((entry) => entry.severity === "block")) {
    if (finding.ruleId.startsWith("path.")) scanHits.forbidden_path += 1;
    else if (finding.ruleId.startsWith("prompt.") || finding.ruleId.startsWith("tool.")) scanHits.prompt_injection += 1;
    else if (finding.ruleId.startsWith("domain.")) scanHits.domain_hardcoding += 1;
    else scanHits.raw_text += 1;
  }
  return {
    profile: input.profile,
    collectionBookKeys: loaded.collection.bookKeys,
    bookMapFacts,
    bookMapQuality: loaded.books.map(({ bookMap }) => computeBookMapRetrievalQuality(bookMap)),
    connections: input.connections,
    participation,
    views: {
      unresolvedRefCount: validatedViews.unresolvedGuideRefCount,
      guideFieldCount: guide.guideFieldCount,
      guideFieldsWithoutSourceCount: guide.guideFieldsWithoutSourceCount,
      authoredCanvasCount: loaded.views.presets.length,
      methodChainCount: loaded.views.methodChains.length,
    },
    chapterCoverage: loaded.books.map((book) => {
      const legacyZeroCoverageAuthority = book.chapterDigests?.durable.state !== "present"
        && loaded.collection.releasePolicy.minChapterDigestCoverageRatio === 0;
      return {
        bookKey: book.manifest.bookKey,
        parsedChapterCount: legacyZeroCoverageAuthority ? 0 : book.chapters.chapters.length,
        coveredChapterCount: book.chapterDigests?.report.analyzedChapterCount ?? 0,
      };
    }),
    scanHits,
    portableQuoteBooks: loaded.books.map((book) => {
      const bodyGraphemes = input.normalizedBodyGraphemeCounts?.get(book.manifest.bookKey)
        ?? countGraphemes(book.paragraphs.map((paragraph) => paragraph.text).join("\n\n"));
      return {
        bookKey: book.manifest.bookKey,
        quoteGraphemes: Object.values(book.bookMap.sources)
          .reduce((sum, source) => sum + countGraphemes(source.quoteHint), 0),
        maxPortableGraphemes: Math.min(
          Math.floor(bodyGraphemes * DEFAULT_PORTABLE_EXCERPT_POLICY.portableQuoteMaxRatioPerBook),
          DEFAULT_PORTABLE_EXCERPT_POLICY.portableQuoteMaxGraphemesPerBook,
        ),
      };
    }),
    processAudit: input.processAudit ?? null,
    candidateHash,
  };
}

export const PRODUCT_INVARIANT_IDS = [
  "chapter-coverage",
  "book-map-retrieval-quality",
  "duplicate-nodes",
  "unsupported-relations",
  "unresolved-refs",
  "connection-candidate-count",
  "connection-disposition-closure",
  "connection-accepted-set",
  "book-relation-participation",
  "profile-caps",
  "guide-completeness",
  "portable-quote-budget",
  "raw-text-leakage",
  "forbidden-paths",
  "prompt-injection-shapes",
  "domain-hardcoding-scan",
] as const satisfies readonly QualityCheckId[];

type ProcessAuditId = Extract<QualityCheckId,
  | "promotion-assessments"
  | "finalization-completeness"
  | "eligibility-selection-convergence"
  | "identity-transitions"
  | "promotion-counts"
  | "theme-summary-grounding"
>;

export const QUALITY_FACT_IDS = QUALITY_FACT_CHECK_IDS;

function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const sharedLength = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const leftPoint = leftPoints[index]!.codePointAt(0)!;
    const rightPoint = rightPoints[index]!.codePointAt(0)!;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
  }
  return leftPoints.length - rightPoints.length;
}

function sortedStrings(values: readonly string[]): string[] {
  return [...values].sort(compareCodePoints);
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const leftSorted = sortedStrings(left);
  const rightSorted = sortedStrings(right);
  return leftSorted.length === rightSorted.length && leftSorted.every((value, index) => value === rightSorted[index]);
}

function sum(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

function applicable(
  id: QualityCheckId,
  actualCount: number,
  passed: boolean,
  evidence: string,
): QualityFact {
  return {
    id,
    applicability: "applicable",
    actualCount,
    passed,
    evidence,
  };
}

function notApplicable(id: QualityCheckId, evidence: string): QualityFact {
  return {
    id,
    applicability: "not_applicable",
    actualCount: 0,
    passed: true,
    evidence,
  };
}

function chapterCoverageFact(inputs: QualityInputs): QualityFact {
  const expectedBookKeys = sortedStrings(inputs.collectionBookKeys);
  const actualBookKeys = sortedStrings(inputs.chapterCoverage.map((entry) => entry.bookKey));
  const hasExactBooks = sameStringSet(expectedBookKeys, actualBookKeys) && new Set(actualBookKeys).size === actualBookKeys.length;
  const coveredCount = sum(inputs.chapterCoverage.map((entry) => entry.coveredChapterCount));
  const parsedCount = sum(inputs.chapterCoverage.map((entry) => entry.parsedChapterCount));
  const countsPass = inputs.chapterCoverage.every((entry) => entry.coveredChapterCount === entry.parsedChapterCount);
  return applicable(
    "chapter-coverage",
    coveredCount,
    hasExactBooks && countsPass,
    `chapterCoverage covered=${coveredCount} parsed=${parsedCount} books=${inputs.chapterCoverage.length}`,
  );
}

function retrievalSignalCount(facts: BookMapRetrievalQualityFacts): number {
  return facts.flaggedThemeRefs.length +
    facts.flaggedItemRefs.length +
    facts.repeatedNodeClusters.length +
    facts.lowDistinctivenessSummaryItems.length;
}

function hardRiskTriggered(facts: BookMapRetrievalQualityFacts): boolean {
  const overbroad = facts.itemCount >= OVERBROAD_MIN_ITEM_COUNT &&
    facts.largestThemeNodeRatio > LARGEST_THEME_NODE_RATIO_LIMIT;
  const hasRepeatedNodeCluster = facts.repeatedNodeClusters.length > 0;
  const hasRepeatedBoilerplate = facts.lowDistinctivenessSummaryItems.some((item) =>
    item.signalCodes.includes("repeated_boilerplate"),
  );
  return overbroad && (hasRepeatedNodeCluster || hasRepeatedBoilerplate);
}

function bookMapRetrievalQualityFact(inputs: QualityInputs): QualityFact {
  const signalCount = sum(inputs.bookMapQuality.map(retrievalSignalCount));
  const hardRiskCount = inputs.bookMapQuality.filter(hardRiskTriggered).length;
  return applicable(
    "book-map-retrieval-quality",
    signalCount,
    hardRiskCount === 0,
    `bookMapQuality signals=${signalCount} hardRisk=${hardRiskCount} books=${inputs.bookMapQuality.length}`,
  );
}

function profileCapsFact(inputs: QualityInputs): QualityFact {
  const contract = getCurationProfileContract(inputs.profile);
  const violations: string[] = [];
  for (const facts of inputs.bookMapFacts) {
    if (facts.itemCount > contract.maxNodesPerBook) violations.push(`${facts.bookKey}.items`);
  }
  if (inputs.connections && inputs.connections.acceptedConnectionKeys.length > contract.maxCrossBookConnections) {
    violations.push("connections.accepted");
  }
  if (inputs.views.authoredCanvasCount > contract.maxAuthoredCanvasViews) violations.push("views.canvas");
  if (inputs.views.methodChainCount > contract.maxMethodChains) violations.push("views.methodChains");
  return applicable(
    "profile-caps",
    violations.length,
    violations.length === 0,
    `profileCaps profile=${inputs.profile} violations=${violations.join(",") || "none"}`,
  );
}

function connectionFacts(inputs: QualityInputs): Pick<
  Record<QualityCheckId, QualityFact>,
  "connection-candidate-count" | "connection-disposition-closure" | "connection-accepted-set"
> {
  if (inputs.collectionBookKeys.length <= 1) {
    return {
      "connection-candidate-count": notApplicable("connection-candidate-count", "single-book Collection has no cross-book connection candidates"),
      "connection-disposition-closure": notApplicable("connection-disposition-closure", "single-book Collection has no cross-book connection closure"),
      "connection-accepted-set": notApplicable("connection-accepted-set", "single-book Collection has no cross-book accepted connection set"),
    };
  }

  if (!inputs.connections) {
    return {
      "connection-candidate-count": applicable("connection-candidate-count", 0, false, "multi-book Collection is missing connection validation facts"),
      "connection-disposition-closure": applicable("connection-disposition-closure", 0, false, "multi-book Collection is missing connection closure validation facts"),
      "connection-accepted-set": applicable("connection-accepted-set", 0, false, "multi-book Collection is missing accepted connection validation facts"),
    };
  }

  const closureSubjectCount = inputs.connections.candidateCount + inputs.connections.priorCount;
  if (inputs.connections.closureLock === null) {
    return {
      "connection-candidate-count": applicable(
        "connection-candidate-count",
        inputs.connections.candidateCount,
        true,
        `connections candidates=${inputs.connections.candidateCount}`,
      ),
      "connection-disposition-closure": applicable(
        "connection-disposition-closure",
        closureSubjectCount,
        false,
        `connections closure lock unavailable for proof=${inputs.connections.proofKind}`,
      ),
      "connection-accepted-set": applicable(
        "connection-accepted-set",
        inputs.connections.acceptedConnectionKeys.length,
        false,
        `connections accepted=${inputs.connections.acceptedConnectionKeys.length} closure lock unavailable`,
      ),
    };
  }

  const closurePassed =
    inputs.connections.dispositionSubjectCount === closureSubjectCount &&
    inputs.connections.closureLock.candidateCount === inputs.connections.candidateCount &&
    inputs.connections.closureLock.priorConnections.length === inputs.connections.priorCount &&
    inputs.connections.closureLock.dispositions.length === closureSubjectCount;
  const lockAcceptedKeys = inputs.connections.closureLock.acceptedConnections.map((connection) => connection.key);
  const exposedAcceptedKeys = inputs.connections.acceptedConnectionKeys;
  const acceptedSetPassed =
    sameStringSet(lockAcceptedKeys, exposedAcceptedKeys) &&
    new Set(lockAcceptedKeys).size === lockAcceptedKeys.length &&
    new Set(exposedAcceptedKeys).size === exposedAcceptedKeys.length;

  return {
    "connection-candidate-count": applicable(
      "connection-candidate-count",
      inputs.connections.candidateCount,
      true,
      `connections candidates=${inputs.connections.candidateCount}`,
    ),
    "connection-disposition-closure": applicable(
      "connection-disposition-closure",
      closureSubjectCount,
      closurePassed,
      `connections subjects=${closureSubjectCount} candidates=${inputs.connections.candidateCount} priors=${inputs.connections.priorCount}`,
    ),
    "connection-accepted-set": applicable(
      "connection-accepted-set",
      exposedAcceptedKeys.length,
      acceptedSetPassed,
      `connections accepted=${exposedAcceptedKeys.length} lockAccepted=${lockAcceptedKeys.length}`,
    ),
  };
}

function participationFact(inputs: QualityInputs): QualityFact {
  if (inputs.collectionBookKeys.length <= 1) {
    return notApplicable("book-relation-participation", "single-book Collection has no cross-book participation surface");
  }
  if (!inputs.participation) {
    return applicable("book-relation-participation", 0, false, "multi-book Collection is missing participation facts");
  }
  return applicable(
    "book-relation-participation",
    inputs.participation.isolatedBookKeys.length,
    !inputs.participation.asymmetric,
    `participation isolated=${inputs.participation.isolatedBookKeys.join(",") || "none"} asymmetric=${inputs.participation.asymmetric}`,
  );
}

function processAuditFacts(inputs: QualityInputs): Record<ProcessAuditId, QualityFact> {
  const audit = inputs.processAudit;
  if (!audit) {
    return {
      "promotion-assessments": notApplicable("promotion-assessments", "run-private process audit artifacts are not available"),
      "finalization-completeness": notApplicable("finalization-completeness", "run-private process audit artifacts are not available"),
      "eligibility-selection-convergence": notApplicable("eligibility-selection-convergence", "run-private process audit artifacts are not available"),
      "identity-transitions": notApplicable("identity-transitions", "run-private process audit artifacts are not available"),
      "promotion-counts": notApplicable("promotion-counts", "run-private process audit artifacts are not available"),
      "theme-summary-grounding": notApplicable("theme-summary-grounding", "run-private process audit artifacts are not available"),
    };
  }

  const contract = getCurationProfileContract(inputs.profile);
  const promotionTotal = sum(inputs.collectionBookKeys.map((bookKey) => audit.promotionCountsByBook[bookKey] ?? 0));
  const promotionCountsWithinProfile = inputs.collectionBookKeys.every((bookKey) => {
    const count = audit.promotionCountsByBook[bookKey];
    return count !== undefined && count <= contract.maxNodesPerBook;
  });

  return {
    "promotion-assessments": applicable(
      "promotion-assessments",
      audit.promotionAssessmentCount,
      audit.promotionAssessmentCount === audit.expectedPromotionAssessmentCount &&
        sameStringSet(audit.promotionAssessmentBookKeys, audit.expectedPromotionAssessmentBookKeys),
      `promotionAssessments actual=${audit.promotionAssessmentCount} expected=${audit.expectedPromotionAssessmentCount} books=${sortedStrings(audit.promotionAssessmentBookKeys).join(",")} expectedBooks=${sortedStrings(audit.expectedPromotionAssessmentBookKeys).join(",")}`,
    ),
    "finalization-completeness": applicable(
      "finalization-completeness",
      audit.finalizationReceiptBookKeys.length,
      sameStringSet(audit.finalizationReceiptBookKeys, audit.expectedFinalizationBookKeys) &&
        sameStringSet(audit.commitmentBookKeys, audit.expectedCommitmentBookKeys),
      `finalization receipts=${audit.finalizationReceiptBookKeys.length} commitments=${audit.commitmentBookKeys.length} expected=${audit.expectedFinalizationBookKeys.length} expectedCommitments=${audit.expectedCommitmentBookKeys.length} changed=${audit.changedBookKeys.length}`,
    ),
    "eligibility-selection-convergence": applicable(
      "eligibility-selection-convergence",
      audit.danglingConvergenceRefCount,
      audit.danglingConvergenceRefCount === 0,
      `convergence danglingRefs=${audit.danglingConvergenceRefCount}`,
    ),
    "identity-transitions": applicable(
      "identity-transitions",
      audit.invalidIdentityTransitionCount,
      audit.invalidIdentityTransitionCount === 0,
      `identityTransitions invalid=${audit.invalidIdentityTransitionCount}`,
    ),
    "promotion-counts": applicable(
      "promotion-counts",
      promotionTotal,
      promotionCountsWithinProfile,
      `promotionCounts total=${promotionTotal} profile=${inputs.profile}`,
    ),
    "theme-summary-grounding": applicable(
      "theme-summary-grounding",
      audit.themeSummaryAssessmentCount,
      audit.themeSummaryAssessmentCount === audit.expectedThemeSummaryAssessmentCount,
      `themeSummaryAssessments actual=${audit.themeSummaryAssessmentCount} expected=${audit.expectedThemeSummaryAssessmentCount}`,
    ),
  };
}

export function computeQualityFacts(inputs: QualityInputs): QualityFacts {
  const connection = connectionFacts(inputs);
  const participation = participationFact(inputs);
  const process = processAuditFacts(inputs);
  const duplicateNodeCount = sum(inputs.bookMapFacts.map((facts) => facts.duplicateNodeCount));
  const unsupportedRelationCount = sum(inputs.bookMapFacts.map((facts) => facts.unsupportedRelationCount));
  const unresolvedRefCount = sum(inputs.bookMapFacts.map((facts) => facts.unresolvedRefCount)) +
    inputs.views.unresolvedRefCount;
  const portableQuoteGraphemes = sum(inputs.portableQuoteBooks.map((book) => book.quoteGraphemes));
  const portableBudget = sum(inputs.portableQuoteBooks.map((book) => book.maxPortableGraphemes));
  const portableOverruns = inputs.portableQuoteBooks.filter(
    (book) => book.quoteGraphemes > book.maxPortableGraphemes,
  );

  const byId: Record<QualityCheckId, QualityFact> = {
    "chapter-coverage": chapterCoverageFact(inputs),
    "promotion-assessments": process["promotion-assessments"],
    "finalization-completeness": process["finalization-completeness"],
    "eligibility-selection-convergence": process["eligibility-selection-convergence"],
    "identity-transitions": process["identity-transitions"],
    "promotion-counts": process["promotion-counts"],
    "unresolved-refs": applicable(
      "unresolved-refs",
      unresolvedRefCount,
      unresolvedRefCount === 0,
      `refs unresolved=${unresolvedRefCount} bookMaps=${inputs.bookMapFacts.length} views=${inputs.views.unresolvedRefCount}`,
    ),
    "duplicate-nodes": applicable(
      "duplicate-nodes",
      duplicateNodeCount,
      duplicateNodeCount === 0,
      `bookMaps duplicateNodes=${duplicateNodeCount}`,
    ),
    "unsupported-relations": applicable(
      "unsupported-relations",
      unsupportedRelationCount,
      unsupportedRelationCount === 0,
      `bookMaps unsupportedRelations=${unsupportedRelationCount}`,
    ),
    "connection-disposition-closure": connection["connection-disposition-closure"],
    "profile-caps": profileCapsFact(inputs),
    "guide-completeness": applicable(
      "guide-completeness",
      inputs.views.guideFieldCount,
      inputs.views.guideFieldsWithoutSourceCount === 0,
      `guides fields=${inputs.views.guideFieldCount} withoutSource=${inputs.views.guideFieldsWithoutSourceCount}`,
    ),
    "portable-quote-budget": applicable(
      "portable-quote-budget",
      portableQuoteGraphemes,
      portableOverruns.length === 0,
      `portableQuotes graphemes=${portableQuoteGraphemes} budget=${portableBudget} overruns=${portableOverruns.map((book) => `${book.bookKey}:${book.quoteGraphemes}/${book.maxPortableGraphemes}`).join(",") || "none"}`,
    ),
    "raw-text-leakage": applicable(
      "raw-text-leakage",
      inputs.scanHits.raw_text,
      inputs.scanHits.raw_text === 0,
      `scan raw_text=${inputs.scanHits.raw_text}`,
    ),
    "forbidden-paths": applicable(
      "forbidden-paths",
      inputs.scanHits.forbidden_path,
      inputs.scanHits.forbidden_path === 0,
      `scan forbidden_path=${inputs.scanHits.forbidden_path}`,
    ),
    "prompt-injection-shapes": applicable(
      "prompt-injection-shapes",
      inputs.scanHits.prompt_injection,
      inputs.scanHits.prompt_injection === 0,
      `scan prompt_injection=${inputs.scanHits.prompt_injection}`,
    ),
    "domain-hardcoding-scan": applicable(
      "domain-hardcoding-scan",
      inputs.scanHits.domain_hardcoding,
      inputs.scanHits.domain_hardcoding === 0,
      `scan domain_hardcoding=${inputs.scanHits.domain_hardcoding}`,
    ),
    "theme-summary-grounding": process["theme-summary-grounding"],
    "book-map-retrieval-quality": bookMapRetrievalQualityFact(inputs),
    "connection-candidate-count": connection["connection-candidate-count"],
    "connection-accepted-set": connection["connection-accepted-set"],
    "book-relation-participation": participation,
  };

  const candidateHash = inputs.candidateHash;
  const factsHash = hashCanonical({ byId, candidateHash });
  return qualityFactsSchema.parse({
    schemaVersion: 1,
    byId,
    candidateHash,
    factsHash,
  });
}

/** Every applicable fact must pass. Raised uniformly by both the stage gate and final gate. */
export function assertQualityFactsPass(facts: QualityFacts): void {
  assertQualityFactsPassWithAllowedFailures(facts, new Set());
}

const LEGACY_UNSEALED_CONNECTION_FACT_IDS = new Set<QualityCheckId>([
  "connection-candidate-count",
  "connection-disposition-closure",
  "connection-accepted-set",
  "book-relation-participation",
]);

/**
 * One-way rollout bridge for an unchanged, carried v3 multi-book Collection whose authority
 * predates connection-closure.lock.json. The missing lock makes only the connection-family facts
 * unprovable; every other quality fact remains mandatory and is checked normally.
 */
export function assertLegacyUnsealedCarriedQualityFactsPass(facts: QualityFacts): void {
  assertQualityFactsPassWithAllowedFailures(facts, LEGACY_UNSEALED_CONNECTION_FACT_IDS);
}

function assertQualityFactsPassWithAllowedFailures(
  facts: QualityFacts,
  allowedFailureIds: ReadonlySet<QualityCheckId>,
): void {
  const parsed = qualityFactsSchema.parse(facts);
  const expectedFactsHash = hashCanonical({
    byId: parsed.byId,
    candidateHash: parsed.candidateHash,
  });
  if (parsed.factsHash !== expectedFactsHash) {
    throw new Error("quality_facts_hash_mismatch：factsHash 必须等于 hashCanonical({ byId, candidateHash })");
  }
  const failed = Object.values(parsed.byId).filter(
    (fact) => fact.applicability === "applicable" && !fact.passed && !allowedFailureIds.has(fact.id),
  );
  if (failed.length > 0) {
    throw new Error(
      `quality_facts_failed：${failed.map((fact) => `${fact.id}(${fact.evidence})`).join("；")}`,
    );
  }
}
