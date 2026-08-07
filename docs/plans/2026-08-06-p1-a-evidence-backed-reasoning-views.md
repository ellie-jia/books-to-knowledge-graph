# P1-A Evidence-backed Reasoning Views Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 P0-F 可恢复 `build/update/resume` 闭环上，为当前正式 Collection 的问题、跨书主题和方法路径增加可校验的完整推理导读，并使同一策展真源同时驱动 Web 与 Collection Skill。

**Architecture:** 扩展现有 Canvas preset 和 MethodChain 策展，每个 Agent 创作视图携带统一 `guide`。`guide` 只解释现有 KnowledgeNode、KnowledgeEdge、SourceSpan 和 MethodChain 顺序；Compiler 解析 scoped refs、完成交叉校验并投影运行时 ID，Web 不生成文字。P0-F 候选策展根、隔离计划、release gate 和可恢复发布仍是唯一权威工作流。

**Tech Stack:** TypeScript 5、Zod、YAML、Node.js 20、Vitest、React 18、React Router、React Flow、i18next、Playwright、现有 Compiler publication kernel。

---

## Prerequisites and scope

- 本计划以已合入 `main` 的 P0-F、UI refinement 和 P1 文档为基线。执行者必须先核对当前 `workflow-run`、`awaiting_curation`、candidate root、finalizer 和 receipt 签名，不能照抄本计划形成时以前的 API。
- P1-A 只覆盖当前 25 个左右代表性节点、6 个 Agent 创作 Canvas preset 和 1 个 MethodChain；`full-graph` 不生成伪线性论证。
- 逐章 `ChapterDigest`、全书覆盖、通用 Agent Skill、通用 `recuration-required`、个性化行动方案、问答和学习状态都不在本计划。P1-A 只增加一个严格限定为正式 view guide 的 `--recurate-guides` 入口，不把它扩展为任意策展入口。
- 任何导读声明都必须引用已有节点与已确认 SourceSpan；不为补齐导读而新建无来源节点或关系。
- Task 2 only lands versioned workflow/CLI plumbing and deliberately returns `guide_recuration_not_active`; Task 10 activates it after Tasks 3–9 provide every required validator/emitter/exporter. The four legacy formal view files remain untouched until Task 14 publishes their guides through that activated transaction.

Baseline commands after the rebase:

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: all commands PASS before P1-A changes. Record actual test counts in the execution log; do not copy historical counts into the plan.

## Fixed contract

Authoring uses scoped refs; runtime uses resolved IDs and canonical source keys:

```ts
type ViewGuideCuration = {
  summary: string;
  conclusion: string;
  steps: Array<{
    key: string;
    title: string;
    explanation: string;
    why: string;
    how: string[];
    nodeKeys: string[];
    edgeKeys: string[];
    sourceRefs: string[];
  }>;
  conditions: Array<{ text: string; sourceRefs: string[] }>;
  limitations: Array<{ text: string; sourceRefs: string[] }>;
};

type ViewGuideRuntime = {
  summary: string;
  conclusion: string;
  steps: Array<{
    key: string;
    title: string;
    explanation: string;
    why: string;
    how: string[];
    nodeIds: string[];
    edgeIds: string[];
    sourceKeys: string[];
  }>;
  conditions: Array<{ text: string; sourceKeys: string[] }>;
  limitations: Array<{ text: string; sourceKeys: string[] }>;
};
```

- Agent-authored Canvas/local bridge/MethodChain requires `guide`; synthesized `full-graph.guide` is exactly `null`.
- Every step has at least one `how` action, node, and source. Every guide has at least one condition and one limitation; each statement has at least one source.
- Arrays preserve authored reasoning order. Ref arrays are unique but not sorted by the Compiler; duplicate refs fail authoring validation.
- Deterministic limits are: at most 8 steps, 6 `how` items per step, 6 conditions, 6 limitations, 12 node refs per step, 12 edge refs per step, and 16 source refs per step/statement. The sum of graphemes in `summary`, `conclusion`, step `title`/`explanation`/`why`/`how`, condition text, and limitation text is at most 12,000; keys and refs are not counted. The seven formal guides must each stay below 6,000 graphemes.
- Runtime source keys remain `<bookKey>/<sourceLabel>` because they already identify `SourceSpan`; node/edge refs become deterministic runtime IDs.
- `guide` text is portable generated prose, never a quote field. It is scanned as untrusted generated content and may not contain machine-local paths, prompt injection shapes, copied long passages, or hidden executable directives.
- Canvas `reason` and MethodChain `goal` remain short navigation copy. They do not duplicate or override `guide`.
- For each guide step, an allowed evidence closure is computed from: direct `sourceKeys` of referenced Book nodes; recursively expanded leaf Book-node sources under every referenced synthesis node's `supportedBy`; and `evidenceSourceKeys` of referenced edges. Every authored `sourceRef` must belong to that closure. Every referenced Book node contributes at least one of its own sources, every direct synthesis `supportedBy` branch contributes at least one reachable leaf source, and every referenced edge contributes at least one of its evidence sources. Conditions and limitations may use only sources already declared by guide steps.
- For a MethodChain, concatenating `guide.steps[].nodeKeys` must equal the complete declared main-chain `steps[].nodeKey` sequence exactly once. Each guide step owns a non-empty contiguous slice. Missing, duplicated, reversed, or branch-only nodes are rejected; a guide may explain but never skip a transition.

### Task 1: Lock the P1-A product contract

**Files:**
- Modify: `docs/product/product-spec.md`
- Modify: `docs/product/copyright-and-source-boundaries.md`
- Create: `packages/compiler/src/p1a-product-contract.test.ts`

- [ ] **Step 1: Update the two product contracts**

Distinguish the narrow P1-A `--recurate-guides` workflow from the deferred generic `recuration-required` state. Specify its no-Parser/zero-source-drift/guide-field-only boundary: relative view file set and every non-guide value are immutable, only the current owner may use fixed `update_fold_in`, rename/overwrite are forbidden, the generation decision must preserve authority Collection/Skill/book identity, and no Book Package/Book curation transaction target is allowed. Define the run-bound `guide-recuration-authority-snapshot.json`, its prepare/generation/completion/publication-lock stale checks, and lost-update behavior. Also specify the exact MethodChain coverage rule, step evidence closure, version bumps, non-empty how/conditions/limitations and array/total guide budgets, portable-prose boundary, bootstrap from legacy missing-guide authority, published no-mock journey, and Gate 5 criteria.

- [ ] **Step 2: Write the read-only contract test**

Create a test that reads both product documents and asserts the exact boundary tokens:

```ts
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("P1-A product contract", () => {
  it("defines evidence-backed guides without a second graph truth source", async () => {
    const spec = await readFile("docs/product/product-spec.md", "utf8");
    for (const token of [
      "P1-A 证据化视图导读",
      "guide.steps[].nodeKeys",
      "MethodChain 的 `steps`/`transitions`/`branches` 仍是方法顺序真源",
      "--recurate-guides",
      "view_guides",
      "guide-recuration-authority-snapshot.json",
      "证据闭包",
      "gate-5-published-reasoning.spec.ts",
      "Gate 5 通过标准",
      "recuration-required",
    ]) expect(spec).toContain(token);
  });

  it("keeps guide prose portable and source quotes budgeted", async () => {
    const boundary = await readFile("docs/product/copyright-and-source-boundaries.md", "utf8");
    expect(boundary).toContain("P1-A 的证据化视图导读");
    expect(boundary).toContain("已注册 SourceSpan 的限长 `quote`");
  });
});
```

- [ ] **Step 3: Run the contract test**

Run: `npx vitest run packages/compiler/src/p1a-product-contract.test.ts`

Expected: PASS against the documents edited in Step 1.

- [ ] **Step 4: Commit**

```fish
git add docs/product/product-spec.md docs/product/copyright-and-source-boundaries.md packages/compiler/src/p1a-product-contract.test.ts
git commit -m "docs: define evidence-backed reasoning views"
```

### Task 2: Lay the guide-recuration workflow contracts and CLI plumbing

**Files:**
- Modify: `packages/schema/src/workflow-run.ts`
- Modify: `packages/schema/src/workflow-run.test.ts`
- Modify: `packages/schema/src/curation-handoff.ts`
- Modify: `packages/schema/src/curation-handoff.test.ts`
- Modify: `packages/schema/src/workflow-publication-receipt.ts`
- Modify: `packages/schema/src/workflow-publication-receipt.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`
- Modify: `packages/compiler/src/workflow/handoff.ts`
- Modify: `packages/compiler/src/workflow/handoff.test.ts`
- Modify: `packages/compiler/src/workflow/publication-receipt.ts`
- Modify: `packages/compiler/src/workflow/publication-receipt.test.ts`
- Modify: `packages/compiler/src/workflow/run-store.ts`
- Modify: `packages/compiler/src/workflow/run-store.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `parser/books_to_kg/cli.py`
- Modify: `parser/books_to_kg/workflow_adapter.py`
- Modify: `parser/tests/test_cli.py`
- Modify: `parser/tests/test_workflow_adapter.py`

- [ ] **Step 1: Write failing argv-contract tests**

Add strict TypeScript and Python parser tests for this prepare-only command:

```fish
set bkg_workspace (pwd)
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c --recurate-guides --workspace $bkg_workspace --json
```

`--recurate-guides` is valid only on `update <target>` prepare. It is mutually exclusive with positional source inputs and `--rebuild`; `update --resume <runId>` keeps the existing grammar and does not repeat the flag. Relative workspace normalization and child-process cwd follow the existing P0-F contract.

Run:

```fish
npx vitest run packages/compiler/src/compile/cli.test.ts
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser pytest -q tests/test_cli.py tests/test_workflow_adapter.py
```

Expected: FAIL because neither CLI parser recognizes `--recurate-guides`.

- [ ] **Step 2: Define the persisted scope and version it**

Add `curationScope: "source_changes" | "view_guides"` and `guideRecurationAuthoritySnapshotHash: sha256 | null` as required workflow-run fields. Existing build/update prepares and build→update handoffs persist `source_changes` plus a null snapshot hash; Task 10's guide prepare persists `view_guides` plus a non-null hash. Add a cross-field refinement enforcing exactly that pairing. Before changing the required fields, inventory every workflow literal with `rg -l 'WorkflowRun|workflowRunSchema|schemaVersion: WORKFLOW_RUN_SCHEMA_VERSION' packages/schema/src packages/compiler/src --glob '*.ts'`; migrate all valid fixtures and keep each negative fixture's original target error. Bump `WORKFLOW_RUN_SCHEMA_VERSION` from 1 to 2 and add golden tests that reject a v1 run rather than silently defaulting its scope. `run-store` treats both fields as immutable.

Make the curation request a discriminated union:

- `source_changes`: existing non-empty `affectedBookKeys`, candidate Book Packages, and changed-source contract; `authoritySnapshotHash` is null.
- `view_guides`: empty `affectedBookKeys`, empty candidate Book Packages and changed sources; `authoritySnapshotHash` is the non-null run-bound snapshot hash; the request names the one authorized Collection route and requires `requiredSelfChecks` for view Schema, ref resolution, guide evidence closure, portable scan, and deterministic emit.

Add the same `curationScope` to the strict publication receipt and bump its schema version. This makes a future successful guide-only recuration auditable without pretending that a Book source changed.

Run:

```fish
npx vitest run packages/schema/src/workflow-run.test.ts packages/schema/src/curation-handoff.test.ts packages/schema/src/workflow-publication-receipt.test.ts
```

Expected: FAIL before implementation, then PASS after the schemas, `prepareUpdate` base fields and every update CAS transition, existing build/source-change writers, handoff paths, fixtures, and readers use the new versioned field. Add an update-coordinator test that drives one normal update through every reachable state and asserts `curationScope === "source_changes"` at every revision.

- [ ] **Step 3: Parse and forward the flag without activating it**

Add the flag to both strict argv grammars and forward it as a typed `recurateGuides` prepare option. The TypeScript command handler must return a stable structured `guide_recuration_not_active` error before it calls `prepareUpdate`; Task 10 removes this guard only after guide Schema, ref/evidence validation, isolation, portable scan, deterministic emit, and Skill export are available. This task must not create a run, invoke Parser, seed a candidate, or expose a partially functioning workflow.

- [ ] **Step 4: Verify plumbing without guide validation**

```fish
npx vitest run packages/schema/src/workflow-run.test.ts packages/schema/src/curation-handoff.test.ts packages/schema/src/workflow-publication-receipt.test.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/workflow/handoff.test.ts packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/workflow/run-store.test.ts
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser pytest -q tests/test_cli.py tests/test_workflow_adapter.py
npm run typecheck
npm run lint
```

Expected: PASS. A CLI test observes `guide_recuration_not_active`, no run directory, and zero Parser/Compiler workflow subprocess calls beyond argv forwarding.

- [ ] **Step 5: Commit**

```fish
git add packages/schema/src/workflow-run.ts packages/schema/src/workflow-run.test.ts packages/schema/src/curation-handoff.ts packages/schema/src/curation-handoff.test.ts packages/schema/src/workflow-publication-receipt.ts packages/schema/src/workflow-publication-receipt.test.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow/update-coordinator.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/build-coordinator.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/finalize-run.ts packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/workflow/handoff.ts packages/compiler/src/workflow/handoff.test.ts packages/compiler/src/workflow/publication-receipt.ts packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/workflow/run-store.ts packages/compiler/src/workflow/run-store.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts parser/books_to_kg/cli.py parser/books_to_kg/workflow_adapter.py parser/tests/test_cli.py parser/tests/test_workflow_adapter.py
git commit -m "feat(workflow): define guide recuration contracts"
```

### Task 3: Define shared authoring and runtime guide schemas

**Files:**
- Create: `packages/schema/src/view-guide.ts`
- Create: `packages/schema/src/view-guide.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: Write failing schema tests**

Cover a valid multilingual guide and rejection of: empty steps, empty `how`, empty conditions, empty limitations, duplicate step keys, duplicate refs, missing node/source evidence, unknown fields, empty `how` strings, and text over grapheme limits. Use an emoji ZWJ sequence to prove limits use `countGraphemes()` rather than `String.length`.

Expected limits:

```ts
export const GUIDE_SUMMARY_MAX = 500;
export const GUIDE_CONCLUSION_MAX = 800;
export const GUIDE_STEP_TEXT_MAX = 800;
export const GUIDE_HOW_ITEM_MAX = 500;
export const GUIDE_STATEMENT_MAX = 500;
export const GUIDE_STEPS_MAX = 8;
export const GUIDE_HOW_ITEMS_MAX = 6;
export const GUIDE_STATEMENTS_MAX = 6;
export const GUIDE_NODE_REFS_MAX = 12;
export const GUIDE_EDGE_REFS_MAX = 12;
export const GUIDE_SOURCE_REFS_MAX = 16;
export const GUIDE_TOTAL_GRAPHEMES_MAX = 12_000;
```

Also reject every array at `max + 1` and a guide whose individual fields pass but whose summed prose reaches 12,001 graphemes. Export `countViewGuideGraphemes()` and use it in both curation and runtime schemas so the two contracts cannot drift.

- [ ] **Step 2: Run the tests to verify failure**

Run: `npx vitest run packages/schema/src/view-guide.test.ts`

Expected: FAIL because `view-guide.ts` does not exist.

- [ ] **Step 3: Implement the schemas**

Create one grapheme-limited string helper local to `view-guide.ts`, reuse `semanticKeySchema`, `scopedNodeRefSchema`, `scopedEdgeRefSchema`, `scopedSourceRefSchema`, and export:

```ts
export const viewGuideCurationSchema = z.object({
  summary: guideSummarySchema,
  conclusion: guideConclusionSchema,
  steps: z.array(viewGuideCurationStepSchema).min(1).max(GUIDE_STEPS_MAX),
  conditions: z.array(viewGuideCurationStatementSchema).min(1).max(GUIDE_STATEMENTS_MAX),
  limitations: z.array(viewGuideCurationStatementSchema).min(1).max(GUIDE_STATEMENTS_MAX),
}).strict().superRefine(refineGuide);

export const viewGuideRuntimeSchema = z.object({
  summary: guideSummarySchema,
  conclusion: guideConclusionSchema,
  steps: z.array(viewGuideRuntimeStepSchema).min(1).max(GUIDE_STEPS_MAX),
  conditions: z.array(viewGuideRuntimeStatementSchema).min(1).max(GUIDE_STATEMENTS_MAX),
  limitations: z.array(viewGuideRuntimeStatementSchema).min(1).max(GUIDE_STATEMENTS_MAX),
}).strict().superRefine(refineGuide);
```

Every ref array uses `.min(1)` where required plus a duplicate-ref refinement. Curation/runtime step `how` uses `.min(1).max(GUIDE_HOW_ITEMS_MAX)`; runtime `nodeIds` and `sourceKeys` are required, while only `edgeIds` may be empty.

- [ ] **Step 4: Export and verify**

Run: `npx vitest run packages/schema/src/view-guide.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/schema/src/view-guide.ts packages/schema/src/view-guide.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): define evidence-backed view guides"
```

### Task 4: Require guides in authored views and project them in runtime schemas

**Files:**
- Modify: `packages/schema/src/presentation.ts`
- Modify: `packages/schema/src/presentation.test.ts`
- Modify: `packages/schema/src/view-curation.ts`
- Modify: `packages/schema/src/view-curation.test.ts`
- Modify: `packages/schema/src/canvas-runtime.ts`
- Modify: `packages/schema/src/canvas-runtime.test.ts`
- Modify: `packages/schema/src/method-chain-runtime.ts`
- Modify: `packages/schema/src/method-chain-runtime.test.ts`
- Modify: `packages/compiler/src/views/load-views.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/compile/determinism.test.ts`
- Modify: every additional valid or negative authoring/runtime literal returned by Step 1's inventory
- Modify: `fixtures/ui/views/curation/collections/views-collection--f00002/views/*.yaml`
- Modify: `fixtures/ui/publication/curation/collections/publication-fixture--f00003/views/*.yaml`
- Modify: `packages/web/src/explore/BookKnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/BookKnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/explore/canvas-model.test.ts`
- Modify: `packages/web/src/explore/MethodChainView.test.tsx`
- Modify: `packages/web/src/explore/method-chain-model.test.ts`
- Modify: `packages/web/src/data/exploration-contracts.test.ts`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/e2e/runtime-fixtures.ts`

- [ ] **Step 1: Capture the complete migration inventory**

Run before changing the required field:

```fish
rg -l 'reason:|goal:|CanvasRuntimePreset|MethodChainRuntime|canvasSemanticPresetObjectSchema|methodChainObjectSchema' packages fixtures curation --glob '*.{ts,tsx,yaml}' | sort
```

Save the output in the execution log. Classify every hit as valid authoring fixture, intentional missing-guide fixture, other negative fixture, runtime literal, unrelated text, or **legacy formal authority**. The four files under `curation/collections/negotiation-strategy--a13f2c/views/` are legacy formal authority: Task 4 must not edit, stage, or commit them. They remain the bootstrap input for Task 10 and are changed only in Task 14 through its candidate transaction. `packages/compiler/src/views/load-views.test.ts` duplicate/reserved fixtures and `packages/compiler/src/skill/build-skill.test.ts` direct presets are explicitly in scope; do not stop after the fixture directories listed above.

- [ ] **Step 2: Add failing authoring tests**

Assert that Canvas preset, every local bridge entry, and MethodChain reject a missing guide. Assert `overview` remains unchanged. Add one valid guide to each fixture kind.

- [ ] **Step 3: Add failing runtime tests**

Assert `CanvasRuntimePreset.guide` is `ViewGuideRuntime | null`, `full-graph` accepts only `null`, authored kinds reject `null`, and MethodChain runtime always requires a guide.

- [ ] **Step 4: Run the tests to verify failure**

Run: `npx vitest run packages/schema/src/presentation.test.ts packages/schema/src/view-curation.test.ts packages/schema/src/canvas-runtime.test.ts packages/schema/src/method-chain-runtime.test.ts`

Expected: FAIL because the existing view shapes have no `guide`.

- [ ] **Step 5: Extend the strict schemas**

Add `guide: viewGuideCurationSchema` to `canvasSemanticPresetObjectSchema`, `bridgeSchema`, and `methodChainObjectSchema`. Add `guide: viewGuideRuntimeSchema.nullable()` to Canvas runtime plus the kind/null cross-field check; add required `guide` to MethodChain runtime.

- [ ] **Step 6: Migrate all literals without weakening negative tests**

Use compact fixture guides with valid fixture refs. Do not weaken guide requirements with `.optional()` to avoid updating fixtures. Do not add a guide to `overview.yaml`. Exclude the four legacy formal authority YAML files from this mechanical migration. Protect them only with the one-time Step 7 `git diff --exit-code` check; do not add a persistent hash test that would reject Task 14's authorized migration.

Book-only synthesized presets use `guide: null`; authored Canvas and MethodChain test fixtures use one valid compact guide. For an existing negative fixture, add a valid guide unless the fixture specifically tests missing guide, so its original duplicate/reserved/ref error remains the first asserted failure. These are shape migrations only—guide interaction remains in Tasks 11–13.

- [ ] **Step 7: Verify the migrated fixture/runtime slice**

Run:

```fish
npx vitest run packages/schema/src/presentation.test.ts packages/schema/src/view-curation.test.ts packages/schema/src/canvas-runtime.test.ts packages/schema/src/method-chain-runtime.test.ts packages/compiler/src/views/load-views.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/compile/determinism.test.ts packages/web/src/explore/BookKnowledgeCanvas.test.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx packages/web/src/explore/MethodChainView.test.tsx packages/web/src/data/exploration-contracts.test.ts packages/web/src/pages/ExplorePage.test.tsx
npm run typecheck
npm run lint
git diff --exit-code HEAD -- curation/collections/negotiation-strategy--a13f2c/views/common-question-stalemate.yaml curation/collections/negotiation-strategy--a13f2c/views/multiple-perspectives-power.yaml curation/collections/negotiation-strategy--a13f2c/views/local-bridges.yaml curation/collections/negotiation-strategy--a13f2c/views/stalemate-to-audience.yaml
```

Expected: PASS and the one-time diff check has no output. Record the formal-workspace tests as deliberately deferred across the bootstrap window: they cannot pass strict required-guide parsing until Task 10 can seed/validate and Task 14 transactionally migrates authority. Do not describe this intermediate commit as release-ready or merge it independently; Task 14's complete guide golden replaces this temporary execution-time guard and restores the complete `npm test` gate.

- [ ] **Step 8: Commit**

```fish
git add packages/schema/src packages/compiler/src fixtures/ui/views fixtures/ui/publication packages/web
git commit -m "feat(schema): attach guides to authored knowledge views"
```

### Task 5: Resolve guide node, edge, and source references

**Files:**
- Modify: `packages/compiler/src/views/resolve-refs.ts`
- Modify: `packages/compiler/src/views/resolve-refs.test.ts`
- Create: `packages/compiler/src/views/emit-view-guide.ts`
- Create: `packages/compiler/src/views/emit-view-guide.test.ts`
- Modify: `packages/compiler/src/views/emit-canvas.ts`
- Modify: `packages/compiler/src/views/emit-canvas.test.ts`
- Modify: `packages/compiler/src/views/emit-method-chain.ts`
- Modify: `packages/compiler/src/views/emit-method-chain.test.ts`

- [ ] **Step 1: Write failing source-ref tests**

Extend `RefIndex` with `sourceKeyByRef`. Assert a valid book-scoped source resolves to the canonical same key, `collection/<key>` fails because synthesis has no SourceSpan, and node/edge/group refs used as a source fail with a type-specific message.

- [ ] **Step 2: Write failing evidence-closure tests**

Cover direct Book nodes, recursive synthesis `supportedBy`, and edge evidence independently. Reject: a real but unrelated SourceSpan attached to a step; a referenced Book node with none of its direct sources declared; a synthesis branch with no reachable leaf source declared; an edge with none of its `evidenceSourceKeys`; and a condition/limitation source absent from every step. Keep Web cross-file checks as deployment-integrity defense only; these authoring tests are the semantic evidence gate.

- [ ] **Step 3: Write failing guide projection tests**

Use a guide whose authored node/edge/source refs resolve to deterministic runtime IDs/keys. Assert text and authored order are byte-identical, and missing/wrong-type refs fail before runtime Schema parsing.

- [ ] **Step 4: Write failing MethodChain coverage tests**

For declared main steps A→B→C, accept `[A], [B,C]`. Reject `[A,C]`, `[A,B,B,C]`, `[C,B,A]`, and any branch node in `guide.steps[].nodeKeys`. Reject every guide edge outside the declared main transitions, including branch edges, and reject a main transition omitted between two guide slices.

- [ ] **Step 5: Run to verify failure**

Run: `npx vitest run packages/compiler/src/views/resolve-refs.test.ts packages/compiler/src/views/emit-view-guide.test.ts`

Expected: FAIL because source resolution and the guide emitter do not exist.

- [ ] **Step 6: Implement one projection and evidence-validation function**

`buildViewGuide(input, guide, context)` must be the only authoring-to-runtime conversion. Before projection it resolves the allowed evidence closure described in Fixed contract and emits a step-keyed error for every unsupported ref or missing contribution. Both Canvas and MethodChain emitters call it; neither reimplements mapping.

- [ ] **Step 7: Enforce exact MethodChain main-chain coverage**

For a MethodChain, concatenate `guide.steps[].nodeKeys` without deduplication and require byte-for-byte equality with declared `steps[].nodeKey`. Each guide step must consume the next non-empty contiguous main-chain slice. Reject branch nodes and branch edges in the guide; guide edge refs must be declared main transitions. Do not accept a subsequence.

- [ ] **Step 8: Emit `null` only for full graph**

`fullGraphPreset()` produces `guide: null`; every authored preset calls `buildViewGuide`. MethodChain runtime receives its required projected guide.

- [ ] **Step 9: Verify**

Run: `npx vitest run packages/compiler/src/views/resolve-refs.test.ts packages/compiler/src/views/emit-view-guide.test.ts packages/compiler/src/views/emit-canvas.test.ts packages/compiler/src/views/emit-method-chain.test.ts`

Expected: PASS.

- [ ] **Step 10: Commit**

```fish
git add packages/compiler/src/views packages/schema/src
git commit -m "feat(compiler): compile evidence-backed view guides"
```

### Task 6: Version the incompatible publication and Skill contracts

**Files:**
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/compiler/src/publication/build-report.ts`
- Modify: `packages/compiler/src/publication/build-report.test.ts`
- Modify: `packages/compiler/src/views/emit-canvas.ts`
- Modify: `packages/compiler/src/views/emit-canvas.test.ts`
- Modify: `packages/compiler/src/views/emit-method-chain.ts`
- Modify: `packages/compiler/src/views/emit-method-chain.test.ts`
- Modify: `packages/schema/src/publication.ts`
- Modify: `packages/schema/src/publication.test.ts`
- Modify: `packages/schema/src/canvas-runtime.ts`
- Modify: `packages/schema/src/canvas-runtime.test.ts`
- Modify: `packages/schema/src/method-chain-runtime.ts`
- Modify: `packages/schema/src/method-chain-runtime.test.ts`

- [ ] **Step 1: Write failing version and fingerprint tests**

Assert that Canvas and MethodChain runtime schema version 1 objects are rejected after `guide` becomes required, version 2 accepts the new exact shape, changing the Compiler publication contract changes `publicationFingerprint`, and changing the Skill template contract changes both the Skill manifest version and fingerprint. Build reports must use the same Compiler version value as emitted data rather than a copied literal.

- [ ] **Step 2: Run to verify failure**

```fish
npx vitest run packages/schema/src/canvas-runtime.test.ts packages/schema/src/method-chain-runtime.test.ts packages/schema/src/publication.test.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/publication/build-report.test.ts
```

Expected: FAIL because the current runtime, Compiler, and Skill versions still describe the pre-guide contract.

- [ ] **Step 3: Advance all incompatible contracts**

- Set `COMPILER_PUBLICATION_VERSION` to `1.3.0` and make build-report generation consume that value through an explicit dependency instead of a second hard-coded default.
- Set `SKILL_TEMPLATE_VERSION` to `skill-template-2`.
- Export `CANVAS_RUNTIME_SCHEMA_VERSION = 2` and `METHOD_CHAIN_RUNTIME_SCHEMA_VERSION = 2`; emitters use these constants and strict parsers reject version 1.
- Do not bump unrelated Book, index, overview, or identity-ledger versions.

- [ ] **Step 4: Verify deterministic fingerprints**

Run the Step 2 tests plus `packages/compiler/src/compile/determinism.test.ts` twice. Expected: PASS and byte-identical output within the new versions; the golden fingerprint differs from the P0-F baseline for a documented contract reason.

- [ ] **Step 5: Commit**

```fish
git add packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/publication/build-report.ts packages/compiler/src/publication/build-report.test.ts packages/compiler/src/views/emit-canvas.ts packages/compiler/src/views/emit-canvas.test.ts packages/compiler/src/views/emit-method-chain.ts packages/compiler/src/views/emit-method-chain.test.ts packages/compiler/src/compile/determinism.test.ts packages/schema/src/publication.ts packages/schema/src/publication.test.ts packages/schema/src/canvas-runtime.ts packages/schema/src/canvas-runtime.test.ts packages/schema/src/method-chain-runtime.ts packages/schema/src/method-chain-runtime.test.ts
git commit -m "feat(publication): version evidence-backed guide outputs"
```

### Task 7: Close guide isolation and release-gate dependencies

**Files:**
- Modify: `packages/compiler/src/publication/isolation.ts`
- Modify: `packages/compiler/src/publication/isolation.test.ts`
- Modify: `packages/compiler/src/publication/release-gate.test.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.test.ts`

- [ ] **Step 1: Write failing isolation tests**

Cover three independent cases: isolated guide-only source, guide-only node, and guide-only edge. A required view must block publication; an optional view must be removed as a whole with `optional_presentation_isolated`. The projected curation must never retain a guide with a removed dependency.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/publication/isolation.test.ts packages/compiler/src/publication/release-gate.test.ts`

Expected: FAIL because isolation currently examines only preset focus/group and MethodChain path refs.

- [ ] **Step 3: Add guide dependency collectors**

Create shared `guideNodeRefs`, `guideEdgeRefs`, and `guideSourceRefs` helpers. Include them in Canvas and MethodChain invalidation without changing the existing complete-unit removal semantics.

- [ ] **Step 4: Prove generated prose is scanned**

Add an artifact scan fixture with a guide `why` containing a forbidden machine-local path or instruction shape and assert the candidate is blocked. Do not classify guide prose as a quote field or grant quoted-content downgrades.

- [ ] **Step 5: Verify**

Run: `npx vitest run packages/compiler/src/publication/isolation.test.ts packages/compiler/src/publication/release-gate.test.ts packages/compiler/src/publication/artifact-scan.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/publication
git commit -m "feat(compiler): isolate invalid reasoning guide dependencies"
```

### Task 8: Validate runtime guides across collection files

**Files:**
- Modify: `packages/web/src/data/exploration-contracts.ts`
- Modify: `packages/web/src/data/exploration-contracts.test.ts`
- Modify: `packages/web/src/data/runtime-data.test.ts`

- [ ] **Step 1: Write failing cross-file tests**

Assert every runtime guide node ID exists in `nodes.json`, edge ID exists in `edges.json`, source key exists in `sources.json`, and each guide edge touches at least one guide node in the same step. Assert `full-graph.guide === null` and authored Canvas/MethodChain guides are non-null after loading.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/web/src/data/exploration-contracts.test.ts packages/web/src/data/runtime-data.test.ts`

Expected: FAIL because current exploration validation ignores guides.

- [ ] **Step 3: Implement one guide validator**

Add `validateViewGuideContract(guide, { nodes, edges, sources })` and call it from both Canvas dataset validation and MethodChain validation. Error messages include view key, guide step key, missing object kind, and missing ID/key.

- [ ] **Step 4: Verify**

Run: `npx vitest run packages/web/src/data/exploration-contracts.test.ts packages/web/src/data/runtime-data.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/data
git commit -m "feat(web): validate reasoning guide runtime references"
```

### Task 9: Export the same guide to Collection Skill modules

**Files:**
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/skill/manifest.test.ts`
- Modify: `packages/compiler/src/publication/portable-budget.test.ts`

- [ ] **Step 1: Write failing Skill tests**

For a Canvas module and a MethodChain module, assert headings appear in this order: Summary, Conclusion, Reasoning Steps, Conditions, Limitations, Source References. Assert the reasoning text equals runtime guide text and no prose is reconstructed from node summaries.

- [ ] **Step 2: Assert complete source reference coverage**

`referencedSourceKeys` and the Skill reference index must include guide-only source keys in addition to node and edge evidence. The rendered reference quote remains byte-identical to the canonical SourceSpan quote and counts once in the portable registry.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/manifest.test.ts packages/compiler/src/publication/portable-budget.test.ts`

Expected: FAIL because modules do not render or meter guide refs.

- [ ] **Step 4: Implement deterministic Markdown rendering**

Render authored step order, `how` as nested bullets, and conditions/limitations as separate lists. Use existing Markdown escaping helpers for all prose and existing source-reference blocks for source keys. Do not create a second guide Markdown file; each existing `modules/<viewKey>.md` owns its guide.

- [ ] **Step 5: Verify**

Run: `npx vitest run packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/manifest.test.ts packages/compiler/src/publication/portable-budget.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/skill packages/compiler/src/publication/portable-budget.test.ts
git commit -m "feat(skill): publish evidence-backed reasoning guides"
```

### Task 10: Activate the strictly guide-only recuration workflow

**Files:**
- Create: `packages/schema/src/guide-recuration-authority-snapshot.ts`
- Create: `packages/schema/src/guide-recuration-authority-snapshot.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Create: `packages/compiler/src/workflow/guide-recuration.ts`
- Create: `packages/compiler/src/workflow/guide-recuration.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/workflow/workflow-publication.ts`
- Modify: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`

- [ ] **Step 1: Write failing zero-drift prepare and bootstrap tests**

For `update <route> --recurate-guides`, assert: the current authority source snapshot has zero added/removed/modified/renamed/rebuild-required entries; any drift returns a structured instruction to complete normal update first; no Parser worker runs; unchanged authority Book Packages supply generation context; resolving generation confirmation seeds the complete Collection directory byte-for-byte and advances to `awaiting_curation` with empty affected Book/package/source arrays.

Define `.work/collections/<runId>/guide-recuration-authority-snapshot.json` with strict versioned schemas for an input without `snapshotHash` and a persisted object with it:

```ts
type GuideRecurationAuthoritySnapshotInput = {
  schemaVersion: 1;
  runId: string;
  collectionId: string;
  routeKey: string;
  identity: {
    collectionName: string;
    purpose: "synthesis";
    depth: "reference" | "study";
    skillName: string;
    skillOutputPath: string;
    bookKeys: string[];
  };
  authorityInventoryHash: string;
  collectionTreeHash: string;
  compiledCollectionHash: string | null;
  skillTargetHash: string | null;
  sourceManifestHash: string;
  collectionFiles: Array<{ relativePath: string; sha256: string }>;
  viewFiles: Array<{ relativePath: string; sha256: string; contentsUtf8: string }>;
};
type GuideRecurationAuthoritySnapshot = GuideRecurationAuthoritySnapshotInput & {
  snapshotHash: string;
};
```

Arrays are code-point sorted and unique; `viewFiles` must equal the `.yaml` subset under the captured `views/` directory in `collectionFiles`. Compute every `collectionFiles[].sha256` from the authority bytes read during prepare, and recompute every `viewFiles[].sha256` from its persisted `contentsUtf8`; the duplicate view hashes must match their corresponding `collectionFiles` entries. Paths are workspace-relative and confined to the target Collection. `snapshotHash = hashCanonical(snapshotInput)` includes `runId`, so another run's file cannot be substituted. Persist atomically before the initial workflow run, then store the exact hash in `run.guideRecurationAuthoritySnapshotHash`.

Bind the run to the existing authority Collection identity at prepare time through this snapshot. Tests must reject missing/replaced/malformed snapshot files and run/hash mismatches; unowned legacy and cross-Collection Skill conflicts; `overwrite`; and `rename`. The only accepted conflict outcome is the current owner's `update_fold_in` (or an internal equivalent that does not ask the user to choose). Reject a generation decision if any of `collectionName`, `purpose`, `depth`, `skillName`, normalized `skillOutputPath`, or sorted `bookKeys` differs from snapshot identity. Add a defensive finalizer test proving `applyRenameToCandidateCuration()` is never called for `curationScope === "view_guides"`, even if a tampered run injects a rename choice.

The bootstrap fixture starts with the same four formal view YAML shapes but no `guide` fields. Prove seeding does not require those legacy files to pass the new strict guide schema, the bootstrap-only authority reader can form a comparison baseline, the Agent may add guides in candidate, completion applies strict `loadViews` plus current Schema/evidence checks to candidate, and final publication replaces the legacy authority atomically. This is the only legacy-missing-guide exception; ordinary load/compile/publish never imports or enables the bootstrap reader.

Run the targeted tests. Expected: FAIL while Task 2's `guide_recuration_not_active` guard remains.

- [ ] **Step 2: Implement prepare and remove the temporary guard**

Resolve and hash authority `sourceInputs` exactly as normal update, require zero drift, create the run-bound snapshot, and persist `curationScope: "view_guides"` with its hash. Bypass the ordinary rename/overwrite choice surface: require the target to be the current owner and persist only `update_fold_in`. Before accepting generation decision, before curation completion, and again after acquiring the publication write lock/recovery, parse and rehash the snapshot, compare its hash to the immutable run field, and compare current authority inventory/Collection tree/compiled Collection/Skill/source-manifest hashes with the captured values. Any drift advances to structured `stale` without candidate or authority mutation. Force candidate seeding and `awaiting_curation` only after those checks. Do not analyze, rebuild, rename a route/Skill, or copy candidate Book Packages.

- [ ] **Step 3: Write failing guide-only mutation tests**

For the authority and candidate `views/` directory, reject each mutation independently:

- add, delete, or rename a YAML file;
- change a view/bridge key, `type`, `title`, `reason`, `goal`, `priority`, `requiredForRelease`, `subject`, grouping, layout, focus/highlight/core/context refs, MethodChain entry/steps/transitions/branches, or `overview` content;
- modify Collection metadata, Book curation, Book Skill, compiled package, another route, or any file outside the authorized views directory;
- submit no semantic guide change or only YAML reformatting.

Accept only adding/replacing/removing values at the declared Canvas root `guide`, each existing local bridge's `guide`, and MethodChain root `guide`; final strict validation still requires all authored guides, so removal fails schema validation.

- [ ] **Step 4: Implement a bootstrap-only authority reader and semantic comparison**

Create `guide-recuration.ts` as a workflow-only module. Its authority reader lists and YAML-parses captured authority bytes without calling `loadViews`; it recognizes only `overview`, `canvas-preset`, `local-bridges`, and `method-chain`, and strips `guide` only at the Canvas/MethodChain root or each existing bridge entry. It rejects non-object YAML, unknown/missing `type`, malformed `bridges`, or a guide in any other position. Candidate loading always uses strict `loadViews` and therefore cannot use the legacy exception.

Require authority and candidate view relative-file sets to be identical. Strip the same allowed guide locations from the strictly parsed candidate, canonicalize, and deep-equal the remaining objects. A missing authority guide is equivalent to an absent stripped field only inside this comparison; all other values remain immutable. Require at least one canonical guide value to differ. Then run current view Schema, ref resolution, evidence closure, isolation/release dependencies, portable scan, deterministic emit, and Skill export validation against the complete candidate. Add an import-boundary test that production `loadViews`, compile, and ordinary publish modules do not import `guide-recuration.ts`.

- [ ] **Step 5: Write failing transaction-target and recovery tests**

With `rewrittenBookKeys: []`, assert the target IDs contain no `compiled-book:*` and no `book-curation:*`. Snapshot every `compiled/books/<bookKey>` and `curation/books/<bookKey>` hash before publish and prove they are byte-identical afterward. Also prove authority Collection views are unchanged before final commit, the candidate guide is visible to validation, the receipt records `view_guides`, unrelated routes are unchanged, and crashes at precommit/post-commit receipt windows publish exactly once.

Start two guide runs from the same authority snapshot, complete them with different valid guide candidates, publish the first, then assert the second becomes `stale` under the publication lock and cannot overwrite the first. Add a second lost-update test that changes a non-guide Collection file or Skill target after prepare; generation-decision/completion detects it at the earliest next checkpoint, while the final lock check remains the mandatory last defense.

- [ ] **Step 6: Implement transactional activation**

Exclude `view_guides` from `detectNoChangeResult()`. Finalization overlays the candidate Collection route, regenerates Collection runtime/Skill/dist/report/receipt, and passes `rewrittenBookKeys: []`. It does not copy, stage, or publish authority Book Package or Book curation targets. A failed validation or commit preserves authority and the run's last valid CAS revision.

- [ ] **Step 7: Verify activation**

```fish
npx vitest run packages/schema/src/guide-recuration-authority-snapshot.test.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/guide-recuration.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/publication/build-candidate.test.ts
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser pytest -q tests/test_cli.py tests/test_workflow_adapter.py
npm run typecheck
npm run lint
```

Expected: PASS, including the no-guide authority bootstrap, mutation rejection matrix, absence of Book transaction targets, and crash recovery.

- [ ] **Step 8: Commit**

```fish
git add packages/schema/src/guide-recuration-authority-snapshot.ts packages/schema/src/guide-recuration-authority-snapshot.test.ts packages/schema/src/index.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow/update-coordinator.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/guide-recuration.ts packages/compiler/src/workflow/guide-recuration.test.ts packages/compiler/src/workflow/curation-handoff.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/workflow/workflow-publication.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/publication/build-candidate.test.ts
git commit -m "feat(workflow): activate guide-only collection recuration"
```

### Task 11: Build the shared accessible guide component

**Files:**
- Create: `packages/web/src/explore/view-guide-model.ts`
- Create: `packages/web/src/explore/view-guide-model.test.ts`
- Create: `packages/web/src/explore/ViewGuide.tsx`
- Create: `packages/web/src/explore/ViewGuide.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write failing evidence view-model tests**

Define a caller-built display model; the component never receives raw IDs as display data:

```ts
type ViewGuideEvidenceModel = {
  summary: string;
  conclusion: string;
  steps: Array<{
    key: string;
    title: string;
    explanation: string;
    why: string;
    how: string[];
    nodes: Array<{ id: string; title: string }>;
    sources: Array<{ key: string; bookTitle: string; chapterLabel: string }>;
  }>;
  conditions: Array<{ text: string; sources: Array<{ key: string; bookTitle: string; chapterLabel: string }> }>;
  limitations: Array<{ text: string; sources: Array<{ key: string; bookTitle: string; chapterLabel: string }> }>;
};
```

`buildViewGuideEvidenceModel(guide, { nodesById, sourcesByKey, booksByKey })` resolves node titles, SourceSpan `bookKey`, Book short title, and `display.chapterLabel`. It throws a view/step-qualified error for every missing node, source, book, or chapter label. Test duplicate references only at Schema level; this builder preserves validated authored order.

- [ ] **Step 2: Write failing component tests**

Cover visible summary/conclusion, collapsed details by default, disclosure `aria-expanded`, authored step order, conditions/limitations, active-step `aria-pressed`, second-click clear, Escape clear, and focus remaining on the activated step. Test 320 CSS px without asserting jsdom layout geometry.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/web/src/explore/view-guide-model.test.ts packages/web/src/explore/ViewGuide.test.tsx`

Expected: FAIL because the component does not exist.

- [ ] **Step 4: Implement the model and component**

Use a native button for disclosure and one button per reasoning step. Props are `model: ViewGuideEvidenceModel`, `activeStepKey`, `onSelectStep`, and `onOpenNode`. Render node evidence as buttons using resolved titles; render source evidence as short-book-title/chapter labels, not raw machine IDs. Missing display data is a loader/model error and never falls back to rendering an ID. Do not add a second overlay for sources in P1-A.

- [ ] **Step 5: Style without displacing the canvas excessively**

The always-visible portion contains a small eyebrow, summary, conclusion, and disclosure. Expanded content uses a readable single column with a maximum text measure; desktop may place evidence metadata in a narrow secondary column. Reduced motion removes height/opacity transitions. Forced colors preserves borders and active state.

- [ ] **Step 6: Verify**

Run: `npx vitest run packages/web/src/explore/view-guide-model.test.ts packages/web/src/explore/ViewGuide.test.tsx && npm run typecheck && npm run lint`

Expected: PASS.

- [ ] **Step 7: Commit**

```fish
git add packages/web/src/explore/view-guide-model.ts packages/web/src/explore/view-guide-model.test.ts packages/web/src/explore/ViewGuide.tsx packages/web/src/explore/ViewGuide.test.tsx packages/web/src/i18n packages/web/src/styles.css
git commit -m "feat(web): add accessible reasoning guide disclosure"
```

### Task 12: Link Canvas guide steps to graph emphasis

**Files:**
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/explore/canvas-model.ts`
- Modify: `packages/web/src/explore/canvas-model.test.ts`

- [ ] **Step 1: Write failing desktop and mobile tests**

Selecting a guide step emphasizes exactly its `nodeIds` and `edgeIds`. Existing confirmed book/content/relation focus remains applied; guide emphasis is an additional intersection for dimming, not a mutation of those controls. Clearing the step restores the previous focus. Switching preset clears the old guide step. `full-graph` renders no guide.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/web/src/pages/ExplorePage.test.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx packages/web/src/explore/canvas-model.test.ts`

Expected: FAIL because Canvas has no guide focus input.

- [ ] **Step 3: Keep selection at the route page boundary**

`ExplorePage` owns `activeGuideStepKey` as ephemeral component state, resolves the step once, renders `ViewGuide`, and passes `{ nodeIds, edgeIds } | null` to desktop/mobile Canvas. Do not add URL parameters or write browser storage.

- [ ] **Step 4: Compose focus deterministically**

Extend the Canvas focus model so an item is bright only when it passes existing focus and, when active, belongs to the guide step. Never remove nodes/edges from React Flow; only change presentation emphasis. A guide edge remains visible even when its label is not selected by the relation-focus control, but receives the existing dim treatment if the confirmed relation focus excludes it.

- [ ] **Step 5: Verify**

Run: `npx vitest run packages/web/src/pages/ExplorePage.test.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx packages/web/src/explore/canvas-model.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/explore
git commit -m "feat(web): connect reasoning steps to canvas emphasis"
```

### Task 13: Link MethodChain guides without creating a second sequence

**Files:**
- Modify: `packages/web/src/explore/method-chain-model.ts`
- Modify: `packages/web/src/explore/method-chain-model.test.ts`
- Modify: `packages/web/src/explore/MethodChainView.tsx`
- Modify: `packages/web/src/explore/MethodChainView.test.tsx`
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write failing chain interaction tests**

Selecting a guide step brightens its existing main-chain cards and transitions, dims other chain content, keeps branches in their current expanded/collapsed state, and never changes DOM order. Clearing restores the prior chain view. Node evidence buttons still open the shared NodeDetails overlay.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/web/src/explore/method-chain-model.test.ts packages/web/src/explore/MethodChainView.test.tsx packages/web/src/pages/ExplorePage.test.tsx`

Expected: FAIL because the chain model/view has no guide emphasis.

- [ ] **Step 3: Implement presentation-only emphasis**

Pass active guide IDs through the existing model; add `data-guide-emphasis="active|dimmed|none"` to cards/transitions. Do not derive a new sequence from guide steps and do not duplicate transition explanations in the guide component.

- [ ] **Step 4: Verify**

Run: `npx vitest run packages/web/src/explore/method-chain-model.test.ts packages/web/src/explore/MethodChainView.test.tsx packages/web/src/pages/ExplorePage.test.tsx`

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/explore packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/styles.css
git commit -m "feat(web): connect reasoning guides to method chains"
```

### Task 14: Curate the formal two-book golden guides

**Files:**
- Create: `packages/compiler/src/p1a-formal-guides.test.ts`
- Modify: `curation/collections/negotiation-strategy--a13f2c/views/common-question-stalemate.yaml`
- Modify: `curation/collections/negotiation-strategy--a13f2c/views/multiple-perspectives-power.yaml`
- Modify: `curation/collections/negotiation-strategy--a13f2c/views/local-bridges.yaml`
- Modify: `curation/collections/negotiation-strategy--a13f2c/views/stalemate-to-audience.yaml`

- [ ] **Step 1: Start the formal guide-only candidate**

Run Task 10's activated command from repository root and capture only JSON output:

```fish
set bkg_workspace (pwd)
set p1a_response_file (mktemp -t bkg-p1a-response)
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c --recurate-guides --workspace $bkg_workspace --json > $p1a_response_file
set p1a_run_id (node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1], "utf8")); if (typeof value.runId !== "string") throw new Error("response.runId missing"); process.stdout.write(value.runId);' $p1a_response_file)
test -n "$p1a_run_id"; or exit 1
```

For each current structured `requestPath`, write only its matching decision, then resume with this exact command until the JSON response reports `status === "awaiting_curation"` and `nextAction === "edit_curation"`:

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser books-to-knowledge-graph update --resume $p1a_run_id --workspace $bkg_workspace --json > $p1a_response_file
```

Derive `curationRoot` from the strict persisted machine contract rather than human summary text:

```fish
set p1a_run_file ".work/collections/$p1a_run_id/workflow-run.json"
set p1a_curation_root (node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1], "utf8")); if (value.status !== "awaiting_curation" || value.nextAction !== "edit_curation" || typeof value.curationRoot !== "string") throw new Error("run is not awaiting curation"); process.stdout.write(value.curationRoot);' $p1a_run_file)
test -d "$p1a_curation_root"; or exit 1
```

Edit only `$p1a_curation_root/collections/negotiation-strategy--a13f2c/views/`. Do not edit authority curation directly and do not use `publish --dry-run`, which reads authority rather than this candidate.

- [ ] **Step 2: Use these exact guide summaries and conclusions**

| View key | Summary | Conclusion |
|---|---|---|
| `restart-stalled-negotiation` | `先判断停滞属于僵局、困境还是死胡同，再选择改变节奏、流程、选项或介入层级。` | `重新推进不是一味让步：先诊断停滞程度，再重建动力与流程、扩大选项并照顾各方观感；只有真正的死胡同才把第三方介入作为升级选项。` |
| `sources-of-negotiation-power` | `谈判力量同时来自个人所处的位置与情境、对流程和架构的控制，以及对他人信息模型的理解。` | `力量不是单一资源，而是塑造位置、流程和对方信息模型的综合能力。` |
| `stalemate-process-bridge` | `把“改变一个要素以重建动力”落实为优先重设谈判流程。` | `选择讨论起点、提案起草者和推进方式，使抽象的动力重建成为可执行的流程调整。` |
| `set-aside-audience-bridge` | `先通过搁置争议积累进展，再重构协议表述以照顾双方幕后听众。` | `先积累实质动力，再让双方都能向各自听众解释结果，可以同时降低节奏和观感上的阻力。` |
| `information-icap-bridge` | `把主动搜集情报的原则转成利益、约束、备选方案和角度四项分析。` | `情报意识只有进入 ICAP 的持续更新，才会成为可执行的判断框架。` |
| `impasse-empathy-bridge` | `对照第三方介入与主动理解对方动机两条破局路径。` | `第三方介入是一种升级路线；准确理解对方有时能在升级前发现新的选择。` |
| `stalemate-to-audience` | `按动力诊断、流程重设、幕后听众三个连续环节推进停滞谈判。` | `先确认动力问题，再掌控流程变量，最后让结果能被双方的幕后听众接受。` |

- [ ] **Step 3: Author the exact common-question and power steps**

Every `how` cell below is an ordered two-item array split at `；`.

| View / step | Title | Explanation | Why | How | Node refs | Edge refs | Source refs |
|---|---|---|---|---|---|---|---|
| `restart-stalled-negotiation/classify-stall` | `先判断停滞层级` | `僵局是议题分歧，困境是反复重申却失去动力，死胡同则接近放弃谈判。` | `错误分级会过早升级介入，或在需要升级时继续无效重复。` | `确认分歧是否只集中在某个议题；确认双方是否仍愿意继续且能否通过改变要素恢复动力` | `advantage/deadlock-set-aside-item`, `advantage/stalemate-rebuild-momentum-item`, `advantage/impasse-third-party-item` | none | `advantage/deadlock-set-aside`, `advantage/stalemate-rebuild-momentum`, `advantage/impasse-third-party` |
| `restart-stalled-negotiation/restore-momentum-through-process` | `先重建动力，再重设流程` | `困境需要改变持续制造停滞的要素，流程通常是比实质让步更先可调的变量。` | `调整讨论起点、提案起草和参与方式能恢复推进，同时保留实质利益。` | `找出当前流程中反复制造同一立场的环节；优先重设讨论起点、参与者或提案形成方式` | `advantage/stalemate-rebuild-momentum-item`, `harvard/control-the-process-item` | `collection/stalemate-momentum-and-process-control` | `advantage/stalemate-rebuild-momentum`, `harvard/control-the-process` |
| `restart-stalled-negotiation/widen-options-and-preserve-face` | `扩大选项并降低改变态度的成本` | `暂存争议可积累小进展，理解动机可产生新选项，照顾幕后听众可降低改变立场的成本。` | `许多停滞并非缺少可交换利益，而是缺少安全改变立场的路径。` | `先搁置最僵持议题并处理外围事项；把对方动机和幕后听众要求纳入方案与表述` | `advantage/deadlock-set-aside-item`, `harvard/empathy-cuban-missile-crisis-item`, `harvard/audience-behind-the-table-item` | `collection/set-aside-and-audience-framing` | `advantage/deadlock-set-aside`, `harvard/empathy-cuban-missile-crisis`, `harvard/audience-behind-the-table` |
| `restart-stalled-negotiation/escalate-only-when-needed` | `只在必要时升级介入` | `第三方适用于真正的死胡同，但同理心理解可能在升级前揭示新的交换方案。` | `把第三方当作所有停滞的起点会增加成本，也会错过双方自行解决的空间。` | `先检验是否仍能通过理解利益和约束形成新选项；确认双方接近放弃且自行尝试失败后再选择调解或仲裁` | `advantage/impasse-third-party-item`, `harvard/empathy-cuban-missile-crisis-item` | `collection/impasse-third-party-vs-empathy` | `advantage/impasse-third-party`, `harvard/empathy-cuban-missile-crisis` |
| `sources-of-negotiation-power/position-and-context` | `识别位置与情境力量` | `头衔、流程位置和信息掌握会改变对方对你影响力的判断。` | `先识别力量来源，才能区分稳定权力与暂时的情境优势。` | `列出双方的正式身份和流程位置；检查哪些信息被共享、保留或用来施压` | `advantage/legitimate-power-item`, `advantage/situational-power-item`, `advantage/information-power-item` | none | `advantage/legitimate-power`, `advantage/situational-power`, `advantage/information-power` |
| `sources-of-negotiation-power/frame-and-control-process` | `塑造架构与流程` | `架构决定选项如何被评价，流程决定从什么问题和提案开始讨论。` | `不改变实质利益，也可能通过重构表述和流程改变可接受结果的范围。` | `检查当前表述偏向了谁的评价标准；尽早争取讨论起点、提案起草和先谈流程的权利` | `harvard/reframe-not-concede-item`, `harvard/control-the-process-item`, `harvard/process-before-substance-item` | none | `harvard/reframe-not-concede`, `harvard/control-the-process`, `harvard/process-before-substance` |
| `sources-of-negotiation-power/understand-and-structure-information` | `把信息转成对方模型` | `主动提问提供原料，同理心理解动机，ICAP 把信息整理为利益、约束、备选方案和角度。` | `零散信息只有形成可更新的对方模型，才能支持选择和交换判断。` | `主动承认未知并持续提问；用 ICAP 分类信息并随谈判进展更新` | `advantage/information-gathering-item`, `harvard/empathy-cuban-missile-crisis-item`, `harvard/icap-analysis-item` | `collection/information-gathering-to-icap` | `advantage/information-gathering`, `harvard/empathy-cuban-missile-crisis`, `harvard/icap-analysis` |

- [ ] **Step 4: Author the exact bridge steps**

Each bridge uses `understand-left` then `combine-right`; every `how` array contains the two ordered actions shown.

| Bridge | Step | Title | Explanation / Why | How | Nodes / edge / sources |
|---|---|---|---|---|---|
| `stalemate-process-bridge` | `understand-left` | `先识别动力问题` | `困境需要改变一个具体要素以重建动力。` / `继续争论金额只会重复原有停滞。` | `识别失去动力的时点；列出可改变的人员、场合、安排和流程` | node `advantage/stalemate-rebuild-momentum-item`; no edge; source `advantage/stalemate-rebuild-momentum` |
| `stalemate-process-bridge` | `combine-right` | `把动力重建落实为流程重设` | `掌控流程把“改变要素”收敛为讨论起点和提案形成方式。` / `流程调整杠杆大且不必先让出实质利益。` | `重设讨论起点；明确由谁起草首案及如何推进议题` | nodes `advantage/stalemate-rebuild-momentum-item`, `harvard/control-the-process-item`; edge `collection/stalemate-momentum-and-process-control`; sources `advantage/stalemate-rebuild-momentum`, `harvard/control-the-process` |
| `set-aside-audience-bridge` | `understand-left` | `先积累外围进展` | `搁置争议先用外围小问题积累谈判动力。` / `直接强攻最大分歧容易让双方继续固守立场。` | `标记暂时无法解决的议题；先完成可以交换或确认的小事项` | node `advantage/deadlock-set-aside-item`; no edge; source `advantage/deadlock-set-aside` |
| `set-aside-audience-bridge` | `combine-right` | `让结果能对幕后听众交代` | `幕后听众视角帮助双方把已取得的进展表述为可接受结果。` / `协议观感会决定谈判者是否敢于改变公开立场。` | `列出双方需要交代的听众；用不改变实质的表述呈现各自所得` | nodes `advantage/deadlock-set-aside-item`, `harvard/audience-behind-the-table-item`; edge `collection/set-aside-and-audience-framing`; sources `advantage/deadlock-set-aside`, `harvard/audience-behind-the-table` |
| `information-icap-bridge` | `understand-left` | `先主动搜集情报` | `情报搜集从承认未知和主动提问开始。` / `不提问就无法区分猜测与事实。` | `列出当前未知；通过问题和外部准备收集对方信息` | node `advantage/information-gathering-item`; no edge; source `advantage/information-gathering` |
| `information-icap-bridge` | `combine-right` | `用 ICAP 结构化信息` | `ICAP 将信息分别放入利益、约束、备选方案和角度。` / `结构化分类让信息能直接支持方案和让步判断。` | `把每条信息归入 ICAP；持续标记证据、假设和待验证项` | nodes `advantage/information-gathering-item`, `harvard/icap-analysis-item`; edge `collection/information-gathering-to-icap`; sources `advantage/information-gathering`, `harvard/icap-analysis` |
| `impasse-empathy-bridge` | `understand-left` | `先确认是否进入死胡同` | `真正的死胡同可能需要中立第三方调解或仲裁。` / `双方接近放弃时，原有互动方式可能无法自行恢复。` | `确认双方是否已接近放弃；区分需要建议的调解和需要裁决的仲裁` | node `advantage/impasse-third-party-item`; no edge; source `advantage/impasse-third-party` |
| `impasse-empathy-bridge` | `combine-right` | `在升级前检验同理心选项` | `同理心先检验是否能从对方动机中发现未被看见的选项。` / `理解不等于认同，却可能避免不必要的升级。` | `从对方利益和约束重述其行为；在引入第三方前检验由此产生的新选项` | nodes `advantage/impasse-third-party-item`, `harvard/empathy-cuban-missile-crisis-item`; edge `collection/impasse-third-party-vs-empathy`; sources `advantage/impasse-third-party`, `harvard/empathy-cuban-missile-crisis` |

- [ ] **Step 5: Author the exact MethodChain steps**

| Step | Title | Explanation | Why | How | Node / edge / sources |
|---|---|---|---|---|---|
| `diagnose-momentum` | `诊断动力问题` | `把反复重申却没有进展识别为动力问题。` | `只有先确认不是单一议题僵局或真正死胡同，才适合调整推进方式。` | `识别反复出现的立场；确认双方仍愿继续谈判` | node `advantage/stalemate-rebuild-momentum-item`; no edge; source `advantage/stalemate-rebuild-momentum` |
| `redesign-process` | `重设谈判流程` | `把重建动力落实为改变讨论起点和提案形成流程。` | `流程是可调整而又不必先牺牲实质利益的高杠杆变量。` | `选择新的讨论起点；明确首案起草和议题推进方式` | node `harvard/control-the-process-item`; edge `collection/stalemate-momentum-and-process-control`; sources `advantage/stalemate-rebuild-momentum`, `harvard/control-the-process` |
| `make-result-defensible` | `让结果可被对内说明` | `在流程产生方案后，检查双方如何向幕后听众解释结果。` | `无法对内交代的方案即使实质合理，也可能被拒绝。` | `列出双方幕后听众；调整表述使双方都能说明所得` | node `harvard/audience-behind-the-table-item`; edge `harvard/control-process-then-manage-audience`; sources `harvard/audience-behind-the-table`, `harvard/process-before-substance` |

- [ ] **Step 6: Use exact conditions and limitations**

Each guide has one condition and one limitation:

| View | Condition text / sources | Limitation text / sources |
|---|---|---|
| `restart-stalled-negotiation` | `双方仍有继续谈判的意愿，并能辨认当前停滞的层级。` / `advantage/stalemate-rebuild-momentum` | `若双方已接近放弃且自行调整失败，需要评估第三方介入。` / `advantage/impasse-third-party` |
| `sources-of-negotiation-power` | `使用前先区分正式权力、情境权力和暂时的信息优势。` / `advantage/legitimate-power`, `advantage/situational-power`, `advantage/information-power` | `ICAP 是持续更新的判断框架，不保证信息完整或对方愿意披露。` / `advantage/information-gathering`, `harvard/icap-analysis` |
| `stalemate-process-bridge` | `双方仍愿继续，但当前流程无法产生新进展。` / `advantage/stalemate-rebuild-momentum` | `本视图只处理双方仍愿继续但失去动力的困境，不覆盖其他停滞层级。` / `advantage/stalemate-rebuild-momentum` |
| `set-aside-audience-bridge` | `存在可先处理的外围事项，且双方需要向幕后听众交代。` / `advantage/deadlock-set-aside`, `harvard/audience-behind-the-table` | `搁置不能替代最终处理核心分歧。` / `advantage/deadlock-set-aside` |
| `information-icap-bridge` | `谈判者可以持续提问并修正对利益、约束、备选方案和角度的判断。` / `advantage/information-gathering`, `harvard/icap-analysis` | `分类结果是待验证模型，不是对方真实动机的确定事实。` / `harvard/icap-analysis` |
| `impasse-empathy-bridge` | `在升级前仍有机会重新理解对方利益和约束。` / `harvard/empathy-cuban-missile-crisis` | `同理心理解不能保证解除真正的死胡同。` / `advantage/impasse-third-party` |
| `stalemate-to-audience` | `当前停滞主要来自动力和流程，且结果需要双方对内说明。` / `advantage/stalemate-rebuild-momentum`, `harvard/audience-behind-the-table` | `这条路径适用于双方仍愿继续但失去动力的困境，不代表所有停滞都能由流程调整解决。` / `advantage/stalemate-rebuild-momentum` |

- [ ] **Step 7: Validate, complete, resume, and publish**

Create `p1a-formal-guides.test.ts` with Task 14's complete readonly expected object. It reads `P1A_CURATION_ROOT` when set and otherwise reads authority, so the exact same assertion validates candidate and final publication. Run candidate-local Schema/ref/evidence/golden tests before writing the curation completion response. Resume the structured workflow through `ready_to_publish`; its final resume performs the transaction. A validation or publication failure must leave authority unchanged. After success, verify the receipt has `curationScope: "view_guides"`, zero rewritten Book keys, and the new publication fingerprint.

```fish
env P1A_CURATION_ROOT=$p1a_curation_root npx vitest run packages/schema/src/view-curation.test.ts packages/compiler/src/views/emit-view-guide.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/p1a-formal-guides.test.ts
git diff --check
```

Expected: all seven authored views deep-equal the golden matrix, every evidence closure passes, every guide is below 6,000 graphemes, Gate 1 remains valid, and authority changes only after the final workflow transaction.

- [ ] **Step 8: Commit authority changes**

```fish
git add packages/compiler/src/p1a-formal-guides.test.ts curation/collections/negotiation-strategy--a13f2c/views
git commit -m "feat(curation): explain the negotiation reasoning views"
```

### Task 15: Complete Gate 5 automation and published acceptance

**Files:**
- Modify: `packages/compiler/src/p1a-formal-guides.test.ts`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Create: `packages/web/e2e/gate-5-reasoning.spec.ts`
- Create: `packages/web/e2e/gate-5-published-reasoning.spec.ts`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Create: `packages/web/scripts/prepare-published-e2e.ts`
- Create: `packages/web/src/build/prepare-published-e2e.test.ts`
- Create: `packages/web/src/build/published-e2e-contract.test.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/package.json`
- Create: `docs/acceptance/2026-08-06-gate-5.md`
- Modify: `docs/running-the-app.md`

- [ ] **Step 1: Extend the formal guide golden test for authority acceptance**

Run the Task 14 readonly expected object—including every step `title`—without `P1A_CURATION_ROOT` and deep-equal all four authority YAML files. Add aggregate assertions for exactly six authored Canvas guides plus one MethodChain guide, no full-graph authored guide, every guide below the formal 6,000-grapheme budget, both books in every multi-book guide, the new runtime/schema versions, and MethodChain node refs exactly equal to the complete main chain.

- [ ] **Step 2: Add accessibility coverage**

Run axe against collapsed and expanded guides on desktop and mobile. Keyboard coverage includes disclosure, step selection, node evidence button, Escape clear, focus restoration from NodeDetails, and no hidden expanded content in the accessibility tree.

- [ ] **Step 3: Add Playwright journeys**

`gate-5-reasoning.spec.ts` contains the broader dev journeys: Journey A opens the common question, reads summary/conclusion, expands the guide, selects `restore-momentum-through-process`, and verifies the two declared nodes/edge are emphasized. Journey B opens the MethodChain, selects its second guide step, verifies DOM order is unchanged, opens a node source, and returns. Run at desktop and 390px viewport; add reduced-motion and forced-colors smoke assertions.

`gate-5-published-reasoning.spec.ts` is a separate formal journey with no `page.route()`, request interception, fixture injection, or mocked runtime. It opens the published formal route, asserts the exact common-question summary, expands the guide, selects `先重建动力，再重设流程`, observes the two evidence node titles, then opens the published Collection Skill and finds the same step title/source-reference section. `published-e2e-contract.test.ts` reads this file and rejects `page.route`, `route.fulfill`, and runtime-fixture imports.

- [ ] **Step 4: Make published E2E rebuild and publish its own artifact**

Write `packages/web/src/build/prepare-published-e2e.test.ts` for `prepare-published-e2e.ts`; keep the script import-safe behind a main-module guard and inject a command runner. Assert this exact order:

1. run root `npm run build`;
2. discover every sorted authority route directory containing `curation/collections/<route>/collection.yaml`;
3. run one root `npm run compile -- publish --route <route1> --route <route2> ...` with the complete non-empty route set;
4. return only after publish succeeds.

Reject zero routes and stop before Playwright/server startup if build or publish fails. Implement the script with project root resolved from `import.meta.url`; never depend on npm workspace cwd. Add `prepare:e2e:published` to the Web package. Change `playwright.published.config.ts` to `testMatch: ["published-shell.spec.ts", "gate-5-published-reasoning.spec.ts"]` and `webServer.command: "npm run prepare:e2e:published && npm run serve:published"`, preserving `reuseExistingServer: false`. `published-e2e-contract.test.ts` also reads the config and asserts both test names plus prepare-before-serve ordering. Build and formal all-route publish therefore finish before the static server snapshots root `dist/`, and the real guide journey cannot silently fall back to the Vite-dev configuration. `test:e2e:published` remains the single user-facing test command.

- [ ] **Step 5: Commit test and orchestration code before formal publish**

P0-F publication requires a clean tracked worktree. Commit the tests, script, config, and package metadata before running the published journey; do not create or edit the acceptance/running documents yet.

```fish
git add packages/compiler/src/p1a-formal-guides.test.ts packages/web/src/e2-accessibility.test.tsx packages/web/e2e/gate-5-reasoning.spec.ts packages/web/e2e/gate-5-published-reasoning.spec.ts packages/web/e2e/published-shell.spec.ts packages/web/scripts/prepare-published-e2e.ts packages/web/src/build/prepare-published-e2e.test.ts packages/web/src/build/published-e2e-contract.test.ts packages/web/playwright.published.config.ts packages/web/package.json
git commit -m "test: automate published reasoning guide acceptance"
```

- [ ] **Step 6: Execute the complete regression from the clean commit**

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: PASS. Record actual counts, formal route set, publication fingerprint, browser journeys, and the explicit representative-slice limitation in `docs/acceptance/2026-08-06-gate-5.md`.

- [ ] **Step 7: Write acceptance and running instructions**

Document how to rebuild/publish P1-A guides, how an Agent edits only the candidate curation root during a P0-F run, and how to open the guide in the published UI. All commands use fish syntax and the final P0-F CLI grammar.

- [ ] **Step 8: Verify and commit acceptance documents**

Run `npx vitest run packages/web/src/build/prepare-published-e2e.test.ts packages/web/src/build/published-e2e-contract.test.ts packages/compiler/src/p1a-formal-guides.test.ts` and `git diff --check`; expected PASS.

```fish
git add docs/acceptance/2026-08-06-gate-5.md docs/running-the-app.md
git commit -m "docs: record evidence-backed reasoning acceptance"
```

### Task 16: Perform whole-branch specification and code-quality review

**Files:**
- Modify only files required by review findings

- [ ] **Step 1: Review specification compliance**

Map every P1-A product bullet and Gate 5 criterion to code/tests. Confirm no ChapterDigest, generic Agent Skill, personalized action plan, new relation truth source, browser LLM call, or invented P0-F workflow state entered the branch.

- [ ] **Step 2: Review dependency and source safety**

Trace one guide-only node, edge, and source through authoring Schema, ref resolution, runtime validation, isolation, release gate, Skill reference index, portable budget, artifact scan, Web loader, and UI. Confirm every consumer uses the same guide text and source identity.

- [ ] **Step 3: Review UI state composition**

Verify guide emphasis composes with book/content/relation focus, preset switching and MethodChain navigation clear only ephemeral guide selection, and NodeDetails history/focus behavior remains unchanged.

- [ ] **Step 4: Run the complete regression again after review changes**

Run the Task 15 command matrix.

Expected: PASS with no tracked generated `dist/`, `compiled/`, `local-sources/`, `.work/`, or test artifacts.

- [ ] **Step 5: Commit only if review changed code or docs**

Use one concrete Conventional Commit describing the resulting capability; do not create a commit named `fix review findings` or containing a phase-only subject.

## Gate 5 completion definition

P1-A is complete only when:

1. P0-F final workflow is the actual base; the only new entry is the versioned, zero-source-drift, guide-field-only `--recurate-guides` branch. Its strict, run-bound prepare-time authority snapshot is revalidated before generation acceptance, curation completion, and under the publication lock; concurrent runs cannot cause a lost update. It is bound to the current owner/authority identity, cannot rename or overwrite, and uses the same CAS, candidate, lock, transaction, receipt, and recovery kernel.
2. All six authored Canvas presets and the formal MethodChain carry valid guides; full graph carries `null`.
3. Every guide step references at least one existing node and confirmed SourceSpan; every source belongs to the node/synthesis/edge evidence closure and every referenced dependency contributes evidence.
4. MethodChain guide node refs cover the complete main chain exactly once as contiguous slices; missing, duplicate, reversed, and branch nodes fail.
5. Guide-only drift participates in complete-unit isolation and required/optional release decisions.
6. Web and Collection Skill render the same authored guide without browser generation or reconstructed prose.
7. Desktop/mobile guide interaction is keyboard accessible and composes with existing focus controls.
8. The published E2E command itself performs current Web build and one complete all-route publish before starting the static server. Its selected `gate-5-published-reasoning.spec.ts` journey uses no request interception, fixture injection, or runtime mock and proves the built shell, formal guide interaction, Skill parity, and current runtime data rather than a stale `dist/` or dev server.
9. Acceptance explicitly states that reasoning is complete only within the current representative curation slice.
10. Full regression, typecheck, lint, build, safety scan, deterministic candidate emit, transactional guide-only publish, E2E and `git diff --check` pass.
