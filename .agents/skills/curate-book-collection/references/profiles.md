# Profiles

The machine source is `packages/schema/src/curation-profile.ts`. The three profiles all require
complete ChapterDigest coverage; their values are upper bounds, never quotas.

| profile | nodes/book | cross-book connections | authored Canvas views | MethodChains | connection disposition |
|---|---:|---:|---:|---:|---|
| quick | 20 | 8 | 3 | 1 | required |
| standard | 50 | 24 | 8 | 3 | required |
| deep | 100 | 60 | 16 | 6 | required |

`full-graph` is Compiler-synthesized and is not counted as an authored view. A one-book Collection
has no connection disposition, cross-book connection, or bridge view. The Agent must leave defensible
knowledge in the ChapterDigest rather than inventing weak graph items to fill a cap.
