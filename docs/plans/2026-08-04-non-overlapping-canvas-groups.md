# Non-overlapping Canvas Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prevent sibling Canvas theme boundaries from overlapping while preserving intentional parent/child nesting.

**Architecture:** Split leaf-group padding and parent-container expansion from camera fit padding in the browser-safe Schema metrics module. Web computes each boundary with its dedicated metric; Compiler includes both metrics in `layoutFingerprint`, so any future geometry change invalidates deterministic layout identity. Tests assert exact bounds and geometric non-intersection for sibling groups at both nesting levels.

**Tech Stack:** TypeScript, Zod workspace packages, ELK compile-time layout, React Flow, Vitest.

**Status:** Complete on 2026-08-04. Automated Compiler-to-Web geometry checks cover every fixture Book Canvas and Collection preset; formal verification also checked 50 sibling group pairs with zero positive-area overlaps.

---

### Task 1: Define the shared group-boundary metric

**Files:**
- Modify: `packages/schema/src/canvas-layout-metrics.ts`
- Test: `packages/schema/src/canvas-layout-metrics.test.ts`

- [ ] **Step 1: Write a failing metric test**

Import `CANVAS_GROUP_PADDING_PX` and `CANVAS_CONTAINER_PADDING_PX`; assert that they equal `20` and `12`, remain positive integers, and are smaller than `CANVAS_FIT_PADDING_PX`.

- [ ] **Step 2: Run the Schema test and verify it fails**

```fish
npm test -- --run packages/schema/src/canvas-layout-metrics.test.ts
```

Expected: FAIL because `CANVAS_GROUP_PADDING_PX` is not exported.

- [ ] **Step 3: Add the browser-safe metric**

```ts
export const CANVAS_GROUP_PADDING_PX = 20 as const;
export const CANVAS_CONTAINER_PADDING_PX = 12 as const;
```

- [ ] **Step 4: Run the Schema test and verify it passes**

```fish
npm test -- --run packages/schema/src/canvas-layout-metrics.test.ts
```

Expected: PASS.

### Task 2: Use group padding for rendered bounds

**Files:**
- Modify: `packages/web/src/explore/canvas-model.ts`
- Test: `packages/web/src/explore/canvas-model.test.ts`

- [ ] **Step 1: Write failing group-bound tests**

Replace exact bound expectations that use `CANVAS_FIT_PADDING_PX` with `CANVAS_GROUP_PADDING_PX`. Add a two-sibling fixture whose node columns are 304px apart and assert their padded rectangles have no positive-area intersection. Use `CANVAS_CONTAINER_PADDING_PX` for parent expansion and assert sibling parent containers also remain separate. Keep the parent/child containment assertion to preserve intentional nesting.

- [ ] **Step 2: Run the model test and verify it fails**

```fish
npm test -- --run packages/web/src/explore/canvas-model.test.ts
```

Expected: FAIL because bounds still expand by 48px.

- [ ] **Step 3: Replace fit padding in group geometry**

Import `CANVAS_GROUP_PADDING_PX` for leaf-group bounds and `CANVAS_CONTAINER_PADDING_PX` for parent-container expansion. Keep `preset.fitPadding` unchanged for React Flow `fitView`.

- [ ] **Step 4: Run the model test and verify it passes**

```fish
npm test -- --run packages/web/src/explore/canvas-model.test.ts
```

Expected: PASS, including the sibling non-intersection assertion.

### Task 3: Bind the visual metric to layout identity

**Files:**
- Modify: `packages/compiler/src/views/layout-config.ts`
- Modify: `packages/compiler/src/views/layout.ts`
- Test: `packages/compiler/src/views/layout.test.ts`
- Modify: `docs/product/product-spec.md`

- [ ] **Step 1: Write a failing fingerprint test**

Add `groupPadding` and `containerPadding` to `LayoutFingerprintOverrides`; assert overriding either changes the fingerprint and that the defaults come from the shared Schema constants.

- [ ] **Step 2: Run the layout test and verify it fails**

```fish
npm test -- --run packages/compiler/src/views/layout.test.ts
```

Expected: FAIL until `groupPadding` participates in the digest.

- [ ] **Step 3: Implement and document the contract**

Export the shared group padding through `layout-config.ts`, hash it in `computeLayoutFingerprint()`, and document that camera fit padding and group-boundary padding are independent CSS-pixel metrics. State that sibling group rectangles must not intersect; parent/child containment remains intentional.

- [ ] **Step 4: Run focused validation**

```fish
npm test -- --run packages/schema/src/canvas-layout-metrics.test.ts packages/compiler/src/views/layout.test.ts packages/web/src/explore/canvas-model.test.ts packages/web/src/explore/BookKnowledgeCanvas.test.tsx
npm run typecheck
npm run lint
```

Expected: all checks pass.

### Task 4: Verify the formal publication

**Files:**
- Regenerate: repository-root ignored `dist/` and formal publication report

- [ ] **Step 1: Run the full regression suite and build**

```fish
npm test -- --run
npm run build
```

Expected: all tests and the production build pass.

- [ ] **Step 2: Publish the formal Collection**

```fish
env UV_CACHE_DIR=/private/tmp/bkg-uv-cache npm run compile -- publish --route negotiation-strategy--a13f2c
```

Expected: `status=published` with zero blocking security findings.

- [ ] **Step 3: Verify formal sibling bounds**

For every sibling group in both formal Book Canvases and every Collection preset, compute the final Web rectangles using `CANVAS_GROUP_PADDING_PX` and assert that no pair has positive-area intersection.

- [ ] **Step 4: Restart the published server and visually inspect**

```fish
npm run serve:published --workspace @bkg/web
```

Expected: the single-book graph keeps readable dashed theme containers with no sibling overlaps.
