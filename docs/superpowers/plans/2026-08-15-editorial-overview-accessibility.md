# Editorial Overview Accessibility and Browser Gates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate Task 8 accessibility and browser coverage from the removed catalog journey to the editorial Collection overview, including published-runtime verification and the removed `/connections` route.

**Architecture:** Keep runtime fixtures as Playwright-only route interception data. Reuse the existing overview/guided-view contracts, with a strict nine-book fixture that exercises authored themes, twelve relationships, one null target, and valid nodes/edges. Separate local layout behavior from published-contract behavior: local tests own responsive/accessibility interactions; published tests verify real prepared published data and do not intercept runtime, Skill, or source requests.

**Tech Stack:** React Testing Library, Vitest, vitest-axe, Playwright, TypeScript, Vite, `@bkg/schema` runtime contracts.

---

### Task 1: Establish the red-test boundary

**Files:**
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/e2e/gate-3b-layout.spec.ts`
- Modify: `packages/web/e2e/gate-7-generic-curation.spec.ts`
- Create: `packages/web/e2e/collection-overview-layout.spec.ts`
- Create: `packages/web/e2e/collection-overview-published.spec.ts`

- [ ] Replace the E2 accessibility catalog audit with overview-only cases for initial render, theme disclosure, expanded relationships, null-target and zero-relationship fixtures, and 320 CSS-pixel semantics while retaining axe, keyboard, 44px, and overflow assertions.
- [ ] Add the nine-book overview fixture and route only `/data` and `/local-sources` requests; make every theme, relationship, node, and edge schema-compatible and include two themes per book, twelve relationships, and one null target.
- [ ] Add failing layout/published specs covering 1440×900, 768×1024, 320×800, old `/connections` Not Found, explicit reduced-motion and forced-colors blocks, and the authored relationship → exact target → GuidedPathView journey.
- [ ] Run the targeted Vitest and Playwright specs before implementation and record the expected failures without changing unrelated Task 8 work.

### Task 2: Migrate the existing gates

**Files:**
- Modify: `packages/web/e2e/gate-3b-layout.spec.ts`
- Modify: `packages/web/e2e/gate-7-generic-curation.spec.ts`

- [ ] Remove catalog-journey assumptions from gate 3b and assert the overview layout plus the removed `/connections` path.
- [ ] Make gate 7 locate the authored Collection overview relationship title, follow its exact target to the guided view, and assert GuidedPathView semantics rather than a canvas node.
- [ ] Run each gate alone with the default Playwright configuration and fix only contract/selector issues exposed by the migration.

### Task 3: Add local overview browser coverage

**Files:**
- Create: `packages/web/e2e/collection-overview-layout.spec.ts`

- [ ] Use the nine-book route-interception fixture at 1440×900, 768×1024, and 320×800; assert no horizontal shelf scrollbar, no page overflow, and every interactive control is at least 44×44.
- [ ] Exercise keyboard focus and theme disclosure, relationship expand/collapse, and the old `/connections` Not Found path.
- [ ] Add separate `describe` blocks that set `reducedMotion=reduce` and `forcedColors=active`; retain 200% text zoom as a manual documented check rather than pretending browser emulation covers it.

### Task 4: Add published overview coverage and lock the configs

**Files:**
- Create: `packages/web/e2e/collection-overview-published.spec.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`

- [ ] Add a published test using the formal negotiation collection, without intercepting runtime, Skill, or source requests; verify hero, two book sheets, exact authored theme summaries, relationship authority order, available-target guided view, old-path 404, and navigation without a connections catalog.
- [ ] Update default and published `testMatch`/`testIgnore` so local and published suites select the intended overview specs and do not duplicate or accidentally include the wrong fixture suite.
- [ ] Lock those selections and the no-interception contract in `published-e2e-contract.test.ts`; do not fake or bypass the known authority-hash mismatch if published source preparation fails.

### Task 5: Verify and commit

**Files:**
- All files listed above, plus the saved plan document.

- [ ] Run targeted Vitest, targeted Playwright, web typecheck, lint, and build commands as practical; distinguish code failures from the known published preparation hash mismatch.
- [ ] Review `git diff` and `git status`, preserve unrelated pre-existing Task 8 edits, and commit with `test(web): cover editorial overview and removed route`.
- [ ] Report changed files, test commands/results, commit SHA, and any blocker.
