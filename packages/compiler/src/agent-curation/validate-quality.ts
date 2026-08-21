import { qualityCheckIdSchema, qualityReviewSchema, type CurationProfile, type QualityFacts, type QualityReview } from "@bkg/schema";
import { assertQualityFactsPass } from "./quality-facts.js";

const PROCESS_AUDIT_CHECKS = ["promotion-assessments", "finalization-completeness", "eligibility-selection-convergence", "identity-transitions", "promotion-counts", "theme-summary-grounding"] as const;
const PRODUCT_CHECKS = ["chapter-coverage", "book-map-retrieval-quality", "duplicate-nodes", "unsupported-relations", "unresolved-refs", "connection-candidate-count", "connection-disposition-closure", "connection-accepted-set", "book-relation-participation", "profile-caps", "guide-completeness", "portable-quote-budget", "raw-text-leakage", "forbidden-paths", "prompt-injection-shapes", "domain-hardcoding-scan"] as const;
const FRESH_CHECKS = [...PRODUCT_CHECKS, ...PROCESS_AUDIT_CHECKS] as const;
const GUIDE_CHECKS = PRODUCT_CHECKS;

export function requiredQualityChecks(scope: "source_changes" | "view_guides" | "semantic_recuration", requiredStages: readonly string[]): readonly string[] {
  if (scope === "view_guides" && requiredStages.every((stage) => stage === "guides" || stage === "quality-review")) return GUIDE_CHECKS;
  return FRESH_CHECKS;
}

export function validateQualityReview(review: unknown, profile: CurationProfile, facts: QualityFacts): QualityReview {
  const parsed = qualityReviewSchema.parse(review);
  if (parsed.profile !== profile) throw new Error("quality review 未绑定当前 profile");
  if (parsed.factsHash !== facts.factsHash) throw new Error("quality review factsHash 与 Compiler 重算 facts 不一致");
  assertQualityFactsPass(facts);
  return parsed;
}

export { FRESH_CHECKS, GUIDE_CHECKS, qualityCheckIdSchema };
