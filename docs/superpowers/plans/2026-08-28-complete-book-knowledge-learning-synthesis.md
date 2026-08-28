# Complete Book Knowledge and Learning Synthesis Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build one reusable, source-backed knowledge baseline for every exact book file, then synthesize each Collection into a complete learning experience without profiles, shared mutable authority, or a publish step.

**Prerequisite:** Complete and accept [`2026-08-28-collection-isolated-direct-build-infrastructure.md`](./2026-08-28-collection-isolated-direct-build-infrastructure.md). This plan assumes immutable Parser packages, Collection-scoped builds, direct activation, self-contained Web runtime files, and the existing local-source boundary already work.

**Architecture:** A book source hash and Parser contract select an immutable Book Package. A generation request key combines that package with the complete Book Knowledge contract; it maps to the first sealed, validated result, whose content ID hashes its canonical output bytes. Collection synthesis consumes pinned book-knowledge IDs and produces an isolated build that normal `build` and `update` operations activate automatically after validation. Model omissions are assigned deterministically to book-specific areas and recorded for review. Existing UI routes consume adapters to the current runtime contracts, so this plan changes generated content rather than redesigning the interface.

**Tech Stack:** TypeScript, Zod, Node.js filesystem primitives, Vitest, React/Vite; Python 3.12 Parser managed by `uv`; existing agent-curation workflow and structured run-state protocol.

---

## Product and identity contract

### Source changes

- The SHA-256 of the complete user-provided book file is the only source-change test.
- An unchanged hash reuses the exact Book Package and book-knowledge result.
- A changed hash defaults to a complete reparse and complete book-knowledge regeneration.
- The workflow does not compute chapter, paragraph, edition, or semantic diffs.
- A user may explicitly choose `keep_previous` for that book; the new Collection build then remains pinned to the prior package and knowledge IDs. The new file is not silently treated as equivalent.

### One baseline, no profiles

- Remove `quick`, `standard`, and `deep` from public requests, stored configuration, CLI flags, schemas, prompts, and UI copy.
- The former deep-quality budget becomes the sole Book Knowledge contract.
- Book Knowledge is generated from one book only and is independent of any Collection theme.
- The same baseline may be reused by any number of Collections and optional focus views.

### Honest LLM addressing

```text
requestKey = hash(packageId + bookKnowledgeContractFingerprint)
knowledgeId = hash(canonical validated Book Knowledge bytes)

synthesisRequestKey = hash(sorted knowledgeIds + collectionSynthesisContractFingerprint + optional focus)
synthesisId = hash(canonical validated synthesis bytes)
```

- A request index maps a request key to the first successfully sealed content ID.
- Existing request mappings are immutable. Deliberate regeneration requires a new contract fingerprint.
- A content ID always names exact bytes; input hashes never masquerade as output hashes.

### Complete learning synthesis

For the selected books, the synthesis produces:

- a plain-language domain overview;
- a comprehensive theme catalog derived from the books;
- each book's role, strengths, boundaries, and unique material;
- agreements, complements, disagreements, sequences, and application relationships;
- source-backed topic, question, method-path, book-map, guide, and Skill projections;
- an optional user focus as an additional view, never as a filter on baseline coverage.

Every baseline node remains reachable. The model proposes placement, but any unplaced node is deterministically assigned to `《书名》特有内容`. Those assignments appear in `review.json`; they do not fail the build. Missing nodes, unknown references, invalid evidence, or unreachable nodes after fallback remain hard failures.

## Immutable library layout

```text
library/
├── sources/<sourceSha256>/original.<ext>
├── book-packages/<packageId>/...
├── book-knowledge/
│   ├── requests/<requestKey>.json       # immutable requestKey -> knowledgeId
│   └── objects/<knowledgeId>/...
└── collection-synthesis/
    ├── requests/<synthesisRequestKey>.json
    └── objects/<synthesisId>/...
```

Generated objects are local reusable inputs. Collection builds pin exact IDs and copy the required runtime projections into their own build. No deployed `dist/` path depends on `library/`.

### Task 1: Define complete Book Knowledge and synthesis schemas

**Files:**
- Create: `packages/schema/src/book-knowledge.ts`
- Create: `packages/schema/src/book-knowledge.test.ts`
- Create: `packages/schema/src/collection-synthesis.ts`
- Create: `packages/schema/src/collection-synthesis.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: Write failing identity and coverage tests**

```ts
it("separates request identity from generated bytes", () => {
  expect(bookKnowledgeRequestKeySchema.parse(REQUEST_KEY)).toBe(REQUEST_KEY);
  expect(bookKnowledgeIdSchema.parse(KNOWLEDGE_ID)).toBe(KNOWLEDGE_ID);
  expect(REQUEST_KEY).not.toBe(KNOWLEDGE_ID);
});

it("requires every final baseline node to be reachable", () => {
  const parsed = collectionSynthesisSchema.parse(completeSynthesis());
  expect(parsed.coverage.unreachableRefs).toEqual([]);
});
```

- [ ] **Step 2: Run tests and confirm missing modules**

Run: `npm test -- packages/schema/src/book-knowledge.test.ts packages/schema/src/collection-synthesis.test.ts`

Expected: FAIL because the schemas do not exist.

- [ ] **Step 3: Implement strict contracts**

`BookKnowledge` includes package identity, chapter digests, complete source-backed items keyed only by `itemKey`, book-local relations expressed as item-key pairs, evidence references, coverage counts, and generator provenance. It contains no Collection `bookKey`, Collection ID, or runtime node ID. `CollectionSynthesis` includes overview, theme catalog, book roles, cross-book relations, view descriptors, guides, Skill descriptor, coverage, and review data.

```ts
export const bookKnowledgeNodeRefSchema = z.object({
  knowledgeId: bookKnowledgeIdSchema,
  itemKey: semanticKeySchema,
}).strict();

export const synthesisCoverageSchema = z.object({
  baselineRefs: z.array(bookKnowledgeNodeRefSchema),
  placedRefs: z.array(bookKnowledgeNodeRefSchema),
  fallbackAssignedRefs: z.array(bookKnowledgeNodeRefSchema),
  unreachableRefs: z.array(bookKnowledgeNodeRefSchema).length(0),
}).strict();
```

Arrays used in hashes must declare canonical ordering. Evidence references point to immutable package anchors and may not contain copied full-book text. Runtime `nodeIdSchema` is intentionally absent from Book Knowledge and synthesis coverage; ADR 0006 assigns runtime ID derivation to the Collection adapter.

- [ ] **Step 4: Verify schemas and exports**

Run: `npm test -- packages/schema/src/book-knowledge.test.ts packages/schema/src/collection-synthesis.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```text
feat(schema): define complete book knowledge and synthesis contracts
```

### Task 2: Fingerprint the complete generation contracts

**Files:**
- Create: `packages/compiler/src/book-knowledge/contract.ts`
- Create: `packages/compiler/src/book-knowledge/contract.test.ts`
- Create: `packages/compiler/src/collection-synthesis/contract.ts`
- Create: `packages/compiler/src/collection-synthesis/contract.test.ts`
- Modify prompt-bundle loaders used by agent curation.

- [ ] **Step 1: Test every invalidation input**

Use table-driven tests that alter one field at a time and require a different fingerprint. The fingerprint input must include:

- schema version;
- hashes of the complete prompt bundle/tree for digest, node, relation, synthesis, and review work;
- provider and model ID;
- supported generation parameters, including temperature, seed, and token limits;
- generator implementation-contract version;
- evidence and source-reference contract version;
- output language and normalization rules;
- coverage policy and generation budget.

```ts
for (const mutation of CONTRACT_MUTATIONS) {
  expect(fingerprint(mutation(BASE_CONTRACT))).not.toBe(fingerprint(BASE_CONTRACT));
}
```

- [ ] **Step 2: Implement canonical contract hashing**

Reject unknown fields and absent prompt files. Normalize filesystem-independent prompt paths, sort maps and sets, and hash canonical JSON. Do not include timestamps, workspace paths, or run IDs.

- [ ] **Step 3: Prove prompt and model changes create new requests**

Run: `npm test -- packages/compiler/src/book-knowledge/contract.test.ts packages/compiler/src/collection-synthesis/contract.test.ts`

Expected: PASS, including changed prompt bytes and changed model ID.

- [ ] **Step 4: Commit**

```text
feat(compiler): fingerprint semantic generation contracts
```

### Task 3: Store LLM results with request keys and content IDs

**Files:**
- Create: `packages/compiler/src/semantic-library/store.ts`
- Create: `packages/compiler/src/semantic-library/store.test.ts`
- Modify: `packages/compiler/src/paths.ts`

- [ ] **Step 1: Test first-success-wins semantics**

```ts
it("reuses the sealed result for an existing request", async () => {
  const first = await store.seal(REQUEST_KEY, RESULT_A);
  const second = await store.seal(REQUEST_KEY, RESULT_A);
  expect(second).toEqual(first);
});

it("refuses different bytes for an existing request mapping", async () => {
  await store.seal(REQUEST_KEY, RESULT_A);
  await expect(store.seal(REQUEST_KEY, RESULT_B)).rejects.toThrow("request_result_conflict");
});
```

- [ ] **Step 2: Seal objects before publishing request mappings**

Validate and canonicalize output, derive its content ID, write to a temporary sibling, fsync, and rename. Only then create the request mapping with exclusive-create semantics. If another process won the race, verify its mapped object and reuse it; never overwrite it.

- [ ] **Step 3: Test interrupted writes and concurrent writers**

Run: `npm test -- packages/compiler/src/semantic-library/store.test.ts`

Expected: PASS; no mapping points to a partial or absent object.

- [ ] **Step 4: Commit**

```text
feat(compiler): add immutable semantic result library
```

### Task 4: Generate one complete book-local baseline

**Files:**
- Create: `packages/compiler/src/book-knowledge/generate.ts`
- Create: `packages/compiler/src/book-knowledge/generate.test.ts`
- Modify: `packages/compiler/src/agent-curation/chapter-digests.ts`
- Modify: `packages/compiler/src/agent-curation/book-maps.ts`
- Modify relevant prompts and fixtures.

- [ ] **Step 1: Lock Collection independence**

```ts
it("rejects collection and runtime identities in reusable Book Knowledge", () => {
  expect(bookKnowledgeSchema.safeParse({ ...bookKnowledge(), bookKey: "advantage" }).success).toBe(false);
  expect(bookKnowledgeSchema.safeParse({ ...bookKnowledge(), collectionId: COLLECTION_ID }).success).toBe(false);
  expect(bookKnowledgeNodeSchema.safeParse({ ...node(), nodeId: RUNTIME_NODE_ID }).success).toBe(false);
});
```

Collection names, local `bookKey` aliases, focuses, companion books, view requests, and runtime IDs must not enter Book Knowledge generation inputs or sealed output. Nodes expose `itemKey`; relations expose `fromItemKey` and `toItemKey`.

- [ ] **Step 2: Generate complete source-backed content**

Use the former deep-quality budget as the only budget. Process every eligible chapter, generate complete chapter digests and knowledge nodes, retain evidence anchors, infer book-local relations, and validate source coverage. Large books may be chunked operationally, but chunks seal into one Book Knowledge object.

- [ ] **Step 3: Reuse by request before invoking the model**

Resolve `requestKey`. On a hit, validate and return the mapped object. On a miss, generate, validate, and seal through Task 3.

- [ ] **Step 4: Verify generation and cache behavior**

Run: `npm test -- packages/compiler/src/book-knowledge/generate.test.ts packages/compiler/src/agent-curation/chapter-digests.test.ts packages/compiler/src/agent-curation/book-maps.test.ts`

Expected: PASS; the second identical request performs zero model calls.

- [ ] **Step 5: Commit**

```text
feat(compiler): generate reusable complete book knowledge
```

### Task 5: Remove quick, standard, and deep profiles

**Files:**
- Delete: `packages/schema/src/curation-profile.ts`
- Delete: `packages/schema/src/curation-profile.test.ts`
- Modify: generation-request and workflow-run schemas and tests.
- Modify: `packages/compiler/src/cli.ts`
- Modify: workflow bootstrap, request, prompt, and validation modules.
- Modify: Parser workflow adapter and tests if it receives profile fields.
- Modify: curation Skill instructions and fixtures.

- [ ] **Step 1: Make profile-bearing requests fail schema validation**

```ts
expect(generationRequestSchema.safeParse({ ...request(), profile: "deep" }).success).toBe(false);
```

- [ ] **Step 2: Remove profile branching and flags**

There is no compatibility alias and no implicit default profile. Replace profile-derived budgets with the sole Book Knowledge contract. Remove `--profile`, profile selection questions, profile status text, and profile-dependent hashes.

- [ ] **Step 3: Prove the vocabulary is gone**

Run: `rg -n "quick|standard|deep|curationProfile|--profile" packages parser .agents/skills/curate-book-collection`

Expected: no production matches referring to curation modes; historical docs and unrelated prose may remain.

- [ ] **Step 4: Run schema, compiler, Parser, and Skill tests**

Run: `npm test -- packages/schema packages/compiler && uv run --directory parser pytest -q`

Expected: PASS.

- [ ] **Step 5: Commit**

```text
refactor: remove collection generation profiles
```

### Task 6: Synthesize a learning-first Collection

**Files:**
- Create: `packages/compiler/src/collection-synthesis/generate.ts`
- Create: `packages/compiler/src/collection-synthesis/generate.test.ts`
- Create: `packages/compiler/src/collection-synthesis/coverage-fallback.ts`
- Create: `packages/compiler/src/collection-synthesis/coverage-fallback.test.ts`
- Create: `packages/compiler/src/collection-synthesis/identity-ledger.ts`
- Create: `packages/compiler/src/collection-synthesis/identity-ledger.test.ts`
- Modify: connection, presentation, guide, and Skill generation stages.

- [ ] **Step 1: Test full-input and optional-focus behavior**

```ts
it("considers every pinned baseline node even when focus is supplied", async () => {
  const result = await synthesize({ knowledge: BOOKS, focus: "僵局" });
  expect(result.coverage.baselineRefs).toEqual(allSortedKnowledgeNodeRefs(BOOKS));
  expect(result.views.some((view) => view.kind === "focus" && view.title.includes("僵局"))).toBe(true);
});
```

- [ ] **Step 2: Generate the complete learning model**

The model derives the overview, theme catalog, book roles, cross-book relations, and guided learning surfaces from all pinned Book Knowledge. A Collection request requires books and a display name; focus is optional and additive.

- [ ] **Step 3: Apply deterministic fallback before hard validation**

For every model-unplaced node reference, create or reuse a stable book-specific area keyed by the Collection book ID, assign the `{ knowledgeId, itemKey }` reference, and append it to `review.json.coverage.fallbackAssignedRefs`. Sort all assignments canonically.

```ts
const completed = assignUnplacedToBookSpecificAreas(modelResult, pinnedBooks);
assertEveryBaselineNodeReachable(completed);
```

Do not invent low-quality themes merely to reach zero omissions. Fail only when references are corrupt, evidence is invalid, or a node remains unreachable after deterministic fallback.

- [ ] **Step 4: Define the Plan B Collection-local identity ledger**

Book Knowledge objects need no ledger: immutable `knowledgeId` values prevent in-place mutation, and schema validation enforces unique item keys inside each object. The Collection runtime still needs a smaller tombstone ledger across its own Plan B builds. It records which runtime and Collection-synthesis keys are active or retired and rejects only reappearance of a retired key. An active key may advance to a new immutable `{ knowledgeId, itemKey }` binding in a later build; that change is auditable through the old/new build manifests and is not treated as an in-place mutation or ledger failure.

The first accepted Plan B candidate creates this ledger from its complete active runtime identity set with no retired entries. It never loads or validates against the legacy ledger. Every later ordinary Plan B build uses the current Plan B ledger as its predecessor.

```ts
it("starts Plan B identity history from the accepted candidate", () => {
  const next = initializePlanBIdentityLedger(candidateRuntimeIdentities());
  expect(next.previousLedgerId).toBeNull();
  expect(next.retiredKeys).toEqual([]);
  expect(next.activeBindings).toEqual(canonicalCandidateBindings());
});

it("rejects retired-key reuse in a later Plan B build", () => {
  const previous = planBLedgerWithRetiredKey("shared-ground");
  expect(() => advancePlanBIdentityLedger(previous, candidateUsing("shared-ground")))
    .toThrow("retired_identity_key_reused");
});

it("allows an active key to advance to a new immutable knowledge object", () => {
  const previous = planBLedgerWithActiveBinding("shared-ground", KNOWLEDGE_A);
  const next = advancePlanBIdentityLedger(previous, candidateBinding("shared-ground", KNOWLEDGE_B));
  expect(next.activeBindings["shared-ground"]!.knowledgeId).toBe(KNOWLEDGE_B);
});
```

- [ ] **Step 5: Verify semantic review and identity behavior**

Run: `npm test -- packages/compiler/src/collection-synthesis/generate.test.ts packages/compiler/src/collection-synthesis/coverage-fallback.test.ts packages/compiler/src/collection-synthesis/identity-ledger.test.ts`

Expected: PASS; an intentionally incomplete model response builds successfully with visible review entries, the first Plan B ledger has no legacy history, subsequent Plan B retired-key reuse fails, and an uninterrupted active key may advance to a new immutable knowledge binding.

- [ ] **Step 6: Commit**

```text
feat(compiler): synthesize complete collection learning models
```

### Task 7: Enforce whole-book hash invalidation

**Files:**
- Create: `packages/compiler/src/workflow/book-change-policy.ts`
- Create: `packages/compiler/src/workflow/book-change-policy.test.ts`
- Modify: collection build/update request schemas.
- Modify: workflow bootstrap and structured next-action handling.

- [ ] **Step 1: Test the three allowed decisions**

```ts
expect(planBookUpdate(previous, sameHash())).toEqual({ action: "reuse", packageId: previous.packageId });
expect(planBookUpdate(previous, changedHash())).toEqual({ action: "reparse_and_regenerate" });
expect(planBookUpdate(previous, changedHash(), "keep_previous")).toEqual({ action: "reuse_explicitly", packageId: previous.packageId });
```

- [ ] **Step 2: Implement hash-only change detection**

On changed bytes, disclose in the structured operation record that the complete book will be reparsed and regenerated, then proceed by default without a confirmation pause. A caller that wants old content must put the explicit `keep_previous` decision in the update request before generation starts. Do not inspect titles, chapters, anchors, or semantic similarity to infer partial reuse.

- [ ] **Step 3: Preserve the decision in the build manifest**

Record source hash, selected package/knowledge IDs, and whether reuse was automatic or explicitly requested. Never relabel the prior package as representing the new file.

- [ ] **Step 4: Run workflow tests**

Run: `npm test -- packages/compiler/src/workflow/book-change-policy.test.ts packages/compiler/src/workflow`

Expected: PASS.

- [ ] **Step 5: Commit**

```text
feat(compiler): rebuild books on whole-source hash changes
```

### Task 8: Project the new model into existing UI contracts

**Files:**
- Create: `packages/compiler/src/runtime/synthesis-adapter.ts`
- Create: `packages/compiler/src/runtime/synthesis-adapter.test.ts`
- Modify current runtime materializers.
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Test: `packages/compiler/src/workflow/direct-activation.test.ts`
- Modify Web loaders only where a new field is required.
- Test existing Overview, Explore, Book Map, Sources, and Skill pages.

- [ ] **Step 1: Test route and component compatibility**

The adapter maps domain overview and book roles to Overview data, themes and relations to Explore data, complete baselines to Book Map data, evidence anchors to Sources data, and generated guides/Skill to their current contracts. For each `{ knowledgeId, itemKey }` reference, it resolves the Collection's pinned book entry and derives the existing runtime ID from that entry's local `bookKey + itemKey`; reusable semantic objects never receive the runtime ID.

```ts
expect(routesFor(adapt(synthesis))).toEqual(EXISTING_CANONICAL_ROUTES);
```

- [ ] **Step 2: Keep visual structure unchanged**

Do not redesign layouts, overlays, legends, navigation, or interaction in this task. Add only data fields that existing pages genuinely need. Existing responsive behavior and accessibility remain the acceptance oracle.

- [ ] **Step 3: Preserve the source boundary**

Sources loaders resolve the pinned `packageId` through the local-only package/source server introduced in Plan A. `dist/` includes evidence metadata and locators, never full original book text. A production static build remains independently deployable except for the explicitly local Sources feature.

- [ ] **Step 4: Preserve automatic activation for ordinary operations**

After synthesis, fallback, schema, evidence, and runtime validation pass, ordinary `build` and `update` operations use Plan A's activation transaction and return `completed`. They never return a review or publish action.

```ts
it("activates an ordinary learning build without a review action", async () => {
  const result = await buildCollection(learningRequest());
  expect(result).toMatchObject({ status: "completed", nextAction: null, buildId: expect.any(String) });
  expect((await readCurrentPointer(ROUTE)).buildId).toBe(result.buildId);
});
```

- [ ] **Step 5: Run runtime, workflow, and page tests**

Run: `npm test -- packages/compiler/src/runtime/synthesis-adapter.test.ts packages/compiler/src/workflow/direct-activation.test.ts packages/web/src/pages packages/web/src/explore`

Expected: PASS with existing canonical URLs and snapshots except intentional content changes.

- [ ] **Step 6: Commit**

```text
feat(web): consume complete collection learning synthesis
```

### Task 9: Rebuild existing Collections through a temporary experiment gate

**Files:**
- Create: `packages/compiler/src/migration/import-baseline-seeds.ts`
- Create: `packages/compiler/src/migration/import-baseline-seeds.test.ts`
- Temporarily create, then delete: `packages/compiler/src/migration/rebuild-experiment-cli.ts`
- Temporarily create, then delete: `packages/schema/src/rebuild-experiment.ts`
- Create: `docs/acceptance/complete-book-knowledge-learning-synthesis.md`
- Modify during the experiment, then restore: compiler CLI command registration.

- [ ] **Step 1: Keep import deliberately narrow**

Import current source-backed book-local nodes only as optional protected seed candidates. Do not migrate old views, guides, relation layouts, receipts, publication state, or legacy authority/identity locks. In particular, never validate the new model-generated item-key namespace against legacy retired keys. Do not invoke the model during import.

- [ ] **Step 2: Build new baselines and synthesis normally**

For each existing Collection, ingest current source files, generate or reuse complete Book Knowledge, then synthesize a new isolated candidate build. After the candidate passes normal validation, initialize the fresh Plan B Collection-local ledger defined in Task 6 from that candidate's complete active runtime identity set; its predecessor and retired-key set are empty. Do not require byte-for-byte comparison with legacy semantic output; ADR 0003 intentionally changes representation and coverage.

- [ ] **Step 3: Require product review only in `rebuild-experiment`**

The temporary `rebuild-experiment` command builds without changing `current.json` and returns its own structured result:

```json
{
  "status": "needs_input",
  "nextAction": "review_rebuild_experiment",
  "candidateBuildId": "build_..."
}
```

The current pointer and current UI remain unchanged until explicit acceptance atomically activates this one-time migration candidate and its fresh Plan B ledger. The legacy ledger stays attached to the archived legacy authority/build and is never merged into the new ledger. Rejection leaves the candidate available for diagnosis and allows a new contract fingerprint to create a new request. This state is not added to the ordinary `build`/`update` path: normal successful builds continue to activate automatically and return `completed`.

- [ ] **Step 4: Record acceptance, not legacy equivalence**

Review domain overview, theme completeness, book roles, relation usefulness, fallback assignments, source links, and all existing UI surfaces. Record the tested build IDs and findings in the acceptance document.

Also prove that a candidate item key colliding with a legacy retired key does not fail the experiment, while retiring and then reusing a key across two subsequent Plan B builds does fail. Record the archived legacy ledger hash and the fresh Plan B ledger hash separately.

- [ ] **Step 5: Retire the experiment gate after migration acceptance**

After all existing Collections have accepted or rejected their experimental candidates, remove `rebuild-experiment` from the CLI, delete its result schema and temporary wrapper, and prove the production workflow exposes only `building`, `needs_input`, `completed`, and `failed`. Keep the generic seed importer only if a test or documented recovery workflow still calls it.

Run: `rg -n "review_rebuild_experiment|rebuild-experiment|awaiting_input" packages parser .agents/skills/curate-book-collection`

Expected: no production matches after the experiment evidence has been recorded.

- [ ] **Step 6: Commit**

```text
feat(migration): rebuild existing collections through reviewed experiments
```

### Task 10: Add explicit retention and safe mark-sweep GC

**Files:**
- Create: `packages/compiler/src/library/retention.ts`
- Create: `packages/compiler/src/library/retention.test.ts`
- Create: `packages/compiler/src/library/gc.ts`
- Create: `packages/compiler/src/library/gc.test.ts`
- Create: `packages/compiler/src/workflow/operation-liveness.ts`
- Create: `packages/compiler/src/workflow/operation-liveness.test.ts`
- Modify: compiler CLI and help tests.

- [ ] **Step 1: Define roots before deletion**

GC roots include every retained Collection build: current, previous, pinned, and any build not explicitly pruned. They also include live candidates, resumable operations, and request mappings that are still retained. The default retention policy keeps all builds.

Operation records define candidate liveness; directory age alone never does. A workflow with `status: needs_input` remains a root until explicit resume or abandon. A workflow with `status: building` is a root while its lease is valid or recovery owns it. An expired lease must first be recovered or atomically changed to `status: failed` with a separate `disposition: abandoned`; `abandoned` is never introduced as a fifth workflow status. Only failed-and-abandoned or explicitly pruned operations become eligible after the configured retention period.

```ts
export const operationLivenessSchema = z.object({
  operationId: z.string().min(1),
  workflowStatus: z.enum(["building", "needs_input", "completed", "failed"]),
  disposition: z.enum(["active", "abandoned"]),
  leaseExpiresAt: z.string().datetime({ offset: true }).nullable(),
  updatedAt: z.string().datetime({ offset: true }),
}).strict();
```

- [ ] **Step 2: Make build pruning explicit and guarded**

`prune-builds` defaults to dry-run, refuses current/pinned/in-progress builds, and requires an explicit retention choice for deletion. Pruning a build precedes library GC and produces a machine-readable manifest of removed references.

- [ ] **Step 3: Implement mark-sweep for generated objects**

`gc-library --dry-run` walks the remaining roots, marks package, knowledge, and synthesis IDs, and reports unreferenced generated objects. Deletion requires a second explicit command. Remove a request mapping only in the same transaction that removes its unreferenced object.

- [ ] **Step 4: Never automatically delete original sources**

`library/sources/` is excluded from automatic GC. Any future source deletion requires a separate command, exact hash target, reverse-reference proof, and explicit confirmation.

- [ ] **Step 5: Test retained-history safety**

```ts
it("keeps objects referenced only by a retained previous build", async () => {
  const report = await gcDryRun(fixtureWithPreviousBuildOnlyReference());
  expect(report.deletableKnowledgeIds).not.toContain(PREVIOUS_KNOWLEDGE_ID);
});

it("keeps a needs_input candidate until explicit abandon", async () => {
  const waiting = operation({ workflowStatus: "needs_input", disposition: "active", leaseExpiresAt: null });
  expect((await gcDryRun(fixtureWithOperation(waiting))).rootOperationIds).toContain(waiting.operationId);
});

it("does not keep a crashed candidate forever", async () => {
  const expired = operation({ workflowStatus: "building", leaseExpiresAt: PAST_TIME });
  await expect(gcDryRun(fixtureWithOperation(expired))).rejects.toThrow("operation_recovery_required");
  const abandoned = await markAbandonedAfterRecovery(expired);
  expect(abandoned).toMatchObject({ workflowStatus: "failed", disposition: "abandoned" });
  expect((await gcDryRun(fixtureWithOperation(abandoned))).blockedOperationIds).toEqual([]);
});
```

Run: `npm test -- packages/compiler/src/library/retention.test.ts packages/compiler/src/library/gc.test.ts packages/compiler/src/workflow/operation-liveness.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```text
feat(compiler): add explicit build retention and library gc
```

### Task 11: Run full acceptance on clean implementation commits

**Files:**
- Modify: `docs/acceptance/complete-book-knowledge-learning-synthesis.md`
- Modify stable product and architecture docs where the old behavior is described.

- [ ] **Step 1: Commit all implementation and stable documentation first**

Run: `git status --short`

Expected: only intentionally generated acceptance evidence may remain uncommitted.

- [ ] **Step 2: Run complete automated verification**

Run: `npm test`

Run: `npm run typecheck`

Run: `npm run build`

Run: `uv run --directory parser pytest -q`

Expected: PASS on one clean implementation commit. Record that commit SHA as `testedImplementationCommit`.

- [ ] **Step 3: Run end-to-end product acceptance**

For at least one unchanged-source reuse, one new Collection using existing books, and one changed-source rebuild:

- confirm the structured workflow states and absence of publish;
- inspect overview, comprehensive themes, book roles, cross-book relationships, Book Map, Sources, guides, and Skill;
- confirm optional focus adds a view without hiding baseline content;
- confirm fallback nodes are reachable and listed in review;
- confirm existing Collections remain visible while the temporary `rebuild-experiment` candidate awaits review;
- confirm a normal post-migration `build` activates directly and returns `completed` without a review or publish action;
- verify keyboard, responsive rail/sheet, zoom, and source-link behavior already covered by the current UI.

- [ ] **Step 4: Verify deploy and copyright boundaries**

Search the production output for original chapter text and `library/` links; both must be absent. Confirm `dist/` is made of real files and can be served without the build workspace. Separately confirm local Sources works through the local-only source root.

- [ ] **Step 5: Exercise dry-run retention and GC**

Confirm a previous retained build protects its semantic objects, an in-progress candidate protects its inputs, and original source bytes never appear in the deletion set.

- [ ] **Step 6: Commit acceptance evidence**

The evidence document records `testedImplementationCommit`; the evidence-only commit may follow it.

```text
docs: record learning synthesis acceptance
```

## Final acceptance conditions

- Each exact source file has one reusable complete Book Knowledge result per exact generation contract.
- Same source/package/contract requests reuse an immutable mapped result without another model call.
- Changed source bytes default to whole-book reparse and regeneration; only explicit user choice retains the old package.
- No quick, standard, or deep mode exists in production interfaces or stored requests.
- A Collection can be created from name plus books; AI derives its full learning structure.
- Optional focus creates an extra view and never narrows baseline generation or coverage.
- Every baseline node is reachable after deterministic fallback, and fallback assignments are reviewable rather than build-blocking.
- LLM request keys and output content IDs are distinct and immutable.
- The Plan B cutover archives the legacy ledger and atomically activates a fresh Collection-local ledger derived from the accepted candidate; later Plan B builds enforce continuity only against that new history.
- Existing UI routes and visual interaction remain usable through runtime adapters.
- Only the temporary existing-Collection `rebuild-experiment` requires explicit acceptance; after it is retired, normal successful builds activate automatically without review or publish.
- GC cannot remove data referenced by retained builds or active candidates and never automatically removes original sources.
- Automated and manual acceptance records identify the exact clean implementation commit tested.
