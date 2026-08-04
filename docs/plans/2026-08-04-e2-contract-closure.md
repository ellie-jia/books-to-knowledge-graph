# E2 Contract Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the eight review findings that prevent the shipped E2 experience from matching its Canvas, routing, and formal-publication contracts.

**Architecture:** Keep focus semantics in the pure `focus-model`, keep React Flow rendering and viewport behavior in `KnowledgeCanvas`, and let mobile consume the same focus result without sharing desktop layout DOM. Normalize stale query state at the route component boundary and enforce formal recommendation requirements in the existing release gate, with an explicit degraded-isolation exception.

**Tech Stack:** TypeScript, React 19, React Router 7, React Flow 12, Vitest, Playwright, Zod.

---

### Task 1: Restore preset and user-focus semantics

**Files:**
- Modify: `packages/web/src/explore/focus-model.ts`
- Modify: `packages/web/src/explore/focus-model.test.ts`
- Modify: `packages/web/src/explore/KnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.tsx`

- [x] Add failing tests proving `dimNonFocus=true` emphasizes only preset core under all-null user focus, while `dimNonFocus=false` emphasizes the full graph.
- [x] Pass `model.dimNonFocus` through `CanvasFocusPresetCore` and distinguish the inactive user-focus state from an explicit user selection.
- [x] Constrain user-focused edges by the selected relation type and both matching endpoints; always union the declared preset core.
- [x] Run `npm test -- packages/web/src/explore/focus-model.test.ts packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx` and expect all tests to pass.

### Task 2: Make Canvas relationships understandable and responsive

**Files:**
- Modify: `packages/web/src/explore/CanvasControls.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/AccessibleRelationList.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/explore/KnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.test.tsx`
- Modify: `packages/web/e2e/gate-3b-layout.spec.ts`

- [x] Add failing tests for semantic relation radios, visible cross-book line labels, `preset.reason`, edge explanations, mobile dimmed relation styling, low `minZoom`, and refit after container resize.
- [x] Derive semantic relation options from current `layoutEdgeIds`, render translated radios, and use one relation-matching predicate for hiding/elevating internal, cross-book, and semantic relation focus.
- [x] Render `preset.title`/`preset.reason`; render a short cross-book edge label in the edge SVG; include full `edge.explanation` in desktop and mobile relation lists.
- [x] Set application-owned handle width/height with a shared constant matching static bounds.
- [x] Set `minZoom` low enough for the formal full graph and rerun `fitView` when React Flow's measured width or height changes without reacting to focus changes.
- [x] Extend Playwright to assert every fit node remains inside the flow viewport initially and after a desktop resize.
- [x] Run the focused Vitest files and `npm run test:e2e --workspace @bkg/web -- gate-3b-layout.spec.ts`; expect all tests to pass.

### Task 3: Normalize MethodChain URLs

**Files:**
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`

- [x] Add a failing memory-router test for `/explore/<methodChain>?preset=full-graph`.
- [x] Remove `preset` with replace semantics whenever the resolved view is a MethodChain, preserving unrelated query parameters.
- [x] Assert Back cannot restore the stale MethodChain `preset` parameter.
- [x] Run `npm test -- packages/web/src/pages/ExplorePage.test.tsx` and expect all tests to pass.

### Task 4: Enforce formal connection navigation at release time

**Files:**
- Modify: `packages/compiler/src/publication/release-gate.ts`
- Modify: `packages/compiler/src/publication/release-gate.test.ts`

- [x] Add failing tests proving a normal `formal_curation` input with a surviving cross-book connection and no recommendation is blocked.
- [x] Add a degraded-isolation test proving a recommendation removed because its optional presentation was isolated may publish with `target:null`.
- [x] Validate every surviving formal connection recommendation against projected Canvas and MethodChain keys before returning `published`.
- [x] Run `npm test -- packages/compiler/src/publication/release-gate.test.ts` and expect all tests to pass.

### Task 5: Whole-repository and formal-publication verification

**Files:**
- Modify if observations change: `docs/acceptance/2026-08-03-gate-3b.md`

- [x] Run `npm run typecheck`, `npm run lint`, `npm test`, and `git diff --check`.
- [x] Run `npm run build` and `npm run check:bundle --workspace @bkg/web`.
- [x] Run `npm run compile -- publish --route negotiation-strategy--a13f2c`.
- [x] Run `npm run test:e2e:published --workspace @bkg/web` and confirm the formal relationship label/explanation and full-graph fit behavior.
- [x] Review the complete diff with the mandatory code reviewer, resolve findings, and commit with a Conventional Commit subject that describes the user-visible contract closure.
