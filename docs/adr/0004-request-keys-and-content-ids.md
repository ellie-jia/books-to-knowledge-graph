# 0004. Separate generation request keys from content IDs

- **Status**: Accepted
- **Date**: 2026-08-28
- **Deciders**: Project owner
- **Tags**: content-addressing, llm, caching

## Context

Parser output is deterministic enough to identify a package from source and Parser contract inputs, but LLM generation is not a mathematical pure function. Two executions with the same source, prompt, model, and parameters can produce different canonical artifacts. Naming both results with `hash(packageId + contractFingerprint)` would permit different bytes under one supposedly immutable identity.

## Decision

Generated semantic artifacts use two identifiers. `requestKey` hashes all generation inputs and selects the first successfully sealed result; `contentId` hashes the canonical validated output bytes. The immutable request index maps one `requestKey` to one `contentId`, and an existing mapping is never overwritten. Intentional regeneration requires a changed contract fingerprint.

## Alternatives Considered

- **Use the input hash as the content ID** — rejected because nondeterministic output can collide under one identity.
- **Hash output only** — rejected because the system still needs a stable lookup key to reuse a prior result before invoking the model.
- **Overwrite the request mapping on every run** — rejected because existing Collection builds would no longer have reproducible inputs.

## Consequences

### Positive

- Immutable IDs always describe exact bytes.
- Reuse is efficient without pretending LLM execution is deterministic.
- Existing Collections remain pinned when contracts change.

### Negative

- The library stores a small request-to-content index in addition to artifacts.

### Neutral

- The first validated result for a request wins; a new result requires a contract change.

## References

- [`0002-one-deep-book-baseline.md`](./0002-one-deep-book-baseline.md)
- [`2026-08-28-complete-book-knowledge-learning-synthesis.md`](../superpowers/plans/2026-08-28-complete-book-knowledge-learning-synthesis.md)
