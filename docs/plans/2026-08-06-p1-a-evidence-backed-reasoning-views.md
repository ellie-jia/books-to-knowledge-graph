# P1-A Evidence-backed Reasoning Views Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 P0-F 可恢复 `build/update/resume` 闭环上，为当前正式 Collection 的问题、跨书主题和方法路径增加可校验的完整推理导读，并使同一策展真源同时驱动 Web 与 Collection Skill。

**Architecture:** 扩展现有 Canvas preset 和 MethodChain 策展，每个 Agent 创作视图携带统一 `guide`。`guide` 只解释现有 KnowledgeNode、KnowledgeEdge、SourceSpan 和 MethodChain 顺序；Compiler 解析 scoped refs、完成交叉校验并投影运行时 ID，Web 不生成文字。P0-F 候选策展根、隔离计划、release gate 和可恢复发布仍是唯一权威工作流。

**Tech Stack:** TypeScript 5、Zod、YAML、Node.js 20、Vitest、React 18、React Router、React Flow、i18next、Playwright、现有 Compiler publication kernel。

---

## Prerequisites and scope

- 必须先将 P0-F 最终实现与 review 结果合入 `main`，再把当前 UI refinement 分支 rebase 到该提交。
- 执行前重新核对 P0-F 最终 `workflow-run`、`awaiting_curation`、candidate root 和 finalizer 签名；本计划不用假定的 P0-F API 替换已合入实现。
- P1-A 只覆盖当前 25 个左右代表性节点、6 个 Agent 创作 Canvas preset 和 1 个 MethodChain；`full-graph` 不生成伪线性论证。
- 逐章 `ChapterDigest`、全书覆盖、通用 Agent Skill、`recuration-required`、个性化行动方案、问答和学习状态都不在本计划。
- 任何导读声明都必须引用已有节点与已确认 SourceSpan；不为补齐导读而新建无来源节点或关系。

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
- Every step has at least one node and source. Conditions/limitations each have at least one source.
- Arrays preserve authored reasoning order. Ref arrays are unique but not sorted by the Compiler; duplicate refs fail authoring validation.
- Runtime source keys remain `<bookKey>/<sourceLabel>` because they already identify `SourceSpan`; node/edge refs become deterministic runtime IDs.
- `guide` text is portable generated prose, never a quote field. It is scanned as untrusted generated content and may not contain machine-local paths, prompt injection shapes, copied long passages, or hidden executable directives.
- Canvas `reason` and MethodChain `goal` remain short navigation copy. They do not duplicate or override `guide`.

### Task 1: Lock the P1-A product contract

**Files:**
- Modify: `docs/product/product-spec.md`
- Modify: `docs/product/copyright-and-source-boundaries.md`
- Create: `packages/compiler/src/p1a-product-contract.test.ts`

- [ ] **Step 1: Write the read-only contract test**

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

- [ ] **Step 2: Run the contract test**

Run: `npx vitest run packages/compiler/src/p1a-product-contract.test.ts`

Expected: PASS against the product documents committed immediately before this plan.

- [ ] **Step 3: Commit**

```fish
git add docs/product/product-spec.md docs/product/copyright-and-source-boundaries.md packages/compiler/src/p1a-product-contract.test.ts
git commit -m "docs: define evidence-backed reasoning views"
```

### Task 2: Define shared authoring and runtime guide schemas

**Files:**
- Create: `packages/schema/src/view-guide.ts`
- Create: `packages/schema/src/view-guide.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: Write failing schema tests**

Cover a valid multilingual guide and rejection of: empty steps, duplicate step keys, duplicate refs, missing node/source evidence, unknown fields, empty `how` entries, and text over grapheme limits. Use an emoji ZWJ sequence to prove limits use `countGraphemes()` rather than `String.length`.

Expected limits:

```ts
export const GUIDE_SUMMARY_MAX = 500;
export const GUIDE_CONCLUSION_MAX = 800;
export const GUIDE_STEP_TEXT_MAX = 800;
export const GUIDE_HOW_ITEM_MAX = 500;
export const GUIDE_STATEMENT_MAX = 500;
```

- [ ] **Step 2: Run the tests to verify failure**

Run: `npx vitest run packages/schema/src/view-guide.test.ts`

Expected: FAIL because `view-guide.ts` does not exist.

- [ ] **Step 3: Implement the schemas**

Create one grapheme-limited string helper local to `view-guide.ts`, reuse `semanticKeySchema`, `scopedNodeRefSchema`, `scopedEdgeRefSchema`, `scopedSourceRefSchema`, and export:

```ts
export const viewGuideCurationSchema = z.object({
  summary: guideSummarySchema,
  conclusion: guideConclusionSchema,
  steps: z.array(viewGuideCurationStepSchema).min(1),
  conditions: z.array(viewGuideCurationStatementSchema),
  limitations: z.array(viewGuideCurationStatementSchema),
}).strict().superRefine(refineUniqueStepKeys);

export const viewGuideRuntimeSchema = z.object({
  summary: guideSummarySchema,
  conclusion: guideConclusionSchema,
  steps: z.array(viewGuideRuntimeStepSchema).min(1),
  conditions: z.array(viewGuideRuntimeStatementSchema),
  limitations: z.array(viewGuideRuntimeStatementSchema),
}).strict().superRefine(refineUniqueStepKeys);
```

Every ref array uses `.min(1)` where required plus a duplicate-ref refinement. Runtime `nodeIds` and `sourceKeys` are required; `edgeIds` and `how` may be empty.

- [ ] **Step 4: Export and verify**

Run: `npx vitest run packages/schema/src/view-guide.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/schema/src/view-guide.ts packages/schema/src/view-guide.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): define evidence-backed view guides"
```

### Task 3: Require guides in authored views and project them in runtime schemas

**Files:**
- Modify: `packages/schema/src/presentation.ts`
- Modify: `packages/schema/src/presentation.test.ts`
- Modify: `packages/schema/src/view-curation.ts`
- Modify: `packages/schema/src/view-curation.test.ts`
- Modify: `packages/schema/src/canvas-runtime.ts`
- Modify: `packages/schema/src/canvas-runtime.test.ts`
- Modify: `packages/schema/src/method-chain-runtime.ts`
- Modify: `packages/schema/src/method-chain-runtime.test.ts`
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

- [ ] **Step 1: Add failing authoring tests**

Assert that Canvas preset, every local bridge entry, and MethodChain reject a missing guide. Assert `overview` remains unchanged. Add one valid guide to each fixture kind.

- [ ] **Step 2: Add failing runtime tests**

Assert `CanvasRuntimePreset.guide` is `ViewGuideRuntime | null`, `full-graph` accepts only `null`, authored kinds reject `null`, and MethodChain runtime always requires a guide.

- [ ] **Step 3: Run the tests to verify failure**

Run: `npx vitest run packages/schema/src/presentation.test.ts packages/schema/src/view-curation.test.ts packages/schema/src/canvas-runtime.test.ts packages/schema/src/method-chain-runtime.test.ts`

Expected: FAIL because the existing view shapes have no `guide`.

- [ ] **Step 4: Extend the strict schemas**

Add `guide: viewGuideCurationSchema` to `canvasSemanticPresetObjectSchema`, `bridgeSchema`, and `methodChainObjectSchema`. Add `guide: viewGuideRuntimeSchema.nullable()` to Canvas runtime plus the kind/null cross-field check; add required `guide` to MethodChain runtime.

- [ ] **Step 5: Update only real view fixtures**

Use compact fixture guides with valid fixture refs. Do not weaken guide requirements with `.optional()` to avoid updating fixtures. Do not add a guide to `overview.yaml`.

Update every TypeScript runtime literal found by:

```fish
rg -l 'CanvasRuntimePreset|MethodChainRuntime|reason: "|goal: "' packages/web --glob '*.{ts,tsx}'
```

Book-only synthesized presets use `guide: null`; authored Canvas and MethodChain test fixtures use one valid compact runtime guide. These are shape migrations only—guide interaction remains in Tasks 8–10.

- [ ] **Step 6: Verify**

Run: `npx vitest run packages/schema/src/presentation.test.ts packages/schema/src/view-curation.test.ts packages/schema/src/canvas-runtime.test.ts packages/schema/src/method-chain-runtime.test.ts packages/compiler/src/load-fixture.views.test.ts packages/web/src/explore/BookKnowledgeCanvas.test.tsx packages/web/src/data/exploration-contracts.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 7: Commit**

```fish
git add packages/schema/src packages/compiler/src/load-fixture.views.test.ts fixtures/ui/views fixtures/ui/publication
git commit -m "feat(schema): attach guides to authored knowledge views"
```

### Task 4: Resolve guide node, edge, and source references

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

- [ ] **Step 2: Write failing guide projection tests**

Use a guide whose authored node/edge/source refs resolve to deterministic runtime IDs/keys. Assert text and authored order are byte-identical, and missing/wrong-type refs fail before runtime Schema parsing.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/views/resolve-refs.test.ts packages/compiler/src/views/emit-view-guide.test.ts`

Expected: FAIL because source resolution and the guide emitter do not exist.

- [ ] **Step 4: Implement one projection function**

`buildViewGuide(input, guide, context)` must be the only authoring-to-runtime conversion. Both Canvas and MethodChain emitters call it; neither reimplements mapping.

- [ ] **Step 5: Enforce MethodChain order**

For a MethodChain, flatten `guide.steps[].nodeKeys` after removing repeated adjacent refs and assert it is a subsequence of the declared main `steps` in the same order. Reject guide edge refs that are not declared chain transitions or branch edges. This permits one guide step to explain multiple adjacent chain nodes but forbids reordering or inventing a path.

- [ ] **Step 6: Emit `null` only for full graph**

`fullGraphPreset()` produces `guide: null`; every authored preset calls `buildViewGuide`. MethodChain runtime receives its required projected guide.

- [ ] **Step 7: Verify**

Run: `npx vitest run packages/compiler/src/views/resolve-refs.test.ts packages/compiler/src/views/emit-view-guide.test.ts packages/compiler/src/views/emit-canvas.test.ts packages/compiler/src/views/emit-method-chain.test.ts`

Expected: PASS.

- [ ] **Step 8: Commit**

```fish
git add packages/compiler/src/views packages/schema/src
git commit -m "feat(compiler): compile evidence-backed view guides"
```

### Task 5: Close guide isolation and release-gate dependencies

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

### Task 6: Validate runtime guides across collection files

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

### Task 7: Export the same guide to Collection Skill modules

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

### Task 8: Build the shared accessible guide component

**Files:**
- Create: `packages/web/src/explore/ViewGuide.tsx`
- Create: `packages/web/src/explore/ViewGuide.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write failing component tests**

Cover visible summary/conclusion, collapsed details by default, disclosure `aria-expanded`, authored step order, conditions/limitations, active-step `aria-pressed`, second-click clear, Escape clear, and focus remaining on the activated step. Test 320 CSS px without asserting jsdom layout geometry.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/web/src/explore/ViewGuide.test.tsx`

Expected: FAIL because the component does not exist.

- [ ] **Step 3: Implement the component**

Use a native button for disclosure and one button per reasoning step. Props are `guide`, `activeStepKey`, `onSelectStep`, and `onOpenNode`. Render node evidence as buttons using titles supplied by the caller; render source evidence as book/chapter labels, not raw machine IDs alone. Do not add a second overlay for sources in P1-A.

- [ ] **Step 4: Style without displacing the canvas excessively**

The always-visible portion contains a small eyebrow, summary, conclusion, and disclosure. Expanded content uses a readable single column with a maximum text measure; desktop may place evidence metadata in a narrow secondary column. Reduced motion removes height/opacity transitions. Forced colors preserves borders and active state.

- [ ] **Step 5: Verify**

Run: `npx vitest run packages/web/src/explore/ViewGuide.test.tsx && npm run typecheck && npm run lint`

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/explore/ViewGuide.tsx packages/web/src/explore/ViewGuide.test.tsx packages/web/src/i18n packages/web/src/styles.css
git commit -m "feat(web): add accessible reasoning guide disclosure"
```

### Task 9: Link Canvas guide steps to graph emphasis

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

### Task 10: Link MethodChain guides without creating a second sequence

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

### Task 11: Curate the formal two-book golden guides

**Files:**
- Modify: `curation/collections/negotiation-strategy--a13f2c/views/common-question-stalemate.yaml`
- Modify: `curation/collections/negotiation-strategy--a13f2c/views/multiple-perspectives-power.yaml`
- Modify: `curation/collections/negotiation-strategy--a13f2c/views/local-bridges.yaml`
- Modify: `curation/collections/negotiation-strategy--a13f2c/views/stalemate-to-audience.yaml`

- [ ] **Step 1: Generate the formal candidate through P0-F boundaries**

Start from the final P0-F candidate curation root or a development candidate assembled by its supported API. The Agent may read only source spans required by the following matrix. It writes YAML in the candidate root, runs validation there, and only the final P0-F transaction advances authority. If P0-F final code exposes a documented curation-only developer path, use it; otherwise do not invent `--recurate` in P1-A.

- [ ] **Step 2: Author the common-question guide**

Use exactly these reasoning units:

| Step key | Claim | Nodes | Edges | Sources |
|---|---|---|---|---|
| `classify-stall` | 先区分僵局、困境和死胡同，因为三者对应的干预强度不同 | three `advantage/*deadlock|stalemate|impasse*` nodes | none | matching three Advantage sources |
| `restore-momentum-through-process` | 不只“改变一个要素”，而是优先改变持续制造僵局的讨论流程 | `advantage/stalemate-rebuild-momentum-item`, `harvard/control-the-process-item` | `collection/stalemate-momentum-and-process-control` | the two edge evidence sources |
| `widen-options-and-preserve-face` | 理解对方动机扩大选项，暂存争议与照顾幕后听众降低改变立场的成本 | `advantage/deadlock-set-aside-item`, `harvard/empathy-cuban-missile-crisis-item`, `harvard/audience-behind-the-table-item`, synthesis | `collection/set-aside-and-audience-framing` | corresponding three book sources |
| `escalate-only-when-needed` | 第三方介入是死胡同选项而非所有停滞的起点 | `advantage/impasse-third-party-item`, `harvard/empathy-cuban-missile-crisis-item` | `collection/impasse-third-party-vs-empathy` | edge evidence sources |

Conclusion: diagnose first, then change momentum/process, widen options and preserve face; third-party escalation is conditional rather than universal.

- [ ] **Step 3: Author the power guide**

Use three ordered steps: `position-and-context` with the three Advantage power nodes/sources; `frame-and-control-process` with the three Harvard framing/process nodes/sources; `understand-and-structure-information` with Advantage information gathering plus Harvard empathy/ICAP and `collection/information-gathering-to-icap`. Conclusion: negotiation power is not a single possession but the ability to shape position, process, and the information model of the other side.

- [ ] **Step 4: Author four local-bridge guides**

Each bridge guide has two steps: explain the left endpoint contribution, then the incremental value of combining it with the right endpoint. Use only its `coreEdgeKeys`, endpoint nodes, `defaultContext` nodes that are necessary to explain the next consequence, and the edge's `evidenceSourceRefs` plus any context-node source. The exact conclusions are:

1. `stalemate-process-bridge`: rebuild momentum becomes actionable by choosing the negotiation process as the first variable to redesign.
2. `set-aside-audience-bridge`: accumulate substantive momentum first, then frame the result so both sides can defend it to audiences.
3. `information-icap-bridge`: information awareness becomes an executable analysis of interests, constraints, alternatives, and perspectives.
4. `impasse-empathy-bridge`: third-party intervention is one route; accurate understanding can sometimes reveal an option before escalation.

- [ ] **Step 5: Author the MethodChain guide**

Use exactly three guide steps in the existing main-chain order:

```text
advantage/stalemate-rebuild-momentum-item
→ harvard/control-the-process-item
→ harvard/audience-behind-the-table-item
```

Use only the two existing transition edges. Explain: diagnose a momentum problem; redesign the process variable; then make the resulting agreement defensible to both audiences. Include a limitation sourced from `advantage/impasse-third-party`: a genuine impasse may require escalation beyond this three-step path.

- [ ] **Step 6: Run semantic and deterministic checks**

Run the final P0-F-supported candidate validation plus:

```fish
npx vitest run packages/schema/src/view-curation.test.ts packages/compiler/src/views/emit-view-guide.test.ts packages/compiler/src/curation/gate-1.test.ts
npm run compile -- publish --dry-run --route negotiation-strategy--a13f2c
git diff --check
```

Expected: all seven authored views compile; all scoped refs resolve; Gate 1 remains valid because existing node/edge semantics are unchanged; dry-run passes portable scan and writes no authority targets.

- [ ] **Step 7: Commit**

```fish
git add curation/collections/negotiation-strategy--a13f2c/views
git commit -m "feat(curation): explain the negotiation reasoning views"
```

### Task 12: Complete Gate 5 automation and published acceptance

**Files:**
- Create: `packages/compiler/src/p1a-formal-guides.test.ts`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Create: `packages/web/e2e/gate-5-reasoning.spec.ts`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Create: `docs/acceptance/2026-08-06-gate-5.md`
- Modify: `docs/running-the-app.md`

- [ ] **Step 1: Add the formal guide matrix test**

Load the authority curation and assert exactly six authored Canvas guides plus one MethodChain guide, no full-graph authored guide, every step has node/source evidence, both books appear across every multi-book guide, and MethodChain guide order matches the chain.

- [ ] **Step 2: Add accessibility coverage**

Run axe against collapsed and expanded guides on desktop and mobile. Keyboard coverage includes disclosure, step selection, node evidence button, Escape clear, focus restoration from NodeDetails, and no hidden expanded content in the accessibility tree.

- [ ] **Step 3: Add Playwright journeys**

Journey A opens the common question, reads summary/conclusion, expands the guide, selects `restore-momentum-through-process`, and verifies the two declared nodes/edge are emphasized. Journey B opens the MethodChain, selects its second guide step, verifies DOM order is unchanged, opens a node source, and returns. Run at desktop and 390px viewport; add reduced-motion and forced-colors smoke assertions.

- [ ] **Step 4: Make published E2E rebuild its own artifact**

Use the repository's final P0-F production sequence to run Web build, formal all-route publish, published server, then Playwright. Never reuse a stale root `dist/` and never validate only the Vite dev server.

- [ ] **Step 5: Execute the complete regression**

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

- [ ] **Step 6: Update running instructions**

Document how to rebuild/publish P1-A guides, how an Agent edits only the candidate curation root during a P0-F run, and how to open the guide in the published UI. All commands use fish syntax and the final P0-F CLI grammar.

- [ ] **Step 7: Commit**

```fish
git add packages/compiler/src/p1a-formal-guides.test.ts packages/web/src/e2-accessibility.test.tsx packages/web/e2e/gate-5-reasoning.spec.ts packages/web/e2e/published-shell.spec.ts docs/acceptance/2026-08-06-gate-5.md docs/running-the-app.md
git commit -m "test: complete evidence-backed reasoning acceptance"
```

### Task 13: Perform whole-branch specification and code-quality review

**Files:**
- Modify only files required by review findings

- [ ] **Step 1: Review specification compliance**

Map every P1-A product bullet and Gate 5 criterion to code/tests. Confirm no ChapterDigest, generic Agent Skill, personalized action plan, new relation truth source, browser LLM call, or invented P0-F workflow state entered the branch.

- [ ] **Step 2: Review dependency and source safety**

Trace one guide-only node, edge, and source through authoring Schema, ref resolution, runtime validation, isolation, release gate, Skill reference index, portable budget, artifact scan, Web loader, and UI. Confirm every consumer uses the same guide text and source identity.

- [ ] **Step 3: Review UI state composition**

Verify guide emphasis composes with book/content/relation focus, preset switching and MethodChain navigation clear only ephemeral guide selection, and NodeDetails history/focus behavior remains unchanged.

- [ ] **Step 4: Run the complete regression again after review changes**

Run the Task 12 command matrix.

Expected: PASS with no tracked generated `dist/`, `compiled/`, `local-sources/`, `.work/`, or test artifacts.

- [ ] **Step 5: Commit only if review changed code or docs**

Use one concrete Conventional Commit describing the resulting capability; do not create a commit named `fix review findings` or containing a phase-only subject.

## Gate 5 completion definition

P1-A is complete only when:

1. P0-F final workflow is the actual base and no competing curation/publish path was introduced.
2. All six authored Canvas presets and the formal MethodChain carry valid guides; full graph carries `null`.
3. Every guide step references at least one existing node and confirmed SourceSpan; all optional edge refs resolve.
4. MethodChain guide order cannot disagree with steps/transitions/branches.
5. Guide-only drift participates in complete-unit isolation and required/optional release decisions.
6. Web and Collection Skill render the same authored guide without browser generation or reconstructed prose.
7. Desktop/mobile guide interaction is keyboard accessible and composes with existing focus controls.
8. Production-published E2E proves the built shell and formal runtime data, not a stale `dist/` or dev server.
9. Acceptance explicitly states that reasoning is complete only within the current representative curation slice.
10. Full regression, typecheck, lint, build, safety scan, deterministic dry-run, E2E and `git diff --check` pass.
