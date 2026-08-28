# 0006. Scope semantic identities to reusable baselines and Collection runtimes

- **Status**: Accepted
- **Date**: 2026-08-28
- **Deciders**: Project owner
- **Tags**: identity, book-knowledge, collection-isolation

## Context

Current runtime node IDs hash `bookKey + itemKey`, where `bookKey` is a Collection-facing name. The same source package can therefore appear as `advantage` in one Collection and `advantage-tactics` in another. A reusable Book Knowledge object cannot embed those runtime IDs without becoming dependent on the Collection that first generated it. The existing global identity ledger also prevents a retired semantic key from being reused across all Collections, which conflicts with eliminating shared mutable Collection authority.

## Decision

Book Knowledge stores stable book-local `itemKey` values and book-local relations between item keys; it contains no Collection `bookKey`, Collection ID, or runtime node ID. Collection synthesis references baseline nodes as `{ knowledgeId, itemKey }`, and the runtime adapter derives current-compatible node IDs only when materializing a Collection. Identity ledgers belong to individual Collection builds and protect retired-key reuse within that Collection, not across Collections.

## Alternatives Considered

- **Use Collection `bookKey` inside Book Knowledge** — rejected because one package would produce different supposedly reusable baselines in different Collections.
- **Use `packageId` or `knowledgeId` as the runtime ID scope** — rejected because it would rewrite existing runtime IDs and make display/runtime compatibility part of the baseline contract.
- **Retain one global identity ledger** — rejected because updating one Collection would continue mutating authority shared by unrelated Collections.

## Consequences

### Positive

- One Book Knowledge object is reusable across Collections regardless of local book naming.
- Existing runtime IDs remain stable when an imported Collection preserves its `bookKey` and `itemKey` values.
- Collection builds can validate and activate without another Collection's mutable identity state.

### Negative

- Reusing a retired semantic key can only be detected within the same Collection; the former cross-Collection guard is intentionally lost.

### Neutral

- The identity ledger never generated IDs; it remains a semantic key-retirement guard at its new Collection-local boundary.

## References

- [`2026-08-28-collection-isolated-direct-build-infrastructure.md`](../superpowers/plans/2026-08-28-collection-isolated-direct-build-infrastructure.md)
- [`2026-08-28-complete-book-knowledge-learning-synthesis.md`](../superpowers/plans/2026-08-28-complete-book-knowledge-learning-synthesis.md)
