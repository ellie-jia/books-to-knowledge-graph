# P1-C1 Curated Theme Summaries Acceptance

## Scope

P1-C1 publishes the curated `themes[].summary` field from the four formal Book Maps through the compiler, Collection overview, single-book map and Collection Skill. The Knowledge Canvas remains summary-free.

## Formal published journeys

- `negotiation-strategy--a13f2c`: 15 book-owned theme entries, with a maximum six-group overview preview.
- `regenerative-growing--477e79`: 2 book-owned entries merged into one `核心实践` preview group; the soil and balcony summaries remain distinct.
- Formal single-book pages render the unchanged summary above the node cards.
- Formal Skill book files render every theme in Book Map order as title plus summary.

## Release facts

- Book Map authoring summaries are required, bounded to 40–320 graphemes and two or three sentences.
- BookRuntime schema: v3.
- Collection overview schema: v2.
- Compiler publication: 1.6.0.
- Skill template: skill-template-4.
- The overview lead is derived from the first sentence at render time; the complete original summary is exposed by an accessible disclosure.

## Verification

The published Playwright journey uses the real published server and no request interception. It checks the fixed helper copy, preview cap, full-theme link, same-title/different-summary behavior, single-book/Skill parity, 390px overflow and serious/critical accessibility violations.
