# Core Knowledge Coverage Implementation Plan

> **For Codex:** Execute inline with tests first. Preserve unrelated working-tree changes from the completed semantic-recuration run.

**Goal:** Prevent a semantic recuration from passing when it mechanically retains a book's main concepts, methods, and mechanisms only in chapter Digests while leaving the Book Map substantially unchanged.

**Architecture:** Reuse the existing `supportingCandidateRefs` field as an auditable many-to-one coverage link. Every top-level Digest concept, method, and mechanism must either be selected as a node or be named exactly once as support for a selected node. Compiler validation resolves every support reference, rejects ambiguous ownership, and finalization projects the selected node back into every covered Digest unit. Conditions and limitations remain eligible to stay Digest-only. Profile node counts remain upper bounds, never quotas.

**Tech Stack:** TypeScript, Zod, Vitest, YAML, the resumable Agent curation workflow.

---

## Task 1: Lock the failing coverage behavior

**Files:**
- Modify: `packages/compiler/src/agent-curation/validate-book-maps.test.ts`
- Modify: `packages/compiler/src/agent-curation/finalize-promotions.test.ts`

1. Add a validator test in which a chapter concept is `keep_in_digest` and no selected assessment claims it through `supportingCandidateRefs`.
2. Assert the validator rejects it with a core-coverage error.
3. Add rejection tests for forged support refs, two selected nodes claiming the same support ref, and a selected assessment claiming another selected assessment.
4. Add a finalization test proving a covered Digest unit receives the selected node in `promotedNodeRefs` without creating a second identity transition.
5. Run the two suites and confirm the new tests fail before implementation.

## Task 2: Implement deterministic core coverage

**Files:**
- Modify: `packages/compiler/src/agent-curation/validate-book-maps.ts`
- Modify: `packages/compiler/src/agent-curation/actions.ts`
- Modify: `packages/compiler/src/agent-curation/finalize-promotions.ts`
- Modify: `packages/compiler/src/agent-curation/finalize-promotions.test.ts`

1. Replace the flat Digest-ref input with categorized refs, preserving book and chapter identity.
2. Define core candidates as top-level `concept`, `method`, and `mechanism` units.
3. Validate that each support ref exists, belongs to an assessment, is kept rather than separately selected, and has one selected owner.
4. Require every core candidate to be selected or owned by a selected assessment.
5. During finalization, map supporting candidates to their owner's final node and project that node into the covered Digest unit.
6. Keep identity transitions limited to the selected promotion group.
7. Run focused suites; expected result: PASS.

## Task 3: Make the semantic quality contract explicit

**Files:**
- Modify: `.agents/skills/curate-book-collection/references/quality-rubric.md`
- Modify: `.agents/skills/curate-book-collection/references/contract.json`
- Modify: `docs/product/product-spec.md`
- Modify: `packages/compiler/src/agent-curation/skill-content-contract.test.ts`
- Modify: `packages/compiler/src/p1c-product-contract.test.ts`

1. State that Book Map coverage is semantic coverage, not a node quota.
2. Require every core Digest unit to be directly selected or explicitly absorbed by one selected node.
3. Explain that `supportingCandidateRefs` is the auditable coverage edge and may not be used as a blanket placeholder.
4. Bump the Book Map prompt/contract version so existing locks require semantic recuration.
5. Update contract tests and run them; expected result: PASS.

## Task 4: Verify workflow fixes already discovered by the real run

**Files:**
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/workflow-publication.test.ts`
- Preserve: `packages/compiler/src/workflow/update-coordinator.ts`
- Preserve: `packages/compiler/src/workflow/workflow-publication.ts`

1. Add regression coverage for canonical workspace-relative Skill output paths.
2. Add regression coverage showing a carried-through non-target route does not require a legacy Gate 1 report while the effective target still does.
3. Run workflow suites; expected result: PASS.

## Task 5: Run the full regression

1. Run focused TypeScript suites.
2. Run `npm run typecheck`, `npm run lint`, `npm test`, and the Parser test suite.
3. Run `git diff --check`.
4. Expected result: all checks pass and no unrelated files are altered.

## Task 6: Recurate the formal negotiation Collection

1. Start a new `deep` semantic-recuration run against `negotiation-strategy--a13f2c`.
2. For every Digest unit, write one PromotionAssessment.
3. Use `reuse_node` for an existing identity, `create_node` only for a genuinely new reusable identity, and `supportingCandidateRefs` to merge semantically covered core units.
4. Ensure all 261 formal core units (66+21 chapters × concept/method/mechanism) are covered while respecting the 100-node-per-book upper bound.
5. Complete connections, presentations, guides, and quality review against the expanded Book Maps.
6. Publish transactionally and verify the receipt, runtime node counts, chapter-to-node projections, route, and Collection Skill.

## Task 7: Commit as a clear story

1. Commit the generic core-coverage contract and tests.
2. Commit the workflow regressions separately if they are logically independent.
3. Commit the formal negotiation recuration and generated Skill artifacts.
4. Use Conventional Commit subjects and do not use vague `fix` commits.
