# Complete Book Knowledge generation

Read the hash-bound request and only the referenced immutable Book Package. Write exactly one
candidate JSON file at `candidatePath`. Cover every listed chapter. Each node must be useful on its
own, use a stable semantic `itemKey`, and cite only anchor IDs present in that chapter's package.
Do not include Collection names, focus, runtime IDs, provider metadata, coverage counts, or hidden
reasoning. The Compiler owns provenance, coverage, validation, content IDs, and sealing.

The candidate is strict JSON with this shape:

```json
{
  "schemaVersion": 1,
  "chapterDigests": [{ "chapterKey": "chapter-key", "summary": "...", "itemKeys": ["stable-item-key"] }],
  "nodes": [{
    "itemKey": "stable-item-key",
    "type": "question|claim|principle|method|step|condition|case|limitation|objection|open_question",
    "title": "...",
    "titleSource": "source_heading|source_phrase|curated_label",
    "summary": "...",
    "chapterKey": "chapter-key",
    "evidenceRefs": [{ "chapterKey": "chapter-key", "anchorIds": ["pa_..."] }]
  }],
  "relations": [{
    "type": "common_question|shared_domain|convergent_conclusion|complementary_combination|knowledge_to_action|different_methods_same_goal|different_levels|multiple_perspectives|different_contexts|condition_limits|supports|diverges|contradicts|partial_overlap|followed_by|branches_to",
    "fromItemKey": "stable-item-key",
    "toItemKey": "another-item-key",
    "explanation": "..."
  }]
}
```

Use the node and relation vocabularies already declared by the request's repository schemas; never
invent a new enum value. Emit every listed chapter exactly once. Every node appears in exactly one
matching chapter digest, every evidence anchor belongs to that same chapter, and every relation
endpoint names a node in this candidate. A chapter may have no nodes, but it still needs a useful
digest and an empty `itemKeys` array. Sort chapter digests by `chapterKey`, nodes and every
`itemKeys` array by `itemKey`, evidence refs by `chapterKey`, anchor IDs lexicographically, and
relations by `fromItemKey`, then `toItemKey`, then `type`; all of these keys and arrays must be
duplicate-free. Write canonical JSON-compatible data only—no Markdown fence.
