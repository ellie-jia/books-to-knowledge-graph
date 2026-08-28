# 0002. Generate one complete reusable book knowledge baseline

- **Status**: Accepted
- **Date**: 2026-08-28
- **Deciders**: Project owner
- **Tags**: book-knowledge, llm, collection-builds

## Context

The workflow currently exposes `quick`, `standard`, and `deep` curation profiles and may regenerate a book's semantic nodes when a Collection changes profile or theme. Once deterministic Parser output is retained, repeatedly asking an LLM to rediscover the same book-local concepts wastes time and produces avoidable variation. A book's source-backed concepts can be generated once at the most complete supported depth, while Collection-specific selection and synthesis remain independent.

## Decision

The project removes the `quick`, `standard`, and `deep` modes. Every newly ingested Book Package receives one complete, source-backed book knowledge baseline using the former deep budget. The immutable baseline is reusable across Collections; a Collection owns only its node selection, cross-book relations, views, guides, and Skill synthesis.

## Alternatives Considered

- **Keep all three profiles** — rejected because profile changes create another invalidation axis and repeated LLM work.
- **Generate a separate deep baseline per Collection** — rejected because book-local knowledge would be duplicated and could drift without adding source fidelity.
- **Generate only on demand for each theme** — rejected because changing a Collection theme would repeatedly reread the same source and produce an incomplete reusable foundation.

## Consequences

### Positive

- Each exact Book Package pays the book-node generation cost once per Generator contract.
- Switching a Collection theme or composition reuses stable book-local nodes.
- CLI, schemas, cache keys, confirmation UI, and tests no longer carry a curation profile.

### Negative

- Small Collections pay the full baseline generation cost when a book is first ingested.
- The baseline can be larger than any one Collection needs.

### Neutral

- Progressive disclosure in the Web UI, not a generation mode, controls how much content users see at once.
- A changed source hash still creates a new whole-book baseline under ADR 0001.

## References

- [`0001-whole-book-hash-invalidation.md`](./0001-whole-book-hash-invalidation.md)
- [`2026-08-28-collection-isolated-direct-build.md`](../superpowers/plans/2026-08-28-collection-isolated-direct-build.md)
