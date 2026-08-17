# Task 10 Immutable Published Snapshot Launcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Task 10 snapshot skeleton into a usable, fail-closed published launcher that creates and serves only a verified immutable snapshot bound to a workspace run and view.

**Architecture:** Keep `withPublicationReadLock` around the complete source-copy and manifest-finalization operation, and keep `web-assets` as the authority for the Vite shell/assets closure. A private, owner-marked partial directory is copied into a fresh session directory; every manifest file records both the source digest and the digest of the copied bytes, and the manifest is fsynced before an atomic directory rename. Serving validates the finalized manifest and re-verifies requested snapshot bytes before using the existing terminal-static-prefix/extension-aware server behavior.

**Tech Stack:** TypeScript, Node `fs/promises` and `http`, `parse5`/existing `web-assets`, publication lock broker, Vitest, npm typecheck/lint.

---

### Task 1: Define the immutable snapshot contract and safe lifecycle helpers

**Files:**
- Modify: `packages/compiler/src/publication/snapshot-closure.ts`
- Test: `packages/compiler/src/publication/snapshot-closure.test.ts`

- [ ] **Step 1: Add failing manifest and input-validation tests**

Extend the existing fixture to assert each file has `sha256` and `sourceSha256`, both are hashes of the expected bytes, file entries are sorted, and duplicate declarations fail. Add cases for absolute, `..`, `.`, empty, backslash, NUL, and cross-root paths; missing files; symlinked files and symlinked ancestors; non-regular files; an existing final session path; and a source changed during copy. Assert the closure rejects and does not leave a finalized session directory.

- [ ] **Step 2: Add failing owner/TTL cleanup tests**

Create old and fresh partial directories under `.work/serve-snapshots`, including a valid owner marker, a mismatched owner marker, malformed marker, missing marker, and a finalized session. Assert cleanup removes only stale partials with the exact owner/session identity and TTL evidence, never removes finalized sessions or directories owned by another session, and leaves ambiguous entries untouched.

- [ ] **Step 3: Implement strict path, duplicate, and source-stability validation**

Normalize the workspace and publication parent, require a safe non-empty relative POSIX path, reject duplicate `(root,path)` pairs before touching the filesystem, walk every ancestor with `lstat`, reject symlinks and anything other than a regular file, read bytes, compare pre/post identity and metadata, and fail closed on any missing or changed source. Copy with exclusive creation and return both `sourceSha256` and `sha256` computed from the actual copied bytes.

- [ ] **Step 4: Implement owner-marked TTL cleanup without broad deletion**

Use an owner marker containing schema version, session id, process id, creation time, and an explicit expiry/TTL. Before creating a partial directory, inspect only direct children matching the generated partial-name grammar; parse the marker, require the marker session to equal the directory session, require expiry to be older than the configured TTL, and remove only that exact owner-marked partial directory. Do not recursively scan or delete finalized sessions, unknown names, malformed markers, or another owner's partial.

- [ ] **Step 5: Run the focused closure tests**

Run: `npx vitest run packages/compiler/src/publication/snapshot-closure.test.ts`

Expected: PASS, including all fail-closed and ownership/TTL cases.

### Task 2: Make manifest persistence and finalization durable and atomic

**Files:**
- Modify: `packages/compiler/src/publication/snapshot-closure.ts`
- Test: `packages/compiler/src/publication/snapshot-closure.test.ts`

- [ ] **Step 1: Add failing durability/finalization tests**

Assert the manifest is valid JSON after creation, has deterministic serialized ordering, is written through a temporary manifest file and finalized by rename, and that the finalized snapshot contains no owner marker or partial artifacts. Add a fault-injection seam for manifest write/fync/rename and assert a failed operation removes only its own partial directory and never replaces an existing session.

- [ ] **Step 2: Implement fsync-backed manifest and directory finalization**

Write the manifest bytes to a unique temporary file with exclusive creation, `fsync` the file descriptor, close it, rename it to `snapshot-manifest.json`, fsync the partial directory, then rename the private partial directory to the unique final session path and fsync the parent directory. Preserve the original failure as `SnapshotClosureError.cause`; cleanup is best effort but owner-scoped.

- [ ] **Step 3: Re-run closure tests and diff-check**

Run: `npx vitest run packages/compiler/src/publication/snapshot-closure.test.ts && git diff --check`

Expected: PASS with no whitespace errors.

### Task 3: Verify and serve only a bound immutable snapshot

**Files:**
- Modify: `packages/compiler/src/publication/serve-snapshot.ts`
- Modify: `packages/web/src/build/published-dist-server.ts` only if a shared handler extraction is needed
- Test: `packages/compiler/src/publication/serve-snapshot.test.ts`

- [ ] **Step 1: Add failing manifest-verification and routing tests**

Create a finalized snapshot fixture and assert serving rejects a missing/malformed manifest, a manifest/session mismatch, missing files, symlinked files, modified copied bytes, and unmanifested paths. Exercise `/assets`, `/data`, `/skills`, and `/local-sources` misses as terminal 404s; assert only extensionless non-static routes fall back to `dist/index.html`; assert extension-bearing misses, traversal, malformed URI, and non-GET/HEAD requests do not fall back.

- [ ] **Step 2: Implement a manifest-bound snapshot validator**

Parse the manifest with strict runtime checks, require canonical safe paths and unique sorted entries, require `sha256` and `sourceSha256`, require every declared snapshot file to be a regular non-symlink file, and hash the served bytes before the server is returned. Bind the validator to the snapshot path and do not read workspace `dist/` or `local-sources/` after snapshot creation.

- [ ] **Step 3: Reuse the existing static-server routing contract**

Use the established `createPublishedDistHandler` behavior or extract its path-safe terminal-prefix/SPA-fallback logic into a shared helper that receives the snapshot `dist` and `local-sources` roots. Ensure no fallback is possible for a static prefix and fallback is limited to paths with no extension. Keep `servePublishedSnapshot` bound to the already validated snapshot roots.

- [ ] **Step 4: Run focused serve tests**

Run: `npx vitest run packages/compiler/src/publication/serve-snapshot.test.ts packages/web/src/build/published-dist-server.test.ts`

Expected: PASS.

### Task 4: Add the workspace/run/view snapshot launcher and ready checks

**Files:**
- Modify or create: `scripts/serve-published-collection.ts`
- Test: `scripts/serve-published-collection.test.ts`
- Modify: `package.json` only if a `serve-snapshots` script alias is required by the existing product contract

- [ ] **Step 1: Add failing strict CLI and readiness tests**

Assert the launcher accepts exactly `--workspace <absolute> --run <runId> --view <overview|full_graph|sources|skill>`, rejects missing/duplicate/unknown flags, relative workspaces, URL/port injection, and unbound views. Mock or fixture the bound run metadata and web inventory, then assert the launcher derives the required closure from the selected view, creates a snapshot under the shared read lock, validates the manifest/index/shell/assets/source hashes, starts serving only after validation, and emits one JSON ready record containing an absolute URL, run id, view, snapshot path, and manifest binding.

- [ ] **Step 2: Implement bound run/view resolution**

Parse the strict arguments, resolve the selected published run/view through the existing compiler publication/open-collection contracts, derive the exact dist and local-source paths rather than accepting caller-provided paths, and pass the run, route, publication/action/output hashes, and collection book keys into `createVerifiedPublishedSnapshot`.

- [ ] **Step 3: Implement readiness checks from snapshot bytes**

Before emitting ready, require the verified snapshot manifest to match run/view/hash bindings, require `dist/index.html`, every `web-assets` inventory entry, the selected view data file, and at least one `local-sources` file. Recompute each `sha256` from the snapshot bytes and each projection `sourceSha256` from the bound source bytes captured under the lock. Probe the returned HTTP origin for the shell, selected view data, necessary assets, and bound source URL; require successful responses and absolute URLs. Close the server and fail without a ready record if any check fails.

- [ ] **Step 4: Run launcher tests**

Run: `npx vitest run scripts/serve-published-collection.test.ts packages/compiler/src/publication/snapshot-closure.test.ts packages/compiler/src/publication/serve-snapshot.test.ts`

Expected: PASS.

### Task 5: Full requested verification and commit

**Files:**
- Verify: all files changed in Tasks 1–4

- [ ] **Step 1: Run targeted Task 10 regression tests**

Run: `npx vitest run packages/compiler/src/publication/snapshot-closure.test.ts packages/compiler/src/publication/serve-snapshot.test.ts packages/web/src/build/published-dist-server.test.ts scripts/serve-published-collection.test.ts`

Expected: PASS.

- [ ] **Step 2: Run typecheck and eslint**

Run: `npm run typecheck`

Expected: exit code 0.

Run: `npm run lint`

Expected: exit code 0.

- [ ] **Step 3: Inspect the final diff**

Run: `git diff --check && git diff --stat && git diff -- packages/compiler/src/publication packages/web/src/build/published-dist-server.ts scripts/serve-published-collection.ts scripts/serve-published-collection.test.ts package.json`

Expected: only Task 10 immutable snapshot launcher changes; no Task 11 files or unrelated worktree edits.

- [ ] **Step 4: Commit the implementation**

```fish
git add packages/compiler/src/publication/snapshot-closure.ts packages/compiler/src/publication/snapshot-closure.test.ts packages/compiler/src/publication/serve-snapshot.ts packages/compiler/src/publication/serve-snapshot.test.ts packages/web/src/build/published-dist-server.ts scripts/serve-published-collection.ts scripts/serve-published-collection.test.ts package.json docs/superpowers/plans/2026-08-17-task-10-immutable-published-snapshot-launcher.md
git commit -m "fix: complete immutable published snapshot launcher"
```

Expected: a new commit with the exact requested Conventional Commit subject.

