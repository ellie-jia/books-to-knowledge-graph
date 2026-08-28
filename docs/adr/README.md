# Architecture Decision Records (ADRs)

This directory captures notable architectural and technical decisions for this project.
Each ADR is immutable once `Accepted`; changing a decision requires a new ADR that
supersedes the earlier one.

## Format

We use the [Michael Nygard](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions) format.
See [`_template.md`](./_template.md).

## Numbering

ADRs are numbered sequentially as `NNNN-kebab-case-title.md`.

## Status values

- `Proposed` — under discussion
- `Accepted` — in effect
- `Superseded by NNNN` — replaced by a newer ADR
- `Deprecated` — no longer relevant but kept for history

## Index

| # | Title | Status |
|---|---|---|
| 0001 | Treat any source hash change as a whole-book change | Accepted |
| 0002 | Generate one complete reusable book knowledge baseline | Accepted |
| 0003 | Make Collections complete learning syntheses | Accepted |
| 0004 | Separate generation request keys from content IDs | Accepted |
| 0005 | Deliver isolation before learning synthesis | Accepted |
| 0006 | Scope semantic identities to reusable baselines and Collection runtimes | Accepted |
| 0007 | Reset Collection identity ledgers at the Plan B cutover | Accepted |
