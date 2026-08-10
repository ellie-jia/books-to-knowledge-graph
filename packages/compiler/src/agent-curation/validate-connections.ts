import { pairAssessmentsSchema, type PairAssessment } from "@bkg/schema";

export function validatePairAssessments(bookKeys: readonly string[], assessments: readonly PairAssessment[], connectionKeys: readonly string[]): void {
  const expectedPairs = bookKeys.length * (bookKeys.length - 1) / 2;
  const expectedPairKeys = new Set<string>();
  for (let left = 0; left < bookKeys.length; left += 1) {
    for (let right = left + 1; right < bookKeys.length; right += 1) expectedPairKeys.add(`${bookKeys[left]}|${bookKeys[right]}`);
  }
  if (assessments.length !== expectedPairs) throw new Error(`pair assessment 数量必须是 ${expectedPairs}`);
  const seen = new Set<string>();
  const keys = new Set(connectionKeys);
  for (const assessment of assessments) {
    pairAssessmentsSchema.shape.assessments.element.parse(assessment);
    const pair = assessment.bookKeys.join("|");
    if (!bookKeys.includes(assessment.bookKeys[0]) || !bookKeys.includes(assessment.bookKeys[1])) throw new Error(`pair assessment 引用了未包含的书：${pair}`);
    if (!expectedPairKeys.has(pair)) throw new Error(`pair assessment 不是当前 Collection 的无序书对：${pair}`);
    if (seen.has(pair)) throw new Error(`pair assessment 重复：${pair}`);
    seen.add(pair);
    for (const key of assessment.acceptedConnectionKeys) if (!keys.has(key)) throw new Error(`pair 引用了不存在的 connection：${key}`);
    if (assessment.acceptedConnectionKeys.length > 0) {
      for (const bookKey of assessment.bookKeys) {
        if (!assessment.evaluatedNodeRefs.some((ref) => ref.startsWith(`${bookKey}/`))) throw new Error(`accepted relation 缺少 ${bookKey} 的 node evidence：${pair}`);
        if (!assessment.evaluatedSourceRefs.some((ref) => ref.startsWith(`${bookKey}/`))) throw new Error(`accepted relation 缺少 ${bookKey} 的 source evidence：${pair}`);
      }
    }
  }
  for (const expected of expectedPairKeys) if (!seen.has(expected)) throw new Error(`缺少 pair assessment：${expected}`);
  if (bookKeys.length === 1 && (assessments.length !== 0 || connectionKeys.length !== 0)) throw new Error("单书 Collection 不得有跨书关系");
}
