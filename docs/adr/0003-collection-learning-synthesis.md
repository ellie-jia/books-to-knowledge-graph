# 0003. Make Collections complete learning syntheses

- **Status**: Accepted
- **Date**: 2026-08-28
- **Deciders**: Project owner
- **Tags**: collection, learning, synthesis, coverage

## Context

The intended user has not fully read the books and uses a Collection to learn what the book set contains. Requiring a narrow user-supplied theme, or selecting only nodes relevant to that theme, can hide important material before the user knows what questions to ask. The complete book knowledge baselines from ADR 0002 make it possible to derive a domain overview and cross-book topic structure from the whole corpus.

## Decision

A Collection requires a name and a book set, not a user-defined focus. AI synthesizes a complete domain overview, a comprehensive theme catalog, each book's contribution, cross-book agreements/complements/disagreements/sequences, and guided learning surfaces from all baseline nodes. Every baseline node must be assigned to at least one generated theme or an explicit book-specific area; an optional user focus creates an additional view and never narrows Collection authority.

## Alternatives Considered

- **Use a user-defined focus as the Collection boundary** — rejected because new learners cannot reliably specify the important themes before reading the books.
- **Generate only several representative cross-book views** — rejected because it does not provide auditable learning coverage of the full book set.
- **Expose raw book maps without synthesis** — rejected because users would still need to discover the cross-book structure themselves.

## Consequences

### Positive

- A learner can start from the overview and progressively reach every book-local concept.
- Collection themes emerge from the evidence rather than from an uninformed initial prompt.
- Optional questions and focuses remain useful without deleting or hiding the complete knowledge structure.

### Negative

- Collection synthesis must process the complete baseline corpus and validate coverage.
- Large Collections need careful progressive disclosure in the UI.

### Neutral

- Adding or removing a book regenerates the Collection synthesis but does not regenerate unchanged book baselines.

## References

- [`0002-one-deep-book-baseline.md`](./0002-one-deep-book-baseline.md)
- [`2026-08-28-collection-isolated-direct-build.md`](../superpowers/plans/2026-08-28-collection-isolated-direct-build.md)
