# Stage contract

Each stage is prepared and validated through the internal `agent-curation` action runner. Requests
are hash-bound, resumable, and limited to the declared candidate roots.

| stage | inputs | Agent outputs |
|---|---|---|
| chapter-digests | bounded chapter requests and private anchor inventories | chapter-source registries, Digest YAML, provisional receipts |
| book-maps | provisional/authority Digests and source registries | private promotion assessments and Book Map YAML |
| connections | final maps and bounded source evidence | connections YAML and pair assessments |
| presentations | graph and profile | Canvas/MethodChain YAML |
| guides | authored views, graph, and sources | evidence-backed guide fields |
| quality-review | complete candidate and reports | quality-review JSON |

Compiler owns anchor locks, Digest projections, finalization receipts, curation locks, identity
transitions, structural validation, artifact scanning, and publication. The Agent never writes
those durable or publication-owned files.

