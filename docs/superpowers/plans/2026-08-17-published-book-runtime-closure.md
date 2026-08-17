# Published Book Runtime Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the published Collection launcher include each book's required runtime JSON and any optional per-book directory without failing when that directory is absent.

**Architecture:** Keep recursive directory validation strict for directories that exist, and add a narrow optional-directory wrapper for the published book layout. The launcher test will compile the repository's real minimal fixture, feed its generated runtime and optional files through the same collector and snapshot-closure implementation, and assert the finalized manifest contains the runtime JSON.

**Tech Stack:** TypeScript, Node.js `fs/promises`, Vitest, the compiler fixture builder, and the immutable snapshot-closure module.

---

### Task 1: Collect the published book runtime closure

**Files:**
- Modify: `scripts/serve-published-collection.ts:1-90,130-136`

- [ ] **Step 1: Add an optional recursive collector without weakening safety checks**

Add a helper that returns an empty list only when the optional path itself is missing; delegate every existing path to `collectFiles` so symlinks, non-directories, unusual entries, and recursive contents remain errors.

While preserving those checks, make `collectFiles` emit paths rooted at its caller's publication root (`data/books/<bookKey>/...`) during recursion so the closure copies nested files from the correct source location.

```ts
async function collectOptionalFiles(root: string, relativeRoot: string): Promise<string[]> {
  try {
    return await collectFiles(root, relativeRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
```

- [ ] **Step 2: Add the runtime JSON separately from the optional directory**

Add an exported helper used by the launcher and its fixture test. It must always return `data/books/<bookKey>.json`, then append files from `data/books/<bookKey>/` only when that directory exists.

```ts
export async function collectPublishedBookFiles(root: string, bookKey: string): Promise<string[]> {
  const bookRoot = `data/books/${bookKey}`;
  return [`${bookRoot}.json`, ...await collectOptionalFiles(root, bookRoot)];
}
```

Replace the per-book `collectFiles` call in `buildClosureOptions` with `collectPublishedBookFiles(join(root, "dist"), bookKey)`.

- [ ] **Step 3: Keep the launcher executable while making the helper importable**

Guard the bottom-level `main()` invocation with the standard `import.meta.url` entrypoint check, importing `fileURLToPath` if needed. Preserve the existing error handling when the file is run as the launcher.

- [ ] **Step 4: Run the focused typecheck for the changed script**

Run: `npx tsc --noEmit --target ES2023 --module ESNext --moduleResolution bundler --strict --skipLibCheck scripts/serve-published-collection.ts`

Expected: exit code 0.

### Task 2: Add a real launcher/closure regression fixture

**Files:**
- Modify: `scripts/serve-published-collection.test.ts:1-end`

- [ ] **Step 1: Compile the repository's real minimal fixture into a temporary workspace**

Import `compile` from `packages/compiler/src/cli.js`, create a temporary root in `os.tmpdir()`, and remove it in `afterEach`. This produces the real `dist/data/books/<bookKey>.json` runtime output rather than a source-string-only assertion.

- [ ] **Step 2: Assert the collector handles both layout variants**

Call `collectPublishedBookFiles` for a compiled book before creating its optional directory and assert the required runtime JSON is returned without an error. Then add a nested `chapter-digests` fixture file under that book's directory and assert both the runtime JSON and nested file are returned.

- [ ] **Step 3: Pass those exact files through the real snapshot closure**

Call `createSnapshotClosure` with the temporary workspace, the collected `distFiles`, the generated `local-sources` root, and the compiled book key. Load the verified snapshot and assert the manifest/files contain `dist/data/books/<bookKey>.json` and the nested optional file.

- [ ] **Step 4: Run the targeted regression test**

Run: `npx vitest run scripts/serve-published-collection.test.ts`

Expected: both the existing launcher contract test and the real runtime-closure fixture pass.

### Task 3: Verify and commit

**Files:**
- Verify: `scripts/serve-published-collection.ts`
- Verify: `scripts/serve-published-collection.test.ts`

- [ ] **Step 1: Run targeted tests, typecheck, and lint**

Run: `npx vitest run scripts/serve-published-collection.test.ts packages/compiler/src/publication/snapshot-closure.test.ts`

Run: `npm run typecheck`

Run: `npx eslint scripts/serve-published-collection.ts scripts/serve-published-collection.test.ts`

Expected: all commands exit 0.

- [ ] **Step 2: Review the diff and status**

Run: `git diff --check && git diff -- scripts/serve-published-collection.ts scripts/serve-published-collection.test.ts && git status --short`

Expected: only the launcher, its regression test, and the implementation plan are changed; no whitespace errors are reported.

- [ ] **Step 3: Commit the fix**

```bash
git add scripts/serve-published-collection.ts scripts/serve-published-collection.test.ts docs/superpowers/plans/2026-08-17-published-book-runtime-closure.md
git commit -m "fix: include published book runtime closure"
```
