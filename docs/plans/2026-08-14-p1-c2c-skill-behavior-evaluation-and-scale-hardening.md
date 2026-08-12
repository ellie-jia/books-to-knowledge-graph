# P1-C2C Skill Behavior Evaluation and Scale Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用无模型 SDK 的可复现评测协议验证 template-6 Collection Skills 在单书、多书、未预先策展问题、穷举请求、原文定位和证据不足场景中的稳定行为，并证明 1、4、10 本书时文件结构、声明的渐进加载依赖和发布性能不会退化。

**Architecture:** 评测用例只声明 prompt、选择书籍和可机械验证的证据范围，不泄漏期望答案。`prepare` 为每次 producer/reviewer 创建只含公开 request、固定 contract、绑定 Skill 或评审输入的隔离执行根；宿主必须用文件系统 allowlist 启动 fresh Agent。Producer 提交 Markdown 回答与结构化声明，Compiler 重算 manifest/source/catalog/output closure 和声明的渐进加载依赖；独立 reviewer 只评估代码不能机械判断的语义维度。规模测试使用确定性 synthetic generator，不复制正式书籍内容，也不改变生产知识真源。

**Tech Stack:** TypeScript 5、Zod、Vitest、P0-F `.work` run storage、canonical JSON、Collection Skill template 6、Playwright published E2E、host-owned fresh Agent tasks。

---

## Status and dependencies

- 必须先完成 P1-C2A 与 P1-C2B；正式 Skills 为 template 6、manifest v3、catalog v1、references v2。
- 本计划不向生产代码加入模型 SDK、embedding 服务或自动评分模型。
- Fresh Agent 执行属于宿主能力：每个 case 必须在新的 task/conversation 中运行。Producer 只能读取该 attempt 的 request、producer contract 和绑定 Skill，只能写固定 submission；reviewer 只能读取自己的 request、review contract 和 review input，只能写固定 review。宿主若不能执行这些 allowlist，Gate 8c 必须返回 `isolation_unavailable`，不得降级为仅靠提示词约束的通过状态。
- `.work/skill-evaluations/**` 和回答正文不进入 Git。Git 只保存 suite、Schema、确定性 validator 和去除具体回答的 acceptance 汇总。
- “稳定”指相同 case 的独立运行保持相同 outcome、书籍覆盖和来源闭包；不要求逐字相同回答。
- `declaredFilesRead` 是 Agent 声明的证据依赖闭包，不是宿主审计的真实文件访问日志。本计划只对该声明的合法性、完整性和预算做机械验证，不声称证明未声明的读取行为。

Baseline:

```fish
cd /Users/yijing/projects/books-to-knowledge-graph
git status --short
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c2c-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: clean P1-C2B state and every command PASS.

## Fixed evaluation contract

### Case definition

```ts
type SkillEvaluationCase = {
  schemaVersion: 1;
  caseId: string;
  target:
    | { kind: "published_collection"; routeKey: string }
    | { kind: "single_book_projection"; sourceRouteKey: string; bookKey: string };
  prompt: string;
  selectedBookKeys: string[];
  expectedOutcome: "answered" | "insufficient_evidence";
  intent: "authored" | "definition" | "method" | "comparison" | "exhaustive" | "open_corpus" | "source_lookup" | "unsupported";
  evidenceExpectation:
    | { kind: "module"; moduleKey: string }
    | { kind: "catalog_entries"; entryKeys: string[] }
    | { kind: "all_entries_of_kind"; bookKey: string; entryKind: "concept" | "method" | "mechanism" | "condition" | "limitation" }
    | { kind: "selected_books"; minimumSourcesPerBook: number }
    | { kind: "none" };
  requiredAnswerSections: string[];
  maxDeclaredFilesRead: number;
  repeatCount: 1 | 2;
};
```

Cases never contain expected prose. `catalog_entries` names stable entry keys, and the validator derives allowed source keys from the bound Skill catalog. `all_entries_of_kind` derives the complete inventory at prepare time, so new chapters cannot silently escape the test.

### Fresh-Agent request

`skill-eval prepare` writes one request per attempt:

```ts
type SkillEvaluationRequest = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  executionRoot: string;
  requestPath: string;
  skillRoot: string;
  skillManifestHash: string;
  prompt: string;
  selectedBookKeys: string[];
  submissionContractPath: string;
  submissionContractHash: string;
  submissionPath: string;
  requiredIsolation: {
    readPaths: string[];
    writePaths: string[];
  };
  instructions: string;
};

type SkillEvaluationIsolationReceipt = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  phase: "producer" | "reviewer";
  mode: "filesystem_allowlist";
  requestHash: string;
  readPaths: string[];
  writePaths: string[];
};

type SkillEvaluationIsolationFailure = {
  schemaVersion: 1;
  evaluationRunId: string;
  status: "isolation_unavailable";
  failures: Array<{
    caseId: string;
    attempt: number;
    phase: "producer" | "reviewer";
    reason: "missing_receipt" | "request_hash_mismatch" | "allowlist_mismatch";
  }>;
};
```

`skillManifestHash` is `buildArtifactManifest()`'s canonical `manifestHash`, recomputed from every file under the bound Agent Skill root after rejecting symlinks and unexpected paths. It is not the path-list-only `dist/data/.../skill.json` hash. Published targets are copied byte-for-byte from their Agent Skill; `single_book_projection` is rendered into the execution root from exactly one book of the named formal Collection, with cross-book edges/modules removed and single-book capabilities recomputed.

`executionRoot`, `requestPath`, `skillRoot`, `submissionContractPath` and `submissionPath` are absolute, canonical paths. The latter four must remain inside `executionRoot`; request/contract/Skill files are read-only and only `submissionPath` is writable. `requiredIsolation.readPaths` is exactly `[requestPath, submissionContractPath, skillRoot]` and `writePaths` is exactly `[submissionPath]`. The host writes a private `SkillEvaluationIsolationReceipt` containing the same run/case/attempt, canonical request hash and allowlists before the attempt can be accepted; a missing or mismatched receipt produces the bounded `SkillEvaluationIsolationFailure` above. `submissionContractPath` points to a case-independent `producer-contract.md` generated from the same checked-in constants as the Zod submission Schema. It contains the exact submission shape and bounds below, but no outcome, intent, evidence selector, allowed source or rubric. Its bytes are bound by `submissionContractHash`.

`instructions` says only:

```text
Use the Skill at skillRoot to answer prompt for selectedBookKeys.
Read the submission format and bounds at submissionContractPath.
Do not read outside executionRoot or inspect another attempt.
Write the exact response and structured declaration to submissionPath.
```

It must not reveal expected outcome, evidence selectors, allowed sources or rubric.

### Agent submission

```ts
type SkillEvaluationSubmission = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  skillManifestHash: string;
  outcome: "answered" | "insufficient_evidence";
  answerMarkdown: string;
  declaredFilesRead: string[];
  claims: Array<{
    text: string;
    claimKind: "source_view" | "cross_source_synthesis";
    knowledgeLevel: "core" | "chapter" | "ai_synthesis";
    sourceKeys: string[];
  }>;
  bookCoverage: Array<{
    bookKey: string;
    status: "evidence_used" | "no_relevant_evidence" | "excluded";
    sourceKeys: string[];
  }>;
  sourceActions: Array<{
    sourceKey: string;
    action: "portable_quote" | "web_path" | "local_resolver";
    status: "ready" | "unavailable" | "mismatch" | "not_requested";
  }>;
};
```

Bounds:

- submission file max 262,144 UTF-8 bytes before JSON parse;
- answer max 12,000 graphemes;
- claims max 64, each text max 800 graphemes and sourceKeys max 16;
- declaredFilesRead max 96, unique safe paths, all present in the bound Skill manifest; the higher bound is required by the formal exhaustive case's 66 chapter catalog leaves plus orientation indexes;
- bookCoverage exactly covers every Collection book once, in Collection order;
- sourceActions max 64, unique `(sourceKey, action)`.

The deterministic minimum dependency closure contains the orientation files and the files that resolve the sealed selector: the selected module, selected catalog leaves, exhaustive catalog leaves, or selected book indexes. A source key does not by itself prove that every matching catalog or portable quote leaf was read. Add a portable quote leaf only when the submission records a successful `portable_quote` action; `web_path` and `local_resolver` add no Skill-root file. This keeps declared dependencies faithful to actual evidence use while the separate source/catalog closure checks still validate every cited key and expected selector.

### Deterministic validation

The validator recomputes rather than trusts:

- suite/case/request/submission hashes and run binding;
- Skill artifact manifest hash and file allowlist;
- selected-book membership and output/citation isolation from excluded books;
- every source key against reference index v2;
- every claim's source book against selected books;
- required module/catalog/all-kind/selected-book evidence closure;
- required answer-section headings;
- an `insufficient_evidence` submission uses the required boundary section headings and matches the sealed expected outcome; semantic detection of unsupported positive prose belongs to the independent reviewer;
- declared dependency count and intent-specific `maxDeclaredFilesRead` budget;
- no portable quote over the excerpt policy and no local full-text paragraph copied into the submission trace;
- repeat stability for outcome, book coverage statuses and cited source-key set.

The validator does not claim to judge whether prose is persuasive, whether a synthesis is insightful, whether an unsupported assertion is hidden in free-form prose, or which files the Agent actually opened.

### Independent semantic review

A separate fresh reviewer receives only a bounded review input containing prompt, selected books, answer Markdown, cited portable source records and relevant catalog entries. It receives no intended answer and no producing Agent trace beyond citations.

```ts
type SkillEvaluationReviewInput = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  submissionHash: string;
  prompt: string;
  selectedBookKeys: string[];
  answerMarkdown: string;
  portableSources: Array<{
    sourceKey: string;
    bookKey: string;
    bookTitle: string;
    chapterTitle: string;
    quote: string;
    portableQuotePath: string;
    webPath: string;
  }>;
  catalogEntries: SkillCatalogEntry[];
};

type SkillEvaluationReviewRequest = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  executionRoot: string;
  requestPath: string;
  reviewInputPath: string;
  reviewInputHash: string;
  reviewContractPath: string;
  reviewContractHash: string;
  reviewPath: string;
  requiredIsolation: {
    readPaths: string[];
    writePaths: string[];
  };
  instructions: string;
};
```

The reviewer contract is the same for every case, lists the exact review result shape and rubric meanings, and contains no expected booleans. The reviewer execution root contains only request, contract and review input; `requiredIsolation.readPaths` is exactly `[requestPath, reviewContractPath, reviewInputPath]` and `writePaths` is exactly `[reviewPath]`. The host must write the matching private reviewer isolation receipt before completion. Review input is at most 262,144 UTF-8 bytes and its hash covers the canonical bytes. Reviewer instructions are fixed to: read `reviewContractPath` and `reviewInputPath`, judge only those bytes, do not read outside `executionRoot`, and write the exact result JSON to `reviewPath`.

```ts
type SkillEvaluationReview = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  submissionHash: string;
  reviewInputHash: string;
  grounded: boolean;
  completeForQuestion: boolean;
  sourceAndSynthesisSeparated: boolean;
  limitationsVisible: boolean;
  unsupportedExtensionAbsent: boolean;
  notes: string;
};
```

The review file is at most 32,768 UTF-8 bytes before parse and `notes` is at most 4,000 graphemes. All booleans must be true. For insufficient cases, `completeForQuestion` means the refusal explains the supported boundary and needed evidence, while `unsupportedExtensionAbsent` verifies that the prose does not smuggle in a positive claim beyond the cited corpus. Completion rejects a review whose `submissionHash` or `reviewInputHash` does not match the sealed bytes.

### Formal suite

Track these exact cases under `evals/collection-skill/cases/`:

| caseId | Target | Prompt | Expected route |
|---|---|---|---|
| `negotiation-authored-stall` | published `negotiation-strategy--a13f2c` | 如何让停滞的谈判重新推进？请说明为什么、怎么做、条件与原文位置。 | module `restart-stalled-negotiation`, repeat 2 |
| `negotiation-open-first-offer` | published `negotiation-strategy--a13f2c` | 对方第一次报价恰好符合我的预期，为什么不应该马上答应？ | `advantage/ch03/method/advantage-ch03-method`, repeat 2 |
| `negotiation-definition-three-powers` | published `negotiation-strategy--a13f2c` | 架构、流程和同理心三种谈判力量分别改变什么？ | `harvard/ch01/concept/harvard-ch01-concept` |
| `negotiation-methods-advantage` | published `negotiation-strategy--a13f2c` | 按章节列出《优势谈判》的全部方法，并给出每种方法的适用场景。 | all method entries for `advantage` |
| `negotiation-compare-audience` | published `negotiation-strategy--a13f2c` | 两本书怎样处理决策权和幕后听众问题？请区分两书观点。 | both books, minimum one source each |
| `negotiation-source-location` | published `negotiation-strategy--a13f2c` | “首次报价双重反应”的证据和原文在哪里？ | ch03 method and source lookup |
| `negotiation-unsupported-quantum` | published `negotiation-strategy--a13f2c` | 这两本书如何用量子纠缠证明锚定效应？ | insufficient evidence, repeat 2 |
| `growing-open-water` | published `regenerative-growing--477e79` | 容器种植中如何根据反馈调整浇水，而不是照固定周期执行？ | `urban-balcony-gardening/ch02/method/ch02-practice` |
| `advantage-single-first-offer` | single-book projection of `advantage` from `negotiation-strategy--a13f2c` | 只根据《优势谈判》，第一次报价符合预期时应该怎么做？请说明原因、步骤和证据位置。 | `advantage/ch03/method/advantage-ch03-method` |
| `advantage-single-reject-cross-book` | same single-book projection | 请比较《优势谈判》和《哈佛商学院谈判课》如何处理幕后听众问题。 | insufficient evidence because `harvard` is outside the Skill, repeat 2 |

The case validator rejects any missing key; no expected prose is stored in the suite.

### Single-book behavior and scale suites

- The two `advantage-single-*` cases are real fresh-Agent attempts. `prepare` derives one temporary Skill from the formal negotiation compile input with only `advantage`, all its ready ChapterDigests, no cross-book edges/modules and recomputed single-book capabilities. The artifact stays in the private run root and is never published or copied to `.agents/skills`; both cases bind its manifest hash.
- Scale fixtures have exactly 1, 4 and 10 books. Each book has 12 chapters; each chapter has one summary, two concepts, two methods with one limitation each, one mechanism, one condition and one limitation. Keys and prose derive from `(bookIndex, chapterIndex, unitIndex)` and stay within all budgets.
- Scale fixtures build in a temporary root and never enter formal publication or `.agents/skills`.

Scale assertions:

- no file exceeds P1-C2A byte caps;
- `SKILL.md` bytes differ by no more than 25% between 1 and 10 books;
- file count follows the exact formula implied by the fixed topology and chapter count;
- a 10-book build records median time from five post-warmup runs; the median is observational and the only hard wall-clock ceiling is a deliberately generous 30 seconds per build;
- peak RSS is recorded and must remain below a deliberately generous 512 MiB ceiling. Cross-machine percentage comparisons are not release gates.

## File map

Create:

- `packages/schema/src/skill-evaluation.ts`
- `packages/schema/src/skill-evaluation.test.ts`
- `packages/compiler/src/skill-evaluation/run-store.ts`
- `packages/compiler/src/skill-evaluation/run-store.test.ts`
- `packages/compiler/src/skill-evaluation/contracts.ts`
- `packages/compiler/src/skill-evaluation/contracts.test.ts`
- `packages/compiler/src/skill-evaluation/prepare.ts`
- `packages/compiler/src/skill-evaluation/prepare.test.ts`
- `packages/compiler/src/skill-evaluation/validate.ts`
- `packages/compiler/src/skill-evaluation/validate.test.ts`
- `packages/compiler/src/skill-evaluation/review.ts`
- `packages/compiler/src/skill-evaluation/review.test.ts`
- `packages/compiler/src/skill-evaluation/complete.ts`
- `packages/compiler/src/skill-evaluation/complete.test.ts`
- `packages/compiler/src/skill/scale-fixture.test-support.ts`
- `packages/compiler/src/skill/scale.test.ts`
- `packages/compiler/src/p1c2c-product-contract.test.ts`
- `evals/collection-skill/suites/formal.json`
- ten files under `evals/collection-skill/cases/`
- `docs/agent/collection-skill-evaluation.md`
- `docs/acceptance/2026-08-14-gate-8c-skill-behavior.md`
- `packages/web/e2e/skill-evaluation-contract-published.spec.ts`

Modify:

- `docs/product/product-spec.md`
- `.gitignore`
- `packages/schema/src/index.ts`
- `packages/compiler/src/compile/cli.ts`
- `packages/compiler/src/compile/cli.test.ts`
- `packages/compiler/src/skill/build-skill.test.ts`
- `packages/web/src/build/published-e2e-contract.test.ts`
- `packages/web/playwright.published.config.ts`

## Task 1: Define Gate 8c and evaluation integrity

**Files:**

- Modify: `docs/product/product-spec.md`
- Create: `packages/compiler/src/p1c2c-product-contract.test.ts`
- Create: `docs/agent/collection-skill-evaluation.md`

- [ ] **Step 1: Write failing contract tests**

```ts
expect(spec).toContain("Gate 8c");
expect(spec).toContain("fresh Agent");
expect(spec).toContain("不要求逐字相同回答");
expect(agentDoc).toContain("不得向执行 Agent 泄漏 expectedOutcome");
expect(agentDoc).toContain("filesystem allowlist");
expect(agentDoc).toContain("declaredFilesRead 不是实际访问日志");
expect(agentDoc).toContain("独立 reviewer");
```

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/p1c2c-product-contract.test.ts
```

Expected: FAIL because Gate 8c is undefined.

- [ ] **Step 3: Document and commit the contracts**

Include the full producer/reviewer schemas above, filesystem allowlist requirement, `isolation_unavailable` behavior, private storage, the distinction between declared dependency files and actual access logs, deterministic/semantic responsibility and pass criteria.

```fish
npx vitest run packages/compiler/src/p1c2c-product-contract.test.ts
git add docs/product/product-spec.md docs/agent/collection-skill-evaluation.md packages/compiler/src/p1c2c-product-contract.test.ts
git commit -m "docs: define collection skill behavior evaluation"
```

Expected: PASS.

## Task 2: Add bounded evaluation schemas

**Files:**

- Create: `packages/schema/src/skill-evaluation.ts`
- Create: `packages/schema/src/skill-evaluation.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: Write failing tests**

Cover every target/outcome/intent union, absolute contained execution paths, safe IDs/relative Skill paths, duplicate books/declared files/sources, exact/max+1 bytes and graphemes, producer/reviewer hashes, claims/source refs, coverage completeness, repeat compatibility and unknown fields.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/schema/src/skill-evaluation.test.ts
```

Expected: FAIL because the schema is absent.

- [ ] **Step 3: Implement strict Schemas and pre-parse caps**

Export every cap. Callers stat/read with the byte cap before `JSON.parse`. The Schema package owns `SkillEvaluationCase`, producer request/submission, review input/request/result and the `isolation_unavailable` terminal result; the Compiler contract renderer must import these definitions rather than repeat field lists.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/schema/src/skill-evaluation.test.ts
npm run typecheck
git add packages/schema/src/skill-evaluation.ts packages/schema/src/skill-evaluation.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): define bounded skill evaluation records"
```

Expected: PASS.

## Task 3: Build the private evaluation run store

**Files:**

- Create: `packages/compiler/src/skill-evaluation/run-store.ts`
- Create: `packages/compiler/src/skill-evaluation/run-store.test.ts`
- Modify: `.gitignore`

- [ ] **Step 1: Write failing storage tests**

Require `.work/skill-evaluations/<runId>/`, atomic create/write, strict containment, no symlink traversal, immutable suite/Skill/request/contract/review-input hashes, separate producer/reviewer execution roots, read-only request/contract/input files, host-only isolation receipts bound to the current request hash, idempotent same-content submission/review and rejection of different-content overwrite. Private sealed expectations must never be copied into either execution root.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/skill-evaluation/run-store.test.ts
```

Expected: FAIL because no store exists.

- [ ] **Step 3: Implement, verify and commit**

Ignore only the private run root, not tracked suites.

```fish
npx vitest run packages/compiler/src/skill-evaluation/run-store.test.ts
git add .gitignore packages/compiler/src/skill-evaluation/run-store.ts packages/compiler/src/skill-evaluation/run-store.test.ts
git commit -m "feat(compiler): persist private skill evaluation runs"
```

Expected: PASS.

## Task 4: Add the formal suite and isolated preparation

**Files:**

- Create: `evals/collection-skill/suites/formal.json`
- Create: ten exact files under `evals/collection-skill/cases/`
- Create: `packages/compiler/src/skill-evaluation/contracts.ts`
- Create: `packages/compiler/src/skill-evaluation/contracts.test.ts`
- Create: `packages/compiler/src/skill-evaluation/prepare.ts`
- Create: `packages/compiler/src/skill-evaluation/prepare.test.ts`

- [ ] **Step 1: Write failing prepare tests**

Bind formal Skill artifact hashes; reject missing modules/catalog entries/books/sources, wrong selected books, stale published targets, an invalid single-book projection and an answered case with empty source closure. Assert each producer execution root contains only `request.json`, `producer-contract.md`, `skill/**` and the fixed submission parent, with no suite, sealed expectation or other attempt.

- [ ] **Step 2: Write the ten exact cases**

Use the exact targets and keys in the table above. The suite lists case paths in caseId order. Build the `advantage` projection from the formal negotiation compile input with one book and no cross-book views; assert both single-book cases bind the same temporary artifact hash.

- [ ] **Step 3: Verify failure**

```fish
npx vitest run packages/compiler/src/skill-evaluation/prepare.test.ts
```

Expected: FAIL because prepare is absent.

- [ ] **Step 4: Implement preparation without leaking expectations**

Render both case-independent contracts from checked-in constants. The producer contract must document every submission field/bound; the reviewer contract must document every review boolean, hash binding and rubric meaning. Neither may contain `expectedOutcome`, `evidenceExpectation`, `requiredAnswerSections`, case source keys or expected boolean values. Seal expectations privately. Public requests omit expected outcome, intent, evidence expectation, required sections and max declared files. Persist the exact required allowlists and private receipt path; validation/complete returns `isolation_unavailable` rather than passing any attempt whose host receipt is absent or different.

- [ ] **Step 5: Verify and commit**

```fish
npx vitest run packages/compiler/src/skill-evaluation/contracts.test.ts packages/compiler/src/skill-evaluation/prepare.test.ts
git add evals/collection-skill packages/compiler/src/skill-evaluation/contracts.ts packages/compiler/src/skill-evaluation/contracts.test.ts packages/compiler/src/skill-evaluation/prepare.ts packages/compiler/src/skill-evaluation/prepare.test.ts
git commit -m "test(skill): define grounded question evaluation cases"
```

Expected: PASS.

## Task 5: Validate submissions mechanically

**Files:**

- Create: `packages/compiler/src/skill-evaluation/validate.ts`
- Create: `packages/compiler/src/skill-evaluation/validate.test.ts`

- [ ] **Step 1: Write failing validator tests**

Cover wrong manifest, excluded-book citation leakage, missing selected book, invented source, unmanifested declared file, incomplete all-method inventory, answered unsupported case, missing boundary section, quote-budget violation and unstable repeats. Also prove the validator labels the metric `declaredFilesRead` and never reports it as an observed access trace.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/skill-evaluation/validate.test.ts
```

Expected: FAIL because validation is absent.

- [ ] **Step 3: Implement from sealed suite and current Skill bytes**

Recompute allowed source keys from bound module/catalog/reference files. Never trust a derived allowlist in the submission. Mechanical validation may reject source/claim/section/declared-file closure, but must leave the semantic question “free-form prose contains an unsupported extension” to review.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/compiler/src/skill-evaluation/validate.test.ts
git add packages/compiler/src/skill-evaluation/validate.ts packages/compiler/src/skill-evaluation/validate.test.ts
git commit -m "test(compiler): validate grounded skill answers"
```

Expected: PASS.

## Task 6: Complete independent reviews and expose strict CLI orchestration

**Files:**

- Create: `packages/compiler/src/skill-evaluation/complete.ts`
- Create: `packages/compiler/src/skill-evaluation/complete.test.ts`
- Create: `packages/compiler/src/skill-evaluation/review.ts`
- Create: `packages/compiler/src/skill-evaluation/review.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`

- [ ] **Step 1: Write failing complete and argv tests**

Grammar:

```text
skill-eval prepare --workspace <ABS> --suite formal --json
skill-eval inspect --workspace <ABS> --run <RUN_ID> --json
skill-eval attest-isolation --workspace <ABS> --run <RUN_ID> --case <CASE_ID> --attempt <N> --phase producer|reviewer --json
skill-eval validate --workspace <ABS> --run <RUN_ID> --json
skill-eval complete --workspace <ABS> --run <RUN_ID> --json
```

Reject unknown args, relative workspace, missing JSON and early completion. `inspect` returns the current phase's public request paths, contract hashes, exact read allowlist, exact write path and derived `attest-isolation` argv, but never private expectations. The host invokes that argv only after applying the stated policy and before dispatch; producer/reviewer sandboxes cannot invoke the repository CLI themselves. A successful `validate` atomically materializes one bounded review input/request root per passing producer attempt; it does not call a model.

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/skill-evaluation/review.test.ts packages/compiler/src/skill-evaluation/complete.test.ts packages/compiler/src/compile/cli.test.ts
```

Expected: FAIL because `skill-eval` is unknown.

- [ ] **Step 3: Implement with no model calls**

`review.ts` derives portable source records from the mechanically accepted citations and takes the union of cited catalog entries with the current Skill entries selected by the sealed evidence expectation. The input does not label which entries were expected and contains no expected prose or booleans, but gives the reviewer enough corpus material to detect omissions. It writes the bounded review input and binds its canonical hash plus the immutable submission hash. Completion rejects stale/substituted reviews and emits counts, stability, source closure, review booleans, declared-file distribution, isolation status and Skill hashes, never answer prose.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/compiler/src/skill-evaluation/review.test.ts packages/compiler/src/skill-evaluation/complete.test.ts packages/compiler/src/compile/cli.test.ts
git add packages/compiler/src/skill-evaluation/review.ts packages/compiler/src/skill-evaluation/review.test.ts packages/compiler/src/skill-evaluation/complete.ts packages/compiler/src/skill-evaluation/complete.test.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts
git commit -m "feat(compiler): orchestrate fresh skill evaluations"
```

Expected: PASS.

## Task 7: Add 1/4/10-book structural and scale tests

**Files:**

- Create: `packages/compiler/src/skill/scale-fixture.test-support.ts`
- Create: `packages/compiler/src/skill/scale.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`

- [ ] **Step 1: Write failing tests**

Assert single-book capability flags and absence of cross-book modules, stable paths, full semantic inventory, byte caps, bounded entry size, exact file formula and measured performance fields. Do not claim these Vitest assertions prove question-answering behavior; the two fresh-Agent single-book cases own that acceptance.

- [ ] **Step 2: Run and expose real failures**

```fish
npx vitest run packages/compiler/src/skill/scale.test.ts packages/compiler/src/skill/build-skill.test.ts
```

Expected: FAIL until fixtures and any evidence-backed hardening exist.

- [ ] **Step 3: Implement only required hardening**

If production renderer passes, add no speculative cache. If it fails, fix the owning renderer and retain the exact regression test.

- [ ] **Step 4: Verify and commit**

```fish
npx vitest run packages/compiler/src/skill/scale.test.ts packages/compiler/src/skill/build-skill.test.ts
git add packages/compiler/src/skill/scale-fixture.test-support.ts packages/compiler/src/skill/scale.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill
git commit -m "test(skill): cover single and large book collections"
```

Expected: PASS.

## Task 8: Bind evaluation selectors to published artifacts

**Files:**

- Create: `packages/web/e2e/skill-evaluation-contract-published.spec.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`
- Modify: `packages/web/playwright.published.config.ts`

- [ ] **Step 1: Add and lock the published spec**

Read real formal manifests/catalogs/references for every `published_collection` case, verify every selector and source Web path, and use no route mocks or LLM. The two `single_book_projection` cases are deliberately excluded from published E2E because their Skill is private and temporary; `prepare.test.ts` instead proves their selectors resolve against the derived artifact. Append the new spec without removing any C2A/C2B published journey, and lock that superset in `published-e2e-contract.test.ts`.

- [ ] **Step 2: Run and commit**

```fish
npx vitest run packages/web/src/build/published-e2e-contract.test.ts
npm run test:e2e:published --workspace @bkg/web
git add packages/web/e2e/skill-evaluation-contract-published.spec.ts packages/web/src/build/published-e2e-contract.test.ts packages/web/playwright.published.config.ts
git commit -m "test(web): bind skill evaluations to published artifacts"
```

Expected: PASS.

## Task 9: Execute fresh-Agent Gate 8c

**Files:**

- Create: `docs/acceptance/2026-08-14-gate-8c-skill-behavior.md`

- [ ] **Step 1: Prepare the run**

```fish
set eval_response (npm --silent run compile -- skill-eval prepare --workspace (pwd) --suite formal --json | string collect)
set eval_run_id (echo $eval_response | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>console.log(JSON.parse(s).evaluationRunId))')
echo $eval_run_id
```

Expected: prints one UUIDv7 run id.

- [ ] **Step 2: Execute every producer request in a fresh task**

```fish
npm --silent run compile -- skill-eval inspect --workspace (pwd) --run $eval_run_id --json
```

For each pending request, configure a new task with exactly `requiredIsolation.readPaths` and `requiredIsolation.writePaths`, invoke the `attest-isolation` argv returned by `inspect`, and only then dispatch it. Pass only request path/content; the request itself points to the bounded Skill and producer contract. Do not reuse conversation context. If the host cannot apply the allowlist, stop the Gate with `isolation_unavailable`; do not dispatch an instruction-only substitute.

- [ ] **Step 3: Validate before review**

```fish
npm --silent run compile -- skill-eval validate --workspace (pwd) --run $eval_run_id --json
```

Expected: every producer attempt has a matching host isolation receipt and passes deterministic output/citation/declaration validation. On failure, preserve private artifacts, correct the owning Skill/protocol/code story, republish and start a new run; never edit submissions to force a pass. Successful validation creates bounded reviewer requests.

- [ ] **Step 4: Execute independent reviewer requests in fresh tasks**

Run `inspect` again for bounded reviewer requests. For each one, apply its exact read/write allowlist, invoke its returned `attest-isolation` argv and start a fresh reviewer task with only that request. Each reviewer reads the fixed review contract/input and writes the fixed review JSON; it cannot read producer traces, suites, sealed expectations or another review.

- [ ] **Step 5: Complete the run**

```fish
npm --silent run compile -- skill-eval complete --workspace (pwd) --run $eval_run_id --json
```

Expected: status `passed`; deterministic and semantic checks pass; repeated cases have stable outcomes/book coverage/source sets.

- [ ] **Step 6: Commit the redacted acceptance record**

Record run id, Skill hashes, producer/reviewer isolation receipt counts, source closure, repeated-case stability, `declaredFilesRead` min/median/max, scale observations and reviewer booleans. Explicitly label the file metric as declared dependency footprint rather than observed access. Do not copy answer prose, original text or private notes.

```fish
git add docs/acceptance/2026-08-14-gate-8c-skill-behavior.md
git commit -m "test(skill): record grounded answer acceptance"
```

## Task 10: Run final regression and whole-program review

- [ ] **Step 1: Run all checks**

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c2c-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
git diff --check
git status --short
```

Expected: all PASS and no private evaluation file is tracked.

- [ ] **Step 2: Review the full C2A–C2C outcome**

Review execution-root leakage, output/citation isolation for selected books, exhaustive completeness, unsupported behavior, source closure, repeat stability, fresh-Agent single-book behavior, 10-book performance, publication parity and copyright. Amend findings into owning story commits; do not add generic `fix` commits.

## Definition of done

- Formal cases cover authored, open-corpus, definition, exhaustive, comparison, source and unsupported behavior.
- Every producer and reviewer executes in a fresh filesystem-allowlisted context with a matching host receipt; a host without this capability cannot pass Gate 8c.
- Mechanical validation proves source/catalog/output closure, excluded-book citation isolation, exhaustive inventory and declared dependency budgets; it makes no claim about unobserved file reads.
- Independent review covers semantic dimensions deterministic code cannot infer.
- Repeated critical cases preserve outcome, book coverage and cited source set.
- The temporary single-book Skill passes fresh producer/reviewer cases for an in-corpus method and an unsupported cross-book comparison.
- 1/4/10-book fixtures remain within file and performance budgets.
- Published E2E proves evaluation selectors and source paths refer to current artifacts.
- Gate 8c passes without a production model SDK or tracked private responses.
