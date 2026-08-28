# 0007. Reset Collection identity ledgers at the Plan B cutover

- **Status**: Accepted
- **Date**: 2026-08-28
- **Deciders**: Project owner
- **Tags**: identity, migration, collection-synthesis

## Context

Plan A imports each Collection's legacy identity ledger so mechanically isolated output can preserve current runtime identities. Plan B intentionally regenerates the complete item-key namespace under a new Book Knowledge and synthesis contract. Applying legacy retired-key history to that new namespace would create false failures when a newly generated semantic slug happens to match an unrelated retired legacy slug. Removing identity protection entirely would instead allow later Plan B runtime keys to be silently reused for different concepts.

## Decision

The one-time `rebuild-experiment` never imports or consults the legacy ledger. Its accepted candidate initializes a fresh Collection-local tombstone ledger from the candidate's complete active runtime identities, with no predecessor and no retired entries, and activation switches the build and new ledger atomically. The legacy ledger remains archived with legacy authority; every subsequent Plan B build advances only the new ledger. The Plan B ledger rejects a key only after that key has been retired and later reappears; an active key may point to a newer immutable knowledge object because the build manifests preserve both bindings for audit.

## Alternatives Considered

- **Migrate the legacy ledger** — rejected because the regenerated namespace makes legacy slug collisions likely and semantically meaningless.
- **Remove identity ledgers after Plan B** — rejected because Collection runtime IDs still need continuity across later pointer switches.
- **Attach the ledger to shared Book Knowledge** — rejected because immutable content IDs already protect baseline objects and shared mutable history would make them Collection-dependent.

## Consequences

### Positive

- Plan B regeneration cannot fail because of unrelated legacy retired keys.
- Later Plan B builds still reject retired-key reuse within one Collection.
- Active-key changes remain auditable through immutable old/new builds without turning every new `knowledgeId` into a false ledger failure.
- Legacy and Plan B histories remain independently auditable.

### Negative

- Identity continuity intentionally stops at the semantic cutover; the new ledger cannot detect reuse relative to pre-Plan-B history.

### Neutral

- Content-addressed Book Knowledge objects need no ledger. The smaller remaining guard applies only to retired Collection runtime and Collection-synthesis keys.

## References

- [`0006-scope-semantic-identities-to-collections.md`](./0006-scope-semantic-identities-to-collections.md)
- [`2026-08-28-complete-book-knowledge-learning-synthesis.md`](../superpowers/plans/2026-08-28-complete-book-knowledge-learning-synthesis.md)
