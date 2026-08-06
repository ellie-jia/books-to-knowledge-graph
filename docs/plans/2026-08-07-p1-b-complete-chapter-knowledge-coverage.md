# P1-B Complete Chapter Knowledge Coverage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 P0-F 可恢复构建更新闭环和 P1-A 证据化推理合同之上，让 Collection 中每一本书的每个可用章节都有独立、可追溯、可增量复用的 `ChapterDigest`，并在 Web 与 Collection Skill 中完整可达，同时继续保持 Book Map 是精选知识图谱。

**Architecture:** P1-B 建立“完整章节知识层 + 精选图谱层”两层模型。Parser 仍是章节、段落和 anchor 真源；确定性 chunk planner 只在 P0-F 私有运行目录生成逐段不重叠的 Agent 请求；外部 Agent 在 candidate curation root 写入逐章 Digest、稳定 SourceSpan 和提升映射；Compiler 校验每个章节、来源、提升节点和覆盖锁，生成按章懒加载的 runtime、Skill 章节文件与覆盖报告。章节、Digest、主题和 chunk 永不成为 KnowledgeEdge 端点。P0-F candidate、handoff、transaction、receipt 和 publish kernel 仍是唯一写入 authority 的路径。

**Tech Stack:** TypeScript 5、Zod、YAML、Node.js 20、Vitest、React 18、React Router、i18next、Playwright、现有 Parser Book Package、P0-F workflow/publication kernel、P1-A `guide` contract。

---

## Status, prerequisites, and scope

**Status: DRAFT — do not execute yet.**

- 必须先完成并合入 P0-F，通过 Gate 4。
- 必须再完成并合入 P1-A，通过 Gate 5。
- 开始实施前，把本分支 rebase 到包含两者的 `main`，重新核对实际的 `workflow-run`、`awaiting_curation`、candidate root、curation request/complete、P1-A guide loader/emitter 和 finalizer API。本计划中的路径是目标结构；若 P0-F/P1-A 最终命名不同，只调整适配点，不复制第二套流程。
- P1-B 覆盖所有 Parser 产出的可用章节，但不宣称穷尽章节中的每句话或全书的每个知识点。
- P1-B 不实现通用 Agent Skill、不在 CLI 内嵌模型 SDK、不新增 `quick | standard | deep` profile，也不新增 `recuration-required` 状态；这些属于 P1-C。
- 本阶段用当前两本正式谈判书作为完整黄金样本。P1-C 才负责证明任意新领域文件夹可由通用 Agent 自动完成同样策展。
- 本阶段允许 Agent 根据逐章复核新增或调整高价值 KnowledgeNode、KnowledgeEdge 和 P1-A guide，但不要求每章必须提升节点。
- 完整章节正文仍只存在于 `compiled/`、P0-F 私有 candidate 或 `local-sources/`；不得进入 `dist/data`、Collection Skill、coverage report 或 Git 中的策展 YAML。

Baseline after rebasing onto completed P1-A:

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: all commands PASS before P1-B changes. Record actual counts in the execution log; do not copy historical counts into acceptance documents.

## Fixed product boundary

### Two layers, one evidence system

```text
Parser Book Package
  chapters + paragraphs + anchors
            │
            ├── complete chapter layer
            │     ChapterDigest for every usable chapter
            │     coverage proof + source-backed semantic units
            │
            └── curated graph layer
                  selected KnowledgeNodes + explicit KnowledgeEdges
                  P1-A guides explain selected views
```

- `ChapterDigest` answers “这一章讲了什么、有哪些概念/方法/机制、何时成立、有什么限制”。
- Book Map answers “哪些知识值得成为可复用节点，哪些关系足以进入图谱”。
- `ChapterDigest` item may link to promoted Book Map nodes, but the link is metadata, not a graph edge.
- A chapter with no promoted node is valid only when it still has a valid Digest and an explicit `zeroPromotionReason`.
- Web and Skill consume the same compiled Digest. Neither surface summarizes paragraphs at runtime.

### Usable chapter and exact chunk coverage

- “可用章节” means every `chapters.json.chapters[]` entry accepted by the current Book Package schema. The current Parser contract already requires at least one anchor per normalized chapter.
- Planner sorts paragraphs by chapter order then paragraph order and assigns each paragraph to exactly one chunk.
- A chunk never splits one paragraph and never overlaps another chunk. Adjacency context is expressed only by `previousAnchorId`/`nextAnchorId` metadata, never by duplicating paragraph text.
- Target chunk size is `12_000` graphemes. If a single paragraph exceeds it, that paragraph forms one oversize chunk and the plan records `oversizeSingleParagraph=true`.
- Chunk key is deterministic: `<chapterKey>--<three-digit-ordinal>`. Identical Book Package bytes and planner version produce byte-identical plans and request hashes.
- Chunk request text is private working data under `.work/collections/<runId>/chapter-analysis/` and is never a publication transaction target.

### Authoring contract

One file per chapter:

```text
curation/books/<bookKey>/chapter-digests/<chapterKey>.yaml
```

Target authoring shape:

```ts
type SourcedStatement = {
  text: string;
  sourceRefs: string[];
  promotedNodeRefs: string[];
};

type ChapterDigestCuration = {
  schemaVersion: 1;
  bookKey: string;
  chapterKey: string;
  summary: { text: string; sourceRefs: string[] };
  concepts: Array<{
    key: string;
    term: string;
    definition: string;
    sourceRefs: string[];
    promotedNodeRefs: string[];
  }>;
  methods: Array<{
    key: string;
    title: string;
    whenToUse: string;
    how: string[];
    whyItWorks: string;
    sourceRefs: string[];
    limitations: SourcedStatement[];
    promotedNodeRefs: string[];
  }>;
  mechanisms: Array<{
    key: string;
    title: string;
    explanation: string;
    sourceRefs: string[];
    promotedNodeRefs: string[];
  }>;
  conditions: SourcedStatement[];
  limitations: SourcedStatement[];
  zeroPromotionReason?: string;
};
```

Validation rules:

- `summary.sourceRefs` is non-empty.
- The combined `concepts + methods + mechanisms + conditions + limitations` contains at least one semantic unit.
- Keys are unique within the whole chapter, not only within each category.
- Ref arrays are non-empty where shown, contain no duplicates, and preserve authored order.
- Local `sourceRefs` resolve through the same book's `book-map.yaml` and `anchors.lock.json`; every resolved SourceSpan belongs to this Digest's `chapterKey`.
- Local `promotedNodeRefs` resolve through the same Book Map. Compiler derives runtime node IDs; Agent never writes runtime IDs.
- Every promoted node must share at least one source label with the item that promotes it. This proves a semantic/evidence connection without inventing a KnowledgeEdge.
- `zeroPromotionReason` is required exactly when the union of all `promotedNodeRefs` is empty, and forbidden otherwise.
- Generated prose limits use grapheme counts: summary `1_200`, term/title `160`, definition/explanation/when/why `800`, how item and condition/limitation `500`, zero-promotion reason `500`.
- Digest has no quote field. Original wording may appear only in existing registered SourceSpan `quote` fields under the portable excerpt budget.

### Persistent coverage and incremental contract

Each book curation owns a generated, version-controlled lock:

```text
curation/books/<bookKey>/chapter-digests.lock.json
```

It contains no paragraph text. It records:

```ts
type ChapterDigestLockEntry = {
  chapterKey: string;
  chapterContentHash: string;
  plannerFingerprint: string;
  chunkPlanHash: string;
  chunkCompletionHashes: string[];
  digestHash: string;
  sourceRefs: string[];
  promotedNodeRefs: string[];
};
```

- `chapterContentHash` hashes canonical ordered `{anchorId, textHash}` pairs, not raw text.
- Unchanged means same `chapterContentHash`, same planner fingerprint, same ChapterDigest schema/prompt contract fingerprint, valid Digest hash, and all referenced source/node identities still valid.
- Unchanged chapters reuse authority Digest and lock byte-for-byte.
- Added/modified chapters require new chunk completion and Digest. Removed chapters remove only their Digest/lock entry; they do not retire the Book identity or automatically delete unrelated nodes.
- A dependency index derives `chapterKey → sourceRefs → nodeRefs → edgeRefs → viewKeys`. It is deterministic generated metadata, not Agent prose.
- Changed chapters enter P0-F `awaiting_curation` with exact affected chapter keys and dependency closure. The external Agent reviews that closure and edits only the candidate root. P1-B does not automatically claim that every changed chapter changes the graph.
- If nodes, edges or views change, P1-A guides are regenerated through the existing P1-A authoring contract. P1-B adds no parallel guide fields or UI.

### Runtime and publication contract

Portable files:

```text
dist/data/books/<bookKey>.json
dist/data/books/<bookKey>/chapter-digests/<chapterKey>.json
dist/data/books/<bookKey>/chapter-coverage.json
dist/skills/<skill>/books/<bookKey>.md
dist/skills/<skill>/books/<bookKey>/chapters/<chapterKey>.md
```

- `BookRuntime.outline[]` adds `digestPath: string | null` and `digestState: "ready" | "unavailable"`.
- Each runtime Digest resolves local refs to canonical `sourceKeys` and `promotedNodeIds`; it contains no paragraph/anchor text and no local path.
- Coverage report contains counts, hashes, states and reasons only. It excludes paragraph text, prompt bodies and private Agent requests.
- `CollectionCuration.releasePolicy` adds required `minChapterDigestCoverageRatio` in `[0,1]`. The formal P1-B Collection uses `1`.
- Isolation of any source required by a Digest removes that whole Digest from portable outputs rather than publishing a partially supported semantic unit. Its outline entry becomes `unavailable`, coverage decreases, and release policy decides whether publication blocks.
- Formal Gate 6 requires `1.0` coverage. Fixtures that do not exercise P1-B explicitly use `0`.

---

### Task 1: Lock the P1-B product and copyright contract

**Files:**
- Modify: `docs/product/product-spec.md`
- Modify: `docs/product/copyright-and-source-boundaries.md`
- Create: `packages/compiler/src/p1b-product-contract.test.ts`

- [ ] **Step 1: Write the read-only contract test**

Assert both product documents contain the fixed terms for `ChapterDigest`, the two-layer boundary, exact chunk coverage, same-chapter SourceSpan evidence, zero-promotion reason, private raw text, coverage policy and P1-C ownership of generic automation.

```ts
it("keeps complete chapter coverage separate from the curated graph", async () => {
  const spec = await readFile("docs/product/product-spec.md", "utf8");
  for (const token of [
    "P1-B：全书逐章知识覆盖",
    "ChapterDigest",
    "zeroPromotionReason",
    "minChapterDigestCoverageRatio",
    "章节、主题和分块都不成为图关系端点",
    "P1-C：通用 Agent 策展",
  ]) expect(spec).toContain(token);
});
```

- [ ] **Step 2: Run the test**

Run: `npx vitest run packages/compiler/src/p1b-product-contract.test.ts`

Expected: FAIL until the product documents contain the exact executable contract above.

- [ ] **Step 3: Update the documents and rerun**

Expected: PASS. Do not place shell commands or current test counts in the product spec.

- [ ] **Step 4: Commit**

```fish
git add docs/product/product-spec.md docs/product/copyright-and-source-boundaries.md packages/compiler/src/p1b-product-contract.test.ts
git commit -m "docs: define complete chapter knowledge coverage"
```

### Task 2: Define ChapterDigest authoring and runtime schemas

**Files:**
- Create: `packages/schema/src/chapter-digest.ts`
- Create: `packages/schema/src/chapter-digest.test.ts`
- Modify: `packages/schema/src/book-runtime.ts`
- Modify: `packages/schema/src/book-runtime.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/src/data/exploration-contracts.test.ts`
- Modify: `packages/web/src/e1-accessibility.test.tsx`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/src/explore/BookKnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/explore/MethodChainView.test.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `packages/web/src/pages/CollectionOverviewPage.test.tsx`
- Modify: `packages/web/src/pages/ConnectionCatalogPage.test.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/pages/SourceBrowserPage.test.tsx`
- Modify: `packages/web/src/routes.test.tsx`

- [ ] **Step 1: Write failing schema tests**

Cover one complete multilingual Digest plus rejection of unknown fields, duplicate semantic keys, duplicate refs, missing summary evidence, an empty semantic body, wrong `zeroPromotionReason` branch, invalid chapter keys and every grapheme limit. Add runtime tests proving authoring refs are not accepted where resolved IDs/keys are required.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run packages/schema/src/chapter-digest.test.ts packages/schema/src/book-runtime.test.ts`

Expected: FAIL because the new schemas and outline fields do not exist.

- [ ] **Step 3: Implement strict schemas**

Export `chapterDigestCurationSchema`, `chapterDigestRuntimeSchema`, their item schemas and types. Reuse `countGraphemes`, `semanticKeySchema`, `chapterKeySchema`, source key schemas and node ID schemas rather than creating permissive strings.

Make `BookRuntime.outline` require:

```ts
digestPath: z.string().min(1).nullable(),
digestState: z.enum(["ready", "unavailable"]),
```

Cross-ref rules requiring Book Map context belong in Compiler Task 5, not inside standalone Zod.

- [ ] **Step 4: Rerun tests and package checks**

Run: `npx vitest run packages/schema/src/chapter-digest.test.ts packages/schema/src/book-runtime.test.ts`

Expected: PASS.

Run: `npm run typecheck && npm run lint`

Expected: PASS after updating direct runtime fixtures affected by the now-required outline fields.

- [ ] **Step 5: Commit**

```fish
git add packages/schema/src/chapter-digest.ts packages/schema/src/chapter-digest.test.ts packages/schema/src/book-runtime.ts packages/schema/src/book-runtime.test.ts packages/schema/src/index.ts
git add packages/web/e2e/runtime-fixtures.ts packages/web/src/data/exploration-contracts.test.ts packages/web/src/e1-accessibility.test.tsx packages/web/src/e2-accessibility.test.tsx
git add packages/web/src/explore/BookKnowledgeCanvas.test.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/explore/MethodChainView.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx
git add packages/web/src/pages/BookMapPage.test.tsx packages/web/src/pages/CollectionOverviewPage.test.tsx packages/web/src/pages/ConnectionCatalogPage.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/pages/SourceBrowserPage.test.tsx packages/web/src/routes.test.tsx
git commit -m "feat(schema): define source-backed chapter digests"
```

### Task 3: Define coverage locks, reports, and release policy

**Files:**
- Create: `packages/schema/src/chapter-coverage.ts`
- Create: `packages/schema/src/chapter-coverage.test.ts`
- Modify: `packages/schema/src/collection-curation.ts`
- Modify: `packages/schema/src/collection-curation.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `curation/collections/negotiation-strategy--a13f2c/collection.yaml`
- Modify: `packages/compiler/src/compile-input.test.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`
- Modify: `packages/compiler/src/curation/formal-workspace.test-support.ts`
- Modify: `packages/compiler/src/curation/gate-1-cli.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`
- Modify: `packages/compiler/src/publication/release-gate.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`

- [ ] **Step 1: Write failing lock/report tests**

Define strict schemas for `chapterDigestsLockSchema` and `chapterCoverageReportSchema`. Test canonical order, unique chapter keys, SHA-256 formats, completion-hash count matching chunk count, coverage ratios in `[0,1]`, and no paragraph-like `text` field.

The report's book summary is derived:

```ts
{
  parsedChapterCount,
  analyzedChapterCount,
  candidateKnowledgeCount,
  promotedNodeCount,
  unavailableChapterCount,
  coverageRatio,
  chapters: [{
    chapterKey,
    state: "ready" | "unavailable",
    chunkCount,
    candidateKnowledgeCount,
    promotedNodeIds,
    zeroPromotionReason,
    digestPath,
  }]
}
```

- [ ] **Step 2: Add the release-policy failure first**

Test `minChapterDigestCoverageRatio` as required, finite and within `[0,1]`; update all existing fixtures explicitly. Do not silently default old authority YAML during publication.

- [ ] **Step 3: Run tests to verify failure**

Run: `npx vitest run packages/schema/src/chapter-coverage.test.ts packages/schema/src/collection-curation.test.ts`

Expected: FAIL before implementation.

- [ ] **Step 4: Implement and rerun**

Expected: PASS, then `npm run typecheck` PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/schema/src/chapter-coverage.ts packages/schema/src/chapter-coverage.test.ts packages/schema/src/collection-curation.ts packages/schema/src/collection-curation.test.ts packages/schema/src/index.ts
git add curation/collections/negotiation-strategy--a13f2c/collection.yaml packages/compiler/src/compile-input.test.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/curation/formal-workspace.test-support.ts
git add packages/compiler/src/curation/gate-1-cli.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/curation/gate-1.ts packages/compiler/src/publication/authority-inventory.test.ts packages/compiler/src/publication/release-gate.test.ts packages/compiler/src/publication/source-manifest.test.ts
git commit -m "feat(schema): define chapter coverage and release policy"
```

### Task 4: Build deterministic chapter chunk plans

**Files:**
- Create: `packages/compiler/src/chapter-analysis/chunk-plan.ts`
- Create: `packages/compiler/src/chapter-analysis/chunk-plan.test.ts`
- Create: `packages/compiler/src/chapter-analysis/types.ts`
- Modify: `packages/compiler/src/paths.ts`

- [ ] **Step 1: Write failing planner tests**

Use synthetic Book Packages to cover: short chapter, exact boundary, multiple chunks, one oversize paragraph, Chinese graphemes, emoji ZWJ sequences, deterministic ordering and two chapters with repeated text hashes. Assert every input anchor appears exactly once and output contains no text.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/chapter-analysis/chunk-plan.test.ts`

Expected: FAIL because the planner does not exist.

- [ ] **Step 3: Implement the pure planner**

`buildChapterChunkPlan(bookPackage, { maxGraphemes: 12_000, plannerVersion })` returns canonical metadata containing chapter/order, anchor range, grapheme count, adjacency anchor IDs and oversize flag. Hash canonical `{anchorId,textHash}` pairs; never hash platform paths.

- [ ] **Step 4: Prove determinism and exact coverage**

Run five clean invocations in fish:

```fish
for run in (seq 1 5)
    npx vitest run packages/compiler/src/chapter-analysis/chunk-plan.test.ts
    or exit 1
end
```

Expected: PASS with byte-identical serialized plans.

- [ ] **Step 5: Commit**

```fish
git add packages/compiler/src/chapter-analysis packages/compiler/src/paths.ts
git commit -m "feat(compiler): plan deterministic chapter analysis chunks"
```

### Task 5: Load and cross-validate chapter Digest curation

**Files:**
- Create: `packages/compiler/src/curation/load-chapter-digests.ts`
- Create: `packages/compiler/src/curation/load-chapter-digests.test.ts`
- Modify: `packages/compiler/src/curation/load-curation.ts`
- Modify: `packages/compiler/src/curation/load-curation.test.ts`
- Modify: `packages/compiler/src/curation/fingerprint.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`

- [ ] **Step 1: Write failing inventory tests**

Test exact one-file-per-usable-chapter inventory, unexpected files, missing/duplicate chapter, path/key mismatch, YAML aliases, symlinks, unknown source refs, cross-chapter source refs, unknown node refs, promotion without shared evidence, and both zero-promotion branches.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/curation/load-chapter-digests.test.ts packages/compiler/src/curation/load-curation.test.ts`

Expected: FAIL before the loader exists.

- [ ] **Step 3: Implement through the authority reader**

Use the same immutable `AuthorityReader` and candidate-root containment rules as `loadCuration`. Extend `LoadedBook` with validated Digests and lock. Never fall back from candidate curation to authority for one missing chapter: a candidate book-curation directory is a complete transaction target.

- [ ] **Step 4: Extend curation fingerprint**

Hash canonical Digest contents, coverage lock, Digest schema version and chapter-analysis contract fingerprint. Prove ordering-independent filesystem discovery and ordering-sensitive authored arrays.

- [ ] **Step 5: Rerun tests**

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/curation/load-chapter-digests.ts packages/compiler/src/curation/load-chapter-digests.test.ts packages/compiler/src/curation/load-curation.ts packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/curation/fingerprint.ts packages/compiler/src/curation/fingerprint.test.ts
git commit -m "feat(compiler): validate complete chapter digest curation"
```

### Task 6: Generate private Agent requests and validate completions

**Files:**
- Create: `packages/compiler/src/chapter-analysis/request.ts`
- Create: `packages/compiler/src/chapter-analysis/request.test.ts`
- Create: `packages/compiler/src/chapter-analysis/completion.ts`
- Create: `packages/compiler/src/chapter-analysis/completion.test.ts`
- Modify: `packages/schema/src/workflow-run.ts`
- Modify: `packages/schema/src/workflow-run.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`

- [ ] **Step 1: Write failing request tests**

Assert request paths are exactly:

```text
.work/collections/<runId>/chapter-analysis/<bookKey>/chunk-plan.json
.work/collections/<runId>/chapter-analysis/<bookKey>/chunks/<chunkKey>-request.json
.work/collections/<runId>/chapter-analysis/<bookKey>/chunks/<chunkKey>-complete.json
```

Requests may contain only that chunk's paragraphs plus adjacency IDs. Test containment, no authority writes, request hash binding, stable order and rejection of completion for another run/book/chunk/request hash.

- [ ] **Step 2: Define completion semantics**

Chunk completion is private intermediate data. It contains proposed semantic candidates and exact supporting anchor IDs, provider/config/prompt receipt, but no authority refs yet. Validation requires all candidate evidence anchors to fall inside the chunk and all planned chunks to complete exactly once.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/chapter-analysis/request.test.ts packages/compiler/src/chapter-analysis/completion.test.ts`

Expected: FAIL before implementation.

- [ ] **Step 4: Implement without a model client**

Expose pure request creation and completion validation APIs plus the P0-F curation request fields `affectedChapterKeys` and `chapterAnalysisRoot`. Do not call OpenAI, Anthropic or any model SDK. The current host Agent performs the work; P1-C later packages it as a generic Skill.

- [ ] **Step 5: Rerun tests**

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/chapter-analysis
git add packages/schema/src/workflow-run.ts packages/schema/src/workflow-run.test.ts packages/compiler/src/workflow/curation-handoff.ts packages/compiler/src/workflow/curation-handoff.test.ts
git commit -m "feat(compiler): prepare verifiable chapter analysis handoffs"
```

### Task 7: Compute chapter changes and dependency closure

**Files:**
- Create: `packages/compiler/src/chapter-analysis/change-set.ts`
- Create: `packages/compiler/src/chapter-analysis/change-set.test.ts`
- Create: `packages/compiler/src/chapter-analysis/dependencies.ts`
- Create: `packages/compiler/src/chapter-analysis/dependencies.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request.ts`
- Modify: `packages/compiler/src/workflow/generation-request.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/views/emit-view-guide.ts`
- Modify: `packages/compiler/src/views/emit-view-guide.test.ts`

- [ ] **Step 1: Write failing chapter diff tests**

Cover unchanged, added, modified and removed chapters; chapter-key reorder with anchor-stable content; planner/schema/prompt contract drift inside an already requested P0-F explicit rebuild; stale Digest hash; invalid promotion; and an unchanged source book reused by a new Collection. A normal source-no-op update still returns P0-F `no_changes`; automatically entering semantic recuration on contract drift belongs to P1-C `recuration-required`.

Chapter key is navigation identity, not cross-version content identity. Match current and previous chapters first by exact key, then allow unique anchor-content identity migration. Ambiguous matches require recuration; never guess.

- [ ] **Step 2: Write failing dependency tests**

Given Digest refs, Book Map, connections and P1-A guides, derive a sorted closure of affected source refs, nodes, edges and view keys. Test that a changed Digest with no graph edit does not fabricate an affected edge/view, while an edited promoted node correctly reaches its edges and guides.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/chapter-analysis/change-set.test.ts packages/compiler/src/chapter-analysis/dependencies.test.ts`

Expected: FAIL before implementation.

- [ ] **Step 4: Implement and connect to P0-F**

P0-F's one allowed `nextAction` sequence remains unchanged. At `awaiting_curation`, enrich its request with chapter changes and dependency closure. Reuse unchanged Digest/lock files when seeding candidate curation; removed chapters remove only matching Digest files/lock entries.

- [ ] **Step 5: Prove no Parser or Agent work for unchanged chapters**

Add coordinator spies: a source-file rename with identical package content, an unrelated Collection change and a no-op update produce no chunk requests. An explicit P0-F rebuild may rerun Parser, but identical chapter hashes still reuse valid Digests.

- [ ] **Step 6: Rerun targeted workflow tests**

Run the two new suites plus the reconciled P0-F coordinator/generation-request and P1-A guide suites.

Expected: PASS.

- [ ] **Step 7: Commit**

```fish
git add packages/compiler/src/chapter-analysis/change-set.ts packages/compiler/src/chapter-analysis/change-set.test.ts packages/compiler/src/chapter-analysis/dependencies.ts packages/compiler/src/chapter-analysis/dependencies.test.ts
git add packages/compiler/src/workflow/generation-request.ts packages/compiler/src/workflow/generation-request.test.ts packages/compiler/src/workflow/build-coordinator.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.ts packages/compiler/src/workflow/update-coordinator.test.ts
git add packages/compiler/src/views/emit-view-guide.ts packages/compiler/src/views/emit-view-guide.test.ts
git commit -m "feat(compiler): rebuild affected chapter knowledge incrementally"
```

### Task 8: Finalize coverage locks inside the P0-F handoff

**Files:**
- Create: `packages/compiler/src/chapter-analysis/finalize.ts`
- Create: `packages/compiler/src/chapter-analysis/finalize.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`

- [ ] **Step 1: Write failing finalizer tests**

Construct a candidate containing all chunk completions, source registrations, Digest YAML and promotion mappings. Assert canonical lock generation and rejection of missing chunks, stale requests, Digest/completion mismatch, raw text in lock, incomplete chapter inventory, and undeclared candidate changes.

- [ ] **Step 2: Verify transaction ownership**

Test that `chapter-digests/` and `chapter-digests.lock.json` live under the existing `book-curation` directory target. They must not create overlapping child transaction targets. Private `chapter-analysis/` files are excluded from transaction targets and authority inventory.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/chapter-analysis/finalize.test.ts` plus reconciled handoff/build-candidate suites.

Expected: FAIL before integration.

- [ ] **Step 4: Implement the finalizer**

The finalizer derives lock entries and the coverage input model only after validating the complete candidate. It updates the candidate root, then P0-F performs its existing scan, single final seal, commit and receipt flow. Do not write authority directly.

- [ ] **Step 5: Add crash and resume cases**

Crash before Digest finalization, after lock creation, before seal and after publication commit. Resume either reconstructs identical candidate bytes or recognizes the committed receipt; no partial Digest authority is visible.

- [ ] **Step 6: Rerun tests**

Expected: PASS.

- [ ] **Step 7: Commit**

```fish
git add packages/compiler/src/chapter-analysis/finalize.ts packages/compiler/src/chapter-analysis/finalize.test.ts packages/compiler/src/workflow/curation-handoff.ts packages/compiler/src/workflow/curation-handoff.test.ts
git add packages/compiler/src/publication/build-candidate.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/authority-inventory.ts packages/compiler/src/publication/authority-inventory.test.ts
git commit -m "feat(compiler): finalize chapter coverage atomically"
```

### Task 9: Resolve Digest refs and emit lazy runtime files

**Files:**
- Create: `packages/compiler/src/emit-chapter-digests.ts`
- Create: `packages/compiler/src/emit-chapter-digests.test.ts`
- Modify: `packages/compiler/src/emit-book-runtime.ts`
- Modify: `packages/compiler/src/emit-book-runtime.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`

- [ ] **Step 1: Write failing emitter tests**

Assert one canonical runtime file per ready chapter, one coverage report per book, explicit outline paths, runtime source keys and promoted node IDs, stable sort order, no source labels, no paragraph text, no anchors, no local paths and byte-identical rebuilds.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/emit-chapter-digests.test.ts packages/compiler/src/emit-book-runtime.test.ts packages/compiler/src/emit-dist-data.test.ts`

Expected: FAIL before emission exists.

- [ ] **Step 3: Implement emission**

Resolve authoring refs using the same source/node identity maps as nodes and P1-A guides. Keep Digest files outside the top-level book JSON so loading a Book Map does not eagerly download all chapter knowledge.

- [ ] **Step 4: Verify unavailable behavior**

An isolated Digest has `digestPath=null`, `digestState="unavailable"`, no runtime leaf, and one unavailable coverage entry. There are no dangling manifest files.

- [ ] **Step 5: Rerun tests**

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/emit-chapter-digests.ts packages/compiler/src/emit-chapter-digests.test.ts packages/compiler/src/emit-book-runtime.ts packages/compiler/src/emit-book-runtime.test.ts packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts
git commit -m "feat(compiler): publish lazy chapter knowledge data"
```

### Task 10: Publish chapter knowledge through Collection Skill

**Files:**
- Modify: `packages/schema/src/collection-skill-manifest.ts`
- Modify: `packages/schema/src/collection-skill-manifest.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/skill/manifest.ts`
- Modify: `packages/compiler/src/skill/manifest.test.ts`
- Modify: `packages/compiler/src/emit-dist-skills.ts`
- Create: `packages/compiler/src/emit-dist-skills.test.ts`

- [ ] **Step 1: Write failing Skill tests**

Require deterministic files at `books/<bookKey>/chapters/<chapterKey>.md`, listed in the Skill manifest. The existing `books/<bookKey>.md` links chapters in outline order and includes the book coverage summary.

- [ ] **Step 2: Assert the exact Markdown boundary**

Each chapter file renders Digest summary, concepts, methods, mechanisms, conditions, limitations, promoted-node links and source resolver commands. It never renders paragraph text, complete chapter content, private chunk IDs, local paths or raw prompt/completion receipts.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/manifest.test.ts packages/compiler/src/emit-dist-skills.test.ts`

Expected: FAIL before chapter Skill files exist.

- [ ] **Step 4: Implement from runtime models**

Use the same resolved Digest/coverage model as Web emission. Do not read YAML independently in the Skill builder and do not summarize prose again.

- [ ] **Step 5: Rerun tests**

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/schema/src/collection-skill-manifest.ts packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/skill/build-skill.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/manifest.ts packages/compiler/src/skill/manifest.test.ts packages/compiler/src/emit-dist-skills.ts packages/compiler/src/emit-dist-skills.test.ts
git commit -m "feat(compiler): export chapter knowledge in collection skills"
```

### Task 11: Enforce isolation, release, scan, and portable budgets

**Files:**
- Modify: `packages/compiler/src/publication/isolation.ts`
- Modify: `packages/compiler/src/publication/isolation.test.ts`
- Modify: `packages/compiler/src/publication/release-gate.ts`
- Modify: `packages/compiler/src/publication/release-gate.test.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.test.ts`
- Modify: `packages/compiler/src/publication/portable-budget.ts`
- Modify: `packages/compiler/src/publication/portable-budget.test.ts`
- Modify: `packages/compiler/src/publication/build-report.ts`
- Modify: `packages/compiler/src/publication/build-report.test.ts`

- [ ] **Step 1: Write failing isolation tests**

Test one changed/missing/ambiguous source used by a Digest, including a source shared with a promoted node. The Digest is isolated as a whole; existing node isolation follows its own contract. Coverage counts the Digest unavailable exactly once.

- [ ] **Step 2: Write failing release tests**

For `minChapterDigestCoverageRatio=1`, `19/20` blocks and `20/20` passes. For `0.8`, `16/20` passes. Zero parsed chapters is invalid rather than division by zero. Build report states exact missing chapter keys and isolation causes.

- [ ] **Step 3: Extend portable safety tests**

Scan UI JSON, Skill chapter Markdown, coverage report, Digest YAML and locks. Reject copied long passages, full-chapter shapes, machine paths, prompt injection forms, unexpected HTML/script/frontmatter and symlinks. Count only registered SourceSpan quotes against excerpt budgets; generated Digest prose is not quoted content.

- [ ] **Step 4: Run to verify failure**

Run the four affected test suites.

Expected: FAIL before implementation.

- [ ] **Step 5: Implement and rerun**

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/publication/isolation.ts packages/compiler/src/publication/isolation.test.ts packages/compiler/src/publication/release-gate.ts packages/compiler/src/publication/release-gate.test.ts
git add packages/compiler/src/publication/artifact-scan.ts packages/compiler/src/publication/artifact-scan.test.ts packages/compiler/src/publication/portable-budget.ts packages/compiler/src/publication/portable-budget.test.ts packages/compiler/src/publication/build-report.ts packages/compiler/src/publication/build-report.test.ts
git commit -m "feat(compiler): gate portable chapter knowledge coverage"
```

### Task 12: Add lazy Web loading and chapter Digest presentation

**Files:**
- Create: `packages/web/src/components/ChapterDigest.tsx`
- Create: `packages/web/src/components/ChapterDigest.test.tsx`
- Modify: `packages/web/src/data/runtime-data.ts`
- Modify: `packages/web/src/data/runtime-data.test.ts`
- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `packages/web/src/locales/zh-CN/common.json`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write failing loader tests**

Add `loadChapterDigest(bookKey, chapterKey, signal)` and `loadChapterCoverage(bookKey, signal)`. Assert URL encoding, Zod validation, AbortSignal forwarding and no request when `digestState="unavailable"`.

- [ ] **Step 2: Write failing component/page tests**

Selecting `?chapter=<chapterKey>` shows title, Digest summary, categorized semantic units, methods' `when/how/why`, conditions/limitations, promoted node links and the existing full-chapter link. It no longer presents only matching graph cards as if they were complete chapter knowledge.

Keep promoted nodes in a separate “本章进入知识图谱” section using existing node cards. Digest items without promotion are readable but not clickable NodeDetails.

- [ ] **Step 3: Define loading and failure states**

Use route/component request cancellation on fast chapter changes. Show a local retryable error for corrupt/unreachable Digest. Show “章节知识摘要暂不可用” for `unavailable`; the full local chapter link remains governed independently by local-source availability.

- [ ] **Step 4: Run to verify failure**

Run: `npx vitest run packages/web/src/data/runtime-data.test.ts packages/web/src/components/ChapterDigest.test.tsx packages/web/src/pages/BookMapPage.test.tsx`

Expected: FAIL before implementation.

- [ ] **Step 5: Implement accessible responsive UI**

Use semantic headings/lists, preserve authored order, do not hide content behind hover, and do not add a second node overlay. On narrow screens stack sections; on desktop keep readable line length. The chapter outline announces unavailable Digests without disabling navigation.

- [ ] **Step 6: Rerun tests and checks**

Run the targeted tests, then `npm run typecheck && npm run lint && npm run build`.

Expected: PASS.

- [ ] **Step 7: Commit**

```fish
git add packages/web/src/components/ChapterDigest.tsx packages/web/src/components/ChapterDigest.test.tsx packages/web/src/data/runtime-data.ts packages/web/src/data/runtime-data.test.ts packages/web/src/pages/BookMapPage.tsx packages/web/src/pages/BookMapPage.test.tsx packages/web/src/locales/zh-CN/common.json packages/web/src/styles.css
git commit -m "feat(web): present complete chapter knowledge digests"
```

### Task 13: Curate both formal books chapter by chapter

**Files:**
- Create: `curation/books/advantage/chapter-digests/*.yaml`
- Create: `curation/books/advantage/chapter-digests.lock.json`
- Modify: `curation/books/advantage/book-map.yaml`
- Modify: `curation/books/advantage/anchors.lock.json`
- Create: `curation/books/harvard/chapter-digests/*.yaml`
- Create: `curation/books/harvard/chapter-digests.lock.json`
- Modify: `curation/books/harvard/book-map.yaml`
- Modify: `curation/books/harvard/anchors.lock.json`
- Modify as evidence requires: formal Collection connections, views and P1-A guides under `curation/collections/negotiation-strategy--a13f2c/`
- Create: `packages/compiler/src/formal-chapter-coverage.test.ts`

- [ ] **Step 1: Start a real P0-F candidate run**

Use the final, documented P0-F update/rebuild command against the two real EPUB inputs. Do not edit authority directly. The command must reach `awaiting_curation` and identify every chapter requiring P1-B work.

- [ ] **Step 2: Generate and process all private chunk requests**

The current host Agent reads only the request files for one chunk at a time, writes bound completion files, and records the actual provider/config/prompt receipt. It does not rely on memory of these two books or access chapters outside the request.

- [ ] **Step 3: Merge candidates into chapter curation**

For every chapter, register stable source labels/locks, write the Digest, select high-value promotions, and state a reason when none are promoted. Review duplicate concepts across chapters before creating nodes; reuse an existing semantic node where identity truly matches.

- [ ] **Step 4: Revisit graph and P1-A guides**

Use the dependency closure to review nodes, relations, cross-book connections, Canvas views and MethodChains. Modify them only when full chapter evidence changes the curated conclusion. Any modified P1-A guide continues to pass its original source/node/edge contract.

- [ ] **Step 5: Write the formal invariant test**

Load both candidate books and assert:

- Digest count equals parsed usable chapter count for each book;
- all chunk plans are complete and exact;
- every Digest assertion resolves to same-chapter sources;
- every promotion resolves and shares evidence;
- every zero-promotion chapter has a non-empty reason;
- formal coverage ratio is `1`;
- no private chunk text exists under `curation/`.

- [ ] **Step 6: Run candidate validation**

Run the final P0-F supported validation plus:

```fish
npx vitest run packages/compiler/src/formal-chapter-coverage.test.ts packages/compiler/src/p1a-product-contract.test.ts
```

Expected: PASS. Then submit the P0-F `curation-complete` action and publish through its existing finalizer.

- [ ] **Step 7: Commit authority only after successful publication**

```fish
git add curation/books/advantage curation/books/harvard curation/collections/negotiation-strategy--a13f2c packages/compiler/src/formal-chapter-coverage.test.ts
git commit -m "feat(curation): cover both negotiation books chapter by chapter"
```

### Task 14: Add published Web and Skill end-to-end coverage

**Files:**
- Create: `packages/web/e2e/chapter-digests.spec.ts`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify if P0-F introduced it: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/tsconfig.json` only if new config/scripts are outside its existing include

- [ ] **Step 1: Write failing journeys**

Against published `dist/`, cover:

1. Open each formal book and navigate every outline chapter.
2. Assert each chapter reaches a ready Digest and full-chapter link.
3. Open one concept, one method with steps/why, one condition and one limitation.
4. Follow a promoted-node link into existing NodeDetails and return without losing chapter selection.
5. Verify a Digest source reference resolves through existing source UI/command contract.
6. Verify the generated Skill contains exactly the same chapter title, summary and source keys for sampled chapters.
7. Exercise a fixture with an unavailable Digest and no dangling request.

- [ ] **Step 2: Run to verify failure**

Run the reconciled P0-F command that always performs `build → publish → published server → Playwright`, not a stale root `dist` and not Vite dev source.

Expected: FAIL before Web/runtime/formal data are complete.

- [ ] **Step 3: Add accessibility and viewport checks**

Run axe on chapter Digest desktop and mobile. Test keyboard outline navigation, heading order, promoted-node activation, source link focus, loading announcement, long Chinese text at 200% zoom, forced colors and reduced motion.

- [ ] **Step 4: Rerun published journeys**

Expected: PASS on the freshly published current commit.

- [ ] **Step 5: Commit**

```fish
git add packages/web/e2e packages/web/playwright.config.ts packages/web/playwright.published.config.ts packages/web/tsconfig.json
git commit -m "test(web): verify published chapter knowledge journeys"
```

Only add files that exist after prerequisite reconciliation.

### Task 15: Prove incremental reuse and publication safety

**Files:**
- Create: `packages/compiler/src/workflow/chapter-coverage.e2e.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`
- Modify: `packages/compiler/src/workflow/publication-receipt.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/transaction.test.ts`

- [ ] **Step 1: Add a one-chapter modification journey**

In a temporary workspace, publish version A, change one paragraph in one chapter, and update. Assert only that chapter receives chunk requests; unchanged Digest/lock bytes are identical. If the edited evidence reaches a node/edge/view, only its deterministic dependency closure is requested for review.

- [ ] **Step 2: Add chapter add/remove/reorder journeys**

Prove unique anchor-content migration, ambiguous migration blocking, removed Digest cleanup, no Book identity retirement, and no unrelated Collection output changes.

- [ ] **Step 3: Add contract-drift behavior**

Changing planner/Digest contract marks all affected chapter Digests stale inside the existing `awaiting_curation` flow. Explicitly document that P1-B does not add the future `recuration-required` CLI state; P1-C will replace this temporary rebuild-mediated trigger.

- [ ] **Step 4: Add crash matrix**

Inject failure while creating private requests, after completions, after Digest finalization, during candidate scan, before final seal, during target promotion and after commit. Previous authority remains byte-identical until commit; resume commits at most once.

- [ ] **Step 5: Run targeted E2E tests**

Run the new suite plus P0-F workflow/publication transaction/receipt tests.

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/workflow/chapter-coverage.e2e.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/workflow/publication-receipt.test.ts
git add packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/transaction.test.ts
git commit -m "test(compiler): prove incremental chapter coverage updates"
```

### Task 16: Document operation and complete Gate 6

**Files:**
- Modify: `docs/agent/curation-workflow.md`
- Modify: `docs/running-the-app.md`
- Create: `docs/acceptance/2026-08-07-gate-6.md`

- [ ] **Step 1: Document the human/Agent boundary**

Explain that P1-B's two formal books were curated by an external host Agent using deterministic requests and Compiler validation. State clearly that arbitrary-folder automation is not delivered until P1-C.

- [ ] **Step 2: Document fish commands**

Use the actual final P0-F CLI grammar for build/update/resume, candidate validation, published preview and source resolution. Do not publish guessed commands from this draft.

- [ ] **Step 3: Run Gate 6**

Record real observations for:

- 100% usable chapters analyzed for both formal books;
- exact chunk coverage with no overlap/loss;
- all Digest claims source-backed within their chapter;
- Web and Skill projections agree;
- full chapter remains local-only;
- formal release policy is 1.0 and passes;
- representative graph remains curated rather than one-node-per-item;
- one changed chapter incrementally reuses all unrelated Digests;
- affected P1-A guides still pass Gate 5 contracts;
- published desktop/mobile accessibility journeys pass.

- [ ] **Step 4: Run full regression**

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: all PASS. The published E2E command must rebuild and publish the current commit before serving root `dist`.

- [ ] **Step 5: Perform the whole-branch review**

Review for correctness, transaction safety, path containment/symlinks, source/copyright boundaries, deterministic output, accessibility, test gaps and P1-C scope leakage. Resolve findings in the functional commit where they belong; do not append generic `fix` commits.

- [ ] **Step 6: Commit documentation**

```fish
git add docs/agent/curation-workflow.md docs/running-the-app.md docs/acceptance/2026-08-07-gate-6.md
git commit -m "docs: record complete chapter coverage operations"
```

---

## Gate 6 acceptance checklist

1. P0-F remains the only build/update/resume and atomic publication workflow.
2. P1-A remains the only reasoning-guide contract and UI.
3. Every usable chapter in both formal books has exactly one valid Digest.
4. Every paragraph belongs to exactly one deterministic chunk; private requests never enter portable outputs.
5. Every Digest semantic statement resolves to confirmed sources in the same chapter.
6. Every promotion resolves to an existing Book Map node and shares evidence; zero-promotion chapters state why.
7. Book Map stays curated; chapters, Digests, chunks and themes are not KnowledgeEdge endpoints.
8. Web lazily loads chapter knowledge and preserves the separate local full-chapter route.
9. Collection Skill and Web use the same compiled Digest model.
10. Coverage reports contain no raw chapter text, prompts, local paths or unbudgeted quotes.
11. Formal release requires and achieves `minChapterDigestCoverageRatio=1`.
12. Source isolation removes an unsupported Digest atomically and release policy handles the resulting ratio.
13. Unchanged chapters reuse Digest and lock bytes; changed chapters produce an exact dependency closure.
14. Graph/view changes regenerate affected P1-A guides without introducing another guide truth source.
15. Crash/resume tests prove no partial authority and at-most-once publication.
16. Acceptance language says “每章都经过结构化处理”, not “穷尽全书所有知识点”.
17. Documentation explicitly identifies P1-C as the phase that turns this proven process into a generic Agent Skill for arbitrary folders.

## Expected user-visible outcome

After Gate 6, the user can browse every usable chapter of both formal books as structured knowledge: chapter summary, concepts, methods, mechanisms, conditions and limitations, with stable evidence links and an optional path into selected graph nodes. This is the first phase where both books' **complete chapter-level knowledge coverage** is visible. It still does not claim sentence-level exhaustive extraction. Feeding an arbitrary folder and having an Agent complete the same workflow automatically remains P1-C.
