# Task 9 Connection Receipt Publication Path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make workflow publication read the Task 9 connection disposition receipt from its canonical workspace-relative path and lock that behavior with a regression test.

**Architecture:** Keep `connectionDispositionRelativePath(runId)` as the canonical workspace-relative contract. Publication will resolve that path from the workspace root, while the run root remains the base for run-local paths such as `agent-curation/progress.json`. The regression test will create a real progress file and valid Compiler-owned receipt at the canonical path, then exercise the publication authority-snapshot guard so the duplicated path fails the test.

**Tech Stack:** TypeScript, Node filesystem APIs, Vitest, npm scripts.

---

### Task 1: Add the failing publication regression test

**Files:**
- Create: `packages/compiler/src/workflow/workflow-publication.test.ts`

- [ ] **Step 1: Write the failing test**

Create a temporary workspace, write a schema-valid `progress.json` under `.work/collections/<runId>/agent-curation/`, write a Compiler-built connection receipt at `connectionDispositionRelativePath(runId)`, and call the publication authority-snapshot assertion with no authoritative collections directory. Assert it resolves without throwing; the current `join(runRoot, connectionDispositionRelativePath(runId))` implementation must fail with a missing-file error.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `npx vitest run packages/compiler/src/workflow/workflow-publication.test.ts`

Expected: FAIL because publication looks for `.work/collections/<runId>/.work/collections/<runId>/agent-curation/candidates/connection-disposition-receipt.json`.

### Task 2: Fix the canonical receipt path

**Files:**
- Modify: `packages/compiler/src/workflow/workflow-publication.ts:268`

- [ ] **Step 1: Resolve the receipt from workspace root**

Replace the duplicated join with:

```ts
const receiptPath = resolve(workspaceRoot, connectionDispositionRelativePath(run.runId));
```

Keep `runRoot` for `progress.json`; do not change Task 10 or any other publication target.

- [ ] **Step 2: Run the focused publication regression test**

Run: `npx vitest run packages/compiler/src/workflow/workflow-publication.test.ts`

Expected: PASS.

### Task 3: Verify the requested scope and commit

**Files:**
- Verify: `packages/compiler/src/workflow/workflow-publication.ts`
- Verify: `packages/compiler/src/workflow/workflow-publication.test.ts`

- [ ] **Step 1: Run targeted workflow/publication/connection tests**

Run: `npx vitest run packages/compiler/src/workflow/workflow-publication.test.ts packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/agent-curation/connection-disposition.test.ts packages/compiler/src/agent-curation/generic-flow.e2e.test.ts packages/compiler/src/publication/publish.test.ts packages/compiler/src/publication/transaction.test.ts`

Expected: PASS.

- [ ] **Step 2: Run typecheck and eslint**

Run: `npm run typecheck`

Expected: exit code 0.

Run: `npm run lint`

Expected: exit code 0.

- [ ] **Step 3: Run diff check and inspect scope**

Run: `git diff --check && git diff -- packages/compiler/src/workflow/workflow-publication.ts packages/compiler/src/workflow/workflow-publication.test.ts`

Expected: no whitespace errors and only the Task 9 path fix plus its regression test.

- [ ] **Step 4: Commit the implementation**

```bash
git add packages/compiler/src/workflow/workflow-publication.ts packages/compiler/src/workflow/workflow-publication.test.ts
git commit -m "fix(skill): resolve connection receipt publication path"
```
