# P1-C1 Curated Theme Summaries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为每个正式 Book Map 主题增加来源可追溯、可复用的必填 `summary`，让用户在 Collection 概览和单书地图中不仅看到主题名称与知识点数量，还能理解该主题实际统摄的内容；同时让通用策展 Agent、Compiler runtime、Collection Skill、版本指纹和正式发布使用同一策展真源。

**Architecture:** `curation/books/<bookKey>/book-map.yaml` 的 `themes[].summary` 是唯一语义真源，`themes[].sourceRefs` 继续作为主题级证据闭包。迁移分两步完成：先让 Schema 接受并验证摘要、升级通用 Agent 合同并通过 P1-C `semantic_recuration` 为全部正式主题补齐内容，再把字段切为 required 并迁移所有 synthetic fixtures。Compiler 将摘要原样投影到 `BookRuntime`、Collection `overview.json` 与 Collection Skill；Web 只渲染，不拼接、不概括。Knowledge Canvas 仍只显示主题名和节点，避免缩放画布被段落文本淹没。

**Tech Stack:** TypeScript 5、Zod、YAML、P1-C generic Agent curation workflow、Vitest、React 19、React Router、i18next、Playwright、publication fingerprint/runtime versioning。

---

## Status and phase boundary

**Status: COMPLETE — implemented inline and verified through the full published regression.**

Execution note: all implementation steps below were completed in the current branch. The formal
authority routes were republished through the existing workflow, and the final verification passed
the full TypeScript/Vitest suite, parser suite, static checks, production build, and 13 published
Playwright tests.

- 本阶段命名为 `P1-C1`：它是 P1-C 通用策展合同的向后不兼容小升级，不占用 product spec 已保留给多格式、搜索和大图的 `P1-D`。
- P1-A 的 view guide、P1-B 的 ChapterDigest、P1-C 的 promotion assessment、跨书连接和视图结构均保持不变。
- `summary` 描述的是一个 **Book Map 主题为何把这些已精选节点组织在一起**，不是章节摘要、Collection 描述、节点摘要或 AI 综合节点。
- 本阶段不生成新的 KnowledgeNode/KnowledgeEdge，不重新定义主题边界，也不把主题变成图关系端点。
- 本阶段不在 Knowledge Canvas 主题容器内显示摘要。画布继续显示主题标题、节点与关系；完整摘要出现在 Collection 概览、单书地图和 Collection Skill。
- 正式 authority 不允许直接手改后绕过工作流。四本正式书的摘要通过 P1-C `update --recurate` candidate、quality review、P0-F transaction 与 publication receipt 进入 authority。

Baseline:

```fish
cd /Users/yijing/projects/books-to-knowledge-graph
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c1-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: all commands PASS before P1-C1 changes. Record actual counts in the execution log; do not pin volatile counts in product contracts.

## Fixed product contract

### Authoring shape

Final `BookMapTheme` shape:

```ts
type BookMapTheme = {
  key: SemanticKey;
  title: string;
  summary: string;
  sourceRefs: SemanticKey[];
  itemRefs: SemanticKey[];
};
```

The summary contract is fixed:

- required after the migration cutover;
- two or three complete sentences;
- `40..320` graphemes using the repository's `countGraphemes()`/sentence contract, never UTF-16 `z.min()`/`z.max()`;
- sentence 1 explains the scope or shared question; sentence 2 explains the unifying logic, mechanism or practical value; sentence 3 is optional and records an important condition, boundary or misuse warning;
- does not merely repeat the title, list node titles, claim exhaustive book coverage, introduce another book's conclusion, or contain source quotations;
- portable paraphrase only; it is scanned by the existing portable-authority/artifact safety boundary;
- every `sourceRefs` entry must belong to the union of `sourceRefs` from the theme's `itemRefs`. The list may intentionally select representative member evidence, but it cannot cite an unrelated source;
- deterministic validation proves shape and evidence closure; the Agent quality review attests semantic faithfulness through a new `theme-summary-grounding` check.

`summary` is not derived from `title`, `focus_summary`, node summaries or ChapterDigests at compile/render time. Missing summary after cutover is a hard authoring error.

Every affected theme also has one private, run-bound semantic attestation written by the Agent during the `book-maps` stage:

```ts
type ThemeSummaryAssessmentEntry = {
  bookKey: string;
  themeKey: SemanticKey;
  summaryHash: Sha256;
  sourceRefs: SemanticKey[];
  scopeExplained: boolean;
  unifyingLogicExplained: boolean;
  boundaryReviewed: boolean;
  grounded: boolean;
  notes: string; // 40..500 graphemes
};

type ThemeSummaryAssessmentFile = {
  schemaVersion: 1;
  runId: RunId;
  requestHash: Sha256;
  entries: ThemeSummaryAssessmentEntry[];
};
```

- path is exactly `.work/collections/<runId>/agent-curation/candidates/theme-summary-assessments.json`;
- entries are sorted uniquely by `(bookKey, themeKey)` and must cover every theme in every affected Book Map exactly once;
- `summaryHash = hashCanonical(theme.summary)` and `sourceRefs` must exactly equal the authored theme source list;
- all four booleans must be `true`; `boundaryReviewed=true` means the Agent explicitly decided whether a third boundary sentence was necessary, not that every summary must contain three sentences;
- notes explain the book-specific grounding and cannot repeat the full summary or contain quotations;
- the file is a declared `book-maps` output and a `quality-review` input, remains private under `.work`, and is bound by the stage request/completion hashes;
- Compiler validates coverage, hashes, refs and booleans. The Agent owns the semantic judgment in `grounded/notes`;
- the aggregate `theme-summary-grounding` quality row is accepted only when `actualCount` equals the validated assessment entry count and every entry passed. The 500-character aggregate `details` field is not used as a substitute for per-theme evidence.

### Runtime shape and versions

```ts
type RuntimeTheme = {
  key: SemanticKey;
  title: string;
  summary: string;
  nodeIds: string[];
};

type ThemeCoverageEntry = {
  bookKey: string;
  key: SemanticKey;
  title: string;
  summary: string;
  nodeCount: number;
  nodeIds: string[];
};
```

- `BOOK_RUNTIME_SCHEMA_VERSION`: `2 -> 3`.
- Introduce `COLLECTION_OVERVIEW_SCHEMA_VERSION = 2`; `collectionOverviewSchema.schemaVersion` becomes `z.literal(2)` instead of an unconstrained positive number.
- `COMPILER_PUBLICATION_VERSION`: `1.5.0 -> 1.6.0` in the same commit that changes emitted runtime JSON.
- `SKILL_TEMPLATE_VERSION`: `skill-template-3 -> skill-template-4` because `books/<bookKey>.md` gains theme summaries.
- The existing publication fingerprint already includes Compiler and Skill template versions; tests must prove both changes alter it.
- The existing curation fingerprint hashes the complete Book Map; add a regression proving a theme-summary-only edit changes it.
- Runtime v2/overview v1 payloads are rejected, not silently migrated by Web.

### Collection overview UX

The section retains the heading `主题覆盖`, followed by fixed small helper copy:

```text
主题是策展者根据书中反复出现的问题、方法或机制，对核心知识点形成的分组。
```

Rules:

- preserve exact-title grouping used today;
- every book-owned theme entry retains its own summary; never choose the first summary as the group's shared summary;
- under each `bookN · N 个知识点` line, render the summary's first sentence as the always-visible orientation lead and provide an inline `查看完整主题说明` disclosure containing the complete unchanged 2–3 sentence summary;
- this makes the two `核心实践` themes in the regenerative-growing Collection remain visibly different;
- show at most six theme groups as an orientation preview;
- select preview groups deterministically and fairly: iterate Collection books in `bookKeys` order, take the next not-yet-selected exact-title group contributed by each book, repeat rounds until six groups or exhaustion; a same-title group is selected once and displays every contributing book entry;
- show `在知识全景中查看全部 {{count}} 个主题` below the preview, where `count = overview.themeCoverage.length` (book-owned theme count, not merged row count), linking to `/collections/<routeKey>/explore/knowledge-canvas?preset=full-graph`;
- do not describe the first six as “核心” or “推荐”; they are only a preview;
- the lead is selected deterministically with the same sentence-boundary contract used by `countSentences()`; it is not an Agent/LLM summary and is never stored as a second authoring field;
- the disclosure is keyboard accessible, keeps the full text in normal DOM when expanded, and is omitted only when lead and full summary are byte-identical (which cannot occur under the 2-sentence minimum but remains a defensive rule);
- no progress bar, percentage, generated summary, hover-only content or horizontal overflow.

### Single-book map and Skill UX

- `ThemeNodeGrid` has an explicit reading/canvas variant: the Book Map reading variant renders the exact theme summary between the theme heading and node cards, while the Canvas variant has no summary field or rendering path.
- The summary remains visible in both whole-book and chapter-filtered card modes when that theme has visible nodes.
- Collection Skill `books/<bookKey>.md` renders each framework as `- **<title>** — <summary>` in Book Map order.
- Web and Skill must be byte-for-byte sourced from the same runtime summary string after Markdown escaping; neither has a fallback generator.

### Canvas boundary

- `BookRuntime.themes[].summary` is available to future consumers, but P1-C1 does not add it to `CanvasGroupData`, group labels, edge labels, tooltips or overlays.
- `buildBookStructureGroups()` continues to construct canvas groups from `key/title/itemRefs`; the graph does not become a second theme-reading page.
- “查看全部主题” means the full graph exposes every theme container and its nodes; users read full theme explanations on overview/single-book pages.

## Formal summary golden

The P1-C recuration must preserve every existing field except `themes[].summary`, descriptor/curation commitments required by the contract bump, and generated publication/Skill artifacts. The exact formal summaries are:

### `advantage`

| key | exact summary |
|---|---|
| `negotiation-foundations` | 本主题把目标设定、底线、信息需求与替代方案组织成谈判前的准备框架。它帮助谈判者先明确要争取什么、能让到哪里以及还需验证什么，再据此选择策略，避免只靠临场反应。 |
| `opening-and-bargaining` | 本主题覆盖高开局、首次报价反应、议价措辞和让步交换等开局动作。核心逻辑是主动设计报价与让步节奏，同时让每次退让都换回对等价值，避免过早暴露底线或形成单向让步。 |
| `impasse-and-concessions` | 本主题区分僵局、困境与死胡同等不同停滞状态，并汇集搁置议题、重建动力、条件交换和第三方介入等处理方法。使用时应先判断停滞类型，再选择恢复推进的手段，而不是把所有卡住都当成同一种问题。 |
| `tactical-maneuvers` | 本主题汇集诱饵、红鲱鱼、蚕食等常见进攻战术，以及主笔权、书面确认和全文复核等合同防护方法。它强调既要识别对方如何转移注意或追加条件，也要把口头共识准确固定为可执行协议。 |
| `conflict-resolution` | 本主题说明谈判无法自行解决时，如何在调解、仲裁和更正式的冲突处理程序之间选择。关键不是尽快引入第三方，而是根据冲突性质、决定权归属和中立要求选择程序，并降低关系与局势继续升级的风险。 |
| `pressure-and-information` | 本主题把期限、退出能力、情报搜集、措辞变化和非语言信号视为判断谈判态势的输入。它帮助谈判者区分真实约束与人为压力，在证据不足时继续验证，而不是被时间或表面信号迫使仓促让步。 |
| `culture-and-communication` | 本主题讨论不同文化中的关系取向、沟通习惯、措辞和非语言变化如何影响谈判理解。文化倾向只能作为待验证的假设，必须结合当事人的实际行为核对，避免把群体概括变成对个人的刻板判断。 |
| `negotiator-mindset` | 本主题把性格特质、自我信念、不确定性耐受和压力管理放在同一谈判者能力框架中。它关注这些内在因素如何影响判断、坚持与影响力，并提醒谈判者先管理自己的反应，再试图改变对方。 |
| `sources-of-power` | 本主题梳理信息、合法性、情境、标准、奖惩、退出能力等多种谈判力量来源。力量不是固定地属于某一方，而要根据当前局势识别、组合和补偿；依赖单一筹码会使策略在条件变化时迅速失效。 |
| `win-win-outcomes` | 本主题把双赢理解为扩大可交换价值、保护双方可接受性并形成可持续协议，而不是简单平均让步。它要求在结束时同时检查结果、关系与执行条件，并通过复盘确认哪些做法真正创造了增量价值。 |

### `harvard`

| key | exact summary |
|---|---|
| `negotiation-diagnosis` | 本主题用架构、流程与同理心三种力量诊断谈判为何受阻。先确认障碍来自选择如何被定义、互动如何运行，还是各方未能理解彼此，再选择干预，可以避免在错误层面反复争论方案。 |
| `framing-power` | 本主题关注议题定义、选择集合、共同身份、幕后听众和参与规则如何塑造各方眼中的可接受结果。改变架构不是美化措辞，而是重新组织决策环境，使原本不可谈的选择获得新的比较与说明方式。 |
| `process-power` | 本主题说明在实质条件之外，谁参与、先谈什么、如何交换信息以及怎样确认下一步，同样决定谈判能否推进。先修复失效的互动流程再进入实质讨论，可以降低重复对抗，但流程设计不能替代对核心利益的处理。 |
| `empathy-power` | 本主题把同理心理解为准确认识对方为何如此行动，而不是同情、认同或放弃自身立场。通过验证认知差异、分开人与问题并修复关系，各方才能设计更可接受的方案；未经核对的心理猜测不能冒充理解。 |
| `future-practice` | 本主题把架构、流程和同理心整合为一个持续诊断与行动循环。实践中先提出对障碍的假设，再用互动结果和反馈检验并调整下一步，而不是把三种力量当成一次性使用的固定技巧。 |

### Generic Gate 7 books

| bookKey / theme key | exact summary |
|---|---|
| `soil-ecosystems/core-practices` | 本主题把土壤孔隙、水气状态、有机质分解、根系活动与微生物协作视为相互影响的生态过程。实践重点是先观察这些反馈，再以低扰动方式调整水分与养分管理，使资源循环和土壤恢复能力逐步改善。 |
| `urban-balcony-gardening/core-practices` | 本主题把光照、根域、容器重量、排水、轮作混植与收获记录组织成阳台种植的反馈循环。种植者根据实际生长和资源压力持续调整位置、浇水与组合，而不是把一次性的品种或操作建议当成固定答案。 |

---

## Task 1: Update the product contract before implementation

**Files:**

- Modify: `docs/product/product-spec.md`
- Modify: `docs/agent/curation-workflow.md`
- Create: `packages/compiler/src/p1c1-product-contract.test.ts`
- Test: `packages/compiler/src/p1c1-product-contract.test.ts`

- [x] **Step 1: Write the failing documentation contract test**

Lock these tokens and rules:

```ts
expect(productSpec).toContain("themes[].summary");
expect(productSpec).toContain("2–3 句话");
expect(productSpec).toContain("40–320 grapheme");
expect(productSpec).toContain("theme-summary-grounding");
expect(productSpec).toContain("在知识全景中查看全部");
expect(productSpec).toContain("查看完整主题说明");
expect(workflow).toContain("主题摘要");
expect(workflow).toContain("不得由标题或节点摘要自动拼接");
```

- [x] **Step 2: Run the test and verify it fails**

```fish
npx vitest run packages/compiler/src/p1c1-product-contract.test.ts
```

Expected: FAIL because the current product/Agent docs do not define theme summaries.

- [x] **Step 3: Update the specification**

Update §6.2, §6.3, §8.3, P1-C and the decisions appendix. Replace the old `主题概要或知识项数量` ambiguity with the required summary contract. Add `summary` to the YAML example and explain source closure, the private per-theme semantic assessment, overview preview selection, first-sentence lead plus `查看完整主题说明` disclosure, runtime versions, Skill rendering and Canvas non-goal.

Update the Agent workflow Book Map self-check with the semantic rules in this plan. Remove the old “3–5 themes” wording where it conflicts with the current P1-C profile/semantic-coverage contract; do not introduce a theme count quota.

- [x] **Step 4: Run the documentation test**

```fish
npx vitest run packages/compiler/src/p1c1-product-contract.test.ts
git diff --check
```

Expected: PASS.

- [x] **Step 5: Commit**

```fish
git add docs/product/product-spec.md docs/agent/curation-workflow.md packages/compiler/src/p1c1-product-contract.test.ts
git commit -m "docs(product): define evidence-backed theme summaries"
```

## Task 2: Add the migration-safe Book Map schema

**Files:**

- Modify: `packages/schema/src/book-map.ts`
- Modify: `packages/schema/src/book-map.test.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`

This task deliberately makes `summary` optional for one migration window. The final optional-to-required cutover is Task 5; no release may stop between Tasks 2 and 5.

- [x] **Step 1: Write failing summary-shape and evidence-closure tests**

Add tests for:

- two-sentence and three-sentence summaries accepted;
- summaries containing exactly 40 and exactly 320 graphemes accepted, using constructed two-sentence boundary fixtures measured by `countGraphemes()` inside the test;
- empty, 39-grapheme, 321-grapheme, one-sentence and four-sentence summaries rejected;
- unknown extra fields still rejected;
- a theme source absent from its member-item source union rejected;
- a representative subset of member-item sources accepted;
- duplicate refs retain the existing rejection behavior;
- a summary-only edit changes `curationFingerprint`.

Use explicit two-sentence success fixtures at both closed boundaries rather than relying on prose whose length may drift:

```ts
const summaryAtBoundary = (graphemeCount: 40 | 320) =>
  `甲。${"乙".repeat(graphemeCount - 3)}。`;

expect(countGraphemes(summaryAtBoundary(40))).toBe(40);
expect(countGraphemes(summaryAtBoundary(320))).toBe(320);
expect(themeSummarySchema.safeParse(summaryAtBoundary(40)).success).toBe(true);
expect(themeSummarySchema.safeParse(summaryAtBoundary(320)).success).toBe(true);
```

- [x] **Step 2: Run tests and verify failure**

```fish
npx vitest run packages/schema/src/book-map.test.ts packages/compiler/src/curation/fingerprint.test.ts
```

Expected: FAIL because `bookMapThemeSchema` rejects `summary` and has no exact source-closure rule.

- [x] **Step 3: Add the bounded schema**

Implement a named exported schema so Agent and runtime tests do not copy limits:

```ts
export const THEME_SUMMARY_MIN_GRAPHEMES = 40;
export const THEME_SUMMARY_MAX_GRAPHEMES = 320;

export const themeSummarySchema = z
  .string()
  .min(1)
  .refine((value) => countGraphemes(value) >= THEME_SUMMARY_MIN_GRAPHEMES, {
    message: `theme summary 不少于 ${THEME_SUMMARY_MIN_GRAPHEMES} 个 grapheme`,
  })
  .refine((value) => countGraphemes(value) <= THEME_SUMMARY_MAX_GRAPHEMES, {
    message: `theme summary 不超过 ${THEME_SUMMARY_MAX_GRAPHEMES} 个 grapheme`,
  })
  .refine((value) => {
    const count = countSentences(value);
    return count >= 2 && count <= 3;
  }, { message: "theme summary 必须是 2-3 句话" });
```

Use `summary: themeSummarySchema.optional()` only for this migration task. In `superRefine`, resolve every theme item, compute the set union of item `sourceRefs`, and require every theme source to occur in that union. Report unrelated refs on the theme path.

- [x] **Step 4: Run focused and full schema tests**

```fish
npx vitest run packages/schema/src/book-map.test.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/curation/load-curation.test.ts
npm run typecheck
npm run lint
git diff --check
```

Expected: PASS; existing maps without summaries remain temporarily loadable.

- [x] **Step 5: Commit**

```fish
git add packages/schema/src/book-map.ts packages/schema/src/book-map.test.ts packages/compiler/src/curation/fingerprint.test.ts
git commit -m "feat(schema): stage evidence-backed theme summaries"
```

## Task 3: Upgrade the generic Agent curation contract

**Files:**

- Modify: `.agents/skills/curate-book-collection/references/contract.json`
- Modify: `.agents/skills/curate-book-collection/references/stages.md`
- Modify: `.agents/skills/curate-book-collection/references/quality-rubric.md`
- Create: `packages/schema/src/theme-summary-assessment.ts`
- Create: `packages/schema/src/theme-summary-assessment.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/compiler/src/agent-curation/descriptor.ts`
- Modify: `packages/compiler/src/agent-curation/descriptor.test.ts`
- Modify: `packages/compiler/src/agent-curation/skill-content-contract.test.ts`
- Modify: `packages/compiler/src/agent-curation/actions.ts`
- Modify: `packages/compiler/src/agent-curation/actions.test.ts`
- Modify: `packages/compiler/src/agent-curation/stage-request.ts`
- Modify: `packages/compiler/src/agent-curation/stage-request.test.ts`
- Create: `packages/compiler/src/agent-curation/validate-theme-summaries.ts`
- Create: `packages/compiler/src/agent-curation/validate-theme-summaries.test.ts`
- Modify: `packages/compiler/src/agent-curation/validate-quality.ts`
- Modify: `packages/compiler/src/agent-curation/validate-quality.test.ts`
- Modify: `packages/schema/src/curation-quality-review.ts`
- Modify: `packages/schema/src/curation-quality-review.test.ts`

- [x] **Step 1: Write failing descriptor and quality-registry tests**

Assert:

```ts
expect(loadSkillContract(skillRoot).skillVersion).toBe("1.2.0");
expect(loadSkillContract(skillRoot).promptVersions.bookMap).toBe("1.2.0");
expect(loadSkillContract(skillRoot).promptVersions.qualityReview).toBe("1.1.0");
expect(buildCurationDescriptor(...).contracts.bookMap).toBe("1.2.0");
expect(buildCurationDescriptor(...).contracts.qualityReview).toBe("1.1.0");
expect(FRESH_CHECKS).toContain("theme-summary-grounding");
```

Also assert `GUIDE_CHECKS` does not include this Book Map-only check, and a fresh/semantic-recuration review missing it fails.

- [x] **Step 2: Run tests and verify failure**

```fish
npx vitest run packages/schema/src/theme-summary-assessment.test.ts packages/schema/src/curation-quality-review.test.ts packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/agent-curation/skill-content-contract.test.ts packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/agent-curation/stage-request.test.ts packages/compiler/src/agent-curation/validate-theme-summaries.test.ts packages/compiler/src/agent-curation/validate-quality.test.ts
```

Expected: FAIL on missing assessment schema/wiring, old contract versions and missing check id.

- [x] **Step 3: Upgrade the contract and rubric**

Set:

```json
{
  "skillVersion": "1.2.0",
  "promptVersions": {
    "bookMap": "1.2.0",
    "qualityReview": "1.1.0"
  }
}
```

Set `contracts.bookMap = "1.2.0"` and `contracts.qualityReview = "1.1.0"` in the descriptor. Document the required field, 40–320-grapheme budget, two-to-three-sentence structure, member-evidence closure, non-quotation boundary and semantic quality questions. Add `theme-summary-grounding` to `qualityCheckIdSchema` and `FRESH_CHECKS`, not `GUIDE_CHECKS`.

The Book Map prompt change and the Quality Review prompt change remain separate fingerprint inputs for auditability, but either drift starts the existing complete non-Digest semantic-recuration closure: `book-maps, connections, presentations, guides, quality-review`. Do not introduce a `quality-review`-only workflow in P1-C1. The private `theme-summary-assessments.json` is run-bound and must be regenerated by `book-maps` in the same run that consumes it during Quality Review.

- [x] **Step 4: Add the strict private per-theme assessment**

Implement `themeSummaryAssessmentFileSchema` from the fixed contract. Bound all strings with the existing grapheme helpers; require canonical sorted unique entries and exact affected-theme coverage. Add the fixed path to `book-maps.outputs` and `quality-review.inputs`, so stage requests/completions hash the file rather than trusting an aggregate comment.

`validateThemeSummaryAssessments()` receives the request-bound affected Book Maps plus the assessment file and enforces:

```text
entry set == affected (bookKey, themeKey) set
summaryHash == hashCanonical(theme.summary)
sourceRefs == theme.sourceRefs, including order
scopeExplained && unifyingLogicExplained && boundaryReviewed && grounded
notes are book-specific, bounded and contain no copied summary/quotation
```

The Compiler verifies the mechanical facts. The Agent must answer in each entry what unifies the nodes, why this book's evidence supports that statement, and whether a third boundary sentence is needed. The artifact remains under `.work` and is never copied into curation, runtime, Skill or publication output.

- [x] **Step 5: Bind aggregate quality to the validated artifact**

Add `theme-summary-grounding` to the quality registry. A fresh or semantic-recuration review missing it fails. The aggregate row passes only when its `actualCount` equals the validated entry count and every assessment passes. `details` remains a bounded human summary and is never interpreted as the per-theme audit.

- [x] **Step 6: Update all valid quality fixtures in the same change**

Add a passing `theme-summary-grounding` row wherever `requiredQualityChecks` comes from `FRESH_CHECKS`. Keep negative fixtures valid up to their intended failure.

- [x] **Step 7: Verify descriptor invalidation and all Agent tests**

```fish
npx vitest run packages/schema/src/theme-summary-assessment.test.ts packages/schema/src/curation-quality-review.test.ts packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/agent-curation/skill-content-contract.test.ts packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/agent-curation/stage-request.test.ts packages/compiler/src/agent-curation/validate-theme-summaries.test.ts packages/compiler/src/agent-curation/validate-quality.test.ts packages/compiler/src/agent-curation/generic-flow.e2e.test.ts
npm run typecheck
npm run lint
git diff --check
```

Expected: PASS. Add tests proving that either a `1.1.0 -> 1.2.0` Book Map contract change or a `qualityReview 1.0.0 -> 1.1.0` change yields `recuration-required` with the exact dependency closure `book-maps, connections, presentations, guides, quality-review`, while ChapterDigest remains reusable. The Quality Review drift test must also prove that the new run executes `book-maps` first and binds its newly generated `theme-summary-assessments.json`; it must not read or discover a prior run's private assessment.

- [x] **Step 8: Commit**

```fish
git add .agents/skills/curate-book-collection packages/schema/src/theme-summary-assessment.ts packages/schema/src/theme-summary-assessment.test.ts packages/schema/src/index.ts packages/schema/src/curation-quality-review.ts packages/schema/src/curation-quality-review.test.ts packages/compiler/src/agent-curation
git add (rg -l 'theme-summary-grounding' packages fixtures --glob '*.ts' --glob '*.json')
git commit -m "feat(agent-curation): require grounded theme summaries"
```

## Task 4: Recurate the four formal books through P1-C

**Files:**

- Modify through workflow candidate transaction: `curation/books/advantage/book-map.yaml`
- Modify through workflow candidate transaction: `curation/books/harvard/book-map.yaml`
- Modify through workflow candidate transaction: `curation/books/soil-ecosystems/book-map.yaml`
- Modify through workflow candidate transaction: `curation/books/urban-balcony-gardening/book-map.yaml`
- Modify through workflow transaction: the two Collections' `curation.lock.json`, publication receipts and generated Skill artifacts selected by the current P1-C dependency closure
- Create: `packages/compiler/src/p1c1-formal-theme-summaries.test.ts`

- [x] **Step 1: Add the dual-mode formal golden test**

The test reads exactly `P1C1_CURATION_ROOT/books/.../book-map.yaml` when the environment variable is set; otherwise it reads tracked `curation/books/...`. It must never scan `.work`.

Pin the pre-recuration canonical hashes after removing only `themes[].summary`:

```ts
const FORMAL_BOOK_MAP_BASELINE_HASHES = {
  advantage: "sha256:2afa08ee48828fd9520bf5b63b904c7bb6ba52d5135b23054e7db9af717ae677",
  harvard: "sha256:da5953487ca5a3233db5c11c3fc7fd2b61cfea8ede68a51fdfe29203f392c28a",
  "soil-ecosystems": "sha256:56c626ba87850ef7b9e11beab927f9ce6a0685e8202819204c28b6955e22674a",
  "urban-balcony-gardening": "sha256:8a3e7cb01b0222cf33752a03d2fcdf4956226b67b9a965d10aa73869ff01c01b",
} as const;
```

Assert the exact 17 `(bookKey, key, summary)` entries from the matrix above, exact theme counts `10/5/1/1`, summary schema validity, member-evidence subset closure and no other Book Map semantic field drift against a pre-run canonical snapshot with all `themes[].summary` removed.

- [x] **Step 2: Start two explicit semantic-recuration runs**

Use the `curate-book-collection` Skill and the exact natural-language instruction:

```text
分别对 negotiation-strategy--a13f2c 和 regenerative-growing--477e79 执行 semantic recuration；只给现有 Book Map themes 补充 P1-C1 计划固定的 summary，保持主题、节点、关系、来源、跨书连接、views 和 guides 的语义内容不变。完成 quality review 后发布，但不要打开页面。
```

The Skill must start each run with the existing high-level command:

```fish
set bkg_workspace (pwd)
set p1c1_response_file (mktemp -t p1c1-response)
env UV_CACHE_DIR=/private/tmp/bkg-p1c1-uv-cache uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c --workspace $bkg_workspace --recurate --json > $p1c1_response_file
```

Run negotiation first, then repeat the same command with a fresh response file and route `regenerative-growing--477e79`. Thereafter the Skill branches only on structured `status/nextAction/runId/requestPath`, obtains generation confirmation, and uses `npm run compile -- agent-curation ...` for the required stages. No authority file is edited directly.

- [x] **Step 3: Validate each candidate before completion**

For each run, bind the exact candidate root from `workflow-run.json` and run:

```fish
set p1c1_run_id (node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if(typeof value.runId!=="string") throw new Error("response has no runId"); process.stdout.write(value.runId);' $p1c1_response_file)
set p1c1_run_file "$bkg_workspace/.work/collections/$p1c1_run_id/workflow-run.json"
set p1c1_curation_root (node --input-type=module -e 'import fs from "node:fs"; import path from "node:path"; const [workspace,runFile]=process.argv.slice(1); const run=JSON.parse(fs.readFileSync(runFile,"utf8")); if(run.status!=="awaiting_curation"||run.curationScope!=="semantic_recuration"||typeof run.curationRoot!=="string") throw new Error("run is not awaiting semantic recuration"); const root=path.resolve(workspace,run.curationRoot); const expected=path.resolve(workspace,".work","collections",run.runId); if(root===expected||!root.startsWith(expected+path.sep)) throw new Error("curationRoot is outside the run"); process.stdout.write(root);' $bkg_workspace $p1c1_run_file)
env P1C1_CURATION_ROOT=$p1c1_curation_root npx vitest run packages/compiler/src/p1c1-formal-theme-summaries.test.ts
npm run compile -- agent-curation validate-stage --workspace $bkg_workspace --run-id $p1c1_run_id --stage book-maps
```

Expected: PASS. The canonical snapshot comparison must fail if any pre-existing non-summary Book Map field changed.

The `book-maps` stage must also write the exact run-bound `theme-summary-assessments.json` described in Task 3. `validate-stage --stage book-maps` checks its complete `15`-entry or `2`-entry inventory, hashes and evidence refs before the workflow may enter Quality Review. The formal golden test continues to have two modes: authority mode validates durable Book Maps only; candidate mode receives the explicit candidate root and may additionally validate the private assessment path for that same run. It must never discover a run by scanning `.work`.

- [x] **Step 4: Complete quality review and publish through the existing workflow**

The `theme-summary-grounding` row must report `15` for negotiation and `2` for regenerative-growing. Complete the remaining request-bound stages with byte-identical semantic outputs, then `agent-curation complete` and resume to terminal `published`.

- [x] **Step 5: Validate tracked authority mode**

```fish
npx vitest run packages/compiler/src/p1c1-formal-theme-summaries.test.ts packages/compiler/src/agent-curation/generic-flow.e2e.test.ts
git diff --check
```

Expected: PASS; `git diff` contains the four Book Maps plus workflow-owned commitments/generated Skill changes, and no `.work`, `compiled`, `dist` or `local-sources` files are staged.

- [x] **Step 6: Commit the formal content story**

```fish
git add curation/books curation/collections .agents/skills/negotiation-strategy .agents/skills/regenerative-growing packages/compiler/src/p1c1-formal-theme-summaries.test.ts
git commit -m "feat(curation): add formal theme summaries"
```

If the current transaction updates a different tracked receipt/Skill path, add exactly the paths reported by the transaction diff; never use `git add -A`.

## Task 5: Make theme summaries required and migrate all fixtures

**Files:**

- Modify: `packages/schema/src/book-map.ts`
- Modify: `packages/schema/src/book-map.test.ts`
- Modify: all synthetic Book Map YAML and valid TypeScript literals found by:

```fish
rg -l 'themes:\s*\[|^themes:' packages fixtures curation --glob '*.ts' --glob '*.tsx' --glob '*.yaml' --glob '*.json'
```

Current synthetic-authoring inventory (formal four Book Maps were migrated in Task 4):

```text
fixtures/ui/minimal/curation/books/fixture-alpha/book-map.yaml
fixtures/ui/minimal/curation/books/fixture-beta/book-map.yaml
fixtures/ui/publication/curation/books/publication-alpha/book-map.yaml
fixtures/ui/publication/curation/books/publication-beta/book-map.yaml
fixtures/ui/views/curation/books/views-alpha/book-map.yaml
fixtures/ui/views/curation/books/views-beta/book-map.yaml
packages/compiler/src/agent-curation/finalize-promotions.test.ts
packages/compiler/src/agent-curation/generic-flow.e2e.test.ts
packages/compiler/src/curation/fingerprint.test.ts
packages/compiler/src/curation/formal-workspace.test-support.ts
packages/compiler/src/curation/gate-1-cli.test.ts
packages/compiler/src/curation/gate-1.test.ts
packages/compiler/src/curation/load-chapter-digests.test.ts
packages/compiler/src/curation/lock-book.test.ts
packages/compiler/src/curation/source-manifest.test.ts
packages/compiler/src/publication/authority-inventory.test.ts
packages/compiler/src/publication/build-candidate.test.ts
packages/compiler/src/publication/portable-authority-documents.test.ts
packages/compiler/src/publication/release-gate.test.ts
packages/compiler/src/publication/source-manifest.test.ts
packages/compiler/src/skill/build-skill.test.ts
packages/compiler/src/validate-book-package.test.ts
packages/compiler/src/workflow/build-coordinator.test.ts
packages/compiler/src/workflow/gate-4-fixtures.ts
packages/compiler/src/workflow/update-coordinator.test.ts
packages/schema/src/book-map.test.ts
```

- Test: all modified fixture-owning suites, including loader, workflow, publication, Skill, accessibility and Web runtime fixtures

- [x] **Step 1: Save and review the migration inventory**

Classify every match as `BookMap authoring`, `BookRuntime/overview runtime`, or unrelated view grouping. Only Book Map authoring gets the required authoring field in this task; runtime literals move in Task 6.

- [x] **Step 2: Write the missing-summary rejection test**

```ts
const { summary: _summary, ...legacyTheme } = validTheme;
expect(bookMapThemeSchema.safeParse(legacyTheme).success).toBe(false);
```

- [x] **Step 3: Run and verify the test currently fails**

```fish
npx vitest run packages/schema/src/book-map.test.ts
```

Expected: FAIL because Task 2 still permits legacy missing-summary themes.

- [x] **Step 4: Cut over to required and migrate fixtures atomically**

Change to `summary: themeSummarySchema`. Every valid synthetic fixture gets an explicit bounded two-sentence fixture summary such as `该主题汇集用于验证编译流程、来源闭包和运行时投影的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。`; do not derive it at runtime. This example is 58 graphemes under the repository helper, so it is valid against the 40-grapheme minimum. Negative fixtures include a valid summary unless missing summary is the intended error.

- [x] **Step 5: Run every affected suite**

```fish
npx vitest run packages/schema/src/book-map.test.ts packages/compiler/src/load-fixture.test.ts packages/compiler/src/validate-book-package.test.ts packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/curation/gate-1-cli.test.ts packages/compiler/src/curation/load-chapter-digests.test.ts packages/compiler/src/curation/lock-book.test.ts packages/compiler/src/curation/source-manifest.test.ts packages/compiler/src/publication/authority-inventory.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/portable-authority-documents.test.ts packages/compiler/src/publication/release-gate.test.ts packages/compiler/src/publication/source-manifest.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/agent-curation/finalize-promotions.test.ts packages/compiler/src/agent-curation/generic-flow.e2e.test.ts
npm run typecheck
npm run lint
git diff --check
```

Expected: PASS. Also run `npm test` before committing because a required authoring field has repository-wide reach.

- [x] **Step 6: Commit**

```fish
git add packages/schema/src/book-map.ts packages/schema/src/book-map.test.ts packages/compiler fixtures
git commit -m "feat(schema): require curated theme summaries"
```

## Task 6: Publish theme summaries in runtime JSON and Collection Skills

**Files:**

- Modify: `packages/schema/src/book-runtime.ts`
- Modify: `packages/schema/src/book-runtime.test.ts`
- Modify: `packages/schema/src/collection-overview.ts`
- Modify: `packages/schema/src/collection-overview.test.ts`
- Modify: `packages/schema/src/publication.ts`
- Modify: `packages/compiler/src/emit-book-runtime.ts`
- Modify: `packages/compiler/src/emit-book-runtime.test.ts`
- Modify: `packages/compiler/src/emit-overview.ts`
- Modify: `packages/compiler/src/emit-overview.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/compiler/src/p1a-formal-guides.test.ts`
- Modify: runtime literals in `packages/web/e2e/runtime-fixtures.ts` and `packages/web/src/**/*.test.ts(x)`
- Regenerate and commit: `.agents/skills/negotiation-strategy/**`
- Regenerate and commit: `.agents/skills/regenerative-growing/**`
- Modify through all-route publication when reported by the transaction: `curation/collections/negotiation-strategy--a13f2c/**`
- Modify through all-route publication when reported by the transaction: `curation/collections/regenerative-growing--477e79/**`

- [x] **Step 1: Write failing runtime projection and legacy rejection tests**

Assert:

- BookRuntime v3 requires `themes[].summary` and rejects v2;
- overview v2 requires `themeCoverage[].summary` and rejects v1;
- `buildBookRuntimes()` and `buildOverview()` preserve the exact authoring string;
- Compiler does not concatenate node summaries;
- Skill framework bullets contain title and summary in Book Map order;
- output validation compares the complete BookRuntime and CollectionOverview theme inventories by `(bookKey, key)`, including exact title, summary, nodeIds and nodeCount;
- the Skill golden contains every theme from every book, in stable Book Map order, rather than checking only one representative bullet;
- publication fingerprint changes for `1.5.0 -> 1.6.0` and `skill-template-3 -> skill-template-4`.

- [x] **Step 2: Run tests and verify failure**

```fish
npx vitest run packages/schema/src/book-runtime.test.ts packages/schema/src/collection-overview.test.ts packages/compiler/src/emit-book-runtime.test.ts packages/compiler/src/emit-overview.test.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/skill/build-skill.test.ts
```

Expected: FAIL on missing summary and old versions.

- [x] **Step 3: Implement the projections and version bumps**

Use direct fields only:

```ts
themes: book.bookMap.themes.map((theme) => ({
  key: theme.key,
  title: theme.title,
  summary: theme.summary,
  nodeIds: theme.itemRefs.map((itemKey) => deriveNodeId(bookKey, itemKey)),
}));
```

and:

```ts
return {
  bookKey,
  key: theme.key,
  title: theme.title,
  summary: theme.summary,
  nodeCount: nodeIds.length,
  nodeIds,
};
```

Render Skill bullets with existing Markdown escaping helpers; never interpolate unescaped authoring text.

Extend `validateOutputs()` after both schemas parse successfully. Build a map of every runtime theme keyed by `(bookKey, theme.key)` and require the overview to have the exact same key set. For every entry, compare `title`, `summary`, `nodeIds` and `nodeCount === nodeIds.length`; reject missing, extra or mismatched entries. This is full-inventory validation, not a sampled assertion.

- [x] **Step 4: Migrate all v2/v1 runtime literals in the same commit**

Use `BOOK_RUNTIME_SCHEMA_VERSION` and `COLLECTION_OVERVIEW_SCHEMA_VERSION` in production/test helpers where practical. Do not bulk-replace unrelated `schemaVersion: 1` payloads.

- [x] **Step 5: Verify runtime and output validation**

```fish
npx vitest run packages/schema/src/book-runtime.test.ts packages/schema/src/collection-overview.test.ts packages/compiler/src/emit-book-runtime.test.ts packages/compiler/src/emit-overview.test.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/p1a-formal-guides.test.ts packages/web/src/data/runtime-data.test.ts packages/web/src/data/exploration-contracts.test.ts
npm run typecheck
npm run lint
git diff --check
```

Expected: PASS.

- [x] **Step 6: Rebuild and formally republish every authority route with the new renderer**

Task 4 published the authored summaries before `COMPILER_PUBLICATION_VERSION = 1.6.0` and `SKILL_TEMPLATE_VERSION = skill-template-4` existed. Do not treat those old generated Skills as final. Run the repository's all-route orchestration now, after the renderer and both version constants have changed:

```fish
npm run prepare:e2e:published --workspace @bkg/web
diff -ru .agents/skills/negotiation-strategy dist/skills/negotiation-strategy--a13f2c
diff -ru .agents/skills/regenerative-growing dist/skills/regenerative-growing--477e79
git status --short
```

Expected: the publish succeeds; both `diff` commands produce no output; tracked changes include the two regenerated `.agents/skills` trees and only the workflow-owned Collection commitments actually updated by the transaction. The generated `books/<bookKey>.md` files contain every theme title-summary pair under Skill template 4. Ignored `dist/` output is not staged.

- [x] **Step 7: Commit the runtime contract and regenerated formal Skills together**

```fish
git add packages/schema packages/compiler/src/emit-book-runtime.ts packages/compiler/src/emit-book-runtime.test.ts packages/compiler/src/emit-overview.ts packages/compiler/src/emit-overview.test.ts packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/skill packages/compiler/src/validate-outputs.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/p1a-formal-guides.test.ts packages/web/e2e/runtime-fixtures.ts packages/web/src .agents/skills/negotiation-strategy .agents/skills/regenerative-growing curation/collections/negotiation-strategy--a13f2c curation/collections/regenerative-growing--477e79
git commit -m "feat(runtime): publish curated theme summaries"
```

## Task 7: Show summaries on the single-book map

**Files:**

- Modify: `packages/web/src/components/ThemeNodeGrid.tsx`
- Create or Modify: `packages/web/src/components/ThemeNodeGrid.test.tsx`
- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/styles.css`

- [x] **Step 1: Write failing component/page tests**

Assert each visible Book Map theme has one heading, its exact summary immediately after the heading, and its node cards after the summary. In chapter mode, themes with no visible nodes remain absent; visible themes retain the unchanged full theme summary.

Also add a `MobileKnowledgeCanvas.test.tsx` regression with a unique runtime theme summary. Assert that the summary is absent from the mobile Canvas while the theme title and node cards remain present. Type tests must require every call site to choose an explicit `variant`; there is no default that could silently turn Canvas into reading mode.

- [x] **Step 2: Run and verify failure**

```fish
npx vitest run packages/web/src/components/ThemeNodeGrid.test.tsx packages/web/src/pages/BookMapPage.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx
```

Expected: FAIL because there is no reading variant and the Book Map component renders only a heading/grid.

- [x] **Step 3: Add an explicit reading/canvas component contract**

Do not add a required summary to the shared Canvas model. Keep the base group summary-free and add a discriminated reading model:

```ts
export type ThemeGroup = {
  readonly key: string;
  readonly title: string;
  readonly nodes: readonly NodeCardModel[];
};

export type ReadingThemeGroup = ThemeGroup & {
  readonly summary: string;
};

type ThemeNodeGridProps =
  | {
      readonly variant: "canvas";
      readonly themes: readonly ThemeGroup[];
      readonly onOpenNode: (nodeId: string) => void;
    }
  | {
      readonly variant: "reading";
      readonly themes: readonly ReadingThemeGroup[];
      readonly onOpenNode: (nodeId: string) => void;
    };
```

`BookMapPage` constructs `ReadingThemeGroup[]` from `BookRuntime.themes` and calls `ThemeNodeGrid` with `variant="reading"`. `MobileKnowledgeCanvas` keeps its summary-free track model and calls the same component with `variant="canvas"`. Inside the narrowed reading branch, render:

```tsx
<h2 id={`theme-heading-${theme.key}`}>{theme.title}</h2>
{variant === "reading" ? <p className="theme-node-summary">{theme.summary}</p> : null}
```

Use readable width/line-height and muted text; do not clamp or hide the formal summary on the Book Map. The canvas variant must never render it, even though the parent page may have loaded a `BookRuntime` that contains summaries.

- [x] **Step 4: Verify accessibility and responsive behavior**

```fish
npx vitest run packages/web/src/components/ThemeNodeGrid.test.tsx packages/web/src/pages/BookMapPage.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx packages/web/src/e1-accessibility.test.tsx packages/web/src/e2-accessibility.test.tsx
npm run typecheck
npm run lint
git diff --check
```

Expected: PASS; heading order remains valid, Book Map summary text is normal DOM content, and neither desktop nor mobile Knowledge Canvas receives a summary presentation path.

- [x] **Step 5: Commit**

```fish
git add packages/web/src/components/ThemeNodeGrid.tsx packages/web/src/components/ThemeNodeGrid.test.tsx packages/web/src/pages/BookMapPage.tsx packages/web/src/pages/BookMapPage.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx packages/web/src/styles.css
git commit -m "feat(web): explain themes on book maps"
```

## Task 8: Turn theme coverage into a bounded overview preview

**Files:**

- Modify: `packages/web/src/components/ThemeCoverage.tsx`
- Create or Modify: `packages/web/src/components/ThemeCoverage.test.tsx`
- Modify: `packages/schema/src/sentences.ts`
- Modify: `packages/schema/src/sentences.test.ts`
- Modify: `packages/web/src/pages/CollectionOverviewPage.tsx`
- Modify: `packages/web/src/pages/CollectionOverviewPage.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/runtime.test.ts`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/e1-accessibility.test.tsx`
- Modify: `packages/web/src/e2-accessibility.test.tsx`

- [x] **Step 1: Write failing view-model and UI tests**

Cover:

- summary retained per book entry after exact-title grouping;
- two same-title themes with different summaries show both summaries;
- no “first summary wins” field exists at group level;
- fair round-robin preview chooses groups from later books before taking a second round from the first book;
- at most six groups;
- link count uses all book-owned themes and points to full graph;
- fixed helper copy appears once;
- the always-visible lead is the exact first sentence and the complete unchanged summary is available through an inline disclosure;
- the disclosure has a real accessible name, keyboard behavior and expanded state, with no hover-only dependency;
- no progress bar/horizontal overflow;
- Chinese and English translations resolve to real text.

- [x] **Step 2: Run and verify failure**

```fish
npx vitest run packages/web/src/components/ThemeCoverage.test.tsx packages/web/src/pages/CollectionOverviewPage.test.tsx packages/web/src/i18n/runtime.test.ts
```

Expected: FAIL because entries currently contain only count/index and every group is rendered.

- [x] **Step 3: Export one deterministic first-sentence helper**

Extend `packages/schema/src/sentences.ts` rather than creating a Web-only sentence parser. `firstSentence(value)` must use the same Chinese/ASCII boundary contract as `countSentences()`, trim outer whitespace, preserve the terminating punctuation and return the whole string when no boundary exists. Test Chinese and ASCII punctuation, repeated punctuation, surrounding whitespace and a boundary-free value. This helper derives presentation only; no second field is persisted.

- [x] **Step 4: Implement the view model**

Extend `ThemeCoverageEntry` with `summary`. Keep grouping by exact title. Export a pure `selectThemePreview(groups, bookKeys, limit = 6)` helper and test it independently; do not derive ordering from object-property enumeration or translated labels.

- [x] **Step 5: Implement the fixed explanation, disclosure and full-graph link**

Add translation keys:

```json
{
  "themeCoverageDescription": "主题是策展者根据书中反复出现的问题、方法或机制，对核心知识点形成的分组。",
  "viewAllThemes": "在知识全景中查看全部 {{count}} 个主题",
  "viewThemeSummary": "查看完整主题说明",
  "hideThemeSummary": "收起主题说明"
}
```

The English copy is: `Themes are curated groups of core knowledge built around recurring questions, methods, or mechanisms in each book.`, `View all {{count}} themes in Knowledge Overview`, `View full theme explanation` and `Hide theme explanation`.

Under each book contribution line, render `firstSentence(entry.summary)` as the compact lead. Use an inline button/disclosure with `aria-expanded` to reveal the full original `entry.summary` in normal DOM. Omit the control only if the derived lead is byte-identical to the full summary. Do not clamp the expanded text or use `title`/hover as the only access path.

- [x] **Step 6: Verify overview/accessibility suites**

```fish
npx vitest run packages/schema/src/sentences.test.ts packages/web/src/components/ThemeCoverage.test.tsx packages/web/src/pages/CollectionOverviewPage.test.tsx packages/web/src/i18n/runtime.test.ts packages/web/src/e1-accessibility.test.tsx packages/web/src/e2-accessibility.test.tsx
npm run typecheck
npm run lint
git diff --check
```

Expected: PASS in both locales and at narrow viewport fixtures.

- [x] **Step 7: Commit**

```fish
git add packages/schema/src/sentences.ts packages/schema/src/sentences.test.ts packages/web/src/components/ThemeCoverage.tsx packages/web/src/components/ThemeCoverage.test.tsx packages/web/src/pages/CollectionOverviewPage.tsx packages/web/src/pages/CollectionOverviewPage.test.tsx packages/web/src/i18n packages/web/src/styles.css packages/web/src/e1-accessibility.test.tsx packages/web/src/e2-accessibility.test.tsx
git commit -m "feat(web): preview curated theme summaries"
```

## Task 9: Add published-artifact and formal UX regression coverage

**Files:**

- Create: `packages/web/e2e/theme-summaries-published.spec.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`
- Create: `docs/acceptance/2026-08-11-p1-c1-theme-summaries.md`

- [x] **Step 1: Write the published test and config-selection test**

The published test must use no `page.route()` mocks and verify:

1. negotiation overview shows fixed explanation, six-or-fewer preview groups and first-sentence leads from both books; expanding each sampled `查看完整主题说明` control reveals the exact full formal summary;
2. the all-theme link contains count `15` and opens `full-graph`;
3. regenerative overview displays both different `核心实践` leads and reveals both different complete summaries after expansion;
4. a formal single-book route displays the exact theme summary above cards;
5. formal Skill page/file contains the same theme title-summary pair;
6. 390px viewport has no horizontal overflow and axe has no serious/critical issues.

Add `theme-summaries-published.spec.ts` to `testMatch` and lock that inclusion in the existing `packages/web/src/build/published-e2e-contract.test.ts`. That path is inside the Web Vitest include pattern; do not create a root-level `packages/web/playwright.published.config.test.ts`, which the current workspace does not collect. The same contract test must scan the new spec and reject `page.route(`, `route.fulfill(` and `runtime-fixtures`.

- [x] **Step 2: Run config/unit tests first**

```fish
npx vitest run packages/web/src/build/published-e2e-contract.test.ts packages/web/src/pages/CollectionOverviewPage.test.tsx packages/web/src/pages/BookMapPage.test.tsx
```

Expected: PASS after Task 8; config test initially fails until the new spec is selected.

- [x] **Step 3: Rebuild and publish all authority routes before Playwright**

Use the existing `prepare:e2e:published` orchestration. It must perform build -> all-route publish -> server; never test a stale root `dist/`.

```fish
npm run test:e2e:published --workspace @bkg/web -- --grep "theme summaries"
git status --short
```

Expected: PASS against real published data and generated Skills. Because Task 6 already committed the current runtime/template publication, `git status --short` must show no tracked publication or Skill modifications; otherwise return to Task 6 and amend the runtime story instead of committing generated drift as an E2E side effect.

- [x] **Step 4: Record Gate P1-C1 observations**

Document the two Collection routes, theme counts `15` and `2`, preview cap, same-title/different-summary behavior, single-book rendering, Skill parity, mobile/accessibility result and the publication fingerprint/runtime versions.

- [x] **Step 5: Commit**

```fish
git add packages/web/e2e/theme-summaries-published.spec.ts packages/web/playwright.published.config.ts packages/web/src/build/published-e2e-contract.test.ts docs/acceptance/2026-08-11-p1-c1-theme-summaries.md
git commit -m "test(web): verify published theme summaries"
```

## Task 10: Whole-branch review, documentation sync, and final regression

**Files:**

- Modify: `docs/plans/2026-08-11-p1-c1-curated-theme-summaries.md` status/checklist only

Any review correction belongs to the exact file list and commit of Tasks 1–9; amend that story rather than creating an unscoped cleanup change.

- [x] **Step 1: Review the complete diff against the fixed contract**

Check:

- exactly one authoring summary field;
- exactly one run-bound assessment per affected theme, with no private assessment in published artifacts;
- no UI-generated fallback;
- no summary copied into KnowledgeNode/edge/Canvas labels;
- formal 17-entry golden exact;
- every valid Book Map has a summary;
- source-set closure holds;
- descriptor/runtime/Skill/publication versions advanced;
- Book Map and Quality Review contract versions are separate fingerprint inputs, and drift in either one starts the complete non-Digest closure `book-maps, connections, presentations, guides, quality-review` so the same run regenerates and consumes its private assessment;
- runtime, overview and Skill carry the complete and mutually consistent theme inventory;
- same-title per-book summaries survive grouping;
- overview shows a deterministic first-sentence lead and exposes the full unchanged summary through an accessible disclosure;
- published test runs current artifacts;
- only workflow-authorized formal changes were committed.

- [x] **Step 2: Search for stale contracts and accidental fallbacks**

```fish
rg -n 'schemaVersion: 2' packages/web packages/compiler packages/schema --glob '*book*' --glob '*overview*'
rg -n 'theme\.title.*summary|summary.*theme\.title|node.*summary.*join' packages/web/src packages/compiler/src
rg -n '^themes:' curation fixtures
git status --short
git diff --check
```

Expected: runtime-v2 matches exist only in explicit rejection tests; no title/node-summary synthesis path exists; all tracked Book Maps are accounted for.

- [x] **Step 3: Run the complete regression**

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c1-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: all PASS. A one-off filesystem cleanup race must be rerun and diagnosed; do not label a repeatable failure flaky.

- [x] **Step 4: Commit any review-only corrections as the story they belong to**

Do not create `fix after review`, `misc`, `WIP` or phase-name commits. Amend/squash corrections into the relevant commits above so the final history reads:

```text
docs(product): define evidence-backed theme summaries
feat(schema): stage evidence-backed theme summaries
feat(agent-curation): require grounded theme summaries
feat(curation): add formal theme summaries
feat(schema): require curated theme summaries
feat(runtime): publish curated theme summaries
feat(web): explain themes on book maps
feat(web): preview curated theme summaries
test(web): verify published theme summaries
```

- [x] **Step 5: Mark the plan complete only after the published regression is green**

Update this plan's status to `COMPLETE`, record stable acceptance facts rather than volatile test counts, and leave the worktree clean.

---

## Definition of done

P1-C1 is complete only when:

1. every formal and fixture Book Map theme has a required, bounded summary;
2. every theme source ref belongs to its member-node evidence union;
3. every affected theme has one strict, request-bound private semantic assessment and the aggregate Quality Review count matches that validated inventory;
4. generic Agent contracts `bookMap=1.2.0` and `qualityReview=1.1.0` remain separate fingerprint inputs, while drift in either one invalidates the complete non-Digest closure and never reuses another run's private theme assessment;
5. the four formal books contain the exact 17 golden summaries through transactional recuration;
6. BookRuntime v3, overview v2, Compiler 1.6.0 and Skill template 4 reject stale output shapes;
7. output validation proves BookRuntime and overview contain identical complete theme inventories, while the Skill golden covers all themes;
8. Collection overview preserves per-book summaries, previews at most six groups, shows a first-sentence lead with an accessible full-summary disclosure, and links to all book-owned themes;
9. single-book maps and Collection Skills display the same authoring summary;
10. Knowledge Canvas remains uncluttered and does not invent a second summary surface;
11. real published negotiation and regenerative-growing journeys pass without route mocks;
12. all TypeScript/Web, Python, typecheck, lint, build, dev E2E, published E2E and diff-hygiene checks pass.
