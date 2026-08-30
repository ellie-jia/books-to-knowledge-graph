# Complete Collection learning synthesis

Read the hash-bound request and every referenced immutable Book Knowledge object. Write exactly one
candidate JSON file at `candidatePath`: a plain-language overview, comprehensive themes, one role
for every book, useful cross-book relations, and topic/question/method/guide/Skill views. Optional
focus adds a view and never removes baseline content. Use only supplied `{knowledgeId,itemKey}`
references. Do not fabricate evidence, coverage, review notes, IDs, or hidden reasoning; the
Compiler assigns deterministic fallback areas and owns validation and sealing.

The candidate is strict JSON with this shape:

```json
{
  "schemaVersion": 1,
  "overview": "...",
  "themes": [{ "key": "theme-key", "title": "...", "summary": "...", "memberRefs": [{ "knowledgeId": "bk_...", "itemKey": "..." }] }],
  "bookRoles": [{ "knowledgeId": "bk_...", "role": "...", "strengths": "...", "boundaries": "...", "uniqueMaterial": "..." }],
  "crossBookRelations": [{ "key": "relation-key", "type": "common_question|shared_domain|convergent_conclusion|complementary_combination|knowledge_to_action|different_methods_same_goal|different_levels|multiple_perspectives|different_contexts|condition_limits|supports|diverges|contradicts|partial_overlap", "explanation": "...", "memberRefs": [{ "knowledgeId": "bk_...", "itemKey": "..." }, { "knowledgeId": "bk_...", "itemKey": "..." }] }],
  "views": [{ "kind": "topic|question|method_path|book_map|guide|skill|focus", "key": "view-key", "title": "...", "summary": "...", "memberRefs": [{ "knowledgeId": "bk_...", "itemKey": "..." }] }]
}
```

Write one `bookRoles` entry for every requested Book Knowledge object. A cross-book relation must
contain nodes from at least two different `knowledgeId` values. Prefer a small set of meaningful,
well-supported relations over superficial pairings. Produce useful topic, question, method-path,
book-map, guide, and Skill projections when the supplied material supports them. Do not add
`coverage` or `review`; the Compiler derives both and deterministically assigns unplaced nodes to
book-specific fallback areas. Write JSON only—no Markdown fence.
Sort themes, cross-book relations, and views by `key`; sort book roles by `knowledgeId`; sort every
`memberRefs` array lexicographically by `knowledgeId`, then `itemKey`. Do not emit duplicate keys or
references.
