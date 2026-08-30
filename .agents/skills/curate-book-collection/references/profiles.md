# Curation budget

The machine source is `packages/schema/src/curation-budget.ts`. There is exactly one budget —
no `quick`/`standard`/`deep` selection. Every Collection book requires complete ChapterDigest
coverage; the values below are upper bounds, never quotas.

| nodes/book | cross-book connections | authored Canvas views | MethodChains | connection disposition |
|---:|---:|---:|---:|---|
| 100 | 60 | 16 | 6 | required |

`full-graph` is Compiler-synthesized and is not counted as an authored view. A one-book Collection
has no connection disposition, cross-book connection, or bridge view. The Agent must leave defensible
knowledge in the ChapterDigest rather than inventing weak graph items to fill a cap.
