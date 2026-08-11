# P1-C2A Collection Skill Information Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在假设 P1-C1 已完成的基础上，把 1–N 本书的 Collection Skill 重构为固定体积入口、稳定分片目录和按需加载资源，使全部逐章语义知识都可发现，同时不把完整知识重复塞进 `SKILL.md` 或单个巨型文件。

**Architecture:** ChapterDigest、Book Map、Collection connections 与 authored views 继续是唯一知识真源；Skill 只是确定性投影。`SKILL.md` 只保留路由协议，`catalog/index.json` 与逐章 catalog leaf 提供机器可读定位，`books/`、`glossary/`、`playbooks/`、`modules/` 提供人类可读入口；旧的 `knowledge-map.md`、`cheatsheet.md`、`patterns.md` 和 `references/README.md` 被无重复的新结构替代。单书与多书共用同一 Schema，只有 capabilities 不同。

**Tech Stack:** TypeScript 5、Zod、canonical JSON、Markdown、Vitest、React 19 Skill Browser、P0-F publication transaction、P1-B ChapterDigest、P1-C1 theme summaries。

---

## Status and dependencies

- 本计划从 P1-C1 的目标状态开始：`themes[].summary` required、`BOOK_RUNTIME_SCHEMA_VERSION=3`、`COLLECTION_OVERVIEW_SCHEMA_VERSION=2`、`COMPILER_PUBLICATION_VERSION=1.6.0`、`SKILL_TEMPLATE_VERSION=skill-template-4`。
- 执行前必须先确认 P1-C1 工作区 clean 且正式两条 route 已使用 template 4 发布；本计划不能与仍在修改 `build-skill.ts`、Book Map summary 或正式 Skill 的 P1-C1 分支并行实施。
- 本计划不实现自然语言回答协议、不新增 LLM 调用、不实现完整原文 resolver；这些属于 P1-C2B。
- 本计划不声称“任意问题都可回答”。它只保证全部 durable ChapterDigest 语义单元可定位、可按需读取。

Baseline commands:

```fish
cd /Users/yijing/projects/books-to-knowledge-graph
git status --short
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c2a-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: clean worktree and every command PASS.

## Fixed output contract

### Stable file tree

Every generated Collection Skill has this shape. Empty optional sections retain their index file with an explicit empty state; paths never depend on current entry count.

```text
SKILL.md
catalog.md
catalog/
  index.json
  core/<bookKey>.json
  books/<bookKey>/<chapterKey>.json
books/
  index.md
  <bookKey>.md
  <bookKey>/core.md
  <bookKey>/chapters/<chapterKey>.md
glossary/
  index.md
  <bookKey>.md
playbooks/
  index.md
  <bookKey>.md
modules/
  index.md
  <viewKey>.md
references/
  index.json
  books/<sourceKey>.md
```

The following template-4 files are removed after the version cutover:

```text
knowledge-map.md
cheatsheet.md
glossary.md
patterns.md
references/README.md
```

No compatibility aliases are emitted. Template-4 Skills are regenerated atomically as template 5.

### Progressive-loading rules

- `SKILL.md` contains only: capabilities, question/file routing table, source safety rules and direct links to `catalog.md`, `books/index.md`, `modules/index.md`, `glossary/index.md`, `playbooks/index.md` and `references/index.json`.
- `SKILL.md` never enumerates every book, module, term, method, chapter or source. It may show all book titles only when `bookCount <= 8`; otherwise it shows the count and links to `books/index.md`.
- `catalog.md` is a bounded orientation page: collection description, single/multi-book mode, per-kind counts, per-book counts and the five human-readable indexes. It does not reproduce definitions or method prose.
- `books/<bookKey>.md` contains focus summary, P1-C1 theme summaries, chapter index, coverage and links to that book's core/glossary/playbook entries. It no longer renders every unconnected Book Map node inline.
- `books/<bookKey>/core.md` lists every Book Map KnowledgeNode with title, summary, provenance, source keys and links to related chapter entries. This preserves discoverability for core nodes such as ICAP that do not share a ChapterDigest title.
- `glossary/<bookKey>.md` lists every ChapterDigest concept as `term — short definition — chapter link`; author-term/core status is a badge derived from promotions, never a separate synonym claim.
- `playbooks/<bookKey>.md` lists every ChapterDigest method as `title — whenToUse — chapter link`; full how/why/limitations remain only in the chapter file.
- `modules/index.md` is the only module inventory. Each authored module remains a complete evidence-backed reasoning resource.
- Full portable quotes remain only in `references/books/`; fixed reference policy moves into `SKILL.md`.

### Machine-readable catalog

Create `packages/schema/src/collection-skill-catalog.ts` with these exact public shapes:

```ts
type SkillCollectionMode = "single_book" | "multi_book";

type SkillCapabilities = {
  fullChapterKnowledge: boolean;
  authoredReasoningModules: boolean;
  portableSourceQuotes: boolean;
  localSourceResolution: boolean;
  groundedQuestionAnswering: boolean;
  evidenceInsufficiency: boolean;
  crossBookRelations: boolean;
  crossBookComparison: boolean;
};

type SkillCatalogChapterRef = {
  bookKey: string;
  chapterKey: string;
  chapterTitle: string;
  order: number;
  digestState: "ready" | "unavailable";
  catalogPath: string | null;
  documentPath: string | null;
  counts: {
    concepts: number;
    methods: number;
    mechanisms: number;
    conditions: number;
    limitations: number;
  };
};

type CollectionSkillCatalogIndex = {
  schemaVersion: 1;
  collectionId: string;
  routeKey: string;
  mode: SkillCollectionMode;
  capabilities: SkillCapabilities;
  books: Array<{
    bookKey: string;
    title: string;
    overviewPath: string;
    coreCatalogPath: string;
    coreDocumentPath: string;
    glossaryPath: string;
    playbookPath: string;
    chapters: SkillCatalogChapterRef[];
  }>;
};

type SkillCoreNodeEntry = {
  nodeId: string;
  title: string;
  summary: string;
  provenance: "author_explicit" | "author_implied" | "ai_synthesis";
  titleSource: "author_term" | "curated_label";
  sourceKeys: string[];
  relatedChapterEntryKeys: string[];
  documentPath: string;
  fragment: string;
};

type CollectionSkillCoreCatalog = {
  schemaVersion: 1;
  collectionId: string;
  bookKey: string;
  nodes: SkillCoreNodeEntry[];
};

type SkillCatalogEntry = {
  entryKey: string;
  kind: "chapter_summary" | "concept" | "method" | "method_limitation" | "mechanism" | "condition" | "limitation";
  semanticKey: string;
  title: string;
  locatorText: string;
  promotedNodeIds: string[];
  sourceKeys: string[];
  documentPath: string;
  fragment: string;
};

type CollectionSkillChapterCatalog = {
  schemaVersion: 1;
  collectionId: string;
  bookKey: string;
  chapterKey: string;
  chapterTitle: string;
  order: number;
  entries: SkillCatalogEntry[];
};
```

Canonical rules:

- `entryKey = <bookKey>/<chapterKey>/<kind>/<semanticKey>`; the summary uses semantic key `summary`; nested method limitations retain their own Digest key and kind `method_limitation`.
- `entries` sort by `(kind, semanticKey)` using repository code-point ordering and contain no duplicate `entryKey`.
- `title` is the Digest term/title; conditions and limitations use their stable semantic key as title. `locatorText` is the existing definition, `whenToUse`, explanation or statement text, copied unchanged and never re-summarized.
- `documentPath` is exactly `books/<bookKey>/chapters/<chapterKey>.md`; `fragment` is generated by `createMarkdownHeadingIdFactory()` from `packages/schema/src/markdown-heading.ts`. Its base algorithm is fixed to the current Web behavior: trim, Unicode lowercase, remove characters other than Unicode letters/numbers/whitespace/hyphen, then replace each whitespace run with one hyphen. The Compiler walks every heading in document order with that factory, and Web imports the same factory for `h1`–`h6`; duplicate headings therefore receive the same `-1`, `-2`, ... suffix in both projections.
- `promotedNodeIds.length > 0` is the only core/promotion signal. Do not generate a second `core` truth field.
- Every ready ChapterDigest summary and semantic unit appears exactly once across its chapter leaf. Every unavailable chapter has `catalogPath=null` and no leaf file.
- Every Book Map node appears exactly once in `catalog/core/<bookKey>.json` and `books/<bookKey>/core.md`. `relatedChapterEntryKeys` is the reverse index of chapter entries whose `promotedNodeIds` contain the node; it may be empty for a legacy core node, but every listed key must resolve back to that same node.
- Core-node files and chapter catalog files are complementary projections, not duplicate knowledge truth: core nodes preserve curated graph summaries, while chapter leaves preserve complete ChapterDigest units.
- `mode=single_book` iff `books.length===1`; cross-book capabilities are false in that mode. Multi-book mode may still have zero reliable cross-book relations, so `crossBookRelations` derives from emitted cross-book edges rather than book count.
- P1-C2A emits `portableSourceQuotes=true`, `localSourceResolution=false`, `groundedQuestionAnswering=false` and `evidenceInsufficiency=false`. P1-C2B turns the latter three behavior capabilities on only after their contracts exist; catalog and manifest carry the same exact capability object.

### Manifest version 2

`CollectionSkillManifest` becomes:

```ts
{
  schemaVersion: 2;
  key: string;
  name: string;
  collectionId: string;
  sourceBookKeys: string[];
  skillBrowsePath: string;
  entryFile: "SKILL.md";
  files: SkillBrowseFile[];
  moduleKeys: string[];
  mode: "single_book" | "multi_book";
  capabilities: SkillCapabilities;
  catalogPath: "catalog/index.json";
  moduleIndexPath: "modules/index.md";
  bookIndexPath: "books/index.md";
  glossaryIndexPath: "glossary/index.md";
  playbookIndexPath: "playbooks/index.md";
  sourceIndexPath: "references/index.json";
}
```

The manifest Schema itself verifies only invariants available in the manifest: every declared path exists in `files`, mode agrees with `sourceBookKeys.length`, and `moduleKeys` exactly matches `modules/*.md` excluding `modules/index.md`. The Compiler's cross-file `validate-skill-structure.ts` additionally loads `catalog/index.json` and requires its ordered book keys to equal `sourceBookKeys`.

### Size budgets

Create a deterministic UTF-8 byte budget; token counts are observations only and never a release predicate:

| File class | Max UTF-8 bytes |
|---|---:|
| `SKILL.md` | 24,576 |
| `catalog.md` and any `*/index.md` | 32,768 |
| `books/<bookKey>.md` | 65,536 |
| `books/<bookKey>/core.md` or `catalog/core/<bookKey>.json` | 131,072 |
| `glossary/<bookKey>.md` | 131,072 |
| `playbooks/<bookKey>.md` | 131,072 |
| chapter Markdown or chapter catalog JSON | 65,536 |
| authored module | 65,536 |
| `catalog/index.json` | 262,144 |

Reference quote files retain the existing excerpt budget instead of these prose budgets. An over-budget generated file blocks publication with path, actual bytes and limit; it is never silently truncated.

## File map

Create:

- `packages/schema/src/collection-skill-catalog.ts`
- `packages/schema/src/collection-skill-catalog.test.ts`
- `packages/schema/src/collection-skill-budget.ts`
- `packages/schema/src/collection-skill-budget.test.ts`
- `packages/schema/src/markdown-heading.ts`
- `packages/schema/src/markdown-heading.test.ts`
- `packages/compiler/src/skill/render-entry.ts`
- `packages/compiler/src/skill/render-catalog.ts`
- `packages/compiler/src/skill/render-books.ts`
- `packages/compiler/src/skill/render-indexes.ts`
- `packages/compiler/src/skill/validate-skill-structure.ts`
- `packages/compiler/src/skill/validate-skill-structure.test.ts`
- `packages/compiler/src/p1c2a-product-contract.test.ts`
- `packages/web/e2e/collection-skill-architecture-published.spec.ts`
- `docs/acceptance/2026-08-12-gate-8a-skill-architecture.md`

Modify:

- `docs/product/product-spec.md`
- `packages/schema/src/index.ts`
- `packages/schema/src/collection-skill-manifest.ts`
- `packages/schema/src/collection-skill-manifest.test.ts`
- `packages/schema/src/publication.ts`
- `packages/schema/src/publication.test.ts`
- `packages/compiler/src/skill/build-skill.ts`
- `packages/compiler/src/skill/build-skill.test.ts`
- `packages/compiler/src/validate-outputs.ts`
- `packages/compiler/src/validate-outputs.test.ts`
- `packages/compiler/src/publication/portable-budget.ts`
- `packages/compiler/src/publication/portable-budget.test.ts`
- `packages/compiler/src/publication/build-report.test.ts`
- `packages/compiler/src/publication/build-candidate.test.ts`
- `packages/compiler/src/cli.test.ts`
- `packages/web/src/skill/SkillDocument.test.tsx`
- `packages/web/src/skill/SkillDocument.tsx`
- `packages/web/src/pages/SkillBrowserPage.test.tsx`
- `packages/web/src/build/published-e2e-contract.test.ts`
- `packages/web/playwright.published.config.ts`
- all direct `CollectionSkillManifest` literals found by `rg -l 'moduleKeys:' packages fixtures`
- `.agents/skills/negotiation-strategy/**`
- `.agents/skills/regenerative-growing/**`

## Task 1: Lock the product and phase contract

**Files:**

- Modify: `docs/product/product-spec.md`
- Create: `packages/compiler/src/p1c2a-product-contract.test.ts`

- [ ] **Step 1: Write the failing contract test**

```ts
expect(spec).toContain("P1-C2A");
expect(spec).toContain("catalog/index.json");
expect(spec).toContain("single_book");
expect(spec).toContain("Skill 只是确定性投影");
expect(spec).toContain("SKILL.md 不随书籍数量线性增长");
```

- [ ] **Step 2: Verify the test fails**

```fish
npx vitest run packages/compiler/src/p1c2a-product-contract.test.ts
```

Expected: FAIL because P1-C2A is not specified.

- [ ] **Step 3: Update the product spec**

Document the exact tree, single/multi behavior, catalog schemas, removed legacy files, size budgets, progressive-loading rules and the C2B/C2C exclusions.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/compiler/src/p1c2a-product-contract.test.ts
git add docs/product/product-spec.md packages/compiler/src/p1c2a-product-contract.test.ts
git commit -m "docs: define collection skill information architecture"
```

Expected: PASS and commit succeeds.

## Task 2: Add catalog, budget and shared heading contracts

**Files:**

- Create: `packages/schema/src/collection-skill-catalog.ts`
- Create: `packages/schema/src/collection-skill-catalog.test.ts`
- Create: `packages/schema/src/collection-skill-budget.ts`
- Create: `packages/schema/src/collection-skill-budget.test.ts`
- Create: `packages/schema/src/markdown-heading.ts`
- Create: `packages/schema/src/markdown-heading.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: Write failing schema tests**

Cover valid single-book/multi-book indexes, false cross-book capabilities for single-book, duplicate entry keys, wrong leaf paths, unsorted entries, unavailable chapter leaves, exact byte maxima and max+1 rejection. Lock exact heading IDs for ASCII, Chinese, punctuation, whitespace and duplicate headings; the duplicate sequence must be `heading`, `heading-1`, `heading-2`.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/schema/src/collection-skill-catalog.test.ts packages/schema/src/collection-skill-budget.test.ts packages/schema/src/markdown-heading.test.ts
```

Expected: FAIL because the schemas do not exist.

- [ ] **Step 3: Implement and export strict schemas**

Use `.strict()`, repository semantic/route/chapter/source key schemas, code-point sorting and `Buffer.byteLength(contents, "utf8")`. Do not use approximate tokens or JavaScript string length. Export pure `slugifyMarkdownHeading(text)` and stateful `createMarkdownHeadingIdFactory()`; neither Compiler nor Web may keep a private copy of the algorithm.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/schema/src/collection-skill-catalog.test.ts packages/schema/src/collection-skill-budget.test.ts packages/schema/src/markdown-heading.test.ts
npm run typecheck
git add packages/schema/src/collection-skill-catalog.ts packages/schema/src/collection-skill-catalog.test.ts packages/schema/src/collection-skill-budget.ts packages/schema/src/collection-skill-budget.test.ts packages/schema/src/markdown-heading.ts packages/schema/src/markdown-heading.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): define collection skill catalogs and budgets"
```

Expected: PASS.

## Task 3: Version the Skill manifest and publication fingerprint

**Files:**

- Modify: `packages/schema/src/collection-skill-manifest.ts`
- Modify: `packages/schema/src/collection-skill-manifest.test.ts`
- Modify: `packages/schema/src/publication.ts`
- Modify: `packages/schema/src/publication.test.ts`
- Modify: `packages/compiler/src/publication/build-report.test.ts`
- Modify: all direct manifest literals reported by `rg -l 'moduleKeys:' packages fixtures`

- [ ] **Step 1: Write failing manifest-v2 tests**

Assert every index path exists in `files`, mode agrees with `sourceBookKeys.length`, `modules/index.md` is excluded from `moduleKeys`, the remaining module files exactly match `moduleKeys`, and v1 manifests are rejected. Do not attempt to read or validate catalog contents in this Schema-only task.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/publication/build-report.test.ts
```

Expected: FAIL on missing v2 fields/template version.

- [ ] **Step 3: Upgrade the contract**

Set `SKILL_TEMPLATE_VERSION = "skill-template-5"`; keep `COMPILER_PUBLICATION_VERSION=1.6.0` because output incompatibility is already fingerprinted by the Skill template version. Add a golden test proving template 4 and 5 produce different publication fingerprints.

- [ ] **Step 4: Migrate every literal and verify**

```fish
rg -l 'moduleKeys:' packages fixtures
npx vitest run packages/schema/src/collection-skill-manifest.test.ts packages/schema/src/publication.test.ts packages/compiler/src/publication/build-report.test.ts
npm run typecheck
git add packages/schema packages/compiler/src/publication/build-report.test.ts packages fixtures
git commit -m "feat(schema): version collection skill manifests"
```

Expected: no v1 literal remains and all tests PASS.

## Task 4: Generate the complete ChapterDigest catalog

**Files:**

- Create: `packages/compiler/src/skill/render-catalog.ts`
- Create: `packages/compiler/src/skill/validate-skill-structure.ts`
- Create: `packages/compiler/src/skill/validate-skill-structure.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`

- [ ] **Step 1: Write failing catalog projection tests**

For the views fixture and a single-book derived input, assert exact ready/unavailable chapter inventory, exact semantic-unit count including method limitations and summary, every Book Map node in the core catalog, stable keys/paths/fragments, reverse promotion refs and source refs. Require ordered `catalog/index.json` book keys to equal manifest `sourceBookKeys`. Include duplicate rendered headings and prove catalog fragments equal the IDs returned by the shared heading factory. Include a core node whose title is absent from ChapterDigest terms to prove it remains discoverable. Mutate one leaf/core catalog to omit, duplicate or redirect an entry and require structural validation to fail.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/skill/validate-skill-structure.test.ts packages/compiler/src/skill/build-skill.test.ts
```

Expected: FAIL because no catalog files exist.

- [ ] **Step 3: Implement the catalog renderer and cross-validator**

Use only `BookRuntime.outline`, resolved ChapterDigest runtime and collection runtime data. Walk the complete Markdown heading stream through `createMarkdownHeadingIdFactory()` before assigning catalog fragments; do not slug each entry independently. The renderer must not invent aliases, synonyms, summaries or promotion judgments.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/compiler/src/skill/validate-skill-structure.test.ts packages/compiler/src/skill/build-skill.test.ts
git add packages/compiler/src/skill/render-catalog.ts packages/compiler/src/skill/validate-skill-structure.ts packages/compiler/src/skill/validate-skill-structure.test.ts packages/compiler/src/skill/build-skill.test.ts
git commit -m "feat(compiler): project chapter knowledge into skill catalogs"
```

Expected: PASS.

## Task 5: Replace the legacy Markdown topology

**Files:**

- Create: `packages/compiler/src/skill/render-entry.ts`
- Create: `packages/compiler/src/skill/render-books.ts`
- Create: `packages/compiler/src/skill/render-indexes.ts`
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`

- [ ] **Step 1: Change the exact-file golden so it fails**

Require the fixed tree above and explicitly assert all five template-4 paths are absent. Add golden content tests for bounded `SKILL.md`, single-book wording, multi-book wording, book theme summaries, glossary core markers, playbook chapter links and empty module indexes.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/skill/build-skill.test.ts
```

Expected: FAIL with legacy paths still present.

- [ ] **Step 3: Split the renderer by responsibility**

Keep shared escaping and source-reference functions in `build-skill.ts` or one focused helper; do not copy fixed policy text across files. Remove legacy renderers after the new topology passes.

- [ ] **Step 4: Verify, check size and commit**

```fish
npx vitest run packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/validate-skill-structure.test.ts
npm run typecheck
git add packages/compiler/src/skill
git commit -m "refactor(compiler): split collection skills into progressive indexes"
```

Expected: PASS and no generated file exceeds its byte budget.

## Task 6: Enforce output, safety and manifest closure

**Files:**

- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/compiler/src/publication/portable-budget.ts`
- Modify: `packages/compiler/src/publication/portable-budget.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/cli.test.ts`

- [ ] **Step 1: Write failing release tests**

Reject missing catalog leaves, extra unmanifested files, legacy paths, broken internal links, non-reference verbatim quotes, over-budget files and a mismatch between Agent Skill and `dist/skills`.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/validate-outputs.test.ts packages/compiler/src/publication/portable-budget.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/cli.test.ts
```

Expected: at least the catalog and budget cases FAIL.

- [ ] **Step 3: Integrate structural validation into every build path**

Call one shared validator from fixture compile, normal publication and workflow publication. Preserve quoted-block treatment only for `references/books/*.md`; catalog, glossary and playbook prose remain normal portable authority.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/compiler/src/validate-outputs.test.ts packages/compiler/src/publication/portable-budget.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/cli.test.ts
git add packages/compiler/src/validate-outputs.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/publication/portable-budget.ts packages/compiler/src/publication/portable-budget.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/cli.test.ts
git commit -m "feat(compiler): enforce collection skill structure at publication"
```

Expected: PASS.

## Task 7: Keep the Web Skill browser compatible with the new tree

**Files:**

- Modify: `packages/web/src/skill/SkillDocument.test.tsx`
- Modify: `packages/web/src/skill/SkillDocument.tsx`
- Modify: `packages/web/src/pages/SkillBrowserPage.test.tsx`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`
- Create: `packages/web/e2e/collection-skill-architecture-published.spec.ts`
- Modify: `packages/web/playwright.published.config.ts`

- [ ] **Step 1: Write failing browser tests**

Assert nested catalog JSON is formatted, links from `catalog.md` and all index pages resolve through the manifest, removed legacy paths are absent, and single-book capabilities do not show cross-book claims. Delete the private Web slugger, import `createMarkdownHeadingIdFactory()` from `@bkg/schema/src/markdown-heading.js` (matching existing Web-to-Schema imports), and prove a catalog fragment for duplicate Chinese headings scrolls to the same heading ID rendered by Web.

- [ ] **Step 2: Add the new published spec to `testMatch` before running it**

```ts
testMatch: [
  "published-shell.spec.ts",
  "gate-5-published-reasoning.spec.ts",
  "chapter-digests-published.spec.ts",
  "gate-7-generic-curation.spec.ts",
  "theme-summaries-published.spec.ts",
  "collection-skill-architecture-published.spec.ts",
]
```

This is the complete post-C2A list, not a replacement that drops prior journeys. `published-e2e-contract.test.ts` must assert every pre-C2A entry remains present and the new spec is appended.

- [ ] **Step 3: Verify failure, then make only necessary Web adjustments**

```fish
npx vitest run packages/schema/src/markdown-heading.test.ts packages/web/src/skill/SkillDocument.test.tsx packages/web/src/pages/SkillBrowserPage.test.tsx packages/web/src/build/published-e2e-contract.test.ts
```

Expected before fixture migration: FAIL on manifest/tree expectations; after migration: PASS without adding a second file-discovery path.

- [ ] **Step 4: Commit**

```fish
git add packages/web/src/skill/SkillDocument.tsx packages/web/src/skill/SkillDocument.test.tsx packages/web/src/pages/SkillBrowserPage.test.tsx packages/web/src/build/published-e2e-contract.test.ts packages/web/e2e/collection-skill-architecture-published.spec.ts packages/web/playwright.published.config.ts
git commit -m "test(web): cover progressive collection skill browsing"
```

## Task 8: Republish both formal Collections and close Gate 8a

**Files:**

- Modify: `.agents/skills/negotiation-strategy/**`
- Modify: `.agents/skills/regenerative-growing/**`
- Create: `docs/acceptance/2026-08-12-gate-8a-skill-architecture.md`

- [ ] **Step 1: Build and publish all formal routes**

```fish
npm run build
npm run compile -- publish --route negotiation-strategy--a13f2c --route regenerative-growing--477e79
```

Expected: publication succeeds and both Agent Skills use template 5.

- [ ] **Step 2: Verify mirror parity and topology**

```fish
diff -ru .agents/skills/negotiation-strategy dist/skills/negotiation-strategy--a13f2c
diff -ru .agents/skills/regenerative-growing dist/skills/regenerative-growing--477e79
test -f .agents/skills/negotiation-strategy/catalog/index.json
test -f .agents/skills/regenerative-growing/catalog/index.json
test ! -e .agents/skills/negotiation-strategy/patterns.md
test ! -e .agents/skills/regenerative-growing/patterns.md
```

Expected: both diffs are empty and all assertions succeed.

- [ ] **Step 3: Run published E2E**

```fish
npm run test:e2e:published --workspace @bkg/web
```

Expected: the new published journey opens catalog, book, glossary, playbook, module and reference files without mocks.

- [ ] **Step 4: Record acceptance and commit generated Skills**

Record exact file counts, maximum bytes per class, single/multi capability observations and mirror hashes.

```fish
git add .agents/skills/negotiation-strategy .agents/skills/regenerative-growing docs/acceptance/2026-08-12-gate-8a-skill-architecture.md
git commit -m "feat(skill): publish progressive collection skill catalogs"
```

## Task 9: Run final regression and whole-branch review

- [ ] **Step 1: Run the complete regression**

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c2a-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
git diff --check
git status --short
```

Expected: all commands PASS and only intended tracked changes remain.

- [ ] **Step 2: Review the complete branch**

Review catalog completeness, single-book behavior, removed-file migration, byte budgets, quote boundaries, publication fingerprint and Agent/dist mirror parity. Fix findings in the owning story commit rather than adding generic `fix` commits.

- [ ] **Step 3: Commit any final test-only hardening**

```fish
git add packages docs .agents/skills
git commit -m "test(skill): harden collection skill architecture contracts"
```

Expected: skip this commit if no files changed.

## Definition of done

- Template 5 is the only accepted Collection Skill output.
- Every ready ChapterDigest semantic unit is represented exactly once in a chapter catalog leaf, and every Book Map node appears exactly once in its core catalog.
- Single-book and multi-book Skills share the same topology and differ only by derived capabilities.
- `SKILL.md` is bounded and does not linearly enumerate large collections.
- Legacy giant files are absent; detailed content remains discoverable through stable index paths.
- No full source text or local absolute path enters Skill outputs.
- Agent Skill and `dist/skills` are byte-identical for both formal Collections.
- Gate 8a published E2E and the full repository regression pass.
