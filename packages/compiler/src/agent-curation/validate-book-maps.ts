import { getCurationProfileContract, promotionAssessmentFileSchema, type CurationProfile, type PromotionAssessment } from "@bkg/schema";
import { orderPromotionAssessments } from "./promotion-order.js";

export type BookMapValidationInput = {
  readonly profile: CurationProfile;
  readonly bookKeys: readonly string[];
  readonly digestCandidateRefs: readonly string[];
  readonly assessments: readonly PromotionAssessment[];
};

export type BookMapValidationResult = {
  readonly selected: readonly PromotionAssessment[];
  readonly deferred: readonly PromotionAssessment[];
  readonly kept: readonly PromotionAssessment[];
};

export function validateBookMapAssessments(input: BookMapValidationInput): BookMapValidationResult {
  const parsed = input.assessments.map((assessment) => promotionAssessmentFileSchema.shape.assessments.element.parse(assessment));
  const expected = [...input.digestCandidateRefs].sort();
  const actual = parsed.map((assessment) => assessment.candidateRef).sort();
  if (actual.length !== expected.length || actual.some((ref, index) => ref !== expected[index])) {
    throw new Error("每个 Digest semantic unit 必须恰好有一个 PromotionAssessment");
  }
  const byCandidateRef = new Map(parsed.map((assessment) => [assessment.candidateRef, assessment]));
  for (const assessment of parsed) {
    if (assessment.convergenceCandidateRefs.length === 0) continue;
    const group = [...assessment.convergenceCandidateRefs].sort();
    if (!group.includes(assessment.candidateRef)) throw new Error("convergence group 必须包含自身 candidateRef");
    for (const candidateRef of group) {
      const member = byCandidateRef.get(candidateRef);
      if (!member) throw new Error(`convergence group 引用了未评估的 candidate：${candidateRef}`);
      const memberGroup = [...member.convergenceCandidateRefs].sort();
      if (JSON.stringify(memberGroup) !== JSON.stringify(group)) throw new Error("convergence group 必须对称且使用同一组 candidateRef");
    }
  }
  for (const assessment of parsed) {
    if (!input.bookKeys.includes(assessment.candidateRef.split("/", 1)[0]!)) throw new Error(`assessment 引用了未包含的书：${assessment.candidateRef}`);
    if (assessment.decision === "reuse_node" && assessment.targetNodeRef === null) throw new Error("reuse assessment 缺少 targetNodeRef");
  }
  const selected = orderPromotionAssessments(parsed.filter((assessment) => assessment.decision !== "keep_in_digest" && assessment.reasonCode !== "profile_cap_deferred"), input.profile);
  const selectedRefs = new Set(selected.map((assessment) => assessment.proposedNodeRef ?? assessment.targetNodeRef));
  const deferred = parsed.filter((assessment) => assessment.reasonCode === "profile_cap_deferred" || (assessment.decision !== "keep_in_digest" && !selectedRefs.has(assessment.proposedNodeRef ?? assessment.targetNodeRef)));
  const kept = parsed.filter((assessment) => assessment.decision === "keep_in_digest");
  const perBook = new Map<string, number>();
  for (const ref of selectedRefs) {
    if (!ref) continue;
    const book = ref.split("/", 1)[0]!;
    perBook.set(book, (perBook.get(book) ?? 0) + 1);
  }
  const contract = getCurationProfileContract(input.profile);
  for (const [book, count] of perBook) if (count > contract.maxNodesPerBook) throw new Error(`${book} 超出 ${input.profile} profile 节点上限`);
  for (const bookKey of input.bookKeys) {
    if ((perBook.get(bookKey) ?? 0) === 0) throw new Error(`${bookKey} 至少需要一个通过证据门槛的精选节点`);
  }
  return { selected, deferred, kept };
}
