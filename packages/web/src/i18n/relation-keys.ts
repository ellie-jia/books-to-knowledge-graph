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
