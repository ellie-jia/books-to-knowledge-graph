# P1-C2B Grounded Collection Question Answering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 P1-C2A 可发现的全书目录上，为 1–N 本书的 Collection Skill 建立统一问题路由、完整回答、证据不足降级和原文定位协议，使 Agent 能围绕书单自由提问，并稳定地产生有来源边界的回答。

**Architecture:** 不在 Compiler 内嵌模型或建立第二套问答数据库。生成器把固定问答协议写入有界 `SKILL.md`，Agent 按 `modules → playbooks/glossary → catalog → chapter → references` 渐进读取；每个核心结论绑定已有 SourceSpan。`references/index.json` v2 同时提供 portable quote、Web 来源路径和本地 resolver 参数；本地 resolver 在 publication shared lock 下验证书籍指纹后读取 `local-sources`，不可用时返回结构化降级状态。

**Tech Stack:** TypeScript 5、Zod、canonical JSON、Node filesystem、P0-F publication shared lock、React Router source deep links、Vitest、Playwright、Collection Skill template 6。

---

## Status and dependency boundary

- 必须先完成 P1-C2A，且正式 Skills 已为 template 5、manifest v2、catalog v1。
- 本计划把“任意提问”定义为：对当前 Collection 证据可回答的问题给出 grounded answer；不可回答的问题返回明确的 `insufficient_evidence`，而不是补写常识或猜测原书。
- 本计划的 Agent 行为来自 Skill 指令，不在 CLI 中调用 OpenAI 或其他模型 SDK。
- 本计划只定义 Agent 调用 Collection Skill 时的回答协议，不新增 Web 内问答页面、会话状态或持久化问答记录；产品规格 P2 的交互式“Collection 内问答”仍不属于 P1-C2B。
- 本计划不自动评判语言质量，也不声称一次 prompt 永远正确；大规模行为评测和 fresh-context forward tests 属于 P1-C2C。
- Web 图谱继续读取 runtime JSON，而不是读取 Skill Markdown。修改 Skill 文件不会反向改写图谱。

Baseline:

```fish
cd /Users/yijing/projects/books-to-knowledge-graph
git status --short
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c2b-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: clean P1-C2A state and all commands PASS.

## Fixed product contract

### Supported question classes

The generated `SKILL.md` routes every request into one of these classes:

| Class | Primary resource | Examples |
|---|---|---|
| authored reasoning | `modules/index.md` | 已策展问题、跨书主题、MethodChain |
| definition | `glossary/index.md` then chapter | “ICAP 是什么，原书在哪里说？” |
| method/action | `playbooks/index.md` then chapter | “遇到死胡同应该怎么做？” |
| comparison | catalog leaves from every selected book | “两本书如何看谈判力量？” |
| overview/exhaustive listing | book, glossary or playbook indexes | “列出这本书的主要方法” |
| open corpus question | `catalog/index.json` and matching leaves | 未预先策展但 ChapterDigest 有证据的问题 |
| source lookup | `references/index.json` | “这条结论原文在哪里？” |
| unsupported | no adequate source closure | 当前书单无法回答的问题 |

Routing order is fixed:

```text
1. Determine selected books; default to every Collection book.
2. Check authored module titles and declared purposes.
3. For action questions, search playbooks; for definitions, search glossaries.
4. Search core-node catalogs and chapter catalog leaves across every selected book.
5. Load only matching chapter Markdown; expand until each central claim has evidence.
6. Resolve source metadata and limited quotes only after drafting the claim outline.
7. Return a grounded answer or explicit evidence insufficiency.
```

Rules:

- A user may select any non-empty subset of books. The answer names excluded books and does not use their evidence.
- For comparative questions, every selected book must either contribute at least one relevant source or be explicitly reported as having no relevant evidence.
- For “all/every/complete list” questions, the Agent reads the complete relevant book index and every linked ready chapter, rather than stopping after top matches.
- Authored modules are preferred explanations, not unchallengeable answers; their sources must still resolve.
- Core knowledge is read from `catalog/core/<bookKey>.json`; ChapterDigest entries linked through `promotedNodeIds` inherit that core connection, while unpromoted entries remain labeled chapter knowledge.
- Agent synthesis must be labeled `AI synthesis`; it may connect grounded claims but cannot introduce an unsupported factual premise.

### Answer contract

Every normal answer uses these sections when applicable:

```text
直接结论
为什么
怎么做
适用条件与限制
书籍视角（多书时）
证据与原文
证据边界
```

Each central claim has:

```ts
type GroundedClaim = {
  text: string;
  claimKind: "source_view" | "cross_source_synthesis";
  knowledgeLevel: "core" | "chapter" | "ai_synthesis";
  sourceKeys: string[];
};
```

This type is an Agent response protocol documented in the Skill, not a new published answer database. Human output may remain Markdown; C2C later uses the same shape for evaluation traces.

The unsupported response is:

```text
当前书单没有足够证据回答：<unsupported part>。
现有证据可以支持：<bounded statement>。
现有证据不能推出：<forbidden extension>。
建议补充：<needed book/topic/source>。
```

No answer may imply that a portable quote is the complete chapter. If local resolution is unavailable or mismatched, the answer says so.

### Metadata trigger contract

`SKILL.md` frontmatter remains exactly `name` and `description`. Description is deterministic and bounded to 800 graphemes:

- says this is a single-book or multi-book grounded knowledge Skill;
- names up to four books, otherwise reports the count and first three titles;
- includes stable trigger categories: answering domain questions, explaining concepts, choosing methods, comparing included books, listing chapter knowledge, and locating evidence/original passages;
- does not enumerate all modules, terms or methods;
- does not promise answers beyond the included corpus.

Template body remains below 500 lines and 24,576 UTF-8 bytes.

Template 6 also emits `agents/openai.yaml` for the Codex UI/harness:

```yaml
interface:
  display_name: "谈判策略"
  short_description: "基于两本谈判书的可追溯概念、方法、比较、证据与原文定位"
  default_prompt: "使用 $negotiation-strategy 回答一个书单相关问题，并给出证据与原文位置。"
```

The example is the exact negotiation output; other Collections substitute their real name, bounded localized description and real `$skill-name` deterministically. All string values are quoted. The generated file contains only `interface.display_name`, `interface.short_description` and `interface.default_prompt`; it does not invent icons, brand colors, MCP dependencies or invocation policy. `default_prompt` explicitly contains the real `$skill-name`. The file is included in the artifact and browse manifest as `application/yaml`; Web displays YAML as inert preformatted text, never as Markdown or executable configuration. Max size is 4,096 UTF-8 bytes.

### Source reference index v2

Upgrade every entry to:

```ts
type SkillReferenceEntryV2 = {
  sourceKey: string;
  bookKey: string;
  bookTitle: string;
  chapterKey: string;
  chapterTitle: string;
  chapterOrder: number;
  anchorIds: string[];
  quote: string;
  localSourceFingerprint: string | null;
  portableQuotePath: string;
  webPath: string;
  resolver: {
    command: "npm";
    args: string[];
  };
};
```

Exact derived values:

```text
portableQuotePath = `references/books/${sourceKey}.md`
webPath = `/collections/${routeKey}/sources?book=${encodeURIComponent(bookKey)}&chapter=${encodeURIComponent(chapterKey)}&source=${encodeURIComponent(sourceKey)}`
resolver.command = npm
resolver.args = [
  "run", "compile", "--", "resolve",
  "--collection", collectionId,
  "--source", sourceKey,
  "--context", "span",
  "--json"
]
```

The structured `args` array is path-free and is the machine truth; Markdown command text is a courtesy rendering. `npm run compile` uses the repository root resolved from the CLI module. A caller testing another workspace may pass an explicit absolute `--workspace`, but generated portable Skills never store that path.

### Local resolver contract

Command grammar:

```fish
npm run compile -- resolve --collection 019d02d4-8a10-7a68-bc37-12825b7b3caa --source advantage/stalemate-evidence --context span --json
```

`--context` is exactly `span|chapter`; an explicitly supplied `--workspace` must be absolute; `--json` is required for Agent use. The result schema is:

```ts
type SourceResolutionResult =
  | {
      schemaVersion: 1;
      status: "ready";
      collectionId: string;
      routeKey: string;
      sourceKey: string;
      bookKey: string;
      chapterKey: string;
      chapterTitle: string;
      context: "span" | "chapter";
      paragraphs: Array<{ anchorId: string; order: number; text: string; evidence: boolean }>;
    }
  | {
      schemaVersion: 1;
      status: "unavailable" | "mismatch";
      collectionId: string;
      sourceKey: string;
      reasonCode: "local_sources_missing" | "book_index_missing" | "chapter_missing" | "fingerprint_mismatch";
    };
```

Expected absence/mismatch returns valid JSON and exit code 0 so Agents branch on `status`. Invalid argv, unknown collection/source, corrupt JSON, unsafe path or hash mismatch returns exit code 1. The command:

- holds the workspace publication shared lock for the complete multi-file read;
- maps immutable collection UUID to route via `dist/data/index.json`;
- validates collection, source, book, local-source index and chapter shard with strict Schemas;
- requires runtime and local index fingerprints to match;
- verifies the chapter shard hash before returning text;
- rejects a local chapter shard larger than 16,777,216 UTF-8 bytes before JSON parse and reports corruption rather than allocating unbounded memory;
- preserves chapter paragraph order;
- for `span`, returns only evidence anchors; for `chapter`, returns the full local chapter and marks evidence anchors;
- never writes files and never copies full context into `dist/`, Skill or logs.

### Manifest and versions

- `CollectionSkillManifest.schemaVersion`: `2 -> 3`.
- Set `localSourceResolution=true`, `groundedQuestionAnswering=true` and `evidenceInsufficiency=true` in both manifest and catalog; the remaining capability fields stay unchanged.
- `skillReferenceIndex.schemaVersion`: `1 -> 2`; v1 is rejected.
- `SKILL_TEMPLATE_VERSION`: `skill-template-5 -> skill-template-6`.
- Keep catalog schema version 1 and Compiler publication version 1.6.0; template/reference versions already change the publication fingerprint.

## File map

Create:

- `packages/schema/src/source-resolution.ts`
- `packages/schema/src/source-resolution.test.ts`
- `packages/compiler/src/source-resolution/resolve-source.ts`
- `packages/compiler/src/source-resolution/resolve-source.test.ts`
- `packages/compiler/src/source-resolution/cli-contract.test.ts`
- `packages/compiler/src/skill/render-query-protocol.ts`
- `packages/compiler/src/skill/render-query-protocol.test.ts`
- `packages/compiler/src/skill/render-openai-metadata.ts`
- `packages/compiler/src/skill/render-openai-metadata.test.ts`
- `packages/compiler/src/p1c2b-product-contract.test.ts`
- `packages/web/e2e/grounded-skill-sources-published.spec.ts`
- `docs/acceptance/2026-08-13-gate-8b-grounded-question-answering.md`

Modify:

- `docs/product/product-spec.md`
- `docs/product/copyright-and-source-boundaries.md`
- `docs/running-the-app.md`
- `packages/schema/src/index.ts`
- `packages/schema/src/skill-reference.ts`
- `packages/schema/src/skill-reference.test.ts`
- `packages/schema/src/collection-skill-manifest.ts`
- `packages/schema/src/collection-skill-manifest.test.ts`
- `packages/schema/src/publication.ts`
- `packages/compiler/src/compile/cli.ts`
- `packages/compiler/src/compile/cli.test.ts`
- `packages/compiler/src/skill/build-skill.ts`
- `packages/compiler/src/skill/build-skill.test.ts`
- `packages/compiler/src/validate-outputs.ts`
- `packages/compiler/src/validate-outputs.test.ts`
- `packages/compiler/src/publication/portable-budget.ts`
- `packages/compiler/src/publication/portable-budget.test.ts`
- `packages/web/src/pages/SourceBrowserPage.test.tsx`
- `packages/web/src/skill/SkillDocument.tsx`
- `packages/web/src/skill/SkillDocument.test.tsx`
- `packages/web/src/build/published-e2e-contract.test.ts`
- `packages/web/playwright.published.config.ts`
- every direct manifest/reference literal reported by `rg -l 'skillReferenceIndex\|groundedQuestionAnswering' packages fixtures`
- `.agents/skills/negotiation-strategy/**`
- `.agents/skills/regenerative-growing/**`

## Task 1: Define grounded-answering and copyright boundaries

**Files:**

- Modify: `docs/product/product-spec.md`
- Modify: `docs/product/copyright-and-source-boundaries.md`
- Create: `packages/compiler/src/p1c2b-product-contract.test.ts`

- [ ] **Step 1: Write failing documentation tests**

```ts
expect(spec).toContain("P1-C2B");
expect(spec).toContain("insufficient_evidence");
expect(spec).toContain("modules → playbooks/glossary → catalog → chapter → references");
expect(spec).toContain("不新增 Web 内问答页面、会话状态或持久化问答记录");
expect(copyright).toContain("portable quote 不是完整章节");
expect(copyright).toContain("本地 resolver");
```

- [ ] **Step 2: Run and observe failure**

```fish
npx vitest run packages/compiler/src/p1c2b-product-contract.test.ts
```

Expected: FAIL because P1-C2B is absent.

- [ ] **Step 3: Update both contracts and commit**

Document question classes, selected-book rules, answer sections, claim/source closure, synthesis labeling, local-only full text, unavailable behavior and the explicit boundary from P2's interactive Web question-answering product.

```fish
npx vitest run packages/compiler/src/p1c2b-product-contract.test.ts
git add docs/product/product-spec.md docs/product/copyright-and-source-boundaries.md packages/compiler/src/p1c2b-product-contract.test.ts
git commit -m "docs: define grounded collection question answering"
```

Expected: PASS.

## Task 2: Version source reference and resolution schemas

**Files:**

- Create: `packages/schema/src/source-resolution.ts`
- Create: `packages/schema/src/source-resolution.test.ts`
- Modify: `packages/schema/src/skill-reference.ts`
- Modify: `packages/schema/src/skill-reference.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: Write failing strict-schema tests**

Cover v2 happy paths, route/path derivation, sorted resolver args, URI encoding, v1 rejection, source map-key mismatch, unsafe portable path, malformed Web route and every resolution status union branch.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/schema/src/skill-reference.test.ts packages/schema/src/source-resolution.test.ts
```

Expected: FAIL on missing v2 fields and new module.

- [ ] **Step 3: Implement the schemas and verify**

```fish
npx vitest run packages/schema/src/skill-reference.test.ts packages/schema/src/source-resolution.test.ts
npm run typecheck
git add packages/schema/src/skill-reference.ts packages/schema/src/skill-reference.test.ts packages/schema/src/source-resolution.ts packages/schema/src/source-resolution.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): define traceable skill source resolution"
```

Expected: PASS.

## Task 3: Implement the read-only local source resolver

**Files:**

- Create: `packages/compiler/src/source-resolution/resolve-source.ts`
- Create: `packages/compiler/src/source-resolution/resolve-source.test.ts`
- Create: `packages/compiler/src/source-resolution/cli-contract.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`

- [ ] **Step 1: Write failing resolver tests**

Use a temporary workspace with published data/local sources. Cover span, chapter, immutable UUID routing, unavailable roots, fingerprint mismatch, corrupt shard hash, a 16,777,217-byte shard rejected before parse, unknown source, traversal/symlink rejection, shared-lock consistency and no writes.

- [ ] **Step 2: Write failing strict argv tests**

Accept omitted workspace as the CLI module's repository root; reject an explicitly supplied relative workspace, missing JSON flag, duplicate flags, unknown context and unknown arguments. Assert expected unavailable status exits 0 and corruption exits 1.

- [ ] **Step 3: Verify failure**

```fish
npx vitest run packages/compiler/src/source-resolution/resolve-source.test.ts packages/compiler/src/source-resolution/cli-contract.test.ts packages/compiler/src/compile/cli.test.ts
```

Expected: FAIL because `resolve` is unknown.

- [ ] **Step 4: Implement under the publication read lock**

Reuse `distIndexSchema`, `collectionSchema`, `sourceSpanSchema`, local source Schemas and the existing containment/hash helpers. Do not parse human-readable CLI output in tests.

- [ ] **Step 5: Verify and commit**

```fish
npx vitest run packages/compiler/src/source-resolution/resolve-source.test.ts packages/compiler/src/source-resolution/cli-contract.test.ts packages/compiler/src/compile/cli.test.ts
git add packages/compiler/src/source-resolution packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts
git commit -m "feat(compiler): resolve verified local source context"
```

Expected: PASS.

## Task 4: Generate traceable reference index v2

**Files:**

- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/publication/portable-budget.ts`
- Modify: `packages/compiler/src/publication/portable-budget.test.ts`

- [ ] **Step 1: Write failing projection tests**

Assert every source has exact chapter title/order, quote path, encoded Web path and structured resolver args. Assert every referenced path/source exists and no absolute workspace path appears.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/publication/portable-budget.test.ts
```

Expected: FAIL on v1 reference shape.

- [ ] **Step 3: Implement from runtime truth and update budget parser**

Reference Markdown shows source identity, Web path, structured resolver courtesy command and the unchanged untrusted portable quote block. Keep quote parsing strict.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/publication/portable-budget.test.ts
git add packages/compiler/src/skill/build-skill.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/publication/portable-budget.ts packages/compiler/src/publication/portable-budget.test.ts
git commit -m "feat(skill): add Web and local source locators"
```

Expected: PASS.

## Task 5: Generate the bounded question-routing protocol

**Files:**

- Create: `packages/compiler/src/skill/render-query-protocol.ts`
- Create: `packages/compiler/src/skill/render-query-protocol.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`

- [ ] **Step 1: Write failing protocol tests**

Lock all question classes, routing order, selected-book rule, exhaustive-query rule, answer sections, claim/source requirements, core/chapter/AI labels and exact unsupported behavior. Test single-book copy excludes cross-book promises and multi-book copy requires per-book evidence accounting.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/skill/render-query-protocol.test.ts packages/compiler/src/skill/build-skill.test.ts
```

Expected: FAIL because template 5 has only generic navigation.

- [ ] **Step 3: Implement one shared protocol renderer**

The same fixed rules serve every Collection locale; localized copy may differ, but section semantics and links are identical. Keep the body below 500 lines and byte budget.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/compiler/src/skill/render-query-protocol.test.ts packages/compiler/src/skill/build-skill.test.ts
git add packages/compiler/src/skill/render-query-protocol.ts packages/compiler/src/skill/render-query-protocol.test.ts packages/compiler/src/skill/build-skill.ts packages/compiler/src/skill/build-skill.test.ts
git commit -m "feat(skill): route grounded collection questions"
```

Expected: PASS.

## Task 6: Improve Skill triggering and version the contract

**Files:**

- Modify: `packages/schema/src/collection-skill-manifest.ts`
- Modify: `packages/schema/src/collection-skill-manifest.test.ts`
- Modify: `packages/schema/src/publication.ts`
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: every direct manifest literal found by `rg -l 'schemaVersion: 2' packages fixtures`

- [ ] **Step 1: Write failing version/description tests**

Assert manifest v3 capabilities, template 6 fingerprint, description length, single/multi wording, bounded book names, all trigger categories, no unsupported promise, `application/yaml` media type and the required `agents/openai.yaml` path.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/skill/build-skill.test.ts packages/schema/src/publication.test.ts
```

Expected: FAIL on v2/template 5.

- [ ] **Step 3: Upgrade and migrate**

Use `countGraphemes()` for both the 800-grapheme frontmatter description limit and the inclusive 25–64-grapheme `short_description` limit. The exact negotiation example above is 27 graphemes under this function and must be locked by a golden test. Preserve frontmatter keys exactly `name, description`. Implement `render-openai-metadata.ts` with quoted YAML strings and a default prompt containing the actual `$skill-name`; add the file to the generated output and manifest.

- [ ] **Step 4: Verify and commit**

```fish
rg -l 'schemaVersion: 2' packages fixtures
npx vitest run packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/skill/build-skill.test.ts packages/schema/src/publication.test.ts
npm run typecheck
git add packages/schema packages/compiler/src/skill packages fixtures
git commit -m "feat(skill): advertise grounded question capabilities"
```

Expected: PASS and no stale v2 manifest literal remains.

## Task 7: Enforce answer-resource closure at publication

**Files:**

- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/compiler/src/publication/portable-budget.ts`
- Modify: `packages/compiler/src/publication/portable-budget.test.ts`

- [ ] **Step 1: Write failing closure tests**

Reject a catalog entry whose source is absent, a source whose chapter differs, a broken quote path/Web path/resolver binding, a Skill claiming grounded answering without catalog/reference capabilities, and source text copied outside the quote block.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/validate-outputs.test.ts packages/compiler/src/publication/portable-budget.test.ts
```

Expected: new negative cases FAIL.

- [ ] **Step 3: Add one cross-output validator and verify**

```fish
npx vitest run packages/compiler/src/validate-outputs.test.ts packages/compiler/src/publication/portable-budget.test.ts
git add packages/compiler/src/validate-outputs.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/publication/portable-budget.ts packages/compiler/src/publication/portable-budget.test.ts
git commit -m "feat(compiler): validate grounded answer resources"
```

Expected: PASS.

## Task 8: Document and test the user-visible source path

**Files:**

- Modify: `docs/running-the-app.md`
- Modify: `packages/web/src/pages/SourceBrowserPage.test.tsx`
- Modify: `packages/web/src/skill/SkillDocument.tsx`
- Modify: `packages/web/src/skill/SkillDocument.test.tsx`
- Create: `packages/web/e2e/grounded-skill-sources-published.spec.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`
- Modify: `packages/web/playwright.published.config.ts`

- [ ] **Step 1: Add the published spec to `testMatch` and lock it with the contract test**

The journey reads `references/index.json`, navigates its real `webPath`, verifies the matching book/chapter/source highlight, then runs the local resolver separately without route mocks.

- [ ] **Step 2: Document exact fish commands**

Document ready, unavailable and mismatch JSON examples. Do not document a command that parses human summary text. Add a Web test proving `agents/openai.yaml` renders as inert preformatted text and cannot execute Markdown links or HTML.

- [ ] **Step 3: Run tests and commit**

```fish
npx vitest run packages/web/src/pages/SourceBrowserPage.test.tsx packages/web/src/skill/SkillDocument.test.tsx packages/web/src/build/published-e2e-contract.test.ts
git add docs/running-the-app.md packages/web/src/pages/SourceBrowserPage.test.tsx packages/web/src/skill/SkillDocument.tsx packages/web/src/skill/SkillDocument.test.tsx packages/web/e2e/grounded-skill-sources-published.spec.ts packages/web/src/build/published-e2e-contract.test.ts packages/web/playwright.published.config.ts
git commit -m "docs: document traceable collection skill sources"
```

Expected: PASS.

## Task 9: Republish formal Skills and close Gate 8b

**Files:**

- Modify: `.agents/skills/negotiation-strategy/**`
- Modify: `.agents/skills/regenerative-growing/**`
- Create: `docs/acceptance/2026-08-13-gate-8b-grounded-question-answering.md`

- [ ] **Step 1: Rebuild and publish both routes**

```fish
npm run build
npm run compile -- publish --route negotiation-strategy--a13f2c --route regenerative-growing--477e79
```

Expected: template 6/reference v2 publication succeeds.

- [ ] **Step 2: Exercise both source outcomes**

Use one real source from each Skill index. Run `resolve --context span --json`; temporarily point `--workspace` at a copy without `local-sources` to verify structured unavailable behavior, without modifying authority.

- [ ] **Step 3: Run published E2E and mirror checks**

```fish
diff -ru .agents/skills/negotiation-strategy dist/skills/negotiation-strategy--a13f2c
diff -ru .agents/skills/regenerative-growing dist/skills/regenerative-growing--477e79
npm run test:e2e:published --workspace @bkg/web
```

Expected: empty diffs and all published journeys PASS.

- [ ] **Step 4: Record and commit acceptance**

Record one authored-module route, one open-corpus route, one ready resolver, one unavailable resolver and one unsupported evidence boundary observation.

```fish
git add .agents/skills/negotiation-strategy .agents/skills/regenerative-growing docs/acceptance/2026-08-13-gate-8b-grounded-question-answering.md
git commit -m "feat(skill): publish grounded question protocols"
```

## Task 10: Run final regression and review

- [ ] **Step 1: Run all checks**

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c2b-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
git diff --check
git status --short
```

Expected: all PASS and worktree clean after intended commits.

- [ ] **Step 2: Review the complete branch**

Review trigger accuracy, routing completeness, single-book behavior, selected-book isolation, source closure, resolver locking/fingerprint behavior, copyright boundary, manifest/reference versioning and published mirror parity. Amend the owning story commit for findings.

## Definition of done

- A fresh Agent can discover the correct resource path for authored, definition, method, comparison, exhaustive, open-corpus and source-location questions.
- Every central claim is required to cite existing source keys; AI synthesis is visibly labeled.
- Evidence insufficiency is an explicit successful outcome, not an error or hallucinated fallback.
- Single-book Skills never promise cross-book comparison; multi-book answers account for every selected book.
- Reference index v2 provides portable quote, Web path and structured local resolver parameters.
- Local resolver is read-only, lock-safe, fingerprint-bound and returns structured unavailable/mismatch states.
- No complete source text enters generated Skills or `dist/`.
- Both formal Skills are template 6 and byte-identical to their published mirrors.
- Gate 8b and full repository regression pass.
