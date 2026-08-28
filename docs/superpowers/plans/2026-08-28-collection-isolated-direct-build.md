# Collection-Isolated Direct Build Plan Index

The original combined plan was split before implementation because it mixed a mechanical storage/workflow change with an LLM product-semantics change. Implement and accept the plans in this order:

1. [`2026-08-28-collection-isolated-direct-build-infrastructure.md`](./2026-08-28-collection-isolated-direct-build-infrastructure.md) — isolate mutable Collection state, retain existing curation semantics, remove the explicit publish step, and keep current Web/runtime contracts working.
2. [`2026-08-28-complete-book-knowledge-learning-synthesis.md`](./2026-08-28-complete-book-knowledge-learning-synthesis.md) — generate reusable complete book baselines, remove profiles, and synthesize learning-first Collections after isolation is available.

The ordering decision is recorded in [`ADR 0005`](../../adr/0005-isolation-before-synthesis.md). This index remains at the former plan path so ADR 0001–0003 references continue to resolve.

## What `build` means after both plans

One `build` operation performs the complete user-visible job:

1. Accept the Collection name and user-provided book files or existing library-book references.
2. Hash each complete source file. Reuse an exact package/baseline match; otherwise parse and regenerate the whole changed book unless the request explicitly says `keep_previous`.
3. Reuse or generate one complete book-local knowledge baseline for every selected book.
4. Ask AI to derive the Collection overview, themes, book roles, cross-book relationships, learning paths, guides, and Skill from all selected baselines.
5. Put any model-unplaced node into a deterministic book-specific area and list it in `review.json`.
6. Compile a complete isolated candidate containing authority, Web runtime data, local-source shards, and the Skill.
7. Validate schemas, evidence, reachability, runtime files, and Collection isolation.
8. Activate every normal successful `build` or `update` immediately. Only the one-time `rebuild-experiment` used to replace existing Collections during Plan B pauses for product review; that temporary gate is removed when the migration acceptance task ends.

There is no separate publish operation. Activation only changes this Collection's pointer and consumption mirrors; other Collections and prior retained builds remain untouched.
