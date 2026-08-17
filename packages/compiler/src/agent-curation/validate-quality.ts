import { qualityCheckIdSchema, qualityReviewSchema, type CurationProfile, type QualityReview } from "@bkg/schema";

const FRESH_CHECKS = ["chapter-coverage", "promotion-assessments", "finalization-completeness", "eligibility-selection-convergence", "identity-transitions", "promotion-counts", "unresolved-refs", "duplicate-nodes", "unsupported-relations", "connection-disposition-closure", "profile-caps", "guide-completeness", "portable-quote-budget", "raw-text-leakage", "forbidden-paths", "prompt-injection-shapes", "domain-hardcoding-scan", "theme-summary-grounding"] as const;
const GUIDE_CHECKS = ["guide-completeness", "portable-quote-budget", "raw-text-leakage", "forbidden-paths", "prompt-injection-shapes"] as const;

export function requiredQualityChecks(scope: "source_changes" | "view_guides" | "semantic_recuration", requiredStages: readonly string[]): readonly string[] {
  if (scope === "view_guides" && requiredStages.every((stage) => stage === "guides" || stage === "quality-review")) return GUIDE_CHECKS;
  return FRESH_CHECKS;
}

export function validateQualityReview(review: unknown, profile: CurationProfile, scope: "source_changes" | "view_guides" | "semantic_recuration", requiredStages: readonly string[]): QualityReview {
  const parsed = qualityReviewSchema.parse(review);
  if (parsed.profile !== profile || parsed.curationScope !== scope) throw new Error("quality review 未绑定当前 profile/scope");
  const expected = requiredQualityChecks(scope, requiredStages);
  if (JSON.stringify(parsed.requiredQualityChecks) !== JSON.stringify(expected)) throw new Error("requiredQualityChecks 与 request-bound registry 不一致");
  const failed = parsed.checks.filter((result) => !result.passed).map((result) => result.id);
  if (failed.length > 0) throw new Error(`quality review 存在未通过检查：${failed.join(", ")}`);
  if (!parsed.passed) throw new Error("quality review 的总结果必须为 passed=true");
  return parsed;
}

export { FRESH_CHECKS, GUIDE_CHECKS, qualityCheckIdSchema };
