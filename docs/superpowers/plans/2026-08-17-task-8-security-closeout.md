# Task 8 Security Closeout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the remaining Task 8 file-integrity and error-cause gaps without redesigning Task 9.

**Architecture:** Keep the existing atomic temporary-file/rename writer and parent-directory identity checks. Change `sha256File` to open the final component with `O_NOFOLLOW`, compare the opened handle's `dev`, `ino`, and `size` with the initial `lstat`, then hash bytes read from that handle; document that Node on macOS has no `openat`-style primitive here, so containment is best-effort rather than fully race-proof. Preserve the original error as `cause` when the connection candidate already exists.

**Tech Stack:** TypeScript, Node.js `fs/promises`, Vitest, ESLint, TypeScript project references.

---

### Task 1: Harden final-file hashing and preserve the existing error cause

**Files:**
- Modify: `packages/compiler/src/agent-curation/actions.ts:1-151,443-448`

- [ ] **Step 1: Replace pathname-based final reads with an `O_NOFOLLOW` handle**

Keep the initial `lstat` regular-file check, then open the path with `fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW`. Compare the handle's `dev`, `ino`, and `size` against the initial `lstat`; read and hash through the handle; close it in `finally`. Add a concise comment that this is best-effort containment because Node/macOS does not provide `openat` here and it is not fully race-proof. In the `EEXIST` branch, throw the content-mismatch error with `{ cause: error }` so the failed read remains available to callers.

- [ ] **Step 2: Inspect the resulting diff**

Run `git diff -- packages/compiler/src/agent-curation/actions.ts` and confirm that the existing atomic temporary-file/rename path and parent-directory checks are unchanged.

### Task 2: Add a focused regression assertion

**Files:**
- Modify: `packages/compiler/src/agent-curation/security.test.ts:1-190`

- [ ] **Step 1: Add a source contract for the final-file containment boundary**

Read `actions.ts` in the existing security test and assert that the implementation contains `fsConstants.O_NOFOLLOW`, handle-based `stat`, and `handle.readFile`, plus the honest `best-effort`/`openat` limitation wording. This guards the security boundary without introducing a timing-dependent race test.

- [ ] **Step 2: Run the focused security tests**

Run `npx vitest run packages/compiler/src/agent-curation/security.test.ts packages/compiler/src/agent-curation/actions.test.ts` and expect PASS.

### Task 3: Verify and commit

**Files:**
- Verify: all changed files only

- [ ] **Step 1: Run targeted checks**

Run `npx eslint packages/compiler/src/agent-curation/actions.ts packages/compiler/src/agent-curation/security.test.ts`, `npx vitest run packages/compiler/src/agent-curation/security.test.ts packages/compiler/src/agent-curation/actions.test.ts`, `npx tsc -b packages/schema packages/compiler`, and `git diff --check`.

- [ ] **Step 2: Commit the closeout**

Run `git add packages/compiler/src/agent-curation/actions.ts packages/compiler/src/agent-curation/security.test.ts docs/superpowers/plans/2026-08-17-task-8-security-closeout.md` followed by `git commit -m "fix(agent-curation): close Task 8 file integrity gaps"`.
