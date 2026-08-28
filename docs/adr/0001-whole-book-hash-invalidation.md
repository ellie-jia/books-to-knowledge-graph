# 0001. Treat any source hash change as a whole-book change

- **Status**: Accepted
- **Date**: 2026-08-28
- **Deciders**: Project owner
- **Tags**: parsing, invalidation, collection-builds

## Context

A revised source could be compared chapter by chapter or paragraph by paragraph to reuse selected semantic output. That requires structural alignment, confidence thresholds, moved-text handling, dependency tracking, and fallback rules for editions with reorganized chapters. The additional machinery makes Collection updates harder to explain and creates another source of incorrect reuse. The project favors a simple, conservative rule whose behavior is obvious to the user.

## Decision

The source file SHA-256 is the entire invalidation boundary. If the hash changes, the system treats the whole book as changed, presents that it will parse the new file and regenerate all semantic nodes for that Collection book, and does so by default. It reuses the previous immutable Book Package and semantic artifacts only when the user explicitly instructs the update to keep the old book instead of accepting the changed file.

## Alternatives Considered

- **Chapter- and paragraph-level diffing** — rejected because alignment and dependency tracking add substantial complexity and can incorrectly preserve stale semantic output.
- **Let an LLM decide the changed scope** — rejected because semantic confidence is not a reliable content-change detector and the behavior would be difficult to reproduce.
- **Always require a separate confirmation** — rejected because the default is deterministic; the generation presentation can disclose full regeneration while an explicit keep-old instruction remains available.

## Consequences

### Positive

- Change detection is deterministic, easy to test, and easy to explain.
- No stale node can survive merely because a structural diff matched the wrong text.
- The implementation needs no chapter alignment or semantic dependency graph.

### Negative

- A metadata-only or one-character file change reparses and regenerates the whole Collection book.
- LLM cost can be higher than an incremental strategy.

### Neutral

- Other unchanged books in the same Collection remain reusable; relations and views that depend on the changed book are regenerated.

## References

- [`2026-08-28-collection-isolated-direct-build.md`](../superpowers/plans/2026-08-28-collection-isolated-direct-build.md)
