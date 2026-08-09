# P1-B Complete Chapter Knowledge Coverage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 P0-F 可恢复构建更新闭环和 P1-A 证据化推理合同之上，让 Collection 中每一本书的每个可用章节都有独立、可追溯、可增量复用的 `ChapterDigest`，并在 Web 与 Collection Skill 中完整可达，同时继续保持 Book Map 是精选知识图谱。

**Architecture:** P1-B 建立“完整章节知识层 + 精选图谱层”两层模型。Parser 仍是章节、段落和 anchor 真源；确定性 chunk planner 只在 P0-F 私有运行目录生成逐段不重叠的 Agent 请求；外部 Agent 在 candidate curation root 写入逐章 Digest、稳定 SourceSpan 和提升映射；Compiler 校验每个章节、来源、提升节点和覆盖锁，生成按章懒加载的 runtime、Skill 章节文件与覆盖报告。章节、Digest、主题和 chunk 永不成为 KnowledgeEdge 端点。P0-F candidate、handoff、transaction、receipt 和 publish kernel 仍是唯一写入 authority 的路径。

**Tech Stack:** TypeScript 5、Zod、YAML、Node.js 20、Vitest、React 18、React Router、i18next、Playwright、现有 Parser Book Package、P0-F workflow/publication kernel、P1-A `guide` contract。

---

## Status, prerequisites, and scope

**Status: IN PROGRESS — implementation and automated regression are complete through the runtime/Web boundary; formal-book execution remains pending.**

### Execution status (2026-08-09)

The plan has been continued inline on the existing working tree. Tasks 2–12 are implemented or
connected to the existing P0-F/P1-A workflow, including chapter planning, bounded transfer
contracts, candidate finalization, runtime/Skill emission, portable-authority checks, release
coverage gating, lazy Web loading, and published-E2E selection. The remaining formal-book work is
not marked complete: Task 13 requires a real remote host Agent run, explicit user confirmation of
the exact transfer manifest/model/estimates, chapter-by-chapter curation, and successful
publication. Task 14's formal journey is present but can only pass after that publication. Task 15
and the final Gate 6 acceptance therefore remain open until the formal run exists. The acceptance
record is maintained at `docs/acceptance/2026-08-07-gate-6.md`.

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

- “可用章节” means every `chapters.json.chapters[]` entry accepted by the versioned Book Package v3 contract introduced in Task 4. It is also the release-coverage denominator; P1-B does not introduce a smaller “analysis-eligible” subset. Parser v3 deterministically segments every normalized XHTML block before anchors are assigned, so every emitted paragraph is within the analysis limits and every normalized chapter still has at least one anchor.
- Planner sorts paragraphs by chapter order then paragraph order and assigns each accepted paragraph to exactly one chunk.
- A chunk never splits one paragraph and never overlaps another chunk. Adjacency context is expressed only by `previousAnchorId`/`nextAnchorId` metadata, never by duplicating paragraph text.
- Target chunk size and the Book Package v3 paragraph maximum are both `12_000` Unicode scalar values; a paragraph is independently limited to `36_000` UTF-8 bytes. One chunk contains at most `96` paragraphs. The byte cap is intentionally below the scalar maximum's theoretical `48_000` bytes, so both branches are reachable and independently testable: `12_000` ASCII scalars reach the scalar boundary without reaching the byte boundary, while `9_000` supplementary-plane scalars reach exactly `36_000` bytes below the scalar boundary. Normal long blocks are split by Parser v3 before hashing/anchor assignment, never by the request writer. The cross-language count contract deliberately does **not** use grapheme segmentation: valid EPUB XML decoding already excludes surrogate code points, Python counts the resulting scalar values with `len(text)`, and TypeScript counts them with `Array.from(text).length` while rejecting a handcrafted lone surrogate. Both sides verify the same checked-in Unicode scalar/UTF-8 vectors. Because every Unicode scalar encodes to at most four UTF-8 bytes, Parser can always split a finite normalized block at a scalar boundary without an unsupported single-unit case.
- The Compiler still treats either paragraph cap as a defense-in-depth invariant. A handcrafted, stale or contract-mismatched candidate that violates it becomes a durable blocked workflow with `blockedReason.code="chapter_input_oversize"`; it is never silently excluded from coverage.
- Before atomic rename into `.work`, every serialized `ChapterChunkRequest` must be at most `131_072` UTF-8 bytes. Exceeding the byte cap blocks the whole chapter and leaves no partial request set. These caps apply equally to local and remote execution; the remote-consent prompt may therefore truthfully describe every request as bounded.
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
  key: string;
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
- Every `sourceRefs` array is non-empty, contains no duplicates, preserves authored order and has at most `64` entries.
- Every `promotedNodeRefs` array may be empty, contains no duplicates, preserves authored order and has at most `32` entries. Empty promotion arrays are the supported zero-promotion branch; they are not defaulted or inferred.
- Every authored Digest semantic key uses `semanticKeySchema` plus a `160`-grapheme maximum. The generic repository primitive remains unchanged; the bounded Digest schema owns this Agent-output limit.
- Local `sourceRefs` resolve through the same book's `book-map.yaml` and `anchors.lock.json`; every resolved SourceSpan belongs to this Digest's `chapterKey`.
- Local `promotedNodeRefs` resolve through the same Book Map. Compiler derives runtime node IDs; Agent never writes runtime IDs.
- Every promoted node must share at least one source label with the item that promotes it. This proves a semantic/evidence connection without inventing a KnowledgeEdge.
- `zeroPromotionReason` is required exactly when the union of all `promotedNodeRefs` is empty, and forbidden otherwise.
- Generated prose limits use grapheme counts: summary `1_200`, term/title `160`, definition/explanation/when/why `800`, how item and condition/limitation `500`, zero-promotion reason `500`.
- Deterministic collection limits are: `concepts.max(24)`, `methods.max(16)`, `mechanisms.max(16)`, `conditions.max(12)`, top-level `limitations.max(12)`, each method `how.min(1).max(12)` and method `limitations.max(8)`. The combined top-level semantic-unit count is at most `48`.
- The complete Digest's generated prose budget is `12_000` graphemes, computed from `summary.text`, every title/term/definition/explanation/when/how/why/condition/limitation and `zeroPromotionReason`. Ref keys and structural keys do not count. `12_001` fails even when every individual field is within its own limit.
- Before YAML parsing, one `chapter-digests/<chapterKey>.yaml` file is limited to `262_144` UTF-8 bytes. Before JSON parsing, one per-book `chapter-digests.lock.json` is limited to `16_777_216` UTF-8 bytes. These are independent pre-parse resource bounds; they do not replace the structural/ref/prose limits.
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
  digestContractFingerprint: string;
  chunkPlanHash: string;
  chunkCount: number;
  chunkCompletions: Array<{
    chunkKey: string;
    requestHash: string;
    completionHash: string;
  }>;
  mergeReceiptHash: string;
  digestHash: string;
  sourceRefs: string[];
  promotedNodeRefs: string[];
};

type ChapterDigestsLock = {
  schemaVersion: 2;
  bookKey: string;
  entries: ChapterDigestLockEntry[];
};
```

- `chapterContentHash` hashes canonical ordered `{anchorId, textHash}` pairs, not raw text.
- `digestContractFingerprint` is exactly `hashCanonical({ digestSchemaVersion: 1, requestSchemaVersion: 1, completionSchemaVersion: 1, promptContractFingerprint: "chapter-digest-prompt-1", mergeContractVersion: "chapter-digest-merge-1" })`, using the existing Compiler `hashCanonical` implementation and that fixed property set. No filesystem path, model name or wall-clock value participates.
- `chunkCompletions` is sorted by `chunkKey`, has no duplicates, and its length must equal `chunkCount`. Compiler additionally requires its keys to equal the current chunk plan exactly; a count match alone is insufficient.
- `mergeReceiptHash` binds the strict private chapter merge receipt defined in Task 6. It changes when adopted/discarded candidate provenance changes.
- Unchanged means same `chapterContentHash`, same `plannerFingerprint`, same `digestContractFingerprint`, same `chunkPlanHash`, exact keyed completion coverage, same valid `mergeReceiptHash`, valid `digestHash`, and all referenced source/node identities still valid.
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

Assert both product documents contain the fixed terms for `ChapterDigest`, the two-layer boundary, exact chunk coverage, same-chapter SourceSpan evidence, zero-promotion reason, private raw text, zero-coverage bootstrap semantics, fixed Digest contract fingerprinting, candidate-only private provenance versus durable authority commitments, bounded external Agent JSON, deterministic checks versus Agent semantic attestations, generation-decision-bound execution provenance, coverage policy and P1-C ownership of generic automation.

```ts
it("keeps complete chapter coverage separate from the curated graph", async () => {
  const spec = await readFile("docs/product/product-spec.md", "utf8");
  for (const token of [
    "P1-B：全书逐章知识覆盖",
    "ChapterDigest",
    "zeroPromotionReason",
    "generationDecisionHash",
    "digestContractFingerprint",
    "agent_semantic",
    "authority loader 不读取 .work",
    "外部 Agent JSON 大小上限",
    "chapter_input_oversize",
    "36_000",
    "131_072",
    "chapterTransferManifest",
    "chapterTransferEstimate",
    "estimatedInputTokens",
    "estimatedOutputTokens",
    "maxOutputTokens",
    "sourceRefs.max(64)",
    "promotedNodeRefs.max(32)",
    "262_144",
    "16_777_216",
    "requiredConfirmation",
    "skillOutputPath 必须使用规范化后的 workspace-relative path",
    "ambiguous chapter identity",
    "minChapterDigestCoverageRatio",
    "章节、主题和分块都不成为图关系端点",
    "P1-C：通用 Agent 策展",
  ]) expect(spec).toContain(token);
});

it("keeps private chapter analysis outside copyright-safe publication", async () => {
  const boundary = await readFile("docs/product/copyright-and-source-boundaries.md", "utf8");
  for (const token of [
    "private chunk request",
    "一次只发送一个有界 chunk",
    "remoteContentConsent",
    "transferUtf8Bytes",
    "estimatedInputTokens",
    "estimatedOutputTokens",
    "one_private_chunk_at_a_time",
    "shownHash",
    "LOCAL",
    "SEND",
    "ChapterDigest 不携带逐字原文",
    "request/completion 不进入发布产物或 Git",
  ]) expect(boundary).toContain(token);
});
```

- [ ] **Step 2: Run the test**

Run: `npx vitest run packages/compiler/src/p1b-product-contract.test.ts`

Expected: FAIL until the product documents contain the exact executable contract above.

- [ ] **Step 3: Update the documents and rerun**

Specify that P1-B upgrades Parser/Book Package to v3 and deterministically segments normalized long blocks before anchor assignment. All v3 chapters remain in one coverage denominator; there is no hidden analysis-eligible subset. Document the four request caps, the shared Unicode-scalar/UTF-8 counting contract, and the workflow's durable `chapter_input_oversize` terminal defense for handcrafted, stale or otherwise invalid candidates. Parser v3 itself must segment every valid Unicode block and therefore does not add a new unsupported-input exception or Parser-worker failure path.

Also specify that remote consent for chapter analysis occurs only after `generation-request.json` contains a no-text, request-hash-bound `chapterTransferManifest` with actual provider-displayed book/chapter scope, chunks, paragraphs, source bytes, exact serialized transfer bytes, deterministic input/output estimates and a hard output ceiling. The host must add its actual provider/model and corresponding input/output `chapterTransferEstimate` before asking for consent. When no chapter analysis is requested, this P1-B workflow requires local execution: a null chapter manifest does not describe other possible curation traffic and therefore cannot authorize remote mode. Request materialization must recompute the manifest after consent and refuse drift.

Lock the remaining bounded-data contract in the product documents: authored Digest semantic keys are at most `160` graphemes, `sourceRefs.max(64)` and `promotedNodeRefs.max(32)`; one Digest YAML is rejected before parsing above `262_144` UTF-8 bytes and one per-book Digest lock is rejected before parsing above `16_777_216` UTF-8 bytes. Purpose is one trimmed, non-empty, `160`-grapheme configuration value shared by Collection authority, confirmation defaults and the final decision. `skillOutputPath 必须使用规范化后的 workspace-relative path`: build, update, display, hash and persist the resolver-returned path, never the raw YAML spelling.

Define chapter-key changes deterministically. Exact keys match first; a unique anchor-content identity may classify a rename but still requires fresh requests, completions, Digest and lock proof. An `ambiguous chapter identity` never guesses a pair or invents a workflow state: unmatched old chapters are removed and unmatched current chapters are sorted additions that require fresh analysis.

Define the consent artifact as a strict discriminated `GenerationConfirmationShown` JSON object rather than a human summary. It contains verified request identity, effective normalized config, manifest, execution branch, provider/estimate/disclosure fields and `requiredConfirmation`; `shownHash` binds every preceding field. Local requires exact `LOCAL`, remote requires exact `SEND` and the fixed `one_private_chunk_at_a_time` disclosure. The shown file must be a bounded, non-symlink regular file below the exact run directory; the decision writer re-verifies both request and shown hashes before writing.

Run: `npx vitest run packages/compiler/src/p1b-product-contract.test.ts`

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
- Modify: `packages/compiler/src/emit-book-runtime.ts`
- Modify: `packages/compiler/src/emit-book-runtime.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/compiler/src/p1a-formal-guides.test.ts`
- Create: `packages/compiler/src/chapter-analysis/contract.ts`
- Create: `packages/compiler/src/chapter-analysis/contract.test.ts`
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

Cover one complete multilingual Digest plus rejection of unknown fields, duplicate semantic keys, duplicate refs, missing summary evidence, an empty semantic body, wrong `zeroPromotionReason` branch, invalid chapter keys and every field grapheme limit. Prove `sourceRefs=[]` fails while `promotedNodeRefs=[]` succeeds only with `zeroPromotionReason`. Add exact/max+1 tests for the `160`-grapheme bounded Digest key, `sourceRefs.max(64)`, `promotedNodeRefs.max(32)`, concepts, methods, mechanisms, conditions, top-level limitations, method how and method limitations, plus a `12_001`-grapheme total-budget rejection. Add runtime tests proving authoring refs are not accepted where resolved IDs/keys are required.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run packages/schema/src/chapter-digest.test.ts packages/schema/src/book-runtime.test.ts`

Expected: FAIL because the new schemas and outline fields do not exist.

- [ ] **Step 3: Implement strict schemas**

Export `chapterDigestCurationSchema`, `chapterDigestRuntimeSchema`, their item schemas and types. Reuse `countGraphemes`, `semanticKeySchema`, `chapterKeySchema`, source key schemas and node ID schemas rather than creating permissive strings. Define one Digest-local bounded semantic-key schema and the exact `sourceRefs.max(64)`, `promotedNodeRefs.max(32)`, per-array, combined semantic-unit and `12_000` total-prose budgets from the fixed contract in this plan. Task 5 owns file-byte limits because a standalone parsed-object Schema cannot enforce the original YAML/JSON byte length.

Export `BOOK_RUNTIME_SCHEMA_VERSION = 2`, make `bookRuntimeSchema.schemaVersion` a literal `2`, explicitly reject legacy version `1`, and make `BookRuntime.outline` require:

```ts
digestPath: z.string().min(1).nullable(),
digestState: z.enum(["ready", "unavailable"]),
```

Cross-ref rules requiring Book Map context belong in Compiler Task 5, not inside standalone Zod.

Update `buildBookRuntimes()` in the same task. Until Task 9 has a validated Digest model, it deterministically emits `digestPath: null` and `digestState: "unavailable"` for every outline entry and emits Book runtime version `2`. This is the only bootstrap state; Task 9 replaces it from real coverage. Update `emit-book-runtime.test.ts` and every direct Web runtime literal listed in Files, so this task independently passes typecheck.

Because the required BookRuntime shape changes in this commit, also bump `COMPILER_PUBLICATION_VERSION` from `1.3.0` to `1.4.0` here—not in a later task. Update the shared assertion in `p1a-formal-guides.test.ts` and add an `emit-dist-data.test.ts` golden proving otherwise-identical builds under `1.3.0` and `1.4.0` have different `publicationFingerprint` values. No commit between the Schema change and this version bump is allowed.

Create `chapter-analysis/contract.ts` in this task and export the fixed `DIGEST_CONTRACT_INPUT`, `DIGEST_CONTRACT_FINGERPRINT`, `CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT` and merge-contract version. Compute the fingerprint only with `hashCanonical(DIGEST_CONTRACT_INPUT)`. Its test clones the input and changes each of the five fields separately, proving every change produces a different fingerprint. Tasks 4, 6, 7 and 8 must import these constants; they may not repeat string literals or compute a partial prompt-only compatibility check.

- [ ] **Step 4: Rerun tests and package checks**

Run: `npx vitest run packages/schema/src/chapter-digest.test.ts packages/schema/src/book-runtime.test.ts packages/compiler/src/emit-book-runtime.test.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/chapter-analysis/contract.test.ts packages/compiler/src/p1a-formal-guides.test.ts`

Expected: PASS.

Run: `npm run typecheck && npm run lint`

Expected: PASS after updating direct runtime fixtures affected by the now-required outline fields.

- [ ] **Step 5: Commit**

```fish
git add packages/schema/src/chapter-digest.ts packages/schema/src/chapter-digest.test.ts packages/schema/src/book-runtime.ts packages/schema/src/book-runtime.test.ts packages/schema/src/index.ts packages/compiler/src/emit-book-runtime.ts packages/compiler/src/emit-book-runtime.test.ts
git add packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/p1a-formal-guides.test.ts
git add packages/compiler/src/chapter-analysis/contract.ts packages/compiler/src/chapter-analysis/contract.test.ts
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
- Modify: `fixtures/ui/minimal/curation/collections/fixture-collection--f00001/collection.yaml`
- Modify: `fixtures/ui/publication/curation/collections/publication-fixture--f00003/collection.yaml`
- Modify: `fixtures/ui/views/curation/collections/views-collection--f00002/collection.yaml`
- Modify: `packages/compiler/src/compile-input.test.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`
- Modify: `packages/compiler/src/curation/formal-workspace.test-support.ts`
- Modify: `packages/compiler/src/curation/gate-1-cli.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `packages/compiler/src/workflow/locate-collection.test.ts`
- Modify: `packages/compiler/src/workflow/skill-conflict.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`

- [ ] **Step 1: Write failing lock/report tests**

Define strict `ChapterDigestsLock` schema version `2` and `chapterCoverageReportSchema`. Each lock entry contains `digestContractFingerprint`, `chunkCount`, sorted unique `chunkCompletions[{chunkKey,requestHash,completionHash}]`, and `mergeReceiptHash`; Schema requires `chunkCompletions.length === chunkCount`. Test canonical order, unique chapter/chunk keys, SHA-256 formats, count mismatch, coverage ratios in `[0,1]`, and no paragraph-like `text` field. Private request/completion/merge bytes are intentionally absent from authority; Task 8 verifies them before creating this durable commitment.

The report's book summary is derived:

```ts
{
  parsedChapterCount,
  analyzedChapterCount,
  semanticUnitCount,
  promotedNodeCount,
  unavailableChapterCount,
  coverageRatio,
  chapters: [{
    chapterKey,
    state: "ready" | "unavailable",
    chunkCount,
    semanticUnitCount,
    promotedNodeIds,
    zeroPromotionReason,
    digestPath,
  }]
}
```

`semanticUnitCount` is reconstructed solely from the durable Digest and replaces the ambiguous `candidateKnowledgeCount` name. Per chapter it is exactly `concepts.length + methods.length + sum(method.limitations.length) + mechanisms.length + conditions.length + limitations.length`; summary is excluded. The book value is the sum of chapter values. Private pre-merge candidates and discarded candidates never contribute. Add formula tests covering an empty category, nested method limitations, multiple chapters and byte-identical authority rebuilds.

`parsedChapterCount`, `unavailableChapterCount` and `coverageRatio` are never derived by the durable loader. They require `crossValidateChapterDigestsWithBookPackage()` over a schema-valid v3 Book Package; the denominator is every chapter in that package, with no oversize exclusion. Release/report builders reject an un-cross-validated durable-only model rather than treating unknown chapters as zero or absent.

- [ ] **Step 2: Add the release-policy failure first**

Test `minChapterDigestCoverageRatio` as required, finite and within `[0,1]`; update all existing fixtures explicitly. Do not silently default old authority YAML during publication. During this Schema migration, set the existing formal Collection and non-P1-B fixtures explicitly to `0`, because Task 2 deliberately emits bootstrap-unavailable outline entries. Task 13 changes the formal Collection to `1` in the same candidate transaction that adds complete formal Digests; no intermediate commit claims formal coverage.

- [ ] **Step 3: Run tests to verify failure**

Run: `npx vitest run packages/schema/src/chapter-coverage.test.ts packages/schema/src/collection-curation.test.ts`

Expected: FAIL before implementation.

- [ ] **Step 4: Implement and rerun**

Run: `npx vitest run packages/schema/src/chapter-coverage.test.ts packages/schema/src/collection-curation.test.ts && npm run typecheck`

Expected: PASS, then `npm run typecheck` PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/schema/src/chapter-coverage.ts packages/schema/src/chapter-coverage.test.ts packages/schema/src/collection-curation.ts packages/schema/src/collection-curation.test.ts packages/schema/src/index.ts
git add curation/collections/negotiation-strategy--a13f2c/collection.yaml fixtures/ui/minimal/curation/collections/fixture-collection--f00001/collection.yaml fixtures/ui/publication/curation/collections/publication-fixture--f00003/collection.yaml fixtures/ui/views/curation/collections/views-collection--f00002/collection.yaml
git add packages/compiler/src/compile-input.test.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/curation/formal-workspace.test-support.ts
git add packages/compiler/src/curation/gate-1-cli.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/curation/gate-1.ts packages/compiler/src/publication/authority-inventory.test.ts packages/compiler/src/publication/source-manifest.test.ts
git add packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/locate-collection.test.ts packages/compiler/src/workflow/skill-conflict.test.ts packages/compiler/src/workflow/update-coordinator.test.ts
git commit -m "feat(schema): define chapter coverage and release policy"
```

### Task 4: Bound Parser paragraphs and build deterministic chunk plans

**Files:**
- Modify: `parser/books_to_kg/config.py`
- Modify: `parser/books_to_kg/epub/blocks.py`
- Modify: `parser/tests/test_config.py`
- Modify: `parser/tests/test_blocks.py`
- Modify: `parser/tests/test_pipeline.py`
- Modify: `parser/tests/test_package_writer.py`
- Modify: `parser/tests/test_contract_golden.py`
- Modify: `parser/tests/test_rebuild_determinism.py`
- Modify: `packages/schema/src/book-package.ts`
- Modify: `packages/schema/src/book-package.test.ts`
- Modify: `packages/schema/src/book-package-contract.test.ts`
- Modify: `packages/compiler/src/fingerprint.test.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`
- Modify: `packages/compiler/src/curation/formal-workspace.test-support.ts`
- Modify: `packages/compiler/src/curation/gate-1-cli.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.test.ts`
- Modify: `packages/compiler/src/curation/lock-book.test.ts`
- Modify: `packages/compiler/src/emit-local-sources.test.ts`
- Modify: `packages/compiler/src/identity-ledger.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`
- Modify: `packages/compiler/src/validate-book-package.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `fixtures/book-package/contract/manifest.json`
- Modify: `fixtures/book-package/contract/anchors.lock.json`
- Modify: `fixtures/book-package/fractional-exponent/manifest.json`
- Modify: `fixtures/ui/minimal/compiled/books/fixture-alpha/manifest.json`
- Modify: `fixtures/ui/minimal/compiled/books/fixture-beta/manifest.json`
- Modify: `fixtures/ui/publication/compiled/books/publication-alpha/manifest.json`
- Modify: `fixtures/ui/publication/compiled/books/publication-beta/manifest.json`
- Modify: `fixtures/ui/views/compiled/books/views-alpha/manifest.json`
- Modify: `fixtures/ui/views/compiled/books/views-beta/manifest.json`
- Modify: `fixtures/ui/minimal/curation/books/fixture-alpha/anchors.lock.json`
- Modify: `fixtures/ui/minimal/curation/books/fixture-beta/anchors.lock.json`
- Modify: `fixtures/ui/publication/curation/books/publication-alpha/anchors.lock.json`
- Modify: `fixtures/ui/publication/curation/books/publication-beta/anchors.lock.json`
- Modify: `fixtures/ui/views/curation/books/views-alpha/anchors.lock.json`
- Modify: `fixtures/ui/views/curation/books/views-beta/anchors.lock.json`
- Create: `packages/schema/src/unicode-scalar-contract.ts`
- Create: `packages/schema/src/unicode-scalar-contract.test.ts`
- Create: `fixtures/contracts/unicode-scalar-count-v1.json`
- Create: `packages/compiler/src/test-support/refresh-book-package-v3-fixtures.ts`
- Create: `packages/compiler/src/test-support/refresh-book-package-v3-fixtures.test.ts`
- Create: `packages/compiler/src/chapter-analysis/chunk-plan.ts`
- Create: `packages/compiler/src/chapter-analysis/chunk-plan.test.ts`
- Create: `packages/compiler/src/chapter-analysis/types.ts`
- Modify: `packages/compiler/src/paths.ts`

- [ ] **Step 1: Write failing Parser and Book Package tests**

In `test_blocks.py`, cover a block at exactly `12_000` Unicode scalar values, a `12_001`-scalar block, a long Chinese block with sentence boundaries, emoji ZWJ sequences, combining marks, supplementary-plane characters, a byte-boundary case and a deterministic fallback with no sentence ending. Assert normal long blocks are split into ordered non-empty segments, concatenating the segments reconstructs the normalized input byte-for-byte, every segment is within both caps, no split occurs inside one Unicode scalar value, and five runs produce identical segments.

Create `fixtures/contracts/unicode-scalar-count-v1.json` as the language-neutral golden containing empty/basic/CJK, combining-mark, ZWJ, flag, variation-selector, supplementary-plane, maximum and max+1 vectors. Python must assert `len(text)` equals `unicodeScalarCount`; TypeScript must assert `Array.from(text).length` equals the same value. Both sides also assert the same UTF-8 byte count for every valid-scalar vector, and TypeScript separately rejects handcrafted lone surrogates before encoding. This checked-in contract—not Python `regex` or Node `Intl.Segmenter`—is the only cross-language paragraph-boundary algorithm.

In the pipeline/package tests, assert splitting occurs before `build_anchors()`: each segment has its own stable text hash/anchor and chapters retain all segments in order. In TypeScript, independently test an exact `12_000`-scalar ASCII paragraph, an exact `36_000`-byte/`9_000`-scalar supplementary-plane paragraph, a `12_001`-scalar ASCII rejection, a `36_001`-byte value that remains below `12_000` scalars, and lone-surrogate rejection. Assert Book Package v2 manifests are rejected. Do not add a Parser unsupported exception: all valid Unicode input is splittable under this contract, while Task 7 retains the typed Compiler defense for malformed/stale candidates.

- [ ] **Step 2: Run Parser/schema tests to verify failure**

Run:

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser pytest -q tests/test_config.py tests/test_blocks.py tests/test_pipeline.py tests/test_package_writer.py tests/test_contract_golden.py tests/test_rebuild_determinism.py
npx vitest run packages/schema/src/unicode-scalar-contract.test.ts packages/schema/src/book-package.test.ts packages/schema/src/book-package-contract.test.ts
```

Expected: FAIL because Parser does not segment long blocks and Book Package v2 has no bounded paragraph contract.

- [ ] **Step 3: Implement versioned Parser segmentation and migrate v3 consumers**

Add `text_unit_contract="unicode-scalar-v1"`, `max_paragraph_unicode_scalars=12_000` and `max_paragraph_utf8_bytes=36_000` to `normalizationConfig`; all three participate in `parserConfigHash` and therefore `parserFingerprint`, and TypeScript requires their exact names and values. Increment `PARSER_CODE_VERSION` from `1.1.0` to `1.2.0` and `BOOK_PACKAGE_SCHEMA_VERSION` from `2` to `3`; keep anchor schema version `1` because its shape does not change. Do not add `regex`, an ICU/Unicode-version descriptor or another segmentation library: the algorithm is exactly Unicode scalar iteration plus UTF-8 encoding, which is fully fixed by `unicode-scalar-v1` and the shared vectors.

For each normalized block produced by the existing valid-EPUB XML decoder, accumulate Unicode scalar values while both caps hold. When a split is needed, use the last sentence-ending scalar (`。！？.!?…`) in the latter half of the admissible prefix; otherwise cut at the maximal admissible scalar boundary. Do not trim, normalize again, duplicate or drop scalars after the original block-level normalization. Apply `min_paragraph_characters` to the original block before splitting, not to each tail, so concatenating output segments exactly reconstructs the normalized block. Since one scalar is at most four UTF-8 bytes, every valid block has a legal split: do not introduce `ParserInputUnsupportedError`, do not modify `cli.py`/`report.py`/`parser-worker.ts`, and keep their existing failure semantics unchanged. Tests include a combining sequence whose grapheme cluster exceeds `36_000` bytes and prove it is safely split at scalar boundaries, parsed successfully, and produces a complete v3 package rather than a crash or partial workflow state.

In `book-package.ts`, set the manifest/descriptor version literal to `3`, add the new strict descriptor fields, and use the shared `countUnicodeScalarsV1()` plus browser-safe `TextEncoder` byte length to enforce the same paragraph caps. Never call `countGraphemes()` for this contract. Run `uv run --directory parser python tests/generate_golden.py` to regenerate the contract/fractional manifests and contract anchors lock. Implement the repository-scoped refresh tool with fixed inventories for the six UI manifests and their six curation anchors locks; `--write` recomputes parser config hashes/fingerprints and updates both sides together, while `--check` fails on drift, unknown inventory members or a manifest/lock fingerprint mismatch. Run it as `node --import tsx packages/compiler/src/test-support/refresh-book-package-v3-fixtures.ts --write`, then `--check`. The parser descriptor and Book Package version changes must alter existing Compiler fingerprints in their golden tests.

- [ ] **Step 4: Verify and commit the Parser/schema migration**

Run:

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser pytest -q tests/test_config.py tests/test_blocks.py tests/test_pipeline.py tests/test_package_writer.py tests/test_contract_golden.py tests/test_rebuild_determinism.py
npx vitest run packages/schema/src/unicode-scalar-contract.test.ts packages/schema/src/book-package.test.ts packages/schema/src/book-package-contract.test.ts packages/compiler/src/test-support/refresh-book-package-v3-fixtures.test.ts packages/compiler/src/fingerprint.test.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/curation/gate-1-cli.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/curation/lock-book.test.ts packages/compiler/src/emit-local-sources.test.ts packages/compiler/src/identity-ledger.test.ts packages/compiler/src/publication/source-manifest.test.ts packages/compiler/src/validate-book-package.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.test.ts
node --import tsx packages/compiler/src/test-support/refresh-book-package-v3-fixtures.ts --check
npm run typecheck
```

Expected: PASS; no generated paragraph exceeds either cap and all valid fixtures are Book Package v3.

```fish
git add parser/books_to_kg/config.py parser/books_to_kg/epub/blocks.py parser/tests/test_config.py parser/tests/test_blocks.py parser/tests/test_pipeline.py parser/tests/test_package_writer.py parser/tests/test_contract_golden.py parser/tests/test_rebuild_determinism.py
git add packages/schema/src/unicode-scalar-contract.ts packages/schema/src/unicode-scalar-contract.test.ts packages/schema/src/book-package.ts packages/schema/src/book-package.test.ts packages/schema/src/book-package-contract.test.ts fixtures/contracts/unicode-scalar-count-v1.json
git add packages/compiler/src/test-support/refresh-book-package-v3-fixtures.ts packages/compiler/src/test-support/refresh-book-package-v3-fixtures.test.ts packages/compiler/src/fingerprint.test.ts packages/compiler/src/curation/fingerprint.test.ts
git add packages/compiler/src/curation/formal-workspace.test-support.ts packages/compiler/src/curation/gate-1-cli.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/curation/lock-book.test.ts packages/compiler/src/emit-local-sources.test.ts packages/compiler/src/identity-ledger.test.ts packages/compiler/src/publication/source-manifest.test.ts packages/compiler/src/validate-book-package.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/update-coordinator.test.ts
git add fixtures/ui/minimal/compiled/books/fixture-alpha/manifest.json fixtures/ui/minimal/compiled/books/fixture-beta/manifest.json fixtures/ui/publication/compiled/books/publication-alpha/manifest.json fixtures/ui/publication/compiled/books/publication-beta/manifest.json fixtures/ui/views/compiled/books/views-alpha/manifest.json fixtures/ui/views/compiled/books/views-beta/manifest.json
git add fixtures/book-package/contract/manifest.json fixtures/book-package/contract/anchors.lock.json fixtures/book-package/fractional-exponent/manifest.json
git add fixtures/ui/minimal/curation/books/fixture-alpha/anchors.lock.json fixtures/ui/minimal/curation/books/fixture-beta/anchors.lock.json fixtures/ui/publication/curation/books/publication-alpha/anchors.lock.json fixtures/ui/publication/curation/books/publication-beta/anchors.lock.json fixtures/ui/views/curation/books/views-alpha/anchors.lock.json fixtures/ui/views/curation/books/views-beta/anchors.lock.json
git commit -m "feat(parser): segment paragraphs within analysis limits"
```

- [ ] **Step 5: Write failing planner tests**

Use valid v3 synthetic Book Packages to cover: short chapter, exact `12_000`-scalar ASCII paragraph, exact `36_000`-byte/`9_000`-scalar paragraph, exactly `96` paragraphs, a `97`th paragraph starting the next chunk, multiple chunks, Chinese text, emoji ZWJ sequences, deterministic ordering and two chapters with repeated text hashes. Also bypass Zod with handcrafted `12_001`-scalar ASCII, lone-surrogate and independently over-byte-limit `36_001`-byte/below-`12_000`-scalar candidates to prove each defense-in-depth failure. Assert every accepted input anchor appears exactly once and output contains no text.

- [ ] **Step 6: Run to verify planner failure**

Run: `npx vitest run packages/compiler/src/chapter-analysis/chunk-plan.test.ts`

Expected: FAIL because the planner does not exist.

- [ ] **Step 7: Implement the pure planner**

`buildChapterChunkPlan(bookPackage, { targetUnicodeScalars: 12_000, maxParagraphs: 96, maxParagraphUnicodeScalars: 12_000, maxParagraphUtf8Bytes: 36_000, textUnitContract: "unicode-scalar-v1", plannerVersion })` returns either canonical metadata containing chapter/order, anchor range, Unicode-scalar/UTF-8 counts and adjacency anchor IDs, or the typed blocking failure. It never emits an oversize plan. Hash canonical `{anchorId,textHash}` pairs; never hash platform paths.

- [ ] **Step 8: Prove determinism and exact coverage**

Run five clean invocations in fish:

```fish
for run in (seq 1 5)
    npx vitest run packages/compiler/src/chapter-analysis/chunk-plan.test.ts
    or exit 1
end
```

Expected: PASS with byte-identical serialized plans.

- [ ] **Step 9: Commit the planner**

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
- Modify: `packages/compiler/src/load-fixture.ts`
- Modify: `packages/compiler/src/load-fixture.test.ts`

- [ ] **Step 1: Write failing inventory tests**

Split tests by what each layer can know. Durable-only tests cover unexpected files, Digest/lock membership mismatch, duplicate chapter keys, path/key mismatch, YAML aliases, symlinks, unknown source refs, unknown node refs, promotion without shared evidence and both zero-promotion branches. Before parsing, cover Digest YAML at exactly `262_144` bytes and `262_145`, and lock JSON at exactly `16_777_216` bytes and `16_777_217`; use legal trailing whitespace to reach the exact accepted byte boundary without changing parsed semantics, and assert the oversized cases fail before the YAML/JSON parser is called. Add the bootstrap matrix explicitly:

- missing `chapter-digests/` plus missing `chapter-digests.lock.json` loads as `{ state: "absent", digests: [], lock: null }`; it does not invent chapter keys, an unavailable-per-chapter array or a coverage ratio;
- if either the directory or lock exists, bootstrap mode is over and the durable loader requires both; each discovered YAML must have exactly one same-key lock entry and vice versa;
- a lock without the directory, a directory without the lock, unexpected members, duplicate keys, or Digest/lock membership mismatch is invalid;
- a mutually matching but incomplete Digest/lock pair cannot be identified as incomplete without a Book Package and is therefore left for the cross-validator. The durable loader must not claim it has validated the full usable-chapter inventory.

Run each durable-layer case with no `compiled/` directory and assert it never requests a compiled path. Separately supply a v3 synthetic Book Package to the cross-validator and test the wholly absent pair becoming every actual chapter `unavailable`, exact one-file-per-usable-chapter readiness, partial inventory, cross-chapter source refs, usable-chapter additions/removals, content-hash drift and chunk-plan drift. Task 11's policy `0`/`1` checks consume this cross-validated model, never the durable-only state. This prevents a developer's ignored `/compiled/` tree from influencing the default authority test.

Add the same model to the synthetic path: `loadFixture()` must call `loadDurableChapterDigestCuration()` for each fixture book and then run `crossValidateChapterDigestsWithBookPackage()` against that fixture's v3 Book Package. Existing fixtures with the wholly absent directory-and-lock pair receive the explicit all-actual-chapters-unavailable cross-validated model rather than an omitted property. In `load-fixture.test.ts`, lock that behavior and create a temporary minimal fixture containing one valid Digest/lock pair to prove the ready branch uses the shared loader instead of a fixture-only parser.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/curation/load-chapter-digests.test.ts packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/load-fixture.test.ts`

Expected: FAIL before the loader exists.

- [ ] **Step 3: Implement through the authority reader**

Use the same immutable `AuthorityReader` and candidate-root containment rules as `loadCuration`. Measure the buffered UTF-8 bytes returned by that reader and reject an oversized Digest or lock before calling `parseYaml()`/`JSON.parse()`; do not re-read through a live filesystem path merely to obtain a size. Represent durable state explicitly as `{state:"absent",digests:[],lock:null}` or `{state:"present",digests,lock}`. Structural loading does not use the release threshold to hide errors, but it also does not fabricate a denominator it cannot observe. Never fall back from candidate curation to authority for one missing file: a candidate book-curation directory is a complete transaction target.

Split loading into two explicit layers. `loadDurableChapterDigestCuration(reader, bookKey)` uses only tracked `curation/books/<bookKey>/`: it validates one-to-one membership between the files that do exist and lock entries, canonical lock shape/order, `digestContractFingerprint`, recomputed `digestHash`, Digest/source/promotion identities available from tracked `book-map.yaml` and `anchors.lock.json`, and hash formats. It does not claim those keys equal the Book Package chapter inventory. It treats `chapterContentHash`, `chunkPlanHash`, each request/completion hash and `mergeReceiptHash` as opaque durable commitments already validated by Task 8. It never reads `.work` or `compiled/`.

`crossValidateChapterDigestsWithBookPackage(durable, bookPackage)` is the only function allowed to derive per-chapter `ready|unavailable`, parsed/analyzed counts, coverage ratio, full-inventory equality, cross-chapter evidence and current `chapterContentHash`/chunk-plan equality. It is called by fixture, candidate build/update and real compile/publish paths after a v3 Book Package exists. A fresh clone's default authority golden and `npm test` exercise only the durable layer because `/compiled/` is gitignored; a real build/publish must regenerate or otherwise provide the Book Package and exercises both layers. Post-publication revalidation of private semantic provenance is out of scope because the raw-free proof objects are not persisted; changing that policy would require a separately versioned curation proof artifact.

- [ ] **Step 4: Extend curation fingerprint**

Hash canonical Digest contents, coverage lock, Digest schema version and chapter-analysis contract fingerprint. Prove ordering-independent filesystem discovery and ordering-sensitive authored arrays.

- [ ] **Step 5: Rerun tests**

Run:

```fish
npx vitest run \
  packages/compiler/src/curation/load-chapter-digests.test.ts \
  packages/compiler/src/curation/load-curation.test.ts \
  packages/compiler/src/curation/fingerprint.test.ts \
  packages/compiler/src/load-fixture.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/curation/load-chapter-digests.ts packages/compiler/src/curation/load-chapter-digests.test.ts packages/compiler/src/curation/load-curation.ts packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/curation/fingerprint.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/load-fixture.ts packages/compiler/src/load-fixture.test.ts
git commit -m "feat(compiler): validate complete chapter digest curation"
```

### Task 6: Generate private Agent requests and validate completions

**Files:**
- Create: `packages/compiler/src/chapter-analysis/request.ts`
- Create: `packages/compiler/src/chapter-analysis/request.test.ts`
- Create: `packages/compiler/src/chapter-analysis/completion.ts`
- Create: `packages/compiler/src/chapter-analysis/completion.test.ts`
- Create: `packages/compiler/src/chapter-analysis/merge-receipt.ts`
- Create: `packages/compiler/src/chapter-analysis/merge-receipt.test.ts`
- Create: `packages/compiler/src/chapter-analysis/self-check-registry.ts`
- Create: `packages/compiler/src/chapter-analysis/self-check-registry.test.ts`
- Modify: `packages/compiler/src/chapter-analysis/contract.ts`
- Modify: `packages/compiler/src/chapter-analysis/contract.test.ts`
- Create: `packages/schema/src/generation-config.ts`
- Create: `packages/schema/src/generation-config.test.ts`
- Modify: `packages/schema/src/collection-curation.ts`
- Modify: `packages/schema/src/collection-curation.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/schema/src/workflow-run.ts`
- Modify: `packages/schema/src/workflow-run.test.ts`
- Modify: `packages/schema/src/curation-handoff.ts`
- Modify: `packages/schema/src/curation-handoff.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/workflow/handoff.ts`
- Modify: `packages/compiler/src/workflow/handoff.test.ts`
- Modify: `packages/compiler/src/workflow/guide-recuration.ts`
- Modify: `packages/compiler/src/workflow/guide-recuration.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`
- Modify: `packages/compiler/src/workflow/publication-receipt.test.ts`
- Modify: `packages/compiler/src/workflow/run-store.test.ts`
- Modify: `packages/compiler/src/publication/publication-lock.test.ts`

- [ ] **Step 1: Write failing request tests**

Assert request paths are exactly:

```text
.work/collections/<runId>/chapter-analysis/<bookKey>/chunk-plan.json
.work/collections/<runId>/chapter-analysis/<bookKey>/chunks/<chunkKey>-request.json
.work/collections/<runId>/chapter-analysis/<bookKey>/chunks/<chunkKey>-complete.json
```

Requests may contain only that chunk's paragraphs plus adjacency IDs. Test containment, no authority writes, request hash binding, stable order and rejection of completion for another run/book/chunk/request hash.

The strict request shape is:

```ts
type ChapterChunkRequest = {
  schemaVersion: 1;
  runId: string;
  bookKey: string;
  chapterKey: string;
  chunkKey: string;
  digestContractFingerprint: string;
  generationDecisionHash: string;
  previousAnchorId: string | null;
  nextAnchorId: string | null;
  paragraphs: Array<{ anchorId: string; text: string }>;
  requestHash: string;
};
```

`requestHash` is the canonical hash of every preceding field. Paragraph text exists only in this private request.

Request creation rechecks Task 4's limits rather than trusting a supplied chunk plan: at most `96` paragraphs, each `text` at most `12_000` Unicode scalar values and `36_000` UTF-8 bytes, no lone surrogate, and the final canonical JSON file at most `131_072` UTF-8 bytes including metadata. Build the complete run request set in a temporary sibling directory, measure every encoded file, and rename the directory into place only after all affected chapters pass. A max value succeeds; max+1 returns a typed `ChapterInputOversizeError` carrying only book/chapter/anchor identity, measured size and limit, then removes the temporary directory. This pure layer does not mutate workflow state; Task 7 owns the CAS transition to terminal `blocked`. Tests independently assert exact/max+1 scalar and byte cases and no final request directory for scalar-count, surrogate, byte, paragraph-count or total-file overflow.

- [ ] **Step 2: Define completion semantics**

Chunk completion is private intermediate data. Its strict format is:

```ts
type ChapterChunkCompletion = {
  schemaVersion: 1;
  runId: string;
  bookKey: string;
  chapterKey: string;
  chunkKey: string;
  requestHash: string;
  receipt: {
    generationDecisionHash: string;
    executionMode: "local" | "remote";
    provider: string | null;
    model: string;
    promptContractFingerprint: string;
    configurationHash: string;
  };
  candidates: Array<
    | { candidateKey: string; category: "concept" | "mechanism"; title: string; statement: string; evidenceAnchorIds: string[] }
    | { candidateKey: string; category: "condition" | "limitation"; statement: string; evidenceAnchorIds: string[] }
    | {
        candidateKey: string;
        category: "method";
        title: string;
        statement: string;
        whenToUse: string;
        how: string[];
        whyItWorks: string;
        limitations: Array<{ limitationKey: string; statement: string; evidenceAnchorIds: string[] }>;
        evidenceAnchorIds: string[];
      }
  >;
};
```

It contains no authority refs yet. `candidateKey` is unique within the completion; every root and nested `evidenceAnchorIds` is non-empty, unique and must fall inside that request's chunk. Method candidates alone carry non-empty `whenToUse`, `how`, `whyItWorks` and bounded nested limitations. Each nested limitation has a stable `limitationKey`, its own statement and its own evidence; keys are unique within the method. The method root supplies the final method's title/when/how/why fields, while each nested limitation independently supplies one final method-level `SourcedStatement`.

`generationDecisionHash` is the Compiler-computed canonical hash of the already schema-validated `generation-decision.json`; it is copied into every request and completion. As part of the workflow-run v3 migration in this task, create `generation-config.ts` as the only home of `generationPurposeSchema` and `generationDepthSchema`. Purpose is trimmed, non-empty and capped at `160` graphemes; depth remains `reference | study`. Make `collectionCurationSchema`, `generationDecisionSchema` and later Task 7's request defaults import these exact schemas. `workflow-run.ts` may re-export them for existing callers, but must not define a second copy. Existing defaults remain exactly `"synthesis"`, while confirmation may bind another user-approved purpose. This deliberately tightens authority too: a Collection accepted by the curation schema is always valid as a future update default. Add nullable `chapterTransferEstimate` to the strict generation decision. Its non-null shape is `{requestHash,provider,model,estimatedInputTokens,estimatedOutputTokens,estimateMethod}`: provider/model are trimmed, non-empty and at most `160` graphemes, `estimateMethod` is trimmed, non-empty and at most `500`, and both estimates are positive safe integers. Reuse those provider/model bounds in completion receipts so every accepted decision remains representable by a valid completion. Every existing build/update/handoff/guide-only writer and strict fixture must write the field explicitly—no default or permissive legacy union. Task 6 validates only the standalone shape; Task 7 performs the request-aware branch refinement once `chapterTransferManifest` exists.

The completion validator and finalizer independently reload the run-bound decision and require exact hash, `executionMode` and `provider` equality. They also require `receipt.promptContractFingerprint === CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT` and `request.digestContractFingerprint === DIGEST_CONTRACT_FINGERPRINT`; an old request or completion fails rather than being reused. Local decisions require `provider=null`, `remoteContentConsent=null`, `chapterTransferEstimate=null`, and a receipt declaring local execution with the actual non-empty local model. A remote chapter-analysis decision requires the same provider/model in every receipt as its non-null `chapterTransferEstimate`. A completion cannot change mode, provider or model after confirmation. The receipt is auditable provenance, not a claim inferred by the Compiler. Request-aware validation in Task 7 rejects remote mode entirely when there is no chapter manifest; the standalone decision schema does not invent a non-chapter disclosure contract.

Before parsing, reject a completion file larger than `262_144` bytes. A completion has at most `64` candidates; keys/title/model/provider strings are at most `160` graphemes, statements at most `1_200`, `whenToUse`/`whyItWorks` at most `800`, `how.max(12)` with each item at most `500`, nested limitations `.max(8)` with statement at most `500`, and every evidence array `.max(64)`. Receipt fingerprints use fixed SHA-256 schemas rather than arbitrary strings. Add exact boundary and `max+1` tests for byte size, candidate count and every collection/string limit. Request tests separately cover all four input-side caps and prove that no completion/model invocation is possible after a blocked request build.

Each analyzed chapter also owns a strict private merge receipt at:

```text
.work/collections/<runId>/chapter-analysis/<bookKey>/<chapterKey>-merge.json
```

```ts
type CandidateRef = { chunkKey: string; candidateKey: string; subKey: string | null };
type ChapterMergeReceipt = {
  schemaVersion: 1;
  runId: string;
  bookKey: string;
  chapterKey: string;
  digestContractFingerprint: string;
  summaryCandidateRefs: CandidateRef[];
  units: Array<{
    semanticKey: string;
    category: "concept" | "method" | "mechanism" | "condition" | "limitation";
    candidateRefs: CandidateRef[];
  }>;
  discardedCandidates: Array<{ candidateRef: CandidateRef; reason: string }>;
};
```

All arrays are sorted and duplicate-free. `subKey=null` names a candidate root; a method limitation uses its `limitationKey` as `subKey`. Every final Digest semantic key—including top-level and method-level condition/limitation keys—appears exactly once in `units`, with matching category and at least one atomic candidate ref; the summary has at least one origin. Every atomic origin for the chapter appears exactly once across `units` or `discardedCandidates`: each non-method candidate contributes its root, while a method contributes one root plus one origin per nested limitation. This allows the method root and its limitations to be adopted independently without reusing the same atomic ref. `summaryCandidateRefs` must be a non-empty subset of already adopted refs and may repeat those refs only for summary provenance. For every unit and for the summary, resolved SourceSpan anchor IDs must intersect the referenced atomic origins' evidence anchors. The method root structurally supplies title/when/how/why; each final nested limitation must map to a same-key limitation origin. Compiler validates this structural/evidence provenance, while the Agent attests semantic faithfulness in Task 8. Portable runtime and Skill emission strip all candidate and merge-receipt identifiers.

Reject a merge receipt larger than `524_288` bytes before parsing. Limits are `summaryCandidateRefs.max(32)`, `units.max(192)`, `candidateRefs.max(16)` per unit, `discardedCandidates.max(1_024)`, and discard reason `500` graphemes; all key fields use the existing `semanticKeySchema`. If a completion set would exceed these bounds, validation blocks and the Agent must regenerate bounded completions rather than truncate provenance. Add exact boundary, `max+1`, and oversized-file tests.

- [ ] **Step 3: Run to verify failure**

Run:

```fish
npx vitest run \
  packages/compiler/src/chapter-analysis/request.test.ts \
  packages/compiler/src/chapter-analysis/completion.test.ts \
  packages/compiler/src/chapter-analysis/merge-receipt.test.ts \
  packages/compiler/src/chapter-analysis/self-check-registry.test.ts \
  packages/schema/src/generation-config.test.ts
```

Expected: FAIL before implementation.

- [ ] **Step 4: Implement without a model client**

Expose pure request creation and completion validation APIs. Request materialization occurs only after `generation-decision.json` has been verified and binds its canonical hash; Task 7 computes the no-text transfer manifest before confirmation and invokes this API afterward. Replace the ambiguous flat chapter list with this canonical book-scoped shape in both `awaiting_curation` and `curation-request.json`:

```ts
affectedChapters: Array<{
  bookKey: string;
  chapterKeys: string[];
}>;
chapterAnalysisRoot: string | null;
```

Both arrays are code-point sorted and duplicate-free; every group has at least one chapter key and every `bookKey` must occur in `affectedBookKeys`. For `curationScope="source_changes"`, `chapterAnalysisRoot` is a bound workspace-relative path under `.work/collections/<runId>/chapter-analysis` and `affectedChapters` contains exactly the added/modified/rebuild-required chapter set (it may be empty only when source curation has no Digest change). For `curationScope="view_guides"`, `affectedChapters=[]` and `chapterAnalysisRoot=null` are mandatory.

Create the shared self-check registry in this task, before any producer writes `requiredSelfChecks`. Every entry has an exact ID, classification and applicable scope:

```ts
const SELF_CHECK_REGISTRY = {
  connections_resolve: { kind: "deterministic", scopes: ["source_changes"] },
  sources_resolve: { kind: "deterministic", scopes: ["source_changes"] },
  guides_validate: { kind: "deterministic", scopes: ["view_guides", "source_changes"] },
  guides_evidence_closed: { kind: "deterministic", scopes: ["view_guides", "source_changes"] },
  guides_only_changed: { kind: "deterministic", scopes: ["view_guides"] },
  no_isolated_left_unreviewed: { kind: "agent_semantic", scopes: ["source_changes"] },
  chapter_digest_schema_valid: { kind: "deterministic", scopes: ["source_changes"] },
  chapter_candidate_disposition_complete: { kind: "deterministic", scopes: ["source_changes"] },
  chapter_sources_resolve: { kind: "deterministic", scopes: ["source_changes"] },
  chapter_promotions_resolve: { kind: "deterministic", scopes: ["source_changes"] },
  chapter_source_faithfulness: { kind: "agent_semantic", scopes: ["source_changes"] },
  chapter_promotion_selection_reasonable: { kind: "agent_semantic", scopes: ["source_changes"] },
  chapter_relation_changes_reviewed: { kind: "agent_semantic", scopes: ["source_changes"] },
  chapter_discarded_candidates_reviewed: { kind: "agent_semantic", scopes: ["source_changes"] },
} as const;
```

Build/update producers use the existing two source checks when `affectedChapters=[]`; when chapter analysis is present they append all four chapter deterministic IDs and all five applicable Agent semantic IDs in registry order. Portable artifact scanning, isolation and `minChapterDigestCoverageRatio` are deliberately not curation self-check IDs: Task 11 implements and runs them in the publication Gate after runtime/Skill emission exists. Guide-only continues to emit exactly `guides_validate`, `guides_evidence_closed`, `guides_only_changed`, all deterministic, so P1-A requires no Agent attestation file. Tests lock exact arrays for build, update, source-no-Digest, and guide-only requests and reject any ID whose scope does not match.

Upgrade `WORKFLOW_RUN_SCHEMA_VERSION` from `2` to `3`. Migrate every build/update/handoff/guide-only writer and every strict run/curation-request/decision fixture listed in Files; no `.default()` may hide a v2 record or the new `chapterTransferEstimate`. Add shared-config tests for whitespace-only purpose, trimming, exact `160`/`161` graphemes and both depth values. Prove the same cases through `collectionCurationSchema` and `generationDecisionSchema`, so no authority-valid purpose can later fail only at update confirmation. Also prove `advantage/ch01` and `harvard/ch01` remain distinct, legacy flat chapter keys are rejected, local pre-P1-B/no-analysis decisions explicitly store `chapterTransferEstimate:null`, and a non-null estimate has exact/max+1 provider/model/method bounds plus positive-safe-integer estimates. Task 7 reuses the same shared schemas in the request, removes the old generation-request `defaultConfig`, and adds the request-aware three-legal-branches/remote-null-rejection table plus remote completion-model binding. Do not call OpenAI, Anthropic or any model SDK. The current host Agent performs the work; P1-C later packages it as a generic Skill.

- [ ] **Step 5: Rerun tests**

Run:

```fish
npx vitest run \
  packages/compiler/src/chapter-analysis/request.test.ts \
  packages/compiler/src/chapter-analysis/completion.test.ts \
  packages/compiler/src/chapter-analysis/merge-receipt.test.ts \
  packages/compiler/src/chapter-analysis/self-check-registry.test.ts \
  packages/compiler/src/chapter-analysis/contract.test.ts \
  packages/schema/src/generation-config.test.ts \
  packages/schema/src/collection-curation.test.ts \
  packages/schema/src/workflow-run.test.ts \
  packages/schema/src/curation-handoff.test.ts \
  packages/compiler/src/compile/cli.test.ts \
  packages/compiler/src/workflow/build-coordinator.test.ts \
  packages/compiler/src/workflow/update-coordinator.test.ts \
  packages/compiler/src/workflow/handoff.test.ts \
  packages/compiler/src/workflow/guide-recuration.test.ts \
  packages/compiler/src/workflow/curation-handoff.test.ts \
  packages/compiler/src/workflow/gate-4.test.ts \
  packages/compiler/src/workflow/finalize-run.test.ts \
  packages/compiler/src/workflow/publication-receipt.test.ts \
  packages/compiler/src/workflow/run-store.test.ts \
  packages/compiler/src/publication/publication-lock.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/chapter-analysis
git add packages/schema/src/generation-config.ts packages/schema/src/generation-config.test.ts packages/schema/src/collection-curation.ts packages/schema/src/collection-curation.test.ts packages/schema/src/index.ts
git add packages/schema/src/workflow-run.ts packages/schema/src/workflow-run.test.ts packages/schema/src/curation-handoff.ts packages/schema/src/curation-handoff.test.ts
git add packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow
git add packages/compiler/src/publication/publication-lock.test.ts
git commit -m "feat(compiler): prepare verifiable chapter analysis handoffs"
```

### Task 7: Compute chapter changes and dependency closure

**Files:**
- Create: `packages/compiler/src/chapter-analysis/change-set.ts`
- Create: `packages/compiler/src/chapter-analysis/change-set.test.ts`
- Create: `packages/compiler/src/chapter-analysis/dependencies.ts`
- Create: `packages/compiler/src/chapter-analysis/dependencies.test.ts`
- Modify: `packages/schema/src/generation-request.ts`
- Modify: `packages/schema/src/generation-request.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request.ts`
- Modify: `packages/compiler/src/workflow/generation-request.test.ts`
- Create: `packages/compiler/src/workflow/generation-request-cli.ts`
- Create: `packages/compiler/src/workflow/generation-request-cli.test.ts`
- Create: `packages/compiler/src/workflow/generation-confirmation-shown.ts`
- Create: `packages/compiler/src/workflow/generation-confirmation-shown.test.ts`
- Create: `packages/compiler/src/workflow/generation-decision-writer.ts`
- Create: `packages/compiler/src/workflow/generation-decision-writer.test.ts`
- Modify: `packages/compiler/src/workflow/skill-conflict.ts`
- Modify: `packages/compiler/src/workflow/skill-conflict.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `parser/books_to_kg/workflow_adapter.py`
- Modify: `parser/tests/test_workflow_adapter.py`
- Modify: `packages/compiler/src/views/emit-view-guide.ts`
- Modify: `packages/compiler/src/views/emit-view-guide.test.ts`

- [ ] **Step 1: Write failing chapter diff tests**

Cover unchanged, added, modified and removed chapters; chapter-key reorder with anchor-stable content; planner/schema/prompt contract drift inside an already requested P0-F explicit rebuild; stale Digest hash; missing/extra/duplicate/wrong-key chunk completions; invalid promotion; and an unchanged source book reused by a new Collection. A normal source-no-op update still returns P0-F `no_changes`; automatically entering semantic recuration on contract drift belongs to P1-C `recuration-required`.

Chapter key is navigation identity, but every private request, completion, Digest filename/body and lock entry is nevertheless bound to that key. Match current and previous chapters first by exact key, then use a unique anchor-content identity only to classify a changed key as a rename pair rather than unrelated remove+add. A rename pair is always `rebuild-required`: remove the old Digest/lock member, create fresh requests and completions under the new `chapterKey`, and emit a new Digest/lock entry. Never rewrite or reuse the old private proof hashes, and never introduce a migration receipt in P1-B. If anchor-content identity is ambiguous, create no pairing at all: every unmatched previous key is `removed`, every unmatched current key is `added/rebuild-required`, and every unmatched current chapter receives fresh requests. This deterministic remove+add fallback needs no new status, prompt or `blockedReason` and never guesses which old proof belonged to which new chapter.

- [ ] **Step 2: Write failing dependency tests**

Given Digest refs, Book Map, connections and P1-A guides, derive a sorted closure of affected source refs, nodes, edges and view keys. Test that a changed Digest with no graph edit does not fabricate an affected edge/view, while an edited promoted node correctly reaches its edges and guides.

- [ ] **Step 3: Write failing transfer-manifest and blocked-run tests**

First add a required, request-hashed `confirmationDefaults` object to `generationRequestInputSchema`/`generationRequestSchema`:

```ts
type GenerationConfirmationDefaults = {
  bookKeys: string[];
  collectionName: string;
  skillName: string;
  skillOutputPath: string;
  purpose: string;
  depth: "reference" | "study";
};
```

`bookKeys` is exactly the sorted candidate-book set. Import Task 6's shared `generationPurposeSchema`/`generationDepthSchema` into `generation-request.ts` so authority, request defaults and final decisions use one configuration contract. `skillOutputPath` uses `workspaceRelativePathSchema` and is always the normalized `ValidatedTarget.relativePath` returned by `resolveSkillDestination()`—never the raw Collection YAML spelling. This matters because current authority intentionally writes `.agents/skills/<name>/` with a trailing slash while the run/decision contract stores `.agents/skills/<name>` without an empty path segment. For update, defaults copy the current Collection name/Skill name/purpose/depth but resolve its path before hashing; for build, `skillName` comes from required `--skill-name`, the path is likewise the resolved canonical destination, `collectionName` initially equals the requested Skill name, and purpose/depth use the explicit defaults. A prior approved Rename is applied and resolved before writing these defaults. Test the formal and UI-fixture trailing-slash inputs, repeated POSIX slashes and already-normalized inputs; all must produce the same canonical request path bytes.

Atomically delete `generationDefaultConfigSchema`, `GenerationDefaultConfig`, `DEFAULT_GENERATION_CONFIG` and the `defaultConfig` property from both request schemas and every producer/fixture. `confirmationDefaults` is the only configuration truth in workflow-run/request contract v3; strict parsing rejects a request that still contains `defaultConfig`, and there is no compatibility union or fallback. Build producers place their former `{purpose:"synthesis",depth:"study"}` defaults inside `confirmationDefaults`; update producers copy the located Collection values instead of importing the old constant. Add a regression in which the authority update uses a non-default purpose/depth and prove the request and final decision preserve those exact values, plus a raw request containing both fields that fails strict parsing before hash validation.

Before `awaiting_confirmation`, compute this strict no-text object from the exact affected v3 Book Packages and Task 4 chunk plans, and add it as required `chapterTransferManifest` in the same schemas for chapter-analysis runs (`null` only when no chapter analysis is requested):

```ts
type ChapterTransferManifest = {
  schemaVersion: 2;
  requestLimits: {
    maxRequestUtf8Bytes: 131_072;
    maxParagraphsPerChunk: 96;
    maxParagraphUnicodeScalars: 12_000;
    maxParagraphUtf8Bytes: 36_000;
    maxCompletionUtf8BytesPerChunk: 262_144;
  };
  inputTokenEstimateMethod: "ceil_transfer_utf8_bytes_div_3";
  outputTokenEstimateMethod: "chunks_times_2048_target";
  outputTokenCeilingMethod: "chunks_times_completion_utf8_byte_cap";
  books: Array<{
    bookKey: string;
    chapters: Array<{
      chapterKey: string;
      chunkCount: number;
      paragraphCount: number;
      sourceTextUtf8Bytes: number;
      transferUtf8Bytes: number;
      estimatedInputTokens: number;
      estimatedOutputTokens: number;
      maxOutputTokens: number;
    }>;
  }>;
  totals: {
    bookCount: number;
    chapterCount: number;
    chunkCount: number;
    paragraphCount: number;
    sourceTextUtf8Bytes: number;
    transferUtf8Bytes: number;
    estimatedInputTokens: number;
    estimatedOutputTokens: number;
    maxOutputTokens: number;
  };
};
```

Sort books/chapters by code point; all counts are positive for listed chapters. `sourceTextUtf8Bytes` is the exact sum of paragraph text bytes. `transferUtf8Bytes` is the exact sum of the canonical serialized `ChapterChunkRequest` bytes that will be sent; before decision values exist, compute it with same-length schema-valid SHA-256 placeholders, so replacing them with real hashes cannot change encoded length. Per chapter, `estimatedInputTokens = ceil(transferUtf8Bytes / 3)`, `estimatedOutputTokens = chunkCount * 2_048`, and `maxOutputTokens = chunkCount * 262_144`; totals are exact sums of child fields. The output estimate is a provider-neutral planning target, while the ceiling follows from the completion-file byte cap and the conservative invariant that token count cannot exceed encoded bytes. Static host/system instructions outside `ChapterChunkRequest` are not claimed by these values and must be included in the host estimate below. The manifest contains no paragraph text, anchor IDs, machine paths or model/provider choice. `computeGenerationRequestHash()` includes the complete manifest, so `generationDecision.requestHash` authorizes the displayed transfer scope and deterministic estimates.

Use the strict `chapterTransferEstimate` introduced atomically with workflow-run v3 in Task 6:

```ts
type ChapterTransferEstimate = {
  requestHash: string;
  provider: string;
  model: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimateMethod: string;
};
```

Validate the decision/request pair with this exhaustive branch table:

| `chapterTransferManifest` | `executionMode` | `chapterTransferEstimate` |
|---|---|---|
| `null` | `local` | must be `null` |
| present | `local` | must be `null`; no original text leaves the machine |
| present | `remote` | required and fully validated against the manifest |

The missing fourth combination, `chapterTransferManifest=null` plus `executionMode=remote`, is rejected before a consent prompt or decision write. A null chapter manifest proves only that P1-B will not create chapter requests; it does not describe or estimate any other remote curation payload. P1-B therefore requires such no-analysis runs to use `local`. A later generic remote workflow may add a separately versioned all-content transfer manifest, but neither this plan nor `chapterTransferEstimate` may pretend to cover it.

In the final remote branch, `requestHash` and `provider` must equal the enclosing verified decision; provider/model use Task 6's exact `160`-grapheme bound, method uses its `500`-grapheme bound, both estimates are positive safe integers, and the output estimate may not exceed `chapterTransferManifest.totals.maxOutputTokens`. Reject reserved provider-neutral methods such as `ceil_transfer_utf8_bytes_div_3`, `chunks_times_2048_target` and `deterministic_manifest_fallback` in `chapterTransferEstimate.estimateMethod`; this field must identify the actual provider/model tokenizer, API or host estimator. Completion receipts must match the confirmed provider **and model**. The decision's canonical hash binds the effective confirmation config and actual host estimate; the request hash binds the defaults plus the provider-neutral manifest.

Create `generation-request-cli.ts`, focused `generation-confirmation-shown.ts` and `generation-decision-writer.ts`. The shown file is a strict private machine contract, not a human-summary blob:

```ts
type GenerationConfirmationShownBase = {
  schemaVersion: 1;
  runId: string;
  requestHash: string;
  effectiveConfig: GenerationConfirmationDefaults;
};

type LocalGenerationConfirmationShown = GenerationConfirmationShownBase & {
  executionMode: "local";
  provider: null;
  chapterTransferManifest: ChapterTransferManifest | null;
  chapterTransferEstimate: null;
  transferDisclosure: null;
  requiredConfirmation: "LOCAL";
  shownHash: string;
};

type RemoteGenerationConfirmationShown = GenerationConfirmationShownBase & {
  executionMode: "remote";
  provider: string;
  chapterTransferManifest: ChapterTransferManifest;
  chapterTransferEstimate: ChapterTransferEstimate;
  transferDisclosure: {
    mode: "one_private_chunk_at_a_time";
    excludes: ["full_book", "unrelated_chunk", "private_completion", "local_path"];
  };
  requiredConfirmation: "SEND";
  shownHash: string;
};

type GenerationConfirmationShown =
  | LocalGenerationConfirmationShown
  | RemoteGenerationConfirmationShown;
```

All nested objects are strict. `shownHash` is `hashCanonical()` over every preceding field in the selected branch, including the complete manifest, estimate, effective config and fixed disclosure tuple. The embedded manifest must be canonically equal to the verified request's manifest; `effectiveConfig.bookKeys`/`skillName` equal its bound defaults and only the allowlisted fields may differ. Before parsing `--shown`, require a non-symlink regular file contained below the exact run directory and cap its UTF-8 size at `byteLength(canonicalJsonFile(verifiedGenerationRequest)) + 65_536`; reject at max+1 before `JSON.parse()`. This dynamic cap supports arbitrarily large valid chapter inventories while bounding all shown-only overhead.

Expose four strict commands:

1. `verify-confirmation --workspace --run` locates the run through `run-store`, requires `awaiting_confirmation/confirm_generation`, resolves `requestPath` inside that run, and calls a shared `loadAndVerifyRunBoundGenerationRequest()` that strict-parses the request, recomputes its content hash and compares it with both `request.requestHash` and `workflowRun.generationRequestHash`; success emits nothing.
2. `show-confirmation --workspace --run --execution-mode <local|remote> [allowlisted overrides] --json` performs the same verification and prints exactly the union above. Allowed config overrides are only `--collection-name`, `--purpose`, `--depth` and `--skill-output-path`; `bookKeys`, `skillName` and `requestHash` are always derived from `confirmationDefaults`. Validate all overrides through the shared schemas and store only the normalized resolved Skill path in `effectiveConfig`. Reuse `assertConfirmedSkillDestinationAuthorized()` rather than implementing a second owner policy: evaluate the effective target with the run's exact monotonic `skillConflictChoice`, so the same approved `unowned_legacy/overwrite`, `same_owner/update_fold_in`, `same_owner/overwrite` and `rename` semantics remain authoritative. The helper may accept a different approved root for an already-approved Rename when it is still an unused destination for the same renamed Skill; it rejects target changes that an Overwrite/Fold-in choice did not authorize. Because P0-F has no backward transition and never clears a persisted choice, rejection must tell the operator to cancel and start a fresh build/update run—never claim the same run can emit a new conflict request. A different Skill name or route also requires a fresh run through the existing Rename flow. Remote mode requires a present chapter manifest plus `--provider`, `--model`, input/output estimates and method; if the manifest is null, remote mode fails before display. Local mode forbids provider/model/estimate arguments.
3. `write-local-decision --workspace --run --shown <FILE>` re-verifies request, recomputes `shownHash`, requires the shown local branch, and writes a decision derived from its effective config with `provider=null`, `remoteContentConsent=null`, `chapterTransferEstimate=null`.
4. `write-remote-decision --workspace --run --shown <FILE>` re-verifies request, recomputes `shownHash`, requires both a shown remote branch and a present verified chapter manifest, and writes `remoteContentConsent=true` with the non-null verified chapter estimate. It rejects a null manifest and never manufactures a `chapterTransferEstimate=null` remote decision.

Neither writer accepts `--out`, raw identity fields or a caller-supplied request hash. Derive the only target as `.work/collections/<runId>/decisions/generation-decision.json`. In `generation-decision-writer.ts`, resolve the workspace/run through the same containment helper as run-store, `lstat` every existing path component and reject symlinks, then serialize canonical JSON. If `decisions/` is absent, create exactly that one child with non-recursive `mkdir`, then immediately `lstat` it; never create missing run ancestors. If the target already exists, identical canonical bytes are an idempotent success and different bytes fail without overwrite. If absent, create a same-directory temporary file with exclusive `wx`, flush it, atomically link it to the absent final name without replacement, flush the directory and remove the temporary file. A crash may leave only a uniquely named ignored temporary file; resume removes a temp belonging to the same run after validating containment and never treats it as a decision.

Test build and update with multiple books, changed-chapter subsets, exact aggregate arithmetic for both estimates and the ceiling, reordered input determinism, a tampered total, a replaced manifest with the old request hash, local no-analysis success and remote no-analysis rejection before display. Test request/decision purpose trimming and max+1 through the shared purpose schema, normalized trailing/repeated-slash defaults, the three legal truth-table rows plus the forbidden remote/null row, sole-source `confirmationDefaults`, rejection of legacy/conflicting `defaultConfig`, each allowlisted override, forbidden book/Skill-name overrides, and provider/model mismatch. Lock Skill authorization with explicit cases for unowned-legacy Overwrite, same-owner Fold-in, same-owner Overwrite, Rename, a Rename root override accepted only when the existing helper authorizes it, no-choice/no-conflict override, and an unauthorized target change after Overwrite/Fold-in producing a fresh-run instruction without mutating the run. For the shown union, test exact local/remote branches, missing and extra fields, wrong fixed disclosure order/value, manifest/config drift, bad `shownHash`, outside-run path, symlink/non-regular file, exact dynamic byte cap and max+1 rejection before parse. Also test reserved provider-neutral host method, exact/max+1 provider/model/method bounds, numeric estimate max+1, completion-model mismatch and canonical decision hashing. For the read-only CLI, tamper the request body, its self-reported hash, the run-bound hash and request path separately and prove `show-confirmation` fails before writing any prompt/output. For both writers, test a shown object from another run, changed config/estimate, missing safe decisions directory, missing run ancestor, escaped run path, symlinked decisions directory or target, existing-different file, existing-identical idempotency, and injected failure before/after the atomic link. `--json` continues to expose structured fields rather than requiring summary parsing.

For defense-in-depth oversize failures both before confirmation and during post-confirmation request materialization, require one CAS transition to terminal `blocked`, with `nextAction=null`, `requestPath=null`, and `blockedReason.code="chapter_input_oversize"`. Format the deterministic message only through this function; never include paragraph text or a path:

```ts
function formatChapterInputOversize(error: ChapterInputOversizeError): string {
  return `Chapter input exceeds bounded analysis contract: ${error.bookKey}/${error.chapterKey}/${error.anchorId} (${error.measured} > ${error.limit})`;
}
```

Preserve already accepted decisions according to the existing monotonic run contract. Remove the temporary `chapter-analysis` request directory before CAS. A repeated `--resume` returns the same terminal JSON without incrementing revision, recreating files or invoking a model callback. Tests use `advantage/ch01/pa_000000000001 (12001 > 12000)` as the exact golden message and cover both failure timing points, max/max+1, CLI/Python JSON shape, no residual request directory, no model call and two repeated resumes.

- [ ] **Step 4: Run to verify failure**

Run:

```fish
npx vitest run packages/compiler/src/chapter-analysis/change-set.test.ts packages/compiler/src/chapter-analysis/dependencies.test.ts packages/schema/src/generation-request.test.ts packages/compiler/src/workflow/generation-request.test.ts packages/compiler/src/workflow/generation-request-cli.test.ts packages/compiler/src/workflow/generation-confirmation-shown.test.ts packages/compiler/src/workflow/generation-decision-writer.test.ts packages/compiler/src/workflow/skill-conflict.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/compile/cli.test.ts
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser pytest -q tests/test_workflow_adapter.py
```

Expected: FAIL before implementation.

- [ ] **Step 5: Implement and connect to P0-F**

P0-F's one allowed `nextAction` sequence remains unchanged. Before `awaiting_confirmation`, both build and update populate the exact `confirmationDefaults` contract above. Implement one request-aware decision validator consumed by coordinators, both decision writers and completion validation; no caller may validate the manifest/estimate truth table independently. At `awaiting_curation`, enrich its request with chapter changes and dependency closure. Reuse unchanged Digest/lock files when seeding candidate curation; removed chapters remove only matching Digest files/lock entries.

The exact reuse predicate is the conjunction of matching `chapterContentHash`, `plannerFingerprint`, `DIGEST_CONTRACT_FINGERPRINT`, `chunkPlanHash`, exact ordered `{chunkKey,requestHash,completionHash}` coverage, valid `mergeReceiptHash`, `digestHash`, and still-valid source/node identities. Tests override each field of `DIGEST_CONTRACT_INPUT` one at a time and prove the old request, completion and lock all become non-reusable. Any failed term changes that chapter to `modified`; never reuse based only on content or chunk count.

Compute all affected chunk plans and `ChapterTransferManifest` in memory before writing `generation-request.json` or transitioning to `awaiting_confirmation`. If planning raises `ChapterInputOversizeError`, call `casAdvanceRun()` with the terminal blocked shape instead of throwing. After a verified generation decision, recompute the manifest from the still-bound candidate Book Packages before materializing private requests; require canonical equality with `generationRequest.chapterTransferManifest` and the same `requestHash`. Authority/input drift becomes the existing `stale` outcome, while an actual cap violation uses the blocked outcome above. Only an exact match may atomically rename the temporary request directory and enter `awaiting_curation`.

- [ ] **Step 6: Prove no Parser or Agent work for unchanged chapters**

Add coordinator spies: a source-file rename with identical package content, an unrelated Collection change and a no-op update produce no chunk requests. An explicit P0-F rebuild may rerun Parser, but identical chapter hashes still reuse valid Digests.

- [ ] **Step 7: Rerun targeted workflow tests**

Run:

```fish
npx vitest run \
  packages/compiler/src/chapter-analysis/change-set.test.ts \
  packages/compiler/src/chapter-analysis/dependencies.test.ts \
  packages/schema/src/generation-request.test.ts \
  packages/compiler/src/workflow/generation-request.test.ts \
  packages/compiler/src/workflow/generation-request-cli.test.ts \
  packages/compiler/src/workflow/generation-confirmation-shown.test.ts \
  packages/compiler/src/workflow/generation-decision-writer.test.ts \
  packages/compiler/src/workflow/skill-conflict.test.ts \
  packages/compiler/src/workflow/build-coordinator.test.ts \
  packages/compiler/src/workflow/update-coordinator.test.ts \
  packages/compiler/src/workflow/gate-4.test.ts \
  packages/compiler/src/compile/cli.test.ts \
  packages/compiler/src/views/emit-view-guide.test.ts
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser pytest -q tests/test_workflow_adapter.py
```

Expected: PASS.

- [ ] **Step 8: Commit**

```fish
git add packages/compiler/src/chapter-analysis/change-set.ts packages/compiler/src/chapter-analysis/change-set.test.ts packages/compiler/src/chapter-analysis/dependencies.ts packages/compiler/src/chapter-analysis/dependencies.test.ts
git add packages/schema/src/generation-request.ts packages/schema/src/generation-request.test.ts packages/compiler/src/workflow/generation-request.ts packages/compiler/src/workflow/generation-request.test.ts packages/compiler/src/workflow/generation-request-cli.ts packages/compiler/src/workflow/generation-request-cli.test.ts
git add packages/compiler/src/workflow/generation-confirmation-shown.ts packages/compiler/src/workflow/generation-confirmation-shown.test.ts packages/compiler/src/workflow/generation-decision-writer.ts packages/compiler/src/workflow/generation-decision-writer.test.ts packages/compiler/src/workflow/skill-conflict.ts packages/compiler/src/workflow/skill-conflict.test.ts
git add packages/compiler/src/workflow/build-coordinator.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/gate-4.test.ts
git add packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts parser/books_to_kg/workflow_adapter.py parser/tests/test_workflow_adapter.py
git add packages/compiler/src/views/emit-view-guide.ts packages/compiler/src/views/emit-view-guide.test.ts
git commit -m "feat(compiler): rebuild affected chapter knowledge incrementally"
```

### Task 8: Finalize coverage locks inside the P0-F handoff

**Files:**
- Create: `packages/compiler/src/chapter-analysis/finalize.ts`
- Create: `packages/compiler/src/chapter-analysis/finalize.test.ts`
- Create: `packages/compiler/src/chapter-analysis/cli.ts`
- Create: `packages/compiler/src/chapter-analysis/cli.test.ts`
- Create: `packages/compiler/src/chapter-analysis/agent-attestation.ts`
- Create: `packages/compiler/src/chapter-analysis/agent-attestation.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`

- [ ] **Step 1: Write failing finalizer tests**

Construct a candidate containing all chunk completions, strict chapter merge receipts, source registrations, Digest YAML and promotion mappings. Assert canonical lock generation and rejection of missing chunks, stale requests, missing/extra/double-used/discarded-without-reason candidates, category mismatch, method-field provenance mismatch, Digest/merge-receipt mismatch, evidence-anchor disjointness, raw text in lock, incomplete chapter inventory, and undeclared candidate changes. The CLI has exactly two subcommands: `validate-completions --run <RUN_ID> --workspace <ABS>` and `finalize --run <RUN_ID> --workspace <ABS> --write-curation-complete`. Both reject relative workspaces and any run not currently in `awaiting_curation/source_changes`; validation is read-only, while finalization may write only inside that run's private candidate/run directories.

Consume Task 6's exhaustive self-check registry; Task 8 must not define a second list. Unknown IDs and scope mismatches fail. The finalizer partitions the request's already-bound IDs by registry kind before it performs any check.

The Agent writes the fixed private file `.work/collections/<runId>/chapter-analysis/agent-self-checks.json`:

```ts
type AgentSelfCheckSubmission = {
  schemaVersion: 1;
  runId: string;
  curationRequestHash: string;
  generationDecisionHash: string;
  results: Array<{ checkId: string; passed: true; notes: string }>;
};
```

Results are sorted, unique, contain exactly the requested `agent_semantic` IDs and require non-empty notes. If a source-change request ever has an empty Agent set, the attestation file must be absent and the chapter finalizer continues with deterministic checks only. Guide-only runs never invoke this chapter finalizer or read `chapter-analysis/agent-self-checks.json`; their existing P1-A completion path remains unchanged, while Task 6 tests merely lock their three IDs as deterministic. Reject a present file before parsing when it exceeds `65_536` bytes; allow at most `64` results, cap each `checkId` at `160` graphemes and each note at `2_000` graphemes. Add exact boundary, `max+1`, oversized-file, empty-source-set, and unexpected-file tests. The finalizer reads only this fixed path; it does not accept a caller-selected path or CLI `passed` flags. It verifies run/request/decision bindings and structure, but treats `passed: true` as the Agent's explicit attestation—not a Compiler-derived fact. Missing, failed, stale, extra or incomplete attestations block finalization.

- [ ] **Step 2: Verify transaction ownership**

Test that `chapter-digests/` and `chapter-digests.lock.json` live under the existing `book-curation` directory target. They must not create overlapping child transaction targets. Private `chapter-analysis/` files are excluded from transaction targets and authority inventory.

Extend `captureAuthorityInventory()` for every captured book with these exact entries:

```text
curation/books/<bookKey>/chapter-digests/                 # captured AuthorityDirectory, including missing state
curation/books/<bookKey>/chapter-digests/<chapterKey>.yaml # each listed .yaml buffered as AuthorityFile
curation/books/<bookKey>/chapter-digests.lock.json         # captured AuthorityFile, including missing state
```

Reject symbolic links for the Digest directory, every member and the lock; reject unexpected directory members through the Digest loader rather than silently ignoring them. Add inventory tests for wholly missing state, added/removed YAML membership, modified YAML bytes, lock creation/removal/modification, directory/member/lock symlinks, inventory-hash changes, and `assertAuthorityInventoryUnchanged()` drift detection. `createInventoryReader()` must be able to list/read exactly the captured Digest snapshot during formal publish; it must never fall through to live filesystem bytes.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/chapter-analysis/finalize.test.ts packages/compiler/src/chapter-analysis/cli.test.ts packages/compiler/src/chapter-analysis/agent-attestation.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/authority-inventory.test.ts`

Expected: FAIL before integration.

- [ ] **Step 4: Implement the finalizer**

The finalizer derives lock entries and the coverage input model only after validating the complete candidate and merge receipts. With `--write-curation-complete`, it snapshots the actual candidate diff, recomputes every requested `deterministic` self-check, validates the bound Agent submission for every requested `agent_semantic` check, and writes the strict existing `curation-complete.json` using the run's confirmed execution mode/provider, exact request hash, exact sorted `modifiedFiles`, deterministic results and clearly identified Agent attestations. It never manufactures a semantic result or silently converts an Agent statement into a mechanically proven check. It updates only the private candidate/run directory; P0-F then performs its existing scan, single final seal, commit and receipt flow. Do not write authority directly.

- [ ] **Step 5: Add crash and resume cases**

Crash before Digest finalization, after lock creation, before seal and after publication commit. Resume either reconstructs identical candidate bytes or recognizes the committed receipt; no partial Digest authority is visible.

- [ ] **Step 6: Rerun tests**

Run: `npx vitest run packages/compiler/src/chapter-analysis/finalize.test.ts packages/compiler/src/chapter-analysis/cli.test.ts packages/compiler/src/chapter-analysis/agent-attestation.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/authority-inventory.test.ts`

Expected: PASS.

- [ ] **Step 7: Commit**

```fish
git add packages/compiler/src/chapter-analysis/finalize.ts packages/compiler/src/chapter-analysis/finalize.test.ts packages/compiler/src/chapter-analysis/cli.ts packages/compiler/src/chapter-analysis/cli.test.ts packages/compiler/src/chapter-analysis/agent-attestation.ts packages/compiler/src/chapter-analysis/agent-attestation.test.ts packages/compiler/src/workflow/curation-handoff.ts packages/compiler/src/workflow/curation-handoff.test.ts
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
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/cli.ts`
- Modify: `packages/compiler/src/cli.test.ts`
- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/compiler/src/assert-partitions.ts`
- Modify: `packages/compiler/src/assert-partitions.test.ts`
- Modify: `packages/compiler/src/p1a-formal-guides.test.ts`

- [ ] **Step 1: Write failing emitter tests**

Assert one canonical runtime file per ready chapter, one coverage report per book, explicit outline paths, runtime source keys and promoted node IDs, stable sort order, no source labels, no paragraph text, no anchors, no local paths and byte-identical rebuilds. Add staging, fixture CLI and publication-candidate tests that inspect the real written tree rather than only the emitter return value.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/emit-chapter-digests.test.ts packages/compiler/src/emit-book-runtime.test.ts packages/compiler/src/emit-dist-data.test.ts`

Expected: FAIL before emission exists.

- [ ] **Step 3: Implement emission**

Resolve authoring refs using the same source/node identity maps as nodes and P1-A guides. Keep Digest files outside the top-level book JSON so loading a Book Map does not eagerly download all chapter knowledge.

Extend the shared `CollectionRuntimeBuild` with canonical per-book Digest leaves and coverage reports. `buildCollectionRuntime()` is the single producer. Thread those fields through all three output assemblers:

1. `publication/build-candidate.ts::writeCandidateTree()` for transactional publish;
2. `compile/cli.ts` for formal staging;
3. `cli.ts` for synthetic fixture compilation.

Append every leaf to the explicit output-file model, teach `validateOutputs()` to parse and cross-check leaf paths/counts against each Book outline and coverage report, and teach `assertPartitions()` that all new files remain under `dist/data`. No output path may be reconstructed independently in a caller.

Task 2 already bumped the BookRuntime contract from `1.3.0` to `1.4.0`. Because this task adds new portable Digest and coverage leaf files, bump `COMPILER_PUBLICATION_VERSION` again from `1.4.0` to `1.5.0` in `emit-dist-data.ts` and update the version assertion in `p1a-formal-guides.test.ts`. Add a fingerprint test proving otherwise-identical candidates built under `1.4.0` and `1.5.0` have different `publicationFingerprint` values.

- [ ] **Step 4: Verify unavailable behavior**

An isolated Digest has `digestPath=null`, `digestState="unavailable"`, no runtime leaf, and one unavailable coverage entry. There are no dangling manifest files.

- [ ] **Step 5: Rerun tests**

Run:

```fish
npx vitest run \
  packages/compiler/src/emit-chapter-digests.test.ts \
  packages/compiler/src/emit-book-runtime.test.ts \
  packages/compiler/src/emit-dist-data.test.ts \
  packages/compiler/src/publication/build-candidate.test.ts \
  packages/compiler/src/compile/cli.test.ts \
  packages/compiler/src/cli.test.ts \
  packages/compiler/src/validate-outputs.test.ts \
  packages/compiler/src/assert-partitions.test.ts \
  packages/compiler/src/p1a-formal-guides.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/emit-chapter-digests.ts packages/compiler/src/emit-chapter-digests.test.ts packages/compiler/src/emit-book-runtime.ts packages/compiler/src/emit-book-runtime.test.ts packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts
git add packages/compiler/src/publication/build-candidate.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/cli.ts packages/compiler/src/cli.test.ts
git add packages/compiler/src/validate-outputs.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/assert-partitions.ts packages/compiler/src/assert-partitions.test.ts
git add packages/compiler/src/p1a-formal-guides.test.ts
git commit -m "feat(compiler): publish lazy chapter knowledge data"
```

### Task 10: Publish chapter knowledge through Collection Skill

**Files:**
- Modify: `packages/schema/src/publication.ts`
- Modify: `packages/schema/src/collection-skill-manifest.ts`
- Modify: `packages/schema/src/collection-skill-manifest.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/skill/manifest.ts`
- Modify: `packages/compiler/src/skill/manifest.test.ts`
- Modify: `packages/compiler/src/emit-dist-skills.ts`
- Create: `packages/compiler/src/emit-dist-skills.test.ts`
- Modify: `packages/compiler/src/p1a-formal-guides.test.ts`

- [ ] **Step 1: Write failing Skill tests**

Require deterministic files at `books/<bookKey>/chapters/<chapterKey>.md`, listed in the Skill manifest. The existing `books/<bookKey>.md` links chapters in outline order and includes the book coverage summary.

- [ ] **Step 2: Assert the exact Markdown boundary**

Each chapter file renders Digest summary, concepts, methods, mechanisms, conditions, limitations, promoted-node links and source resolver commands. It never renders paragraph text, complete chapter content, private chunk IDs, local paths or raw prompt/completion receipts.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/manifest.test.ts packages/compiler/src/emit-dist-skills.test.ts`

Expected: FAIL before chapter Skill files exist.

- [ ] **Step 4: Implement from runtime models**

Use the same resolved Digest/coverage model as Web emission. Do not read YAML independently in the Skill builder and do not summarize prose again.

Bump `SKILL_TEMPLATE_VERSION` from `skill-template-2` to `skill-template-3` and update the shared version assertion. Add a publication-fingerprint test proving this version change alters the fingerprint even when the semantic input is otherwise identical.

- [ ] **Step 5: Rerun tests**

Run: `npx vitest run packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/manifest.test.ts packages/compiler/src/emit-dist-skills.test.ts packages/compiler/src/p1a-formal-guides.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/schema/src/publication.ts packages/schema/src/collection-skill-manifest.ts packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/skill/build-skill.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/manifest.ts packages/compiler/src/skill/manifest.test.ts packages/compiler/src/emit-dist-skills.ts packages/compiler/src/emit-dist-skills.test.ts packages/compiler/src/p1a-formal-guides.test.ts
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
- Create: `packages/compiler/src/publication/portable-authority-documents.ts`
- Create: `packages/compiler/src/publication/portable-authority-documents.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/overlay.ts`
- Modify: `packages/compiler/src/publication/overlay.test.ts`
- Modify: `packages/compiler/src/workflow/workflow-publication.ts`
- Modify: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/publication/publish.ts`
- Modify: `packages/compiler/src/publication/publish.test.ts`
- Modify: `packages/compiler/src/cli.ts`
- Modify: `packages/compiler/src/cli.test.ts`

- [ ] **Step 1: Write failing isolation tests**

Test one changed/missing/ambiguous source used by a Digest, including a source shared with a promoted node. The Digest is isolated as a whole; existing node isolation follows its own contract. Coverage counts the Digest unavailable exactly once.

- [ ] **Step 2: Write failing release tests**

Using only cross-validated v3 Book Package models, prove a wholly absent Digest/lock pair makes every actual chapter unavailable, so policy `0` passes and policy `1` blocks. For generated coverage, `minChapterDigestCoverageRatio=1` makes `19/20` block and `20/20` pass; for `0.8`, `16/20` passes. Passing the durable-only `{state:"absent"}`/`{state:"present"}` model directly is a type/runtime error because it has no denominator. Zero parsed chapters is invalid rather than division by zero. Build report states exact missing chapter keys and isolation causes.

- [ ] **Step 3: Extend portable safety tests**

Scan UI JSON, Skill chapter Markdown, coverage report, Digest YAML and locks. Reject copied long passages, full-chapter shapes, machine paths, prompt injection forms, unexpected HTML/script/frontmatter and symlinks. Count only registered SourceSpan quotes against excerpt budgets; generated Digest prose is not quoted content.

Wire those authority documents into every real publication entry point rather than relying on `artifact-scan.ts` alone. Extend the `PortableAuthorityDocument` discriminated union with parsed `chapter-digest` and `chapter-digests-lock` members, and create one shared `collectPortableAuthorityDocuments(loadedCurations)` implementation. In `publication/overlay.ts`, use it to append every loaded book's deterministically sorted Digest YAML values and its lock (when the durable pair exists) beside the existing Book Map documents. In `workflow/workflow-publication.ts`, use the same collector for the fully materialized candidate/authority overlay used by P0-F finalization. The fixture `publish.ts`/`cli.ts` route must pass its shared-loader `state:"absent"` result plus cross-validated unavailable chapters, or its real Digest/lock pair, through that collector; it may not keep `portableAuthorityDocuments: []` or build an independent scanner input.

The collector consumes the parsed `LoadedBook` Digest model, not a live filesystem walk, so the scan is bound to the same immutable authority snapshot or complete candidate root as compilation. Deduplicate a shared book by canonical `{bookKey,chapterKey}`/lock path before scanning multiple Collections. Tests inject a forbidden token independently into a Digest and lock and prove rejection through (1) direct candidate building, (2) normal all-route `compile publish`, (3) workflow publication finalization and (4) fixture CLI publication. Also assert a wholly absent pair contributes zero chapter documents, a ready pair contributes every Digest plus exactly one lock, and no private `chapter-analysis` file enters the list.

These are publication-stage checks over emitted candidate artifacts, not entries in `curation-request.requiredSelfChecks`. Test the order `candidate finalization → runtime/Skill emission → isolation/portable scan/coverage Gate → seal`; neither Task 8 nor an Agent attestation may mark them passed early.

- [ ] **Step 4: Run to verify failure**

Run:

```fish
npx vitest run \
  packages/compiler/src/publication/isolation.test.ts \
  packages/compiler/src/publication/release-gate.test.ts \
  packages/compiler/src/publication/artifact-scan.test.ts \
  packages/compiler/src/publication/portable-budget.test.ts \
  packages/compiler/src/publication/build-report.test.ts \
  packages/compiler/src/publication/portable-authority-documents.test.ts \
  packages/compiler/src/publication/build-candidate.test.ts \
  packages/compiler/src/publication/overlay.test.ts \
  packages/compiler/src/workflow/gate-4.test.ts \
  packages/compiler/src/publication/publish.test.ts \
  packages/compiler/src/cli.test.ts
```

Expected: FAIL before implementation.

- [ ] **Step 5: Implement and rerun**

Run:

```fish
npx vitest run \
  packages/compiler/src/publication/isolation.test.ts \
  packages/compiler/src/publication/release-gate.test.ts \
  packages/compiler/src/publication/artifact-scan.test.ts \
  packages/compiler/src/publication/portable-budget.test.ts \
  packages/compiler/src/publication/build-report.test.ts \
  packages/compiler/src/publication/portable-authority-documents.test.ts \
  packages/compiler/src/publication/build-candidate.test.ts \
  packages/compiler/src/publication/overlay.test.ts \
  packages/compiler/src/workflow/gate-4.test.ts \
  packages/compiler/src/publication/publish.test.ts \
  packages/compiler/src/cli.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/publication/isolation.ts packages/compiler/src/publication/isolation.test.ts packages/compiler/src/publication/release-gate.ts packages/compiler/src/publication/release-gate.test.ts
git add packages/compiler/src/publication/artifact-scan.ts packages/compiler/src/publication/artifact-scan.test.ts packages/compiler/src/publication/portable-budget.ts packages/compiler/src/publication/portable-budget.test.ts packages/compiler/src/publication/build-report.ts packages/compiler/src/publication/build-report.test.ts
git add packages/compiler/src/publication/portable-authority-documents.ts packages/compiler/src/publication/portable-authority-documents.test.ts packages/compiler/src/publication/build-candidate.test.ts
git add packages/compiler/src/publication/overlay.ts packages/compiler/src/publication/overlay.test.ts packages/compiler/src/workflow/workflow-publication.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/publication/publish.ts packages/compiler/src/publication/publish.test.ts packages/compiler/src/cli.ts packages/compiler/src/cli.test.ts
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

Run:

```fish
npx vitest run packages/web/src/data/runtime-data.test.ts packages/web/src/components/ChapterDigest.test.tsx packages/web/src/pages/BookMapPage.test.tsx
npm run typecheck
npm run lint
npm run build
```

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
- Create: `packages/compiler/src/formal-chapter-provenance-preflight.test.ts`
- Create: `packages/compiler/src/formal-chapter-coverage.test.ts`
- Modify: `packages/compiler/src/p1a-formal-guides.test.ts`
- Modify/Create after successful publication: `.agents/skills/negotiation-strategy/**`

- [ ] **Step 1: Start a real P0-F candidate run**

Run the existing P0-F update grammar against both formal book identities and capture only structured JSON:

```fish
set bkg_workspace (pwd)
set p1b_response_file (mktemp -t bkg-p1b-response)
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser books-to-knowledge-graph update \
  negotiation-strategy--a13f2c \
  --rebuild advantage \
  --rebuild harvard \
  --workspace $bkg_workspace \
  --json > $p1b_response_file
set p1b_run_id (node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1], "utf8")); if (typeof value.runId !== "string") throw new Error("workflow response has no runId"); process.stdout.write(value.runId);' $p1b_response_file)
set p1b_run_dir ".work/collections/$p1b_run_id"
mkdir -p "$p1b_run_dir/decisions"
node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(value.status!=="awaiting_skill_conflict_choice"||value.nextAction!=="choose_skill_conflict") throw new Error(`unexpected first stop: ${value.status}/${value.nextAction}`);' $p1b_response_file
```

The existing formal Skill is owned by this same Collection, so resolve the expected same-owner conflict without rename/overwrite, then resume:

```fish
node --input-type=module -e 'import fs from "node:fs"; fs.writeFileSync(process.argv[1], JSON.stringify({kind:"update_fold_in",renamedSkillName:null}, null, 2)+"\n");' "$p1b_run_dir/decisions/skill-conflict-choice.json"
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser books-to-knowledge-graph update \
  --resume $p1b_run_id \
  --workspace $bkg_workspace \
  --json > $p1b_response_file
node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(value.status!=="awaiting_confirmation"||value.nextAction!=="confirm_generation") throw new Error(`unexpected second stop: ${value.status}/${value.nextAction}`);' $p1b_response_file
```

When the structured response is `awaiting_confirmation/confirm_generation`, bind the decision to the actual generated request. The formal Gate 6 run is performed by the current remote OpenAI host Agent, so the decision must say `executionMode="remote"`, `provider="openai"`, and `remoteContentConsent=true`. First run the read-only verifier; it emits nothing and fails before any provider/model/consent prompt if the request body, self hash, run-bound hash or path has drifted:

```fish
node --import tsx packages/compiler/src/workflow/generation-request-cli.ts verify-confirmation \
  --workspace $bkg_workspace \
  --run $p1b_run_id
```

Collect the exact host model and its provider/model-specific input/output token estimates. The estimate method must name the tokenizer, provider API or host estimator actually used; the provider-neutral deterministic manifest estimate is displayed separately and is not accepted as the host-specific method. Generate the consent object only through the verified read-only command, then display it:

```fish
set p1b_provider openai
read --prompt-str "实际模型标识：" p1b_model
read --prompt-str "该 provider/model 的预计输入 tokens：" p1b_estimated_input_tokens
read --prompt-str "该 provider/model 的预计输出 tokens：" p1b_estimated_output_tokens
read --prompt-str "provider/model 估算方法（tokenizer/API/host estimator）：" p1b_estimate_method
set p1b_consent_file "$p1b_run_dir/transfer-consent.json"
node --import tsx packages/compiler/src/workflow/generation-request-cli.ts show-confirmation \
  --workspace $bkg_workspace \
  --run $p1b_run_id \
  --execution-mode remote \
  --provider $p1b_provider \
  --model $p1b_model \
  --estimated-input-tokens $p1b_estimated_input_tokens \
  --estimated-output-tokens $p1b_estimated_output_tokens \
  --estimate-method $p1b_estimate_method \
  --json > $p1b_consent_file
cat $p1b_consent_file
```

Stop and obtain the user's explicit confirmation of the displayed provider/model, chapter scope, chunk/paragraph counts, source-text bytes, exact serialized transfer bytes, deterministic input/output estimates and limits, and host-specific input/output estimates/method. Only the bounded private chunks represented by this exact verified object may be sent. Require the exact `SEND` action before creating the decision; cancellation writes no decision:

```fish
read --prompt-str "输入 SEND 确认发送，其他输入取消：" p1b_send_confirmation
if test "$p1b_send_confirmation" != SEND
  echo "已取消；未写入 generation decision"
  exit 1
end
node --import tsx packages/compiler/src/workflow/generation-request-cli.ts write-remote-decision \
  --workspace $bkg_workspace \
  --run $p1b_run_id \
  --shown $p1b_consent_file
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser books-to-knowledge-graph update \
  --resume $p1b_run_id \
  --workspace $bkg_workspace \
  --json > $p1b_response_file
```

The writer derives the fixed target `$p1b_run_dir/decisions/generation-decision.json`; the command has no output-path option. `remoteContentConsent=true` records that confirmation and must never be inferred merely because the host is remote. Do not use the local branch unless the work is actually performed by a local model process. Because `confirmationDefaults` and the manifest participate in `requestHash`, changing any bound default/count/scope invalidates the shown object; changing an allowlisted config override or provider/model estimate invalidates the canonical decision hash. After confirmation, Task 7 recomputes the manifest before writing requests and refuses drift.

Require the resulting run to be `awaiting_curation`, `curationScope=source_changes`, and to expose the run-bound roots. These commands fail rather than returning an empty value when the state is wrong:

```fish
set p1b_curation_root (node --input-type=module -e 'import fs from "node:fs"; const run=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(run.status!=="awaiting_curation"||run.curationScope!=="source_changes"||typeof run.curationRoot!=="string") throw new Error("run is not awaiting source curation"); process.stdout.write(run.curationRoot);' "$p1b_run_dir/workflow-run.json")
set p1b_analysis_root (node --input-type=module -e 'import fs from "node:fs"; const run=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(typeof run.chapterAnalysisRoot!=="string"||!Array.isArray(run.affectedChapters)||run.affectedChapters.length===0) throw new Error("chapter analysis scope is missing"); process.stdout.write(run.chapterAnalysisRoot);' "$p1b_run_dir/workflow-run.json")
set p1b_compiled_root (node --input-type=module -e 'import fs from "node:fs"; const run=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(typeof run.candidateRoot!=="string") throw new Error("candidate Book Package root is missing"); process.stdout.write(run.candidateRoot);' "$p1b_run_dir/workflow-run.json")
set p1b_curation_request (node --input-type=module -e 'import fs from "node:fs"; const run=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(typeof run.requestPath!=="string") throw new Error("run-bound curation request path is missing"); process.stdout.write(run.requestPath);' "$p1b_run_dir/workflow-run.json")
node --input-type=module -e 'import fs from "node:fs"; import path from "node:path"; const [workspace,runPath,requestArg,curationArg,analysisArg,compiledArg]=process.argv.slice(1); const run=JSON.parse(fs.readFileSync(runPath,"utf8")); const runRoot=path.resolve(workspace,".work","collections",run.runId); const inside=(value)=>{const resolved=path.resolve(workspace,value); if(resolved===runRoot||!resolved.startsWith(runRoot+path.sep)) throw new Error(`root is outside this run: ${value}`); return resolved;}; const requestPath=inside(requestArg); if(requestPath!==path.resolve(workspace,run.requestPath)) throw new Error("curation request does not match workflow-run"); const request=JSON.parse(fs.readFileSync(requestPath,"utf8")); const curation=inside(curationArg); const analysis=inside(analysisArg); const compiled=inside(compiledArg); if(curation!==path.resolve(workspace,run.curationRoot)||analysis!==path.resolve(workspace,run.chapterAnalysisRoot)||compiled!==path.resolve(workspace,run.candidateRoot)) throw new Error("root does not match workflow-run"); if(!Array.isArray(request.candidateBookPackages)||request.candidateBookPackages.length===0) throw new Error("candidate Book Package inventory is empty"); for(const item of request.candidateBookPackages){const actual=path.resolve(workspace,item.candidatePackageDir); const expected=path.join(compiled,"books",item.bookKey); if(actual!==expected) throw new Error(`candidate package is not bound to compiled root: ${item.bookKey}`);} ' $bkg_workspace "$p1b_run_dir/workflow-run.json" $p1b_curation_request $p1b_curation_root $p1b_analysis_root $p1b_compiled_root
```

Do not edit authority directly. All subsequent YAML writes are under `$p1b_curation_root`; all request/completion files are under `$p1b_analysis_root`; candidate Book Packages are read only through `$p1b_compiled_root/books/<bookKey>`. The binding check requires all three roots to resolve below the same `.work/collections/<runId>` directory and every `curation-request.candidateBookPackages[]` path to equal the corresponding compiled-root child. No sibling guessing or `.work` scan is allowed.

- [ ] **Step 2: Generate and process all private chunk requests**

The executing Agent enumerates sorted `*-request.json` files under `$p1b_analysis_root`, opens exactly one request at a time, and writes the sibling `*-complete.json` using the strict `ChapterChunkCompletion` shape from Task 6. `runId`, `bookKey`, `chapterKey`, `chunkKey`, `requestHash` and `generationDecisionHash` are copied byte-for-byte from that request. For this formal run, every receipt records `executionMode="remote"`, `provider="openai"`, the exact model confirmed in `chapterTransferEstimate.model`, and the implemented prompt/config fingerprints. Every candidate cites only anchor IDs present in that request. The Agent does not rely on memory of these books or access another chunk while producing the completion. The validator rejects any receipt whose decision hash, mode, provider or model differs from the confirmed decision.

After all completion files exist, run the read-only exact-coverage validator:

```fish
node --import tsx packages/compiler/src/chapter-analysis/cli.ts validate-completions \
  --run $p1b_run_id \
  --workspace $bkg_workspace
```

Expected: exit `0`; every planned `{bookKey,chapterKey,chunkKey}` has exactly one request-bound completion and no extra completion exists.

- [ ] **Step 3: Merge candidates into chapter curation**

For every entry in `workflow-run.affectedChapters`, register stable source labels/locks under `$p1b_curation_root/books/<bookKey>/`, write exactly one `$p1b_curation_root/books/<bookKey>/chapter-digests/<chapterKey>.yaml`, and write its strict private `$p1b_analysis_root/<bookKey>/<chapterKey>-merge.json`. The merge receipt binds the summary and every final semantic key to its actual chunk candidates, accounts for every discarded candidate with a reason, and lets the finalizer verify category, method fields and evidence-anchor intersection. Select high-value promotions and state `zeroPromotionReason` when the union of promoted refs is empty. Review duplicate concepts across chapters before creating nodes; reuse an existing semantic node where identity truly matches. Never copy private request paragraph text into the Digest. In the same candidate, change `collections/negotiation-strategy--a13f2c/collection.yaml` from the Task 3 bootstrap `minChapterDigestCoverageRatio: 0` to `1`. Task 8 computes the exact structural coverage model; the Task 11 publication Gate—not the curation finalizer or Agent attestation—blocks publication unless the resulting coverage reaches `1`.

- [ ] **Step 4: Revisit graph and P1-A guides**

Use the dependency closure to review nodes, relations, cross-book connections, Canvas views and MethodChains. Modify them only when full chapter evidence changes the curated conclusion. Any modified P1-A guide continues to pass its original source/node/edge contract. After that review, write `$p1b_analysis_root/agent-self-checks.json` with exactly the requested `agent_semantic` IDs, the bound request/decision hashes, `passed:true`, and a concrete note explaining each semantic judgment. Do not include deterministic IDs; the finalizer recomputes those.

`formal-chapter-coverage.test.ts` uses two explicit modes, matching `p1a-formal-guides.test.ts`. Candidate mode requires `P1B_CURATION_ROOT`, `P1B_ANALYSIS_ROOT` and `P1B_COMPILED_ROOT` together. It loads the run-bound curation/private proof roots and cross-validates only the Book Packages named by `curation-request.candidateBookPackages` below that exact compiled root. Before reading content it performs the same common-run and exact `<compiledRoot>/books/<bookKey>` checks as the command above. Authority mode is selected only when all three variables are absent and loads committed authority at `resolve(".")`; it never attempts to read private proof files or ignored Book Packages. Supplying a partial set, an empty value, a missing/outside path, a root from another run, a sibling with the right basename, a request path that escapes the compiled root, or the wrong root kind fails. Neither mode scans `.work`. Pass the candidate curation root through `P1A_CURATION_ROOT` for the seven-guide golden. If a guide changes, review it and update its exact `FORMAL_GUIDE_HASHES` value in this task; if no guide changes, the existing hash remains unchanged.

- [ ] **Step 5: Write the formal invariant test**

`formal-chapter-provenance-preflight.test.ts` is candidate-only and runs before lock generation. Use `describe.runIf(Boolean(process.env.P1B_CURATION_ROOT && process.env.P1B_ANALYSIS_ROOT && process.env.P1B_COMPILED_ROOT))`, so default `npm test` skips it; when selected, all three roots are mandatory, validated as one run, and invalid paths fail. Partial-variable, wrong-run, wrong-sibling and escape rejection remain covered by `formal-chapter-coverage.test.ts`. The preflight validates request/completion coverage, bounded files, merge disposition/category/evidence intersections, Digest/source/promotion refs, Agent attestations, candidate Book Package identity and absence of private text/proof under candidate curation. It must not read or require `chapter-digests.lock.json` and never discovers a run by scanning `.work`.

After finalization, `formal-chapter-coverage.test.ts` runs in the previously defined two modes. Candidate mode uses the run's candidate Book Packages to cross-validate usable chapter inventory, content/chunk hashes, generated lock completion/merge commitments and coverage `1`. Authority mode uses only tracked curation: exact Digest/lock one-to-one membership, canonical/hash-valid durable commitments, recomputed Digest hashes, source/promotion identity, zero-promotion reasons, Collection policy `1`, and absence of private artifacts. It does not claim to recompute parsed chapter inventory or current chunk plans without `/compiled/`.

- [ ] **Step 6: Run candidate validation**

Run the private preflight first; it deliberately does not require a generated lock:

```fish
env P1B_CURATION_ROOT=$p1b_curation_root P1B_ANALYSIS_ROOT=$p1b_analysis_root P1B_COMPILED_ROOT=$p1b_compiled_root \
  npx vitest run packages/compiler/src/formal-chapter-provenance-preflight.test.ts
```

Expected: PASS. Then let the deterministic finalizer validate the same private inputs, generate coverage locks/reports, derive the exact modified-file list/self-check results and write the bound `curation-complete.json`:

```fish
node --import tsx packages/compiler/src/chapter-analysis/cli.ts finalize \
  --run $p1b_run_id \
  --workspace $bkg_workspace \
  --write-curation-complete
```

Only after that succeeds, run the lock-dependent formal invariant and real seven-guide golden:

```fish
env P1B_CURATION_ROOT=$p1b_curation_root P1B_ANALYSIS_ROOT=$p1b_analysis_root P1B_COMPILED_ROOT=$p1b_compiled_root P1A_CURATION_ROOT=$p1b_curation_root \
  npx vitest run \
  packages/compiler/src/formal-chapter-coverage.test.ts \
  packages/compiler/src/p1a-formal-guides.test.ts
```

Expected: PASS with generated lock commitments equal to the private completion/merge hashes.

Resume once to validate `curation-complete.json` and reach `ready_to_publish`, then resume the same run again to execute the existing atomic publication finalizer:

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser books-to-knowledge-graph update \
  --resume $p1b_run_id \
  --workspace $bkg_workspace \
  --json > $p1b_response_file
node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(value.status!=="ready_to_publish") throw new Error(`expected ready_to_publish, got ${value.status}`);' $p1b_response_file
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser books-to-knowledge-graph update \
  --resume $p1b_run_id \
  --workspace $bkg_workspace \
  --json > $p1b_response_file
node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(value.status!=="published") throw new Error(`expected published, got ${value.status}`);' $p1b_response_file
```

- [ ] **Step 7: Commit authority only after successful publication**

```fish
diff -qr .agents/skills/negotiation-strategy dist/skills/negotiation-strategy
git add curation/books/advantage curation/books/harvard curation/collections/negotiation-strategy--a13f2c .agents/skills/negotiation-strategy packages/compiler/src/formal-chapter-provenance-preflight.test.ts packages/compiler/src/formal-chapter-coverage.test.ts packages/compiler/src/p1a-formal-guides.test.ts
git commit -m "feat(curation): cover both negotiation books chapter by chapter"
```

Expected: `diff -qr` prints nothing, proving the tracked user-facing Skill exactly mirrors the successfully published `dist/skills/negotiation-strategy` tree, including every new chapter Markdown file. Commit only after the structured run status is `published`; do not commit `.work/`, `compiled/`, `dist/`, `local-sources/` or private completion files. `dist/` remains ignored; the tracked `.agents/skills/negotiation-strategy` mirror is part of the formal authority commit.

### Task 14: Add published Web and Skill end-to-end coverage

**Files:**
- Create: `packages/web/e2e/chapter-digests-published.spec.ts`
- Create: `packages/web/e2e/chapter-digests-unavailable.spec.ts`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`

- [ ] **Step 1: Write failing journeys**

`chapter-digests-published.spec.ts` runs only against freshly published formal `dist/`, uses no `page.route()`, `route.fulfill()`, runtime fixture import or request interception, and covers:

1. Open each formal book and navigate every outline chapter.
2. Assert each chapter reaches a ready Digest and full-chapter link.
3. Open one concept, one method with steps/why, one condition and one limitation.
4. Follow a promoted-node link into existing NodeDetails and return without losing chapter selection.
5. Verify a Digest source reference resolves through existing source UI/command contract.
6. Verify the generated Skill contains exactly the same chapter title, summary and source keys for sampled chapters.

`chapter-digests-unavailable.spec.ts` runs only under the default Vite-dev Playwright config and uses `runtime-fixtures.ts` to exercise an unavailable Digest with no dangling request. The unavailable fixture is never added to authority and never selected by the published config.

- [ ] **Step 2: Run to verify failure**

First run the dev-only unavailable journey:

```fish
npm run test:e2e --workspace @bkg/web -- e2e/chapter-digests-unavailable.spec.ts
```

Then run the existing published command, which performs `build → all-route publish → published server → Playwright` before selecting the formal journey:

```fish
npm run test:e2e:published --workspace @bkg/web
```

Expected: FAIL before Web/runtime/formal data are complete.

- [ ] **Step 3: Add accessibility and viewport checks**

Run axe on chapter Digest desktop and mobile. Test keyboard outline navigation, heading order, promoted-node activation, source link focus, loading announcement, long Chinese text at 200% zoom, forced colors and reduced motion. These layout/accessibility cases may use the dev fixture, while the formal content/Skill parity assertions stay in the no-mock published spec.

Update `playwright.published.config.ts.testMatch` to include exactly `published-shell.spec.ts`, `gate-5-published-reasoning.spec.ts` and `chapter-digests-published.spec.ts`. Update default `playwright.config.ts.testIgnore` to exclude all three published-only specs while leaving `chapter-digests-unavailable.spec.ts` selected. Extend `published-e2e-contract.test.ts` to lock those names, the prepare-before-serve order and the absence of `page.route`, `route.fulfill` and `runtime-fixtures` from the formal chapter spec.

- [ ] **Step 4: Rerun published journeys**

Run:

```fish
npm run test:e2e --workspace @bkg/web -- e2e/chapter-digests-unavailable.spec.ts
npm run test:e2e:published --workspace @bkg/web
```

Expected: PASS on the freshly published current commit.

- [ ] **Step 5: Commit**

```fish
git add packages/web/e2e/chapter-digests-published.spec.ts packages/web/e2e/chapter-digests-unavailable.spec.ts packages/web/e2e/runtime-fixtures.ts
git add packages/web/playwright.config.ts packages/web/playwright.published.config.ts packages/web/src/build/published-e2e-contract.test.ts
git commit -m "test(web): verify published chapter knowledge journeys"
```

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

Prove that a unique anchor-content match classifies a chapter-key rename but still creates fresh requests/completions and replaces the old Digest/lock member; prove no old private hash is reused. For an ambiguous identity set, assert there is no guessed pair and the result is exactly sorted unmatched removals plus current added/rebuild-required chapters with fresh requests—not `blocked` and not a new workflow status. Also cover removed Digest cleanup, no Book identity retirement, and no unrelated Collection output changes.

- [ ] **Step 3: Add contract-drift behavior**

Changing planner/Digest contract marks all affected chapter Digests stale inside the existing `awaiting_curation` flow. Explicitly document that P1-B does not add the future `recuration-required` CLI state; P1-C will replace this temporary rebuild-mediated trigger.

- [ ] **Step 4: Add crash matrix**

Inject failure while creating private requests, after completions, after Digest finalization, during candidate scan, before final seal, during target promotion and after commit. Previous authority remains byte-identical until commit; resume commits at most once.

- [ ] **Step 5: Run targeted E2E tests**

Run:

```fish
npx vitest run \
  packages/compiler/src/workflow/chapter-coverage.e2e.test.ts \
  packages/compiler/src/workflow/build-coordinator.test.ts \
  packages/compiler/src/workflow/update-coordinator.test.ts \
  packages/compiler/src/workflow/finalize-run.test.ts \
  packages/compiler/src/workflow/publication-receipt.test.ts \
  packages/compiler/src/publication/build-candidate.test.ts \
  packages/compiler/src/publication/transaction.test.ts
```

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

Document update/resume, completion validation, candidate finalization, published preview and source resolution, but do not copy Task 13's prefilled `provider="openai"/remoteContentConsent=true` decision into reusable instructions.

Provide two explicit decision branches:

- **Local:** call `verify-confirmation`, then `show-confirmation --execution-mode local` with any allowlisted config overrides. Display the effective config and require the exact `LOCAL` input named by `requiredConfirmation` before calling `write-local-decision --shown <FILE>`. The fixed decision contains `executionMode="local"`, `provider=null`, `remoteContentConsent=null`, `chapterTransferEstimate=null`; the completion receipt names the actual local model. Provider/model/token-estimate arguments are rejected.
- **Remote with chapter analysis:** call `verify-confirmation`, which must fail before any prompt on a substituted request, bad self hash, bad `workflowRun.generationRequestHash` or escaped path. Prompt for the actual provider/model and provider/model-specific input/output estimates/method. `show-confirmation --execution-mode remote` re-verifies the run and prints the effective config and host values together with chapter scope, chunks, paragraphs, source-text bytes, exact serialized transfer bytes, deterministic input/output estimates, output ceiling, methods, request limits and `requestHash`. Print the bounded-content statement and require the user to type `SEND`; only then call `write-remote-decision --shown <FILE>`.
- **No chapter analysis:** only the local branch is valid. `show-confirmation --execution-mode remote` must fail before displaying a consent object because `chapterTransferManifest:null` proves neither the scope nor size of any other remote curation payload. Do not describe this as zero transfer. Supporting generic non-chapter remote work requires a future separately versioned all-content transfer manifest and is outside P1-B.

All legal branches derive `bookKeys`, `skillName` and `requestHash` from the verified structured request, display the normalized effective Skill path and persist only that normalized value. They may override only Collection name, purpose, depth and a path authorized by `assertConfirmedSkillDestinationAuthorized()` under the persisted monotonic Skill choice. An unauthorized path change tells the operator to cancel and start a fresh run; documentation must not imply an `awaiting_confirmation` run can go backward or replace its choice. Both writers derive the fixed run-local decision path, reject symlinks, and are idempotent only for identical bytes. In a temporary workspace, run local-with-analysis, local-without-analysis and remote-with-analysis, plus cancellation, rejected remote-without-analysis, each authorized Skill conflict choice, authorized Rename root change, rejected Overwrite/Fold-in target change, config override and existing-different decision cases before committing the documentation. The Gate 6 acceptance record—not `running-the-app.md`—records that the one formal run used remote OpenAI, the bounded scope shown to the user, explicit confirmation, and the actual model receipt.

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
3. Every usable chapter in both formal books has exactly one valid Digest; authored semantic keys/ref arrays and pre-parse Digest/lock bytes obey the exact bounded contracts.
4. Parser/Book Package v3 deterministically segments normal long blocks at `unicode-scalar-v1` boundaries before anchor assignment; Python and TypeScript pass the same scalar/UTF-8 golden vectors, every emitted chapter remains in the release denominator, every paragraph belongs to exactly one bounded chunk, and no private request enters portable output.
5. Every Digest semantic statement resolves to confirmed sources in the same chapter.
6. Every promotion resolves to an existing Book Map node and shares evidence; zero-promotion chapters state why.
7. Book Map stays curated; chapters, Digests, chunks and themes are not KnowledgeEdge endpoints.
8. Web lazily loads chapter knowledge and preserves the separate local full-chapter route.
9. Collection Skill and Web use the same compiled Digest model; the tracked formal Skill is byte-for-byte identical to the published Skill mirror.
10. Coverage reports contain no raw chapter text, prompts, local paths or unbudgeted quotes; every normal, workflow and fixture publication entry point scans Digest YAML and locks.
11. Formal release requires and achieves `minChapterDigestCoverageRatio=1`.
12. Source isolation removes an unsupported Digest atomically and release policy handles the resulting ratio.
13. Unchanged chapters reuse Digest and lock bytes; changed chapters produce an exact dependency closure. Unique chapter-key renames rebuild under the new key, while ambiguous identities deterministically become sorted remove+add work with no guessed pairing or new workflow status.
14. Graph/view changes regenerate affected P1-A guides without introducing another guide truth source.
15. Crash/resume tests prove no partial authority and at-most-once publication.
16. Acceptance language says “每章都经过结构化处理”, not “穷尽全书所有知识点”.
17. Remote consent verifies the run-bound request before prompting, then displays and binds the actual provider/model, chapter scope, chunk/paragraph counts, source bytes, serialized transfer bytes, deterministic input/output estimates and ceiling, and host-specific input/output estimates/method before any private request exists.
18. Local and remote consent use the exact strict `GenerationConfirmationShown` branches, a hash over every displayed machine field, a bounded contained non-symlink shown file, and exact `LOCAL`/`SEND` confirmation before either decision writer runs.
19. Collection authority, request defaults and final decisions share the same bounded purpose/depth schemas; build/update requests, consent display and decisions all hash and persist the normalized authorized `skillOutputPath`.
20. A defense-in-depth oversize candidate reaches idempotent terminal `blocked` with no request directory or model invocation.
21. Documentation explicitly identifies P1-C as the phase that turns this proven process into a generic Agent Skill for arbitrary folders.

## Expected user-visible outcome

After Gate 6, the user can browse every usable chapter of both formal books as structured knowledge: chapter summary, concepts, methods, mechanisms, conditions and limitations, with stable evidence links and an optional path into selected graph nodes. This is the first phase where both books' **complete chapter-level knowledge coverage** is visible. It still does not claim sentence-level exhaustive extraction. Feeding an arbitrary folder and having an Agent complete the same workflow automatically remains P1-C.
