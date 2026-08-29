# Collection-Isolated Direct Build Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Isolate every Collection's mutable authority and successful outputs, remove the user-visible publish step, and preserve current curation semantics and Web behavior byte-for-byte where representation permits.

**Architecture:** Immutable source files and Parser packages live in a shared local library. Each Collection owns immutable builds plus one active pointer; a crash-recoverable activation transaction switches the pointer, self-contained `dist` files, local-only source shards, and the installed Skill together. This plan deliberately retains the current node/profile/view semantics so infrastructure can be accepted independently of later LLM changes.

**Tech Stack:** Python 3.12 Parser managed by `uv`; TypeScript, Zod, Node.js filesystem primitives, Vitest, React/Vite.

---

## Target layout and invariants

```text
library/
├── sources/<sourceSha256>/original.<ext>
└── book-packages/<packageId>/...

compiled/collections/<collectionId>/builds/<buildId>/
    ├── build-manifest.json
    ├── authority/                 # current curation semantics, scoped to this Collection
    ├── runtime/                   # self-contained Web data for this Collection
    └── skill/                     # complete installable Skill tree

collections/<routeKey>/
└── current.json                   # local route pointer: collectionId + buildId + manifestHash

.work/activation/<operationId>/
└── local-sources/                 # temporary mirror derived from pinned packages
```

- `library/` is immutable and local-only.
- Existing profiles and semantic generation contracts remain unchanged in this plan.
- A build directory is immutable after sealing.
- A build manifest pins exact `packageId` values; build directories never retain copied full-text chapter shards.
- The sealed build is Collection authority; route-scoped `current.json` selects it. `dist/`, root
  `local-sources/`, and `.agents/skills/` are replaceable mirrors. Compatibility book aliases are
  emitted only when one active Collection uniquely owns that `bookKey`.
- Activation never validates or mutates another Collection build body.
- `dist/` contains real files, never symlinks, and remains independently deployable.
- Full original text remains outside `dist/`; current `/local-sources/...` Web URLs remain valid.
- No command returns `ready_to_publish` or requires a subsequent publish action.

### Task 1: Define isolated storage contracts

**Files:**
- Create: `packages/schema/src/collection-storage.ts`
- Create: `packages/schema/src/collection-storage.test.ts`
- Modify: `packages/schema/src/index.ts`

- [x] **Step 1: Write failing schema tests**

```ts
it("binds one current pointer to exact build bytes", () => {
  expect(collectionCurrentPointerSchema.parse(pointer())).toEqual(pointer());
  expect(collectionCurrentPointerSchema.safeParse({ ...pointer(), manifestHash: "bad" }).success).toBe(false);
});

it("keeps source and package identity explicit", () => {
  const book = collectionBuildBookSchema.parse(buildBook());
  expect(book.sourceSha256).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(book.packageId).toMatch(/^pkg_[0-9a-f]{64}$/);
});
```

- [x] **Step 2: Run the test and confirm failure**

Run: `npm test -- packages/schema/src/collection-storage.test.ts`

Expected: FAIL because the module does not exist.

- [x] **Step 3: Implement strict contracts**

```ts
export const packageIdSchema = z.string().regex(/^pkg_[0-9a-f]{64}$/);
export const collectionBuildIdSchema = z.string().regex(/^build_[0-9a-f]{64}$/);

export const collectionCurrentPointerSchema = z.object({
  schemaVersion: z.literal(1),
  collectionId: collectionIdSchema,
  routeKey: routeKeySchema,
  buildId: collectionBuildIdSchema,
  manifestHash: sha256Schema,
}).strict();
```

`collectionBuildManifestSchema` must include sorted book/package references, the unchanged curation descriptor fingerprint, hashes for `authority`, `runtime`, and `skill`, and validation results. It does not hash or own a durable `local-sources` tree: the active mirror is derived from its pinned packages. `buildId` hashes canonical manifest content plus owned artifact tree hashes; timestamps are excluded.

- [x] **Step 4: Export and verify**

Run: `npm test -- packages/schema/src/collection-storage.test.ts && npm run typecheck`

Expected: PASS.

- [x] **Step 5: Commit**

```text
feat(schema): define isolated collection storage contracts
```

### Task 2: Store immutable source and Parser packages

**Files:**
- Create: `packages/compiler/src/collection-storage/paths.ts`
- Create: `packages/compiler/src/collection-storage/source-library.ts`
- Create: `packages/compiler/src/collection-storage/source-library.test.ts`
- Modify: `parser/books_to_kg/package_writer.py`
- Modify: `parser/books_to_kg/workflow_adapter.py`
- Test: `parser/tests/test_package_writer.py`
- Test: `parser/tests/test_workflow_adapter.py`

- [x] **Step 1: Test exact reuse and changed-source isolation**

```ts
it("reuses exact source and parser inputs", async () => {
  const first = await ingestSourcePackage(input);
  const second = await ingestSourcePackage(input);
  expect(second.packageId).toBe(first.packageId);
  expect(await treeHash(second.packageRoot)).toBe(await treeHash(first.packageRoot));
});

it("does not overwrite an old package when source bytes change", async () => {
  const oldPackage = await ingestSourcePackage(input);
  const newPackage = await ingestSourcePackage({ ...input, sourceBytes: CHANGED_BYTES });
  expect(newPackage.packageId).not.toBe(oldPackage.packageId);
  expect(await treeHash(oldPackage.packageRoot)).toBe(oldPackage.treeHash);
});
```

- [x] **Step 2: Implement contained paths and durable sealing**

```ts
export function parserPackageRequestKey(sourceSha256: string, parserFingerprint: string): string {
  return createHash("sha256").update(`${sourceSha256}\0${parserFingerprint}`).digest("hex");
}
```

Copy the original into `library/sources/<sourceSha256>/` and Parser output into a temporary sibling of `library/book-packages/<packageId>`. Validate and fsync before rename. Existing identical packages are cache hits; different bytes at an existing ID are corruption.

- [x] **Step 3: Return the package reference through the Python adapter**

The adapter response includes `sourceSha256`, `parserFingerprint`, `packageId`, and workspace-relative package root. Ready/blocked format behavior does not change.

- [x] **Step 4: Run Parser and compiler tests**

Run: `uv run --directory parser pytest tests/test_package_writer.py tests/test_workflow_adapter.py -q`

Run: `npm test -- packages/compiler/src/collection-storage/source-library.test.ts`

Expected: PASS.

- [x] **Step 5: Commit**

```text
feat(parser): retain immutable source packages for collections
```

### Task 3: Build Collection-scoped authority candidates without semantic changes

**Files:**
- Create: `packages/compiler/src/collection-storage/build-store.ts`
- Create: `packages/compiler/src/collection-storage/build-store.test.ts`
- Modify: `packages/compiler/src/paths.ts`
- Modify: `packages/compiler/src/workflow/bootstrap-curation.ts`
- Modify: `packages/compiler/src/agent-curation/stage-request.ts`
- Modify: `packages/compiler/src/agent-curation/candidate-validation.ts`
- Modify corresponding tests.

- [x] **Step 1: Test writable isolation**

```ts
it("writes every semantic candidate below one collection operation", async () => {
  const candidate = await createCollectionCandidate(root, ROUTE, OPERATION_ID);
  await candidate.writeBookFile("advantage", "book-map.yaml", BOOK_MAP);
  expect(candidate.absolutePath).toContain(`.work/collection-builds/${OPERATION_ID}/candidate`);
  expect(await exists(join(root, "curation/books/advantage/book-map.yaml"))).toBe(false);
});
```

- [x] **Step 2: Add the sole path constructors**

```ts
export function collectionCandidateRoot(workspaceRoot: string, operationId: string): string {
  return containedJoin(workspaceRoot, ".work", "collection-builds", operationId, "candidate");
}
```

Book and Collection authority live under the candidate's `authority/` subtree. Agent allowlists use these constructors and cannot write global `curation/books/` or another Collection.

- [x] **Step 3: Preserve current curation semantics**

Use the current Chapter Digest, Book Map, promotion, connection, presentation, guide, and quality contracts unchanged. Do not remove profiles or change prompts in this plan. Existing authority may seed a candidate through Task 7, but new writes are Collection-scoped.

- [x] **Step 4: Run focused tests**

Run: `npm test -- packages/compiler/src/collection-storage/build-store.test.ts packages/compiler/src/agent-curation packages/compiler/src/workflow/bootstrap-curation.test.ts`

Expected: PASS and no production candidate write targets global book authority.

- [x] **Step 5: Commit**

```text
refactor(compiler): scope curation candidates to collections
```

### Task 4: Convert publication transactions into activation transactions

**Files:**
- Create: `packages/compiler/src/activation/transaction.ts`
- Create: `packages/compiler/src/activation/transaction.test.ts`
- Modify from: `packages/compiler/src/publication/transaction.ts`
- Modify: `packages/schema/src/publication.ts`
- Modify corresponding crash-holder tests.

- [x] **Step 1: Lock crash recovery for non-empty directory targets**

```ts
it("restores all old mirrors when activation dies after skill backup", async () => {
  await expect(runActivation({ onStep: failAt("target:skill:backup_rename") })).rejects.toThrow();
  await recoverActivation(root);
  expect(await treeHash(SKILL_TARGET)).toBe(OLD_SKILL_HASH);
  expect(await readCurrent(root, ROUTE)).toEqual(OLD_POINTER);
});
```

- [x] **Step 2: Retain backup/promote/recovery and remove publication vocabulary**

Activation targets are `collection-current`, `dist`, `local-sources`, and `skill`. Keep the durable journal, destination-to-backup rename, candidate promotion, rollback, recovery, and fsync behavior. This mechanism, not a direct rename over a non-empty directory, updates `.agents/skills/<skillName>`.

- [x] **Step 3: Validate one non-overlapping target set**

Reject symlinks inside candidate output and overlapping target paths. Candidate `dist`, derived `local-sources`, and Skill trees must already be complete before the journal becomes active. The derived source candidate lives below `.work/activation/<operationId>/`, not inside the immutable Collection build.

- [x] **Step 4: Run fault-injection tests**

Run: `npm test -- packages/compiler/src/activation/transaction.test.ts`

Expected: PASS at every preexisting transaction crash point.

- [x] **Step 5: Commit**

```text
refactor(compiler): replace publication transaction with build activation
```

### Task 5: Materialize self-contained Web, Sources, and Skill mirrors

**Files:**
- Create: `packages/compiler/src/collection-storage/materialize-current.ts`
- Create: `packages/compiler/src/collection-storage/materialize-current.test.ts`
- Modify: `packages/compiler/src/emit-dist-index.ts`
- Modify: `packages/compiler/src/emit-local-sources.ts`
- Modify: `packages/compiler/src/emit-dist-skills.ts`
- Modify: `packages/web/src/build/published-dist-server.ts`
- Test: `packages/web/src/pages/SourceBrowserPage.test.tsx`

- [x] **Step 1: Test real-file projection and copyright separation**

```ts
it("copies deployable runtime and keeps full text local", async () => {
  await materializeActivationCandidate(input);
  expect(await containsSymlink(candidateDist)).toBe(false);
  expect(await exists(join(candidateDist, "data", "collections", ROUTE, "collection.json"))).toBe(true);
  expect(await exists(join(candidateLocalSources, "books", BOOK, "chapters", "ch01.json"))).toBe(true);
  expect(await exists(join(sealedCollectionBuild, "local-sources"))).toBe(false);
  expect(await containsFullChapterText(candidateDist)).toBe(false);
});
```

- [x] **Step 2: Copy runtime files into a complete dist candidate**

Never use `copy or link`: copy canonical runtime and Skill-browser files so `dist/` can be deployed without `library/`, `collections/`, or filesystem link preservation.

- [x] **Step 3: Rebuild the existing local-sources contract from packages**

Generate the current `local-sources/index.json`, `books/<bookKey>/index.json`, and chapter shards from the Collection build's pinned package references into `.work/activation/<operationId>/local-sources/`. Preserve `/local-sources/...` URLs and version fingerprints. Activation promotes this replaceable mirror to root `local-sources/`; neither the temporary tree nor active mirror is part of the immutable build, deployment, or Git.

- [x] **Step 4: Build the complete Skill candidate**

Copy the build-local Skill tree into the activation candidate. Task 4 replaces the non-empty installed Skill directory through backup/promote/recovery; no symlink contract is introduced.

- [x] **Step 5: Run Compiler and Web tests**

Run: `npm test -- packages/compiler/src/collection-storage/materialize-current.test.ts packages/web/src/pages/SourceBrowserPage.test.tsx packages/web/src/build/published-dist-server.test.ts`

Expected: PASS with unchanged Web source paths.

- [x] **Step 6: Commit**

```text
feat(runtime): materialize isolated collection consumption mirrors
```

### Task 6: Complete builds automatically and remove the publish action

**Files:**
- Modify: `packages/schema/src/workflow-run.ts`
- Modify: `packages/schema/src/workflow-run.test.ts`
- Create: `packages/compiler/src/workflow/direct-activation.ts`
- Create: `packages/compiler/src/workflow/direct-activation.test.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `parser/books_to_kg/cli.py`
- Modify corresponding tests.

- [x] **Step 1: Test the simplified terminal response**

```ts
expect(projectWorkflowRun(completedRun)).toEqual({
  operation: "update",
  status: "completed",
  nextAction: null,
  collectionRouteKey: ROUTE,
  buildId: BUILD_ID,
  path: `/collections/${ROUTE}`,
});
```

- [x] **Step 2: Replace publication states**

Replace `ready_to_publish`, precommit intent, publication receipt, and `published` with terminal `completed`. Keep existing internal curation pauses but project them as `building` or `needs_input`.

- [x] **Step 3: Activate after current quality review**

Seal the candidate build, materialize all mirrors, execute the activation transaction, and return `completed`. Failure before transaction completion recovers old mirrors and old pointer.

- [x] **Step 4: Delete the publish command grammar**

`compile publish` becomes an unknown command. `build` and `update --resume` perform activation themselves. Opening the completed route remains a separate declarative UI action, not a publication step.

- [x] **Step 5: Run workflow tests**

Run: `npm test -- packages/schema/src/workflow-run.test.ts packages/compiler/src/workflow packages/compiler/src/compile/cli.test.ts`

Run: `uv run --directory parser pytest tests/test_cli.py -q`

Expected: PASS; no active response contains `ready_to_publish` or `nextAction: publish`.

- [x] **Step 6: Commit**

```text
refactor(workflow): activate successful collection builds directly
```

### Task 7: Import legacy authority as seeds

**Files:**
- Create: `packages/compiler/src/migration/import-legacy-seeds.ts`
- Create: `packages/compiler/src/migration/import-legacy-seeds.test.ts`
- Create: `packages/schema/src/legacy-seed-import.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Create: `docs/acceptance/collection-isolation-seed-import.md`

- [x] **Step 1: Test one-way, non-semantic import**

```ts
it("copies legacy semantics without running an LLM", async () => {
  const result = await importLegacySeeds(root, ROUTE);
  expect(result.llmInvocationCount).toBe(0);
  expect(result.routeKey).toBe(ROUTE);
  expect(result.bookKeys).toEqual(LEGACY_BOOK_KEYS);
});
```

- [x] **Step 2: Record a minimal import manifest**

Persist route, Collection ID/name, Skill name, source hashes, package IDs, copied legacy authority tree hash, resulting build ID, and import time. Do not implement legacy-to-new semantic field comparison or a second migration state machine.

- [x] **Step 3: Use the normal build and activation machinery**

Copy tracked legacy curation into the candidate's `authority/`, compile with unchanged semantics, and activate through Tasks 4–6. The importer refuses to overwrite an existing isolated Collection; rerunning an already recorded identical import returns the recorded build.

- [x] **Step 4: Verify current public behavior**

Compare current and imported Collection name, route, book list, runtime node/edge/source hashes, view keys, local-source quote hashes, and Skill file hashes. This comparison is valid because Plan A intentionally preserves every book's `bookKey` and semantic `itemKey`: `deriveNodeId(scope, itemKey)` computes runtime IDs directly, while the identity ledger only rejects reuse of retired keys and is not an ID input. Do not add ID-translation compatibility code. Keep the legacy tree until all three Collections pass.

- [x] **Step 5: Run import tests**

Run: `npm test -- packages/compiler/src/migration/import-legacy-seeds.test.ts`

Expected: PASS for the three-Collection shape, shared books, idempotent identical rerun, and activation recovery.

- [x] **Step 6: Commit**

```text
feat(migration): import legacy collections as isolated seeds
```

### Task 8: Remove obsolete global authority and publisher code

**Files:**
- Delete publication-only modules after moving reusable transaction/runtime helpers.
- Delete: `packages/schema/src/workflow-publication-receipt.ts`
- Modify: `packages/compiler/src/paths.ts`
- Modify: `docs/product/product-spec.md`
- Modify: `.agents/skills/curate-book-collection/SKILL.md`

- [x] **Step 1: Prove production callers are gone**

Run: `rg -n 'ready_to_publish|nextAction.*publish|compile publish|publicationPrecommitIntent|workflowPublicationReceipt|CURATION_BOOKS_DIR' packages parser scripts`

Expected: matches only in explicitly named legacy seed fixtures.

- [x] **Step 2: Remove publication-only code**

Delete publisher, publication locks, publication receipts, repo-wide authority inventory, and publication overlay. Retain portable-budget and runtime compilation under responsibility-named modules. Retain the activation transaction created in Task 4.

During Plan A, each isolated Collection retains its imported identity-ledger history and continues to reject retired-key reuse within that Collection. Removing the global ledger intentionally removes cross-Collection detection of the same retired key; this accepted boundary is recorded in ADR 0006. Plan B does not carry this legacy history into its new item-key namespace: ADR 0007 defines the one-time ledger reset at semantic cutover.

- [ ] **Step 3: Retire global mutable book authority recoverably**

After seed-import acceptance, move `curation/books/` and superseded Collection authority into a dated workspace archive excluded from runtime lookup. Do not recursively delete the only copy. Record the archive tree hash in the acceptance document.

- [x] **Step 4: Update workflow documentation**

The Skill follows `building`, `needs_input`, `completed`, and `failed`; it never invokes a publisher. Product documentation states that `dist` and `local-sources` are mirrors and that semantic behavior remains the preexisting behavior until Plan B.

- [ ] **Step 5: Run full checks**

Run: `npm run typecheck && npm run lint && npm test`

Run: `uv run --directory parser pytest -q`

Expected: PASS.

- [x] **Step 6: Commit**

```text
refactor: remove publisher and global mutable book authority
```

### Task 9: Infrastructure end-to-end acceptance

**Files:**
- Create: `packages/compiler/src/workflow/collection-isolation.e2e.test.ts`
- Modify: `docs/acceptance/collection-isolation-seed-import.md`

- [x] **Step 1: Test isolation and failure safety**

Cover same-package reuse by two Collections, one-Collection update with another byte-for-byte unchanged, crash recovery at every activation target, failed build preserving the old page, direct completion without publish, and restore of the previous build.

- [ ] **Step 2: Test unchanged consumer behavior**

Open the Collection list, overview, Book Map, Explore views, Sources, and Skill pages for every imported Collection. Verify existing routes and `/local-sources` paths without UI component redesign.

- [ ] **Step 3: Run regression on a clean implementation commit**

Run: `npm run typecheck`

Run: `npm run lint`

Run: `npm test`

Run: `uv run --directory parser pytest -q`

Run: `npm run build`

Expected: all commands PASS.

- [ ] **Step 4: Record tested commit and results**

The acceptance document records the clean implementation commit, commands, routes, build IDs, archive tree hash, and pass/fail result. Commit evidence separately:

```text
test: record collection isolation acceptance
```

---

## Completion conditions

- Current UI and semantic outputs remain unchanged.
- Each Collection has isolated immutable builds and one active pointer.
- Exact source/Parser packages are shared immutably.
- Successful build/update activates automatically without publish.
- `dist` is self-contained; build manifests pin packages and full source text is derived only into the separately served active `local-sources` mirror, never retained per build.
- Installed Skills update through crash-recoverable activation, not invalid directory replacement.
- Legacy authority is archived only after seed import and acceptance.
- Plan B can create experimental semantic builds without affecting current Collections.
