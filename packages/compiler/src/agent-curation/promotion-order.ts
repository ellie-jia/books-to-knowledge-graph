import { getCurationProfileContract, type CurationProfile, type PromotionAssessment } from "@bkg/schema";

function bookKey(candidateRef: string): string { return candidateRef.split("/", 1)[0]!; }
function rank(assessment: PromotionAssessment): readonly number[] {
  const v = assessment.valueSignals;
  return [
    assessment.convergenceCandidateRefs.length > 1 ? 1 : 0,
    v.supportedAcrossBooks ? 1 : 0,
    v.supportedAcrossChapters ? 1 : 0,
    v.actionableOrExplanatory ? 1 : 0,
    v.reusableAcrossContexts ? 1 : 0,
    v.standalone ? 1 : 0,
  ];
}

export function orderPromotionAssessments(assessments: readonly PromotionAssessment[], profile: CurationProfile): readonly PromotionAssessment[] {
  const cap = getCurationProfileContract(profile).maxNodesPerBook;
  const grouped = new Map<string, PromotionAssessment>();
  for (const assessment of assessments) {
    if (assessment.decision === "keep_in_digest") continue;
    const group = assessment.convergenceCandidateRefs.length > 0 ? assessment.convergenceCandidateRefs.join("|") : assessment.candidateRef;
    const current = grouped.get(group);
    if (!current || compareRank(assessment, current) < 0) grouped.set(group, assessment);
  }
  const ordered = [...grouped.values()].sort((left, right) => compareRank(left, right) || left.candidateRef.localeCompare(right.candidateRef));
  const counts = new Map<string, number>();
  return ordered.filter((assessment) => {
    const book = bookKey(assessment.candidateRef);
    const count = counts.get(book) ?? 0;
    if (count >= cap) return false;
    counts.set(book, count + 1);
    return true;
  });
}

function compareRank(left: PromotionAssessment, right: PromotionAssessment): number {
  const a = rank(left); const b = rank(right);
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return b[index]! - a[index]!;
  return left.candidateRef < right.candidateRef ? -1 : left.candidateRef > right.candidateRef ? 1 : 0;
}

