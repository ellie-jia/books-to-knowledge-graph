/** SemanticRelationType → translation key。CollectionConnectionState 刻意不在此表。见规格 §5.4。 */
export const RELATION_TYPE_KEYS = {
  common_question: "relations.commonQuestion",
  shared_domain: "relations.sharedDomain",
  convergent_conclusion: "relations.convergentConclusion",
  complementary_combination: "relations.complementaryCombination",
  knowledge_to_action: "relations.knowledgeToAction",
  different_methods_same_goal: "relations.differentMethodsSameGoal",
  different_levels: "relations.differentLevels",
  multiple_perspectives: "relations.multiplePerspectives",
  different_contexts: "relations.differentContexts",
  condition_limits: "relations.conditionLimits",
  supports: "relations.supports",
  diverges: "relations.diverges",
  contradicts: "relations.contradicts",
  partial_overlap: "relations.partialOverlap",
} as const;

/**
 * StructuralRelationType → translation key（规格 §6.10 行 662-667）。结构关系不进入语义关系
 * 筛选或 badge，不复用 RELATION_TYPE_KEYS 的"互补搭配"一类文案，只用于无障碍说明。
 */
export const STRUCTURAL_RELATION_KEYS = {
  followed_by: "relations.structure.followedBy",
  branches_to: "relations.structure.branchesTo",
} as const;
