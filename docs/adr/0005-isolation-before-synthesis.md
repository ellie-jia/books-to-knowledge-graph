# 0005. Deliver isolation before learning synthesis

- **Status**: Accepted
- **Date**: 2026-08-28
- **Deciders**: Project owner
- **Tags**: roadmap, migration, collection-builds

## Context

Collection isolation and direct activation are mechanical changes whose correctness can be checked against existing output. Complete book baselines and learning-first cross-book synthesis change LLM behavior and must be judged by reading generated results. Shipping both together would make failures hard to attribute and would attempt semantic migration before isolated builds exist to contain experiments.

## Decision

The project delivers two independent plans. Infrastructure isolation lands first while preserving current curation semantics and UI contracts. Complete baselines, profile removal, and learning synthesis land second as new Collection builds; they activate only after their generated learning output is accepted.

## Alternatives Considered

- **One combined migration** — rejected because mechanical and semantic regressions cannot be isolated.
- **Implement synthesis first** — rejected because failed experiments would still operate on shared mutable authority.
- **Preserve all old semantic output through a general migration framework** — rejected because the new product contract intentionally creates artifacts the old system never had.

## Consequences

### Positive

- Each plan produces usable software and has a clear acceptance oracle.
- Product-quality iteration occurs inside isolated, recoverable builds.
- Legacy import remains a small seed operation instead of a permanent migration subsystem.

### Negative

- Some workflow code remains temporarily compatible with existing curation semantics during Plan A.

### Neutral

- ADRs 0002 and 0003 remain accepted target behavior but are implemented only in Plan B.

## References

- [`2026-08-28-collection-isolated-direct-build-infrastructure.md`](../superpowers/plans/2026-08-28-collection-isolated-direct-build-infrastructure.md)
- [`2026-08-28-complete-book-knowledge-learning-synthesis.md`](../superpowers/plans/2026-08-28-complete-book-knowledge-learning-synthesis.md)
