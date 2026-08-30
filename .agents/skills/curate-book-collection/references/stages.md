# Legacy stage contract

This table is used only by runs whose structured state is `awaiting_curation`. Plan B runs use the
Book Knowledge and Collection Synthesis contracts in `book-knowledge.md` and
`learning-synthesis.md`; do not translate those runs into these stages.

Each stage is prepared and validated through the internal `agent-curation` action runner. Requests
are hash-bound, resumable, and limited to the declared candidate roots.

| stage | inputs | Agent outputs |
|---|---|---|
| chapter-digests | bounded chapter requests and private anchor inventories | chapter-source registries, Digest YAML, provisional receipts |
| book-maps | provisional/authority Digests and source registries | private promotion assessments and Book Map YAML |
| connections | final maps, bounded source evidence, and Compiler candidate artifacts | connections YAML and connection disposition receipt |
| presentations | graph | Canvas/MethodChain YAML |
| guides | authored views, graph, and sources | evidence-backed guide fields |
| quality-review | complete candidate, Compiler-owned `quality-facts.json`, and run-bound semantic assessments | quality-review JSON containing only `schemaVersion`, `factsHash`, and optional sorted notes |

The `book-maps` stage must write the private
`.work/collections/<runId>/agent-curation/candidates/theme-summary-assessments.json`
artifact. It is consumed by `quality-review` in the same run and is never copied into
curation authority, runtime JSON, or a Collection Skill.

Compiler owns anchor locks, Digest projections, finalization receipts, curation locks, identity
transitions, `connection-closure.lock.json`, quality facts, structural validation, artifact scanning, and publication. The Agent never writes
those durable or publication-owned files.
