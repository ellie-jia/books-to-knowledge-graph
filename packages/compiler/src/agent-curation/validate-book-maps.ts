import {
  getCurationProfileContract,
  promotionAssessmentFileSchema,
  type BookMap,
  type CurationProfile,
  type PromotionAssessment,
} from "@bkg/schema";
import {
  computeBookMapRetrievalQuality,
  LARGEST_THEME_NODE_RATIO_LIMIT,
  OVERBROAD_MIN_ITEM_COUNT,
} from "./book-map-retrieval-quality.js";
import { orderPromotionAssessments } from "./promotion-order.js";

export type BookMapValidationInput = {
  readonly profile: CurationProfile;
  readonly bookKeys: readonly string[];
  readonly digestCandidateRefs: readonly string[];
  /** Top-level concepts, methods, and mechanisms that must remain visible through the Book Map. */
  readonly coreCandidateRefs: readonly string[];
  readonly assessments: readonly PromotionAssessment[];
};

export type BookMapValidationResult = {
  readonly selected: readonly PromotionAssessment[];
  readonly deferred: readonly PromotionAssessment[];
  readonly kept: readonly PromotionAssessment[];
  /** Kept candidate ref -> selected assessment ref that semantically covers it. */
  readonly coveredBySelectedNode: ReadonlyMap<string, string>;
};

export const HARD_RISK_RULE = "overbroad_theme AND (repeated_node_cluster OR repeated_boilerplate)";

export type BookMapRetrievalValidationInput =
  | ReadonlyMap<string, BookMap>
  | Readonly<Record<string, BookMap>>;

function bookMapEntries(maps: BookMapRetrievalValidationInput): Array<[string, BookMap]> {
  if (maps instanceof Map) return [...maps.entries()];
  return Object.entries(maps);
}

export function assertBookMapRetrievalQuality(maps: BookMapRetrievalValidationInput): void {
  for (const [, bookMap] of bookMapEntries(maps)) {
    const facts = computeBookMapRetrievalQuality(bookMap);
    const overbroad = facts.itemCount >= OVERBROAD_MIN_ITEM_COUNT
      && facts.largestThemeNodeRatio > LARGEST_THEME_NODE_RATIO_LIMIT;
    const hasRepeatedNodeCluster = facts.repeatedNodeClusters.length > 0;
    const repeatedBoilerplateItems = facts.lowDistinctivenessSummaryItems
      .filter((item) => item.signalCodes.includes("repeated_boilerplate"))
      .map((item) => item.itemRef);
    if (!overbroad || (!hasRepeatedNodeCluster && repeatedBoilerplateItems.length === 0)) continue;
    const matchedSignals = [
      hasRepeatedNodeCluster ? `repeated_node_cluster(${facts.repeatedNodeClusters.length})` : null,
      repeatedBoilerplateItems.length > 0 ? `repeated_boilerplate(${repeatedBoilerplateItems.length})` : null,
    ].filter((signal): signal is string => signal !== null);
    throw new Error(
      `Book Map retrieval quality hard gate failed for ${bookMap.book}: ${HARD_RISK_RULE}; `
      + `matched overbroad_theme(itemCount=${facts.itemCount}, largestThemeNodeRatio=${facts.largestThemeNodeRatio}) `
      + `and ${matchedSignals.join(" + ")}`,
    );
  }
}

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
  const activeSelectedRefs = new Set(selected.map((assessment) => assessment.candidateRef));
  const coveredBySelectedNode = new Map<string, string>();
  for (const owner of selected) {
    for (const supportedRef of owner.supportingCandidateRefs) {
      const supported = byCandidateRef.get(supportedRef);
      if (!supported) throw new Error(`supportingCandidateRefs 引用了未评估的 candidate：${supportedRef}`);
      if (supported.decision !== "keep_in_digest") throw new Error(`supportingCandidateRefs 不得吸收已选 candidate：${supportedRef}`);
      const previousOwner = coveredBySelectedNode.get(supportedRef);
      if (previousOwner && previousOwner !== owner.candidateRef) throw new Error(`${supportedRef} 被多个节点声明为 supporting candidate`);
      coveredBySelectedNode.set(supportedRef, owner.candidateRef);
    }
  }
  for (const coreRef of input.coreCandidateRefs) {
    if (!byCandidateRef.has(coreRef)) throw new Error(`核心语义单元未进入 assessment inventory：${coreRef}`);
    if (!activeSelectedRefs.has(coreRef) && !coveredBySelectedNode.has(coreRef)) {
      throw new Error(`核心语义单元必须被选为节点或由一个已选节点明确覆盖：${coreRef}`);
    }
  }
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
  return { selected, deferred, kept, coveredBySelectedNode };
}
