# Curation Gate Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 2026-08-17 那次真实失败的每一条路径失效：删 `progress.json` 跳过闸门、改 `curationScope` 降级检查、Book Map 是 12 个占位节点、新增书零关系静默发布。

**Architecture:** 产品不变量有三个入口，但共用一套纯验证内核：workflow publish 在 publication write lock 内验证**已组装的 transaction candidate**；quality-review 用 run-private receipt 计算 provisional facts，不要求尚未产生的 authority lock；通用 `compile publish --agent-run` 在同一 write lock 内验证冻结的 authority inventory。关系闭包持久化为可重放的 Collection authority 证明 `connection-closure.lock.json`，而不是只有数量和 SHA 的自报摘要。所有产品闸门的适用性只依据待发布内容，不依据 `progress.json` / `requiredStages` / `curationScope`。

**Tech Stack:** TypeScript 5、Zod、canonical JSON/hash、P1-C Agent stages、Vitest。

---

## Scope and fixed decisions

本计划建立在 [接口清点](../design/2026-08-18-curation-gate-interface-inventory.md) 的两轮结果之上
（第 1–7 节：闸门入口与信任依赖；第 8–11 节：workflow 发布事务；第 12–16 节：
closure 可重放性、stage 生命周期与 generic republish）。
**实施前先重跑清点确认行号仍然有效。**

### 事故已核实事实

| 事实 | 证据 |
|---|---|
| 发布 11 条跨书关系，端点只有 `advantage`/`harvard` | `curation/collections/negotiation-strategy--a13f2c/connections.yaml` |
| 《谈判》参与 0 条关系 | 同上 |
| 《谈判》12 章 1092 段 | `compiled/books/negotiation/anchors.json` |
| Book Map 1 个主题、12 个 item、**summary 完全相同** | `curation/books/negotiation/book-map.yaml` |
| 书内关系 `relations: []` | 同上第 180 行 |
| Agent 把完成脚本写进 run 目录 | `.work/collections/run_72a87.../complete_*.mjs` |

Compiler 生成 47 个候选（35/7/5）。涉及《谈判》的 12 个全部被拒绝——**这很可能是对的**，
占位标题、12 个相同摘要、零书内关系的节点建不出可辩护的关系。失败在上游。
本计划**不**引入逼 Agent 多接受关系的机制。

### 清点得出的关键位置

**workflow 候选的正确验证位置**（清点 §9）：`workflow-publication.ts:503`
`writeNonReceiptCandidateFiles` 的末尾——候选 compiled/curation 全部字节已就位、
`finishPublish` 尚未开始、precommit CAS 之前。代码自带注释确认此处失败是安全的
（候选丢弃，authority 不动）。

这不是唯一发布入口。`compile publish --agent-run` 走
`publication/publish.ts` → `publication/overlay.ts:runPublicationOverlayUnderLock()`，不会调用
`writeNonReceiptCandidateFiles`，且它的 generic candidate 不含完整 Book Maps/connections。
因此该路径必须在已冻结 `AuthorityInventory`、完成 `loadedAuthority` 并再次确认 inventory 未漂移后，
直接重验 authority Collection，再进入 `finishPublish()`。

**三处 progress 绕过**（清点 §2）：`compile/cli.ts:793`、`workflow-publication.ts:265-267`、
`workflow-publication.ts:623-626`,全部静默跳过检查。

**`curationScope` 的唯一降级入口**（清点 §3）：`validate-quality.ts:7`,
`view_guides` + guides/quality-review 时把 18 项 `FRESH_CHECKS` 缩到 5 项 `GUIDE_CHECKS`。

### 清点得出的三处减法

1. **不需要 `FinalPublicationView` 解析器。** transaction candidate 本身就是解析好的 overlay。
2. **不需要改事务目标。** `computeWorkflowTransactionTargets`（`build-candidate.ts:207`）用
   **目录**目标 `curation/collections/<routeKey>`,写进候选树该目录的任何新文件自动提升。
3. **不需要新增 transfer artifact kind。** `curation-transfer.ts:27-42` 已含 `coverage_report`。

### 关系闭包 authority（决定 A）

run-private 的 `connection-disposition-receipt.json` 只存在于 `.work/collections/<runId>/`,
authority Collection 目录里没有它。guide-only run 没有 connections stage，因而没有 receipt。
若最终验证无条件读取 run-private receipt，guide-only 更新会被错杀；若「没有就跳过」,
又回到绕过路径。

因此新增 Compiler-owned authority 文件
`curation/collections/<routeKey>/connection-closure.lock.json`:

- **不是**把 run-private receipt 原样复制，也不是只有 count/hash 的摘要。hash 只检测意外损坏，
  不是防伪签名；authority lock 必须保存足以重放闭包的规范化证明：mode、两个 candidate-set
  hash、Agent supplements、发布前实际采用的 prior connections 历史快照、逐 subject disposition、
  accepted relation 映射，以及所绑定的 Book Maps/connections SHA；
- lock 不保留 Agent 的自由文本 `reason`。它只持久化 Compiler 验证后的 subject identity、decision
  和规范化 proposed connection，避免在 publication security scan 之后引入未扫描文本；
- connections 更新在 write lock 内、候选树组装完成后**重新生成**：从候选 Book Maps 重建候选 →
  读取并校验当前 run-private receipt → 用 receipt 所绑定的 pre-publication prior snapshot 重放
  `validateConnectionDispositionClosure()` → 精确核对 `connections.yaml` → 写新的 authority lock；
- guide-only 更新只有在 Book Maps、`connections.yaml` 与继承 lock 的绑定全部一致时才逐字节继承；
  它不读取本次 run 的 disposition receipt，也不重写 lock；
- connections 更新必须重新生成；
- published republish 从冻结的 authority inventory 读取 Book Maps、`connections.yaml` 与该 lock，
  重新构造候选并重放全部 subject closure；
- 多书 Collection 缺少该 lock 时 **fail-closed**,要求重新策展 connections，
  **不得**回退为跳过检查；
- **不得**列入 Agent declared outputs，只能由 Compiler 在事务候选树中写入。

### 两种验证模式（禁止混用）

- `stage_candidate`：quality-review 发生在 publication transaction 之前。connections 刚完成时，
  authority lock 尚不存在；该模式读取 run-private Compiler receipt、重建候选并计算 provisional facts。
  stage 的 `run.curationRoot` 可能只含 affected books，不能假装它是完整候选树；collector 在一次
  publication shared lock 中按 collection.bookKeys 对每本书执行“run candidate 优先、authority
  回落”的只读解析。guide-only 可读取继承的 authority lock。该模式不写 authority lock。
- `publication_candidate`：workflow publication 只接受已验证后新生成的 lock，或内容完全未变时继承的
  lock；generic republish 只接受 frozen authority lock。该模式必须完整重放闭包，缺失即失败。

“是否继承”由内容决定，不由 `requiredStages` 决定：若候选 Book Maps 与 connections 的 SHA 都与
已有 lock 绑定一致，校验并原样继承；否则必须存在本次 run receipt，且 prior authority snapshot
仍新鲜，然后重新生成。变化但 receipt 被删时必须 fail-closed。

### 两条产品规格修订（已确认）

- **Decision 126**：单个重复信号仍只触发 review；「过宽主题 且（重复节点簇 或 泛化摘要）」
  这个**组合**是发布硬门禁，不可豁免。
- **Decision 127**：零条 accepted relation 在**全 Collection 都为零**且覆盖完整时仍合法
  （能否发布另受 `releasePolicy.minCrossBookEdgeCount` 约束）；**不对称孤立**是硬门禁，无 waiver。

### 明确排除

- **不**新增 `chapter_placeholder_title` 信号、artifact kind、transaction target kind。
- **不**新增 `book-map-quality-decisions.json`、`acknowledgedIsolatedBookKeys`
  或任何 Agent 可写的豁免。
- **不**保留「Agent 填数字、Compiler 再比对」的冗余合同。
- **不**引入 `Book Semantic Package`、`Book Projection` 或 `isolated_rebuild`。
- **不**设最低关系数量。`release-gate.ts:144` 是既有且正交的门槛。
- **不**在本计划内修复事故数据。

### 数据修复不在本计划内

工作区有 **269 项未提交变化**,含上次已发布但未提交的整套 authority。处置涉及用户数据，
**必须由人决定，执行 Agent 不得自行 `git restore`**。另建
`docs/runbooks/negotiation-incident-data-repair.md`。该 runbook 需注意：发布收据在
`compiled/collections/<collectionId>/workflow-receipt.json`,且只有 transaction target hash；
`xargs -a` 在本机 BSD 报 `invalid option -- a`,改用 `git add --pathspec-from-file=`。

---

## Baseline

```fish
git status --porcelain | wc -l
npm test
npm run typecheck
npm run lint
npm run build
git diff --check
```

Tasks 1–7 在从 HEAD 创建的独立 worktree 中进行。

---

## Task 1: Freeze the incident fixture and reuse real workflow fixtures

Tasks 4/5/7 的测试都读它。fixture 必须通过 `bookMapSchema.parse()`——`sources` 是
`z.record(...)`（对象），`retiredKeys` 必填且 `.strict()`,`titleSource` 只能是
`"author_term" | "curated_label"`,**theme summary 必须 2–3 句**（`book-map.ts:48` 的
`countSentences` refine）。loader 与测试分开，helper 集中一处。**禁止 `as never`,禁止省略。**

**Files:**

- Create: `fixtures/gate-hardening/shipped-negotiation-book-map.json`
- Create: `fixtures/gate-hardening/shipped-collection-outcome.json`
- Create: `packages/compiler/src/agent-curation/incident-fixture.ts`
- Create: `packages/compiler/src/agent-curation/incident-fixture.test.ts`

- [ ] **Step 1: Write the failing fixture test**

```ts
import { describe, expect, it } from "vitest";
import { loadShippedBookMap, loadShippedOutcome } from "./incident-fixture.js";

describe("2026-08-17 incident fixture", () => {
  it("parses as a real BookMap with all twelve items", () => {
    const map = loadShippedBookMap();
    expect(map.items).toHaveLength(12);
    expect(map.themes).toHaveLength(1);
    expect(map.relations).toHaveLength(0);
    expect(Object.keys(map.sources)).toHaveLength(12);
    expect(map.themes[0]!.itemRefs).toHaveLength(12);
  });

  it("has a theme summary of two to three sentences", () => {
    const summary = loadShippedBookMap().themes[0]!.summary;
    expect(summary.split("。").filter((part) => part.trim().length > 0)).toHaveLength(2);
  });

  it("reproduces the identical-summary shape that drives repeated_boilerplate", () => {
    expect(new Set(loadShippedBookMap().items.map((item) => item.summary)).size).toBe(1);
  });

  it("reproduces the chapter-numbered placeholder titles", () => {
    for (const [index, item] of loadShippedBookMap().items.entries()) {
      expect(item.title).toBe(`谈判第${index + 1}章核心概念`);
    }
  });

  it("validates the outcome fixture through a Schema rather than a cast", () => {
    const outcome = loadShippedOutcome();
    expect(outcome.collectionBookKeys).toEqual(["advantage", "harvard", "negotiation"]);
    expect(outcome.acceptedConnections).toHaveLength(11);
    expect(outcome.candidateCounts).toEqual({
      "advantage-harvard": 35, "advantage-negotiation": 7, "harvard-negotiation": 5,
    });
  });
});
```

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/incident-fixture.test.ts
```

Expected: FAIL — 模块与 fixture 都不存在。

- [ ] **Step 3: Write the loader with a real Schema**

`packages/compiler/src/agent-curation/incident-fixture.ts`：

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { bookMapSchema, scopedNodeRefSchema, semanticKeySchema, type BookMap } from "@bkg/schema";

const FIXTURE_ROOT = join(import.meta.dirname, "..", "..", "..", "..", "fixtures/gate-hardening");

/** Parsed, not cast — a drifting fixture must fail loudly rather than type-assert its way through. */
export const shippedOutcomeSchema = z
  .object({
    collectionBookKeys: z.array(semanticKeySchema).min(1),
    candidateCounts: z.record(z.string(), z.number().int().nonnegative()),
    negotiationCandidateCount: z.number().int().nonnegative(),
    acceptedConnections: z.array(z.object({
      key: semanticKeySchema,
      from: scopedNodeRefSchema,
      to: scopedNodeRefSchema,
    }).strict()),
  })
  .strict();

export type ShippedOutcome = z.infer<typeof shippedOutcomeSchema>;

export function loadShippedBookMap(): BookMap {
  return bookMapSchema.parse(JSON.parse(
    readFileSync(join(FIXTURE_ROOT, "shipped-negotiation-book-map.json"), "utf8"),
  ));
}

export function loadShippedOutcome(): ShippedOutcome {
  return shippedOutcomeSchema.parse(JSON.parse(
    readFileSync(join(FIXTURE_ROOT, "shipped-collection-outcome.json"), "utf8"),
  ));
}
```

- [ ] **Step 4: Author the complete Book Map fixture**

`fixtures/gate-hardening/shipped-negotiation-book-map.json`,**全部 12 项写全**：

```json
{
  "book": "negotiation",
  "short_title": "谈判",
  "focus_summary": "聚焦谈判的结构、沟通、策略与复盘，把对话中的判断转化为可观察、可调整的行动。",
  "sources": {
    "chapter-ch01": { "chapterHint": "第1章", "rangeHint": "全章", "quoteHint": "谈判的基本结构" },
    "chapter-ch02": { "chapterHint": "第2章", "rangeHint": "全章", "quoteHint": "利益与立场的区分" },
    "chapter-ch03": { "chapterHint": "第3章", "rangeHint": "全章", "quoteHint": "信息与准备" },
    "chapter-ch04": { "chapterHint": "第4章", "rangeHint": "全章", "quoteHint": "开场与报价" },
    "chapter-ch05": { "chapterHint": "第5章", "rangeHint": "全章", "quoteHint": "让步的节奏" },
    "chapter-ch06": { "chapterHint": "第6章", "rangeHint": "全章", "quoteHint": "僵局的处理" },
    "chapter-ch07": { "chapterHint": "第7章", "rangeHint": "全章", "quoteHint": "情绪与关系" },
    "chapter-ch08": { "chapterHint": "第8章", "rangeHint": "全章", "quoteHint": "多方与联盟" },
    "chapter-ch09": { "chapterHint": "第9章", "rangeHint": "全章", "quoteHint": "代理谈判" },
    "chapter-ch10": { "chapterHint": "第10章", "rangeHint": "全章", "quoteHint": "满意度与收尾" },
    "chapter-ch11": { "chapterHint": "第11章", "rangeHint": "全章", "quoteHint": "复盘的方法" },
    "chapter-ch12": { "chapterHint": "第12章", "rangeHint": "全章", "quoteHint": "长期关系" }
  },
  "themes": [
    {
      "key": "negotiation-framework",
      "title": "谈判框架",
      "summary": "覆盖谈判的结构、沟通、策略与复盘四个方面。它把对话中的判断转化为可观察、可调整的行动方案。",
      "sourceRefs": ["chapter-ch01"],
      "itemRefs": [
        "negotiation-ch01-concept", "negotiation-ch02-concept", "negotiation-ch03-concept",
        "negotiation-ch04-concept", "negotiation-ch05-concept", "negotiation-ch06-concept",
        "negotiation-ch07-concept", "negotiation-ch08-concept", "negotiation-ch09-concept",
        "negotiation-ch10-concept", "negotiation-ch11-concept", "negotiation-ch12-concept"
      ]
    }
  ],
  "items": [
    { "key": "negotiation-ch01-concept", "type": "concept", "title": "谈判第1章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch01"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch02-concept", "type": "concept", "title": "谈判第2章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch02"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch03-concept", "type": "concept", "title": "谈判第3章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch03"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch04-concept", "type": "concept", "title": "谈判第4章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch04"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch05-concept", "type": "concept", "title": "谈判第5章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch05"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch06-concept", "type": "concept", "title": "谈判第6章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch06"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch07-concept", "type": "concept", "title": "谈判第7章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch07"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch08-concept", "type": "concept", "title": "谈判第8章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch08"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch09-concept", "type": "concept", "title": "谈判第9章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch09"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch10-concept", "type": "concept", "title": "谈判第10章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch10"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch11-concept", "type": "concept", "title": "谈判第11章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch11"], "provenance": "author_explicit", "titleSource": "curated_label" },
    { "key": "negotiation-ch12-concept", "type": "concept", "title": "谈判第12章核心概念", "summary": "本章把谈判中的关键概念组织成可理解、可复用的判断框架。", "sourceRefs": ["chapter-ch12"], "provenance": "author_explicit", "titleSource": "curated_label" }
  ],
  "relations": [],
  "retiredKeys": { "items": [], "relations": [], "sources": [] }
}
```

`itemCount = 12`、`largestThemeNodeRatio = 1.0`,同时触发 `overbroad_theme` 与
`repeated_boilerplate`。

- [ ] **Step 5: Author the outcome fixture**

`fixtures/gate-hardening/shipped-collection-outcome.json`,11 条关系逐条照抄
`connections.yaml` 的真实 key 与端点：

```json
{
  "collectionBookKeys": ["advantage", "harvard", "negotiation"],
  "candidateCounts": { "advantage-harvard": 35, "advantage-negotiation": 7, "harvard-negotiation": 5 },
  "negotiationCandidateCount": 12,
  "acceptedConnections": [
    { "key": "contract-drafting-vs-process-control", "from": "advantage/advantage-ch29-method-v2", "to": "harvard/control-the-process-item-v2" },
    { "key": "culture-validation-vs-empathy", "from": "advantage/advantage-ch48-method-v2", "to": "harvard/empathy-cuban-missile-crisis-item-v2" },
    { "key": "focus-problem-vs-separate-people", "from": "advantage/advantage-ch33-method-v2", "to": "harvard/harvard-ch18-method-v2" },
    { "key": "impasse-third-party-vs-empathy", "from": "advantage/impasse-third-party-item-v2", "to": "harvard/empathy-cuban-missile-crisis-item-v2" },
    { "key": "information-gathering-to-icap", "from": "advantage/information-gathering-item-v2", "to": "harvard/icap-analysis-item-v2" },
    { "key": "mediation-choice-vs-process-reset", "from": "advantage/advantage-ch35-method-v2", "to": "harvard/harvard-ch12-method-v2" },
    { "key": "opening-anchor-vs-early-framing", "from": "advantage/high-opening-item-v2", "to": "harvard/first-mover-framing-item-v2" },
    { "key": "set-aside-and-audience-framing", "from": "advantage/deadlock-set-aside-item-v2", "to": "harvard/audience-behind-the-table-item-v2" },
    { "key": "stalemate-momentum-and-process-control", "from": "advantage/stalemate-rebuild-momentum-item-v2", "to": "harvard/control-the-process-item-v2" },
    { "key": "time-pressure-vs-next-step", "from": "advantage/advantage-ch38-method-v2", "to": "harvard/harvard-ch10-method-v2" },
    { "key": "wording-signals-vs-strategic-ambiguity", "from": "advantage/advantage-ch50-method-v2", "to": "harvard/strategic-ambiguity-item-v2" }
  ]
}
```

- [ ] **Step 6: Reuse the real repository fixtures; do not invent signature-only helpers**

workflow/publication 集成测试扩展
`packages/compiler/src/workflow/gate-4-fixtures.ts` 已有的真实工厂，不新增一组只有声明没有函数体的
`gate-test-helpers.ts`：

- `bootstrapPublishedCollection()` 创建 authority；
- `resolveUpdateRunToReadyToPublish()` 创建真实 ready run；
- `readReadyToPublishRun()` 返回经 Schema 解析的 run；
- 把 `packages/compiler/src/workflow/gate-4.test.ts:69` 已有的 `realPublishDeps()` 原样移动到
  `gate-4-fixtures.ts` 并 export，原测试改为 import；新测试复用它传给
  `finalizeReadyWorkflowRun()`；
- `bookMapYaml()` 生成正常 map，事故 case 只把 `loadShippedBookMap()` 序列化覆盖目标书；
- byte snapshot 复用 `snapshotCurationTree()` + `hashCurationTreeSnapshot()`；
- “未读取控制文件”测试把 `progress.json` 与 `workflow-run.json` 写成非法 JSON 后运行纯候选验证；
  成功即证明未消费它们，不 monkey-patch `fs`。

纯函数测试所需的小 map/input builder 放在对应 `.test.ts` 内，函数体与测试一起提交，且返回值
通过正式 Schema parse。不得在实施代码或计划中留下无函数体的 `seed*`、`base*Inputs`、
`readCandidate*` 或 `regenerate*` 声明。

- [ ] **Step 7: Run and commit**

```fish
npx vitest run packages/compiler/src/agent-curation/incident-fixture.test.ts
npm run typecheck
git add fixtures/gate-hardening packages/compiler/src/agent-curation/incident-fixture.ts packages/compiler/src/agent-curation/incident-fixture.test.ts
git commit -m "test: freeze the 2026-08-17 incident fixture"
```

Expected: PASS。

---

## Task 2: Define the connection closure authority lock

新增 Compiler-owned authority 文件
`curation/collections/<routeKey>/connection-closure.lock.json`。它是关系闭包结论的持久化证明，
使 guide-only 更新有东西可继承、published republish 有东西可重验，而不必回退成「没有就跳过」。

**Files:**

- Create: `packages/schema/src/connection-closure-lock.ts`
- Create: `packages/schema/src/connection-closure-lock.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/agent-curation/connection-closure-lock.ts`
- Create: `packages/compiler/src/agent-curation/connection-closure-lock.test.ts`

- [ ] **Step 1: Write the failing schema tests**

Schema 测试只负责结构，不在 Zod refine 中计算 hash。构造一个完整有效 fixture 后断言：

```ts
const parsed = connectionClosureLockSchema.parse(validLock);
expect(parsed.priorConnections).toHaveLength(11);
expect(parsed.dispositions).toHaveLength(parsed.candidateCount + parsed.priorConnections.length);
expect(connectionClosureLockSchema.safeParse({
  ...validLock,
  priorAuthoritySnapshotHash: `sha256:${"f".repeat(64)}`,
}).success).toBe(false);
expect(connectionClosureLockSchema.safeParse({
  ...validLock,
  dispositions: [{ ...validLock.dispositions[0], reason: "Agent free text" }],
}).success).toBe(false);
```

Compiler 测试负责 hash 与可重放语义：

```ts
const lock = buildConnectionClosureLock(healthyReplayInput);
expect(assertConnectionClosureLockHash(lock)).toEqual(lock);
expect(replayConnectionClosureLock({ lock, candidates, acceptedConnections })).toMatchObject({
  acceptedConnections,
});

const forged = buildConnectionClosureLock({
  ...healthyReplayInput,
  dispositions: healthyReplayInput.dispositions.map(() => rejectedDisposition),
  acceptedConnections: [],
});
await expect(assertCandidateConnectionClosure({
  candidateRoot: mutatedCandidateRoot,
  routeKey,
  lock: forged,
})).rejects.toThrow(/candidate|closure|accepted/);
```

最后一条是必须保留的攻击测试：修改 Book Map 和 `connections.yaml`，并让攻击者重算所有公开
SHA、计数与 `lockHash`。只有能从新 Book Maps 重建出完整候选、逐 subject disposition 合法、
accepted set 精确一致时才允许通过；“所有摘要 hash 都自洽”本身不能通过。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/schema/src/connection-closure-lock.test.ts
```

Expected: FAIL — 模块不存在。

- [ ] **Step 3: Implement the schema**

`packages/schema/src/connection-closure-lock.ts` 只定义 strict 结构。不要 import 不存在的
`./hash.js`，也不要在 `.superRefine()` 后的 `ZodEffects` 上访问 `.shape`：

```ts
import { z } from "zod";
import { connectionSchema } from "./collection-curation.js";
import { connectionDispositionPriorRefSchema } from "./connection-disposition.js";
import { MAX_CURATION_STAGE_INPUT_BYTES } from "./curation-transfer.js";
import {
  connectionAgentSupplementPairSchema,
  priorConnectionsSchema,
  scopedThemeRefSchema,
} from "./connection-retrieval.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";
import { runIdSchema, sortedUniqueArray } from "./workflow-run.js";

const durableDispositionSchema = z.object({
  candidateKey: semanticKeySchema.nullable(),
  priorRef: connectionDispositionPriorRefSchema.nullable(),
  supplementThemeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]).nullable(),
  disposition: z.enum(["accepted", "rejected"]),
  proposedConnection: connectionSchema.nullable(),
}).strict();

export const CONNECTION_CLOSURE_LOCK_FILENAME = "connection-closure.lock.json" as const;
export const MAX_CONNECTION_CLOSURE_LOCK_BYTES = MAX_CURATION_STAGE_INPUT_BYTES;
export const connectionClosureLockSchema = z.object({
  schemaVersion: z.literal(1),
  routeKey: routeKeySchema,
  collectionBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key, 1),
  bookMapSha256: z.record(semanticKeySchema, sha256Schema),
  connectionsSha256: sha256Schema,
  mode: z.enum(["exhaustive", "retrieval"]),
  deterministicCandidateSetHash: sha256Schema,
  finalCandidateSetHash: sha256Schema,
  agentSupplementThemePairs: z.array(connectionAgentSupplementPairSchema),
  /** Historical input needed to replay prior subjects; not a mutable global snapshot hash. */
  priorConnections: priorConnectionsSchema,
  candidateCount: z.number().int().nonnegative(),
  dispositions: z.array(durableDispositionSchema),
  acceptedConnections: z.array(connectionSchema),
  sourceRunId: runIdSchema,
  lockHash: sha256Schema,
}).strict();

export type ConnectionClosureLock = z.infer<typeof connectionClosureLockSchema>;
```

排序、唯一性、Book Map key 精确闭包和 accepted/disposition 条件由 Compiler validator 统一检查，
避免 schema 与 `validateConnectionDispositionClosure()` 各写一套语义。

`packages/compiler/src/agent-curation/connection-closure-lock.ts` 负责：

1. `computeConnectionClosureLockHash()`：用现有 `fingerprint.ts:hashCanonical()` 覆盖除
   `lockHash` 外全部字段；
2. `assertConnectionClosureLockHash()`：先 parse，再重算，失败抛错；
3. `buildConnectionClosureLock()`：把已通过 `validateConnectionDispositionClosure()` 的 receipt、
   实际 `priorConnections` 和 accepted connections 规范化成 authority lock，删除 disposition.reason；
4. `replayConnectionClosureLock()`：从当前 Book Maps 按 lock.mode 重建 deterministic candidates，
   合并并验证 lock 中 supplements，核对两个 candidate-set hash；把 durable disposition 临时补固定的
   Compiler 字符串 `reason: "authority-lock-replay"`，调用**现有**
   `validateConnectionDispositionClosure()`；最后精确核对当前 `connections.yaml`、每本 Book Map SHA、
   connections SHA、route/book closure。
5. `readConnectionClosureLock(root, routeKey)`：逐级 symlink/containment 检查、bounded parse、hash
   校验；missing 返回带 `connection_closure_lock_missing` 的明确错误；
6. `writeConnectionClosureLock(candidateRoot, routeKey, lock)`：重新 parse/hash/bounds 后使用现有
   `writeNewRegularFile`/`rewriteRegularFile` 安全原语写 canonical JSON；只由 publication
   regenerate 分支调用。

读盘入口先用 `Buffer.byteLength(raw, "utf8")` 对
`MAX_CONNECTION_CLOSURE_LOCK_BYTES` fail-closed，再 `JSON.parse`；writer 对 `canonicalJsonFile(lock)`
执行同一上限。测试覆盖超限 raw JSON，避免 generic republish 把任意大的 authority lock 全量解析。

不允许只比较 lockHash、主体数或 accepted key 集合。

- [ ] **Step 4: Run and commit**

```fish
npx vitest run packages/schema/src/connection-closure-lock.test.ts packages/compiler/src/agent-curation/connection-closure-lock.test.ts
npm test
npm run typecheck
git add packages/schema/src/connection-closure-lock.ts packages/schema/src/connection-closure-lock.test.ts packages/schema/src/index.ts packages/compiler/src/agent-curation/connection-closure-lock.ts packages/compiler/src/agent-curation/connection-closure-lock.test.ts
git commit -m "feat(schema): define the connection closure authority lock"
```

Expected: PASS。

---

## Task 3: Validate the assembled transaction candidate, read-only

验证对象是 `candidateRoot`——已组装的事务候选树。它本身就是解析好的 overlay
（逐书回落、compiled/curation 各自回落、rename 键映射全部完成），因此**不需要**任何视图解析器。

`validateStageSemantics()` 不可复用：类型限定 `awaiting_curation`（`actions.ts:465`）、
调 `finalizePromotions()`(525)、写 `anchors.lock.json` 与 `finalizeChapterDigestLocks()`(527-532)、
把 disposition artifact `rewriteRegularFile()` 成 receipt(565)。**不要动它。**

**Files:**

- Create: `packages/compiler/src/agent-curation/stage-roots.ts`
- Create: `packages/compiler/src/agent-curation/stage-roots.test.ts`
- Create: `packages/compiler/src/agent-curation/candidate-validation.ts`
- Create: `packages/compiler/src/agent-curation/candidate-validation.test.ts`
- Create: `packages/compiler/src/agent-curation/connection-validation.ts`
- Create: `packages/compiler/src/agent-curation/connection-validation.test.ts`
- Modify: `packages/compiler/src/agent-curation/actions.ts`
- Test: `packages/compiler/src/agent-curation/actions.test.ts`

- [ ] **Step 1: Write the failing validator tests**

在 `candidate-validation.test.ts` 与 `connection-validation.test.ts` 内，用 Task 1 指定的现有真实
workflow fixture 创建候选，不引用任何计划中不存在的 helper。覆盖以下精确矩阵：

| case | 调用 | 预期 |
|---|---|---|
| healthy 3-book candidate | 两个 publication validators | PASS，前后 `hashCurationTreeSnapshot()` 相同 |
| `progress.json`/`workflow-run.json` 是非法 JSON | 两个 publication validators | PASS，证明未读控制文件 |
| guide-only、无本次 receipt、继承 lock 完整 | publication connections validator | `proofKind=authority_lock` |
| multi-book 无 lock | publication connections validator | `connection_closure_lock_missing` |
| Book Map 改动且仅重算公开 SHA/hash | publication connections validator | closure replay FAIL |
| single-book | publication connections validator | `null` |
| normal connections stage、尚无 authority lock | stage connections validator | shared lock 下逐书回落 authority，用 run receipt PASS，`proofKind=run_receipt` |
| guide-only stage、无本次 receipt | stage connections validator | 用继承 lock PASS |
| 内容已变且本次 receipt 被删 | 两种 validator | FAIL，不得回退 inherited |

每个 mutation 直接在测试内用 `readFile` → 正式 Schema parse → 修改 → `canonicalJsonFile`/YAML
writer 写回；不得调用未定义的 `mutateBookMap()` 一类占位 helper。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/candidate-validation.test.ts
```

Expected: FAIL — 模块不存在。

- [ ] **Step 3: Move the shared helpers**

把 `stageRoots()`(264) 与 `snapshotInputFiles()`(291) 从 `actions.ts` 移到
`stage-roots.ts` 并导出，`actions.ts` 改为 import。纯搬迁不改行为，补直接单元测试。

- [ ] **Step 4: Implement the read-only validators**

`packages/compiler/src/agent-curation/candidate-validation.ts`。全部接收 `candidateRoot`,
只读，不写：

```ts
export type CandidateBookMapFacts = {
  readonly bookKey: string;
  readonly bookMapSha256: string;
  readonly themeCount: number;
  readonly itemCount: number;
  readonly relationCount: number;
  readonly duplicateNodeCount: number;
  readonly unsupportedRelationCount: number;
  readonly unresolvedRefCount: number;
};

export type CandidateConnectionFacts = {
  /** Null only for stage_candidate facts derived from the current run receipt before publication. */
  readonly closureLock: ConnectionClosureLock | null;
  readonly proofKind: "run_receipt" | "authority_lock";
  readonly acceptedConnectionKeys: readonly string[];
  readonly candidateCountsByBook: Readonly<Record<string, number>>;
  readonly candidateCount: number;
  readonly priorCount: number;
  readonly dispositionSubjectCount: number;
};

export type CandidateViewFacts = {
  readonly viewCount: number;
  readonly guideFieldCount: number;
  readonly unresolvedGuideRefCount: number;
};

/** Reads `curation/collections/<routeKey>/collection.yaml` from the candidate tree. */
实现并导出以下四个函数（本步骤必须提交完整函数体，不能只提交这些签名）：

- `readCandidateCollection(candidateRoot, routeKey)`：逐级无 symlink 检查后 parse `collection.yaml`；
- `readCandidateBookMaps(candidateRoot, bookKeys)`：按排序后的精确 book closure 读取并 parse Book Map；
- `validateCandidateBookMaps(candidateRoot, routeKey)`：按 `collection.bookKeys` 精确读取并 parse，每本
  返回上表全部计数；
- `validatePublicationCandidateConnections(candidateRoot, routeKey)`：multi-book 必须读 authority lock
  并完整 replay，single-book 返回 null；
- `loadStageCandidateInputs({workspaceRoot, runCurationRoot, routeKey})`：在一次 publication shared
  lock 中，collection 使用 run candidate；每本 Book Map、connections、views 按“run 有则用 run，
  否则 authority”解析，返回 frozen in-memory inputs 与 path→SHA manifest；
- `validateStageCandidateConnections({stageInputs, runRoot})`：内容不变时 replay 继承 lock，变化时
  必须校验 current run receipt 并返回 provisional facts；
- `preparePublicationCandidateConnectionClosure({candidateRoot, routeKey, runRoot, authorityRoot})`：
  返回
  `{kind:"inherited", lock}` 或 `{kind:"regenerated", lock}` 的 discriminated union；inherit 分支只读，
  regenerate 分支调用 Task 2 builder，但本函数本身不写文件；
- `validateCandidateViewsAndGuides(candidateRoot, routeKey)`：复用现有 presentation/guide resolver，
  只返回最终内容事实。
```

`connection-validation.ts` 实现唯一的候选重建与闭包重放内核：

- publication 模式只接受完整 authority lock，并调用 Task 2 的 `replayConnectionClosureLock()`；
- stage 模式先比较现有 lock 所绑定的 Book Maps/connections SHA。完全相同则重放继承 lock；否则
  必须读取当前 run 的 receipt，重算 prior authority snapshot freshness，再用 receipt + 当前候选
  计算 provisional facts；缺 receipt 必须失败；
- 两种模式共用 `rebuildConnectionCandidates()`、accepted set 校验和 candidateCountsByBook 计算，
  只允许 proof source 不同，不能复制验证器。

所有路径访问使用 `assertNoSymlinkAncestors()`（`run-store.ts:70`,已导出）做逐级祖先检查，
不只 lstat 末级。

`candidateHash` 使用**逻辑 authority path**（如 `curation/books/<book>/book-map.yaml`），而不是
run/transaction 的物理根路径；stage fallback 与 publication candidate 因而对同一内容得到同一 hash。
输入只含产品语义文件：Collection、Book Maps、Chapter Digests、connections、views/guides 与相关
compiled manifests；排除 `connection-closure.lock.json`、run receipt、quality-facts 和其他
Compiler proof/control 文件。logical path 按 code-point 排序，值为原始 bytes SHA-256，再对
path→SHA 对组调用 `hashCanonical()`。这样 publication 新写 lock 不会让 stage review 的 factsHash
无条件失效，但任何真正产品内容变化都会失效。

- [ ] **Step 5: Run and commit**

```fish
npx vitest run packages/compiler/src/agent-curation/candidate-validation.test.ts packages/compiler/src/agent-curation/connection-validation.test.ts packages/compiler/src/agent-curation/stage-roots.test.ts packages/compiler/src/agent-curation/actions.test.ts
npm test
npm run typecheck
git add packages/compiler/src/agent-curation/stage-roots.ts packages/compiler/src/agent-curation/stage-roots.test.ts packages/compiler/src/agent-curation/candidate-validation.ts packages/compiler/src/agent-curation/candidate-validation.test.ts packages/compiler/src/agent-curation/connection-validation.ts packages/compiler/src/agent-curation/connection-validation.test.ts packages/compiler/src/agent-curation/actions.ts packages/compiler/src/agent-curation/actions.test.ts
git commit -m "feat(compiler): validate the assembled transaction candidate"
```

Expected: PASS。无生产调用方。

---

## Task 4: Block the overbroad-plus-repetition combination

`computeBookMapRetrievalQuality()` 已实现、阈值齐备，**全仓无调用方**。

**实测结论**：真实数据 title 是「谈判第1章核心概念」、summary 是「本章把谈判中的关键概念组织成
可理解、可复用的判断框架。」。`title_only_restatement` 要求 summary 剩余特征 ≥80% 出现在标题里，
而「组织/理解/复用/判断/框架」都不在标题中——**它不触发**。触发的是 `overbroad_theme`
与 `repeated_boilerplate`。硬条件必须是组合式的。

**Files:**

- Modify: `packages/compiler/src/agent-curation/validate-book-maps.ts`
- Test: `packages/compiler/src/agent-curation/validate-book-maps.test.ts`

- [ ] **Step 1: Write the failing combination tests**

```ts
import { loadShippedBookMap } from "./incident-fixture.js";
import { computeBookMapRetrievalQuality } from "./book-map-retrieval-quality.js";
import { assertBookMapRetrievalQuality, HARD_RISK_RULE } from "./validate-book-maps.js";

it("blocks the shipped Book Map through overbroad + repeated_boilerplate", () => {
  expect(() => assertBookMapRetrievalQuality([loadShippedBookMap()])).toThrow(/book_map_hard_risk/);
});

it("names both halves of the combination in the error", () => {
  try {
    assertBookMapRetrievalQuality([loadShippedBookMap()]);
    throw new Error("should have thrown");
  } catch (error) {
    expect((error as Error).message).toMatch(/overbroad_theme/);
    expect((error as Error).message).toMatch(/repeated_boilerplate|repeated_node_cluster/);
  }
});

it("does not fire title_only_restatement on the real data", () => {
  // Records the measurement that drove the combination rule. Do not delete.
  const facts = computeBookMapRetrievalQuality(loadShippedBookMap());
  expect(facts.lowDistinctivenessSummaryItems.every(
    (entry) => !entry.signalCodes.includes("title_only_restatement"),
  )).toBe(true);
});

it("does not block a focused monograph whose nodes are genuinely distinct", () => {
  expect(() => assertBookMapRetrievalQuality([concentratedButDistinctMap()])).not.toThrow();
});

it("does not block a small focused book below the item threshold", () => {
  expect(() => assertBookMapRetrievalQuality([twoNodeSingleThemeMap()])).not.toThrow();
});

it("records single signals as soft facts without blocking", () => {
  const facts = assertBookMapRetrievalQuality([boilerplateOnlyMap()]);
  expect(facts[0]!.softSignalCodes).toContain("repeated_boilerplate");
  expect(facts[0]!.hardRiskTriggered).toBe(false);
});

it("states the hard rule as one exported constant", () => {
  // Widening this is a Decision 126 change, not an implementation detail.
  expect(HARD_RISK_RULE).toBe("overbroad_theme AND (repeated_node_cluster OR repeated_boilerplate)");
});
```

`concentratedButDistinctMap()`、`twoNodeSingleThemeMap()`、`boilerplateOnlyMap()` 是本测试文件内的
完整 fixture builder：从 `loadShippedBookMap()` 深拷贝后逐字段替换，最后
`bookMapSchema.parse()`；不得从不存在的 `gate-test-helpers.ts` import。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/validate-book-maps.test.ts
```

Expected: FAIL — `assertBookMapRetrievalQuality` 不存在。

- [ ] **Step 3: Implement the combination gate**

保留现有 `validateBookMapAssessments()` 不动，新增：

```ts
import {
  computeBookMapRetrievalQuality,
  LARGEST_THEME_NODE_RATIO_LIMIT,
  OVERBROAD_MIN_ITEM_COUNT,
} from "./book-map-retrieval-quality.js";
import type { BookMap } from "@bkg/schema";

/**
 * Product Decision 126: a single repetition signal only triggers review, but this combination is a
 * hard publication gate. It distinguishes the shipped failure (one theme over twelve nodes sharing
 * one summary) from a legitimate monograph whose themes are merely concentrated. Deliberately NOT
 * waivable — the Agent that produced the Book Map cannot clear its own risk.
 */
export const HARD_RISK_RULE = "overbroad_theme AND (repeated_node_cluster OR repeated_boilerplate)" as const;

export type BookMapQualityOutcome = {
  readonly bookKey: string;
  readonly hardRiskTriggered: boolean;
  readonly triggeredSignalCodes: readonly string[];
  readonly softSignalCodes: readonly string[];
};

export function assertBookMapRetrievalQuality(maps: readonly BookMap[]): readonly BookMapQualityOutcome[] {
  const outcomes: BookMapQualityOutcome[] = [];
  const blocked: string[] = [];
  for (const map of maps) {
    const facts = computeBookMapRetrievalQuality(map);
    const overbroad = facts.itemCount >= OVERBROAD_MIN_ITEM_COUNT
      && facts.largestThemeNodeRatio > LARGEST_THEME_NODE_RATIO_LIMIT;
    const repeatedCluster = facts.repeatedNodeClusters.length > 0;
    const repeatedBoilerplate = facts.lowDistinctivenessSummaryItems
      .some((entry) => entry.signalCodes.includes("repeated_boilerplate"));
    const triggered: string[] = [];
    if (overbroad) triggered.push("overbroad_theme");
    if (repeatedCluster) triggered.push("repeated_node_cluster");
    if (repeatedBoilerplate) triggered.push("repeated_boilerplate");
    const hardRiskTriggered = overbroad && (repeatedCluster || repeatedBoilerplate);
    outcomes.push({
      bookKey: facts.bookKey,
      hardRiskTriggered,
      triggeredSignalCodes: triggered.sort(),
      softSignalCodes: [...new Set(facts.lowDistinctivenessSummaryItems.flatMap((entry) => entry.signalCodes))].sort(),
    });
    if (hardRiskTriggered) blocked.push(`${facts.bookKey}: ${triggered.sort().join(" + ")}`);
  }
  if (blocked.length > 0) {
    throw new Error(
      `book_map_hard_risk：以下 Book Map 必须按真实语义重新划分主题、并让节点摘要相互区分之后才能`
      + ` 发布（规则：${HARD_RISK_RULE}）—— ${blocked.join("；")}`,
    );
  }
  return outcomes;
}
```

**不新增任何 Agent 产物**,`stagePlan()` / `stageRoots()` 与 transfer 合同不改。

- [ ] **Step 4: Run and commit**

```fish
npx vitest run packages/compiler/src/agent-curation/validate-book-maps.test.ts
npm test
npm run typecheck
git add packages/compiler/src/agent-curation/validate-book-maps.ts packages/compiler/src/agent-curation/validate-book-maps.test.ts
git commit -m "feat(compiler): block overbroad Book Maps with repeated placeholder nodes"
```

Expected: PASS。接线在 Task 7。

---

## Task 5: Detect asymmetric isolation

全 Collection 都为零 → 证据确实不足，合法（Decision 127）；其他书有关系而某一本为零 →
**不对称**,硬阻断，无 waiver。

`release-gate.ts:144` 的 `cross_book_edge_count_below_floor` 是**独立且既有**的门槛：
「不被不对称检查阻断」不等于「一定能发布」。

**Files:**

- Create: `packages/compiler/src/agent-curation/book-participation.ts`
- Create: `packages/compiler/src/agent-curation/book-participation.test.ts`

- [ ] **Step 1: Write the failing asymmetry tests**

```ts
import { loadShippedOutcome } from "./incident-fixture.js";
import { computeBookParticipation } from "./book-participation.js";

const CANDIDATES = { advantage: 42, harvard: 40, negotiation: 12 };

it("reproduces the shipped asymmetric isolation", () => {
  const outcome = loadShippedOutcome();
  const result = computeBookParticipation({
    collectionBookKeys: outcome.collectionBookKeys,
    acceptedConnections: outcome.acceptedConnections,
    candidateCountsByBook: CANDIDATES,
  });
  expect(result.byBook).toEqual({ advantage: 11, harvard: 11, negotiation: 0 });
  expect(result.isolatedBookKeys).toEqual(["negotiation"]);
  expect(result.asymmetric).toBe(true);
});

it("keeps a collection-wide zero legal (Decision 127)", () => {
  const result = computeBookParticipation({
    collectionBookKeys: ["advantage", "harvard"],
    acceptedConnections: [],
    candidateCountsByBook: { advantage: 3, harvard: 3 },
  });
  expect(result.isolatedBookKeys).toEqual(["advantage", "harvard"]);
  expect(result.asymmetric).toBe(false);
});

it("reports no isolation for a single-book Collection", () => {
  const result = computeBookParticipation({
    collectionBookKeys: ["advantage"], acceptedConnections: [], candidateCountsByBook: { advantage: 0 },
  });
  expect(result.isolatedBookKeys).toEqual([]);
  expect(result.asymmetric).toBe(false);
});

it("rejects candidate counts whose keys do not match collectionBookKeys exactly", () => {
  expect(() => computeBookParticipation({
    collectionBookKeys: ["advantage", "harvard"], acceptedConnections: [],
    candidateCountsByBook: { advantage: 1 },
  })).toThrow(/candidateCountsByBook/);
  expect(() => computeBookParticipation({
    collectionBookKeys: ["advantage"], acceptedConnections: [],
    candidateCountsByBook: { advantage: 1, harvard: 1 },
  })).toThrow(/candidateCountsByBook/);
});

it("rejects a negative or non-integer candidate count", () => {
  expect(() => computeBookParticipation({
    collectionBookKeys: ["advantage"], acceptedConnections: [], candidateCountsByBook: { advantage: -1 },
  })).toThrow(/candidateCountsByBook/);
});

it("rejects an endpoint book outside collectionBookKeys", () => {
  const outcome = loadShippedOutcome();
  expect(() => computeBookParticipation({
    collectionBookKeys: ["advantage"],
    acceptedConnections: [outcome.acceptedConnections[0]!],
    candidateCountsByBook: { advantage: 1 },
  })).toThrow(/harvard/);
});

it("offers no waiver parameter at all", () => {
  const result = computeBookParticipation({
    collectionBookKeys: ["advantage"], acceptedConnections: [], candidateCountsByBook: { advantage: 0 },
  });
  expect(Object.keys(result).sort()).toEqual(["asymmetric", "byBook", "candidateCountsByBook", "isolatedBookKeys"]);
});
```

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/book-participation.test.ts
```

Expected: FAIL — 模块不存在。

- [ ] **Step 3: Implement participation with validation**

```ts
import { parseScopedRef } from "@bkg/schema";
import type { Connection } from "@bkg/schema";

export type BookParticipation = {
  readonly byBook: Readonly<Record<string, number>>;
  readonly candidateCountsByBook: Readonly<Record<string, number>>;
  readonly isolatedBookKeys: readonly string[];
  /**
   * True when SOME book has relations and another has none. Decision 127 keeps a collection-wide
   * zero legal — an honest "evidence is thin" outcome — but an asymmetric distribution almost
   * always means one book's input is defective.
   */
  readonly asymmetric: boolean;
};

export function computeBookParticipation(input: {
  readonly collectionBookKeys: readonly string[];
  readonly acceptedConnections: readonly Pick<Connection, "key" | "from" | "to">[];
  readonly candidateCountsByBook: Readonly<Record<string, number>>;
}): BookParticipation {
  // Validate rather than pass through: these numbers end up in a failure message a person acts on,
  // and must be recomputed from the candidate set, never copied from a receipt.
  const expected = [...input.collectionBookKeys].sort();
  const actual = Object.keys(input.candidateCountsByBook).sort();
  if (expected.length !== actual.length || expected.some((key, index) => key !== actual[index])) {
    throw new Error("candidateCountsByBook 的 key 必须与 collectionBookKeys 精确一致");
  }
  for (const [bookKey, count] of Object.entries(input.candidateCountsByBook)) {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(`candidateCountsByBook.${bookKey} 必须是非负安全整数：${count}`);
    }
  }

  const byBook: Record<string, number> = Object.fromEntries(
    input.collectionBookKeys.map((bookKey) => [bookKey, 0]),
  );
  for (const connection of input.acceptedConnections) {
    const scopes = new Set([parseScopedRef(connection.from).scope, parseScopedRef(connection.to).scope]);
    for (const scope of scopes) {
      if (!(scope in byBook)) {
        throw new Error(`关系 ${connection.key} 的端点书 ${scope} 不在 collectionBookKeys 中`);
      }
      byBook[scope] += 1;
    }
  }
  const isolatedBookKeys = input.collectionBookKeys.length < 2
    ? []
    : input.collectionBookKeys.filter((bookKey) => byBook[bookKey] === 0).sort();
  const someBookHasRelations = input.collectionBookKeys.some((bookKey) => byBook[bookKey]! > 0);
  return {
    byBook,
    candidateCountsByBook: input.candidateCountsByBook,
    isolatedBookKeys,
    asymmetric: isolatedBookKeys.length > 0 && someBookHasRelations,
  };
}
```

- [ ] **Step 4: Run and commit**

```fish
npx vitest run packages/compiler/src/agent-curation/book-participation.test.ts
npm test
npm run typecheck
git add packages/compiler/src/agent-curation/book-participation.ts packages/compiler/src/agent-curation/book-participation.test.ts
git commit -m "feat(compiler): detect asymmetric book isolation"
```

Expected: PASS。接线在 Task 7。

---

## Task 6: Compute every quality fact in the Compiler

`validateQualityReview()`（`validate-quality.ts:11`）今天只验 Schema、注册表一致、
和 **Agent 自报的 `passed` 全为 true**。全仓唯一交叉验证过计数的是 `actions.ts:583` 的
`theme-summary-grounding`——18 项里 1 项。

**Files:**

- Create: `packages/compiler/src/agent-curation/quality-inputs.ts`
- Create: `packages/compiler/src/agent-curation/quality-facts.ts`
- Create: `packages/compiler/src/agent-curation/quality-facts.test.ts`
- Create: `packages/schema/src/curation-quality-facts.ts`
- Create: `packages/schema/src/curation-quality-facts.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: Split I/O from computation**

上一版「测试按同步调用、接线处却 `await`」的矛盾必须消除：

实现 `collectQualityInputs()`（async I/O）和 `computeQualityFacts()`（纯函数），不得只留下 API
声明。前者接收下面的 discriminated input；后者只接收 `QualityInputs`，不得读取文件、时钟或
环境变量：

```ts
type CollectQualityInput =
  | {
      readonly mode: "stage_candidate";
      readonly workspaceRoot: string;
      readonly runCurationRoot: string;
      readonly runRoot: string;
      readonly routeKey: string;
      readonly profile: CurationProfile;
    }
  | {
      readonly mode: "publication_candidate";
      readonly candidateRoot: string;
      readonly runRoot: string | null;
      readonly routeKey: string;
      readonly profile: CurationProfile;
    };
```

```ts
export type QualityInputs = {
  readonly profile: CurationProfile;
  readonly collectionBookKeys: readonly string[];
  readonly bookMapFacts: readonly CandidateBookMapFacts[];   // Task 3
  readonly bookMapQuality: readonly BookMapQualityOutcome[]; // Task 4
  readonly connections: CandidateConnectionFacts | null;     // Task 3
  readonly participation: BookParticipation | null;          // Task 5
  readonly views: CandidateViewFacts;                        // Task 3
  readonly chapterCoverage: readonly { bookKey: string; parsedChapterCount: number; coveredChapterCount: number }[];
  readonly scanHits: Readonly<Record<"raw_text" | "forbidden_path" | "prompt_injection" | "domain_hardcoding", number>>;
  readonly portableQuoteGraphemes: number;
  readonly processAudit: ProcessAuditInputs | null;
  /** hashCanonical of canonical logical product paths→sha256, sorted; excludes proof/control files. */
  readonly candidateHash: string;
};

export type ProcessAuditInputs = {
  readonly promotionAssessmentCount: number;
  readonly expectedPromotionAssessmentCount: number;
  readonly finalizationReceiptBookKeys: readonly string[];
  readonly changedBookKeys: readonly string[];
  readonly danglingConvergenceRefCount: number;
  readonly invalidIdentityTransitionCount: number;
  readonly promotionCountsByBook: Readonly<Record<string, number>>;
  readonly themeSummaryAssessmentCount: number;
  readonly expectedThemeSummaryAssessmentCount: number;
};
```

stage 分支先调用 Task 3 的 `loadStageCandidateInputs()`，不能直接把 `runCurationRoot` 当成完整
Collection。`collectQualityInputs()` 不用 `pathExists(runRoot)` 作为总开关。它逐项判断过程审计输入是否适用：
publication delta 无变化时 finalization 为 `not_applicable`；guide-only 未运行 promotion 时相应项为
`not_applicable`；应当存在但文件缺失时是 **failed**，不是 `not_applicable`。stage 模式调用
`validateStageCandidateConnections()`；publication 模式调用
`validatePublicationCandidateConnections()`。这避免 normal build 在 authority lock 产生前被错杀。

- [ ] **Step 2: Define the per-id contract**

22 个 id 分两类。**产品不变量**只依据候选树，永远不看 `curationScope` / `requiredStages` /
`progress.json`;**过程审计**依据 run 私有产物，generic republish 没有 runRoot 时标
`not_applicable`。

产品不变量：

| id | 复用的计算 | actualCount | passed 条件 |
|---|---|---|---|
| `chapter-coverage` | `chapterCoverage`,同 `release-gate.ts:125` 的投影口径 | 已覆盖章节数 | 等于 `parsedChapterCount` |
| `book-map-retrieval-quality` | Task 4 `assertBookMapRetrievalQuality` | 软信号数 | 无 `hardRiskTriggered` |
| `duplicate-nodes` | Task 3 `validateCandidateBookMaps` | 重复 key 数 | 为 0 |
| `unsupported-relations` | 同上 | 缺证据书内关系数 | 为 0 |
| `unresolved-refs` | 同上 + `validateCandidateViewsAndGuides` | 未解析引用数 | 为 0 |
| `connection-candidate-count` | Task 3 的 stage/publication connection validator 共用内核 | 候选数 | 恒 true |
| `connection-disposition-closure` | 同上 | **候选数 + prior 数** | closure lock 校验通过 |
| `connection-accepted-set` | 同上 | accepted 数 | 与 closure lock 精确一致 |
| `book-relation-participation` | Task 5 `computeBookParticipation` | 孤立书数 | `asymmetric === false` |
| `profile-caps` | `bookMapFacts` + profile | 触顶项数 | 均未超上限 |
| `guide-completeness` | `validateCandidateViewsAndGuides` | guide 字段数 | 全部有来源 |
| `portable-quote-budget` | `portableQuoteGraphemes` | 引用字符数 | ≤ 预算 |
| `raw-text-leakage` / `forbidden-paths` / `prompt-injection-shapes` / `domain-hardcoding-scan` | 候选树扫描 | 命中数 | 为 0 |

`chapter-coverage` **是产品不变量**——它的输入是最终 manifests 与 digests，
`release-gate.ts:125` 本来就按投影内容检查它，归入过程审计是错的。

`connection-*` 与 `book-relation-participation` 的适用性来自 `collectionBookKeys.length > 1`。

过程审计（generic republish 的 `runRoot === null` 时 `not_applicable`；有 run 时按逐项适用性判断）：

| id | 输入 | actualCount | passed 条件 |
|---|---|---|---|
| `promotion-assessments` | `promotion-assessments/` | assessment 条数 | 每个 Digest 语义单元恰好一条 |
| `finalization-completeness` | `promotion-finalizations/` | receipt 条数 | 等于 publication delta 中变化的书数 |
| `eligibility-selection-convergence` | assessments + Book Maps | 收敛组数 | 无悬空 convergence 引用 |
| `identity-transitions` | `identity.lock.json` | 变更条数 | 全部有合法前驱 |
| `promotion-counts` | Book Maps + profile | 各书节点数 | 均 ≤ profile 上限 |
| `theme-summary-grounding` | `theme-summary-assessments.json` | 已验证条数 | 覆盖全部主题 |

扫描类四项的根是 `candidateRoot/curation`,排除二进制文件，单文件读取上限沿用
`MAX_CURATION_STAGE_INPUT_BYTES`。

- [ ] **Step 3: Write the failing tests**

```ts
import { qualityCheckIdSchema } from "@bkg/schema";
import { computeQualityFacts, QUALITY_FACT_IDS, PRODUCT_INVARIANT_IDS } from "./quality-facts.js";

it("produces a fact for every registered check id", () => {
  for (const id of qualityCheckIdSchema.options) {
    expect(QUALITY_FACT_IDS, `缺少 Compiler 事实：${id}`).toContain(id);
  }
});

it("keeps product invariants applicable without run-private artifacts", () => {
  const facts = computeQualityFacts({ ...baseQualityInputs(), processAudit: null });
  for (const id of PRODUCT_INVARIANT_IDS) {
    expect(facts.byId[id]!.applicability, id).toBe("applicable");
  }
  expect(facts.byId["promotion-assessments"]!.applicability).toBe("not_applicable");
});

it("classifies chapter-coverage as a product invariant", () => {
  expect(PRODUCT_INVARIANT_IDS).toContain("chapter-coverage");
});

it("counts disposition subjects as candidates plus priors", () => {
  const facts = computeQualityFacts(baseQualityInputs({ candidateCount: 47, priorCount: 11 }));
  expect(facts.byId["connection-disposition-closure"]!.actualCount).toBe(58);
  expect(facts.byId["connection-candidate-count"]!.actualCount).toBe(47);
});

it("fails book-relation-participation only on asymmetric isolation", () => {
  expect(computeQualityFacts(asymmetricQualityInputs()).byId["book-relation-participation"]!.passed).toBe(false);
  expect(computeQualityFacts(allZeroQualityInputs()).byId["book-relation-participation"]!.passed).toBe(true);
});

it("marks connection checks not_applicable for a single-book Collection", () => {
  expect(computeQualityFacts(singleBookQualityInputs()).byId["connection-disposition-closure"]!.applicability)
    .toBe("not_applicable");
});

it("computes factsHash over byId and candidateHash, excluding itself", () => {
  const facts = computeQualityFacts(baseQualityInputs());
  expect(facts.factsHash).toBe(hashCanonical({ byId: facts.byId, candidateHash: facts.candidateHash }));
});
```

`baseQualityInputs()`、`asymmetricQualityInputs()`、`allZeroQualityInputs()`、
`singleBookQualityInputs()` 全部定义在 `quality-facts.test.ts` 内，返回完整 `QualityInputs`；
`baseQualityInputs()` 的 override 参数是
`Partial<Pick<CandidateConnectionFacts, "candidateCount" | "priorCount">>`，不能靠 cast 忽略新增字段。

- [ ] **Step 4: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/quality-facts.test.ts
```

Expected: FAIL — 模块不存在。

- [ ] **Step 5: Implement**

```ts
import { qualityCheckIdSchema } from "@bkg/schema";
import type { z } from "zod";

export type QualityCheckId = z.infer<typeof qualityCheckIdSchema>;

export type QualityFact = {
  readonly id: QualityCheckId;
  readonly applicability: "applicable" | "not_applicable";
  readonly actualCount: number;
  readonly passed: boolean;
  /** Machine evidence: the artifact paths and counts this fact was derived from. */
  readonly evidence: string;
};

export type QualityFacts = {
  readonly schemaVersion: 1;
  readonly byId: Readonly<Record<QualityCheckId, QualityFact>>;
  readonly candidateHash: string;
  /** hashCanonical({ byId, candidateHash }) — deliberately excludes itself. */
  readonly factsHash: string;
};

/** Every applicable fact must pass. Raised uniformly by both the stage gate and the final gate. */
export function assertQualityFactsPass(facts: QualityFacts): void {
  const failed = Object.values(facts.byId).filter(
    (fact) => fact.applicability === "applicable" && !fact.passed,
  );
  if (failed.length > 0) {
    throw new Error(
      `quality_facts_failed：${failed.map((fact) => `${fact.id}(${fact.evidence})`).join("；")}`,
    );
  }
}
```

`packages/schema/src/curation-quality-facts.ts` 定义并导出 strict 的持久化 Schema：

```ts
function canonicalKeyList(keys: readonly string[]): string {
  return JSON.stringify([...keys].sort());
}

export const qualityFactSchema = z.object({
  id: qualityCheckIdSchema,
  applicability: z.enum(["applicable", "not_applicable"]),
  actualCount: z.number().int().nonnegative(),
  passed: z.boolean(),
  evidence: z.string().min(1).max(1000),
}).strict();

export const qualityFactsSchema = z.object({
  schemaVersion: z.literal(1),
  byId: z.record(qualityCheckIdSchema, qualityFactSchema),
  candidateHash: sha256Schema,
  factsHash: sha256Schema,
}).strict().superRefine((value, ctx) => {
  const expected = [...qualityCheckIdSchema.options].sort();
  const actual = Object.keys(value.byId).sort();
  if (canonicalKeyList(actual) !== canonicalKeyList(expected)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["byId"], message: "byId 必须精确覆盖全部 quality check id" });
  }
  for (const [id, fact] of Object.entries(value.byId)) {
    if (fact.id !== id) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["byId", id], message: "fact.id 与 record key 不一致" });
    if (fact.applicability === "not_applicable" && (!fact.passed || fact.actualCount !== 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["byId", id], message: "not_applicable 必须 passed=true 且 actualCount=0" });
    }
  }
});
```

`factsHash` 由 Compiler 的 `hashCanonical({ byId, candidateHash })` 计算并在读写两端验证；Schema 测试覆盖
缺 id、额外 id、record key 与 fact.id 不一致、错误 `not_applicable`、额外顶层字段。

`not_applicable` 的 `passed` 恒 true、`actualCount` 为 0，但 `applicability` 明确标注。

- [ ] **Step 6: Run and commit**

```fish
npx vitest run packages/compiler/src/agent-curation/quality-facts.test.ts packages/schema/src/curation-quality-facts.test.ts
npm test
npm run typecheck
git add packages/compiler/src/agent-curation/quality-inputs.ts packages/compiler/src/agent-curation/quality-facts.ts packages/compiler/src/agent-curation/quality-facts.test.ts packages/schema/src/curation-quality-facts.ts packages/schema/src/curation-quality-facts.test.ts packages/schema/src/index.ts
git commit -m "feat(compiler): compute every quality fact with a defined contract"
```

Expected: PASS。接线在 Task 7。

---

## Task 7: Atomically activate every publication path under the write lock

Tasks 1–6 全部无生产调用方。本 task 在**一个 commit** 内完成接线、closure lock 生成、
三处 progress 守卫替换、`curationScope` 收口、Schema 切换与产品规格修订。

**权威验证位置**（清点 §9）：`workflow-publication.ts` 的 `writeNonReceiptCandidateFiles`
末尾——候选 compiled/curation 全部字节已就位、`finishPublish` 未开始、precommit CAS 之前。
代码自带注释确认此处失败是安全的。

**Files:**

- Modify: `packages/compiler/src/workflow/workflow-publication.ts`
- Test: `packages/compiler/src/workflow/workflow-publication.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/publication/overlay.ts`
- Test: `packages/compiler/src/publication/overlay.test.ts`
- Test: `packages/compiler/src/publication/publish.test.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.ts`
- Test: `packages/compiler/src/publication/authority-inventory.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Test: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/agent-curation/actions.ts`
- Test: `packages/compiler/src/agent-curation/actions.test.ts`
- Test: `packages/compiler/src/agent-curation/security.test.ts`
- Modify: `packages/schema/src/curation-quality-review.ts`
- Test: `packages/schema/src/curation-quality-review.test.ts`
- Modify: `packages/schema/src/curation-quality-facts.ts`
- Test: `packages/schema/src/curation-quality-facts.test.ts`
- Modify: `packages/compiler/src/agent-curation/validate-quality.ts`
- Test: `packages/compiler/src/agent-curation/validate-quality.test.ts`
- Modify: `packages/compiler/src/agent-curation/stage-roots.ts`
- Modify: `packages/compiler/src/agent-curation/descriptor.ts`
- Test: `packages/compiler/src/agent-curation/descriptor.test.ts`
- Test: `packages/compiler/src/agent-curation/generic-flow.e2e.test.ts`
- Modify: `.agents/skills/curate-book-collection/references/contract.json`
- Modify: `.agents/skills/curate-book-collection/references/quality-rubric.md`
- Modify: `.agents/skills/curate-book-collection/references/stages.md`
- Test: `packages/compiler/src/agent-curation/skill-content-contract.test.ts`
- Modify: `docs/product/product-spec.md`
- Test: `packages/compiler/src/p1c3-product-contract.test.ts`

- [ ] **Step 1: Write the failing bypass tests**

在 `security.test.ts`、`workflow-publication.test.ts` 与 `publication/overlay.test.ts` 追加下面的
真实路径测试。setup 必须直接组合 `gate-4-fixtures.ts` 的
`bootstrapPublishedCollection()`、`resolveUpdateRunToReadyToPublish()`、
`readReadyToPublishRun()` 与从 `gate-4.test.ts:69` 移入 fixture 的 `realPublishDeps()`；调用真实签名
`finalizeReadyWorkflowRun(workspaceRoot, run, deps)` 或 `runPublish(...)`，不得发明 seed API。

| 攻击/流程 | 预期 |
|---|---|
| 删除 `progress.json` + 事故 Book Map | `book_map_hard_risk` |
| 删除 `progress.json` + stale prior authority | closure/prior stale |
| Book Map 有 publication delta 但清空 commitments | promotion/finalization fail |
| 把 run `curationScope` 伪造成 `view_guides` | 产品不变量仍触发 |
| healthy connections workflow publish | authority 出现可 parse、可 replay 的新 lock，sourceRunId 正确 |
| guide-only update，无 current receipt | 发布成功且 authority lock 原始 bytes 前后一致 |
| guide-only 但 Book Map/connections 被改 | fail，不得继承 |
| changed connections 删除 current receipt | `connection disposition receipt required` |
| generic `runPublish()`：authority Book Map 改动并重算 lock 所有公开 SHA/hash | closure replay fail |
| generic `runPublish()`：healthy frozen authority | PASS |

所有篡改都用正式 Schema parse 后写回；“重算所有公开 SHA/hash”测试必须同时更新
`bookMapSha256`、`connectionsSha256` 与 `lockHash`，证明最终安全性来自可重放语义而非摘要 hash。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/security.test.ts
```

Expected: FAIL。

- [ ] **Step 3: Add the in-transaction gate**

在 `writeNonReceiptCandidateFiles` 的**末尾**（清点 §9 第 5 步之后、`finishPublish` 之前）插入：

```ts
// Everything that will be published is assembled at this point and nothing has touched the
// transaction journal yet, so a failure here safely discards the candidate. This is the only place
// where "what we validated" and "what we publish" are the same bytes.
const collection = await readCandidateCollection(candidateRoot, effectiveTargetRouteKey);
await validateCandidateBookMaps(candidateRoot, effectiveTargetRouteKey);
assertBookMapRetrievalQuality(await readCandidateBookMaps(candidateRoot, collection.bookKeys));

const closureOutcome = await preparePublicationCandidateConnectionClosure({
  candidateRoot,
  routeKey: effectiveTargetRouteKey,
  runRoot: runOwnRoot,
  authorityRoot,
});
if (closureOutcome.kind === "regenerated") {
  await writeConnectionClosureLock(
    candidateRoot,
    effectiveTargetRouteKey,
    closureOutcome.lock,
  );
}
// inherited: replay passed and the file already present in candidateRoot is left byte-for-byte
// unchanged. There is deliberately no write in this branch.

const inputs = await collectQualityInputs({
  mode: "publication_candidate",
  candidateRoot,
  routeKey: effectiveTargetRouteKey,
  profile: collection.curationProfile,
  runRoot: runOwnRoot,
});
assertQualityFactsPass(computeQualityFacts(inputs));
```

`preparePublicationCandidateConnectionClosure()` 返回严格二选一：

- `inherited`：现有 lock 的 route/book/SHA 全部绑定当前候选，且完整 replay 通过；不读本次 receipt，
  不写 lock；
- `regenerated`：候选 Book Maps 或 connections 与旧 lock 不同。此时 current run receipt 必须存在，
  receipt hash 与 prior-authority snapshot 必须仍新鲜；重建候选并完整调用
  `validateConnectionDispositionClosure()` 后才构造新 lock。receipt 缺失或陈旧直接失败。

它不得用“run 目录存在”判断 receipt 是否适用，也不得把 `priorAuthoritySnapshotHash` 写进 durable
lock；lock 保存当时真正参与 closure 的 `priorConnections` 历史快照。

closure lock 写进 `candidateRoot/curation/collections/<routeKey>/`,随
`collection-curation` 目录目标自动提升（清点 §10），**不需要**修改
`computeWorkflowTransactionTargets`。

- [ ] **Step 4: Replace all three progress guards**

1. `compile/cli.ts:793` —— 删除 `pathExists(progress.json)` 守卫。该处保留为**提前报错**
   （更早给出可读错误），但**不再是信任根**——权威判定已在事务内。
2. `workflow-publication.ts:258-283` —— 删除发布前那个依赖 progress、并无条件读取 current receipt 的
   `assertConnectionDispositionAuthoritySnapshot()` 调用。prior freshness 已合并到上面的
   regenerate 分支；inherit 分支不应读取 receipt。删除
   `if (!(await pathExists(progressPath))) return;` 与
   `if (!progress.requiredStages.includes("connections")) return;`,但**不要**改成
   `collection.bookKeys.length > 1` 后无条件读取 receipt。
3. `workflow-publication.ts:623-626` —— 删除
   `pathExists(progressPath) && progress.requiredStages.includes("book-maps")`。
   改为 **publication delta** 判据：对比候选树与 authority，算出哪些 Book Map 新增或字节变化，
   对**这些**书要求恰好一份 promotion commitment 与 finalization receipt；
   guide-only 的变化集为空，期望集合自然为空。**不得**用「commitments 是否存在」
   决定「commitments 是否必需」。

- [ ] **Step 5: Close the curationScope downgrade**

`validate-quality.ts:7` 的 `requiredQualityChecks(scope, requiredStages)` 只保留决定
**过程审计**项的作用。产品不变量的 required 集合恒为 `PRODUCT_INVARIANT_IDS`,与 scope 无关：

```ts
// A forged `curationScope: "view_guides"` used to reduce eighteen checks to five. Product
// invariants are properties of the published artifact, so scope may only affect process audits.
const required = [...PRODUCT_INVARIANT_IDS, ...processAuditChecksFor(scope, requiredStages)];
```

- [ ] **Step 6: Switch the quality review contract to v3**

`qualityReviewSchema` 的数字 `schemaVersion` 从 `1` 升到 `2`：删除 `curationScope`、
`requiredStages`、`requiredQualityChecks`、`candidateHash`、`checks` 与顶层 `passed`。新 strict shape
只有 `schemaVersion`、`profile`、`factsHash`、`notes`；Agent 不再复述 Compiler 已知控制字段：

```ts
    factsHash: sha256Schema,
    notes: sortedUniqueArray(
      z.object({ id: qualityCheckIdSchema, details: z.string().min(1).max(500) }).strict(),
      (entry) => entry.id,
    ),
```

`notes` 按 id 排序去重，**不要求**覆盖全部 applicable id——它是解释，不是判定。
`validateQualityReview()` 要求 `review.factsHash === facts.factsHash`,并调用
`assertQualityFactsPass(facts)`。

`qualityCheckIdSchema` 增加四个 id：`connection-candidate-count`、`connection-accepted-set`、
`book-relation-participation`、`book-map-retrieval-quality`。
`QUALITY_REVIEW_CONTRACT_VERSION` 从 `"2.0.0"` 升到 `"3.0.0"`,
`descriptor.ts` 与 `contract.json` 的 `qualityReview` 同步为 `3.0.0`。

**质量事实数据流**：`prepare-stage quality-review` 时 Compiler 写
`.work/collections/<runId>/agent-curation/requests/quality-facts.json`,
加入 `stageRoots("quality-review").inputs`,artifact kind 复用**既有的** `coverage_report`
（清点 §7，**不需要**新增枚举成员）。Agent 只提交 `notes` 与 `factsHash`。
`completeStage` 与事务内 Gate 都**重新计算**,不信任落盘副本。
对于同一个 run，事务内重算必须与 stage review 的 `factsHash` 一致；由于 candidateHash 使用逻辑
产品路径并排除 Compiler proof 文件，新生成的 closure lock 不会制造假漂移。若产品内容或过程
审计事实真的改变，final Gate 以 stale quality review 失败并要求重做 quality-review。

`prepare-stage quality-review` 必须使用
`{ mode: "stage_candidate", workspaceRoot, runCurationRoot: run.curationRoot, runRoot, routeKey,
profile }`。新 build/connections run 没有 authority lock 是正常
状态，必须用 run-private receipt 产生 provisional facts；guide-only 则重放继承 lock。不得在这里
调用 publication-only validator。

- [ ] **Step 7: Wire the generic republish path**

在 `publication/overlay.ts:runPublicationOverlayUnderLock()` 中，`loadedAuthority` 完成且
`assertAuthorityInventoryUnchanged(inventoryBefore, inventoryAfterLoad)` 通过之后、任何
`finishPublish()` 调用之前，调用：

```ts
await assertAuthorityPublicationInvariants({
  workspaceRoot,
  loadedAuthority,
  inventory: inventoryAfterLoad,
});
```

实现必须通过现有 `InventoryReader` 读取冻结 inventory 中每个 route 的 Book Maps、chapter coverage、
views/guides 与安全扫描输入；multi-book route 还读取 `connections.yaml` 和 closure lock 并调用 Task 2
replay，随后运行与 workflow 相同的产品不变量（过程审计项为 N/A）。generic publication candidate
只含 dist/identity 文件，**不得**假装从它读取完整 curation。测试覆盖 lock 缺失、authority Book Map
漂移、connections 漂移、事故 Book Map，以及 healthy republish。

先在 `captureAuthorityInventory()` 的每个 collection 目录文件清单中加入
`connection-closure.lock.json`（允许 missing 状态被记录）；否则 `InventoryReader` 永远读不到新文件，
即使磁盘上存在。`authority-inventory.test.ts` 必须断言 lock 字节变化会改变 `inventoryHash`，并且
reader 能返回冻结的旧 bytes 而不是读取实时文件。

- [ ] **Step 8: Amend Product Decisions 122, 126, 127**

```markdown
126. Book Map 质量先由 Compiler 产生风险事实。**单个**重复信号只触发 review；但「过宽主题
     且（重复节点簇 或 泛化摘要）」这个**组合**是发布硬门禁，不可豁免。复核若由生成该 Book Map
     的同一个 Agent 发出等于没有门禁；组合条件排除了主题确实集中、节点内容各异的专著。
127. ……零条 accepted relation 在**全 Collection 都为零**且覆盖完整时仍是合法结果；是否真的能发布
     另受 `releasePolicy.minCrossBookEdgeCount` 约束。**不对称孤立**是发布硬门禁，不提供 waiver。
     关系闭包结论固化为 Collection authority 文件 `connection-closure.lock.json`,由 Compiler 在
     publication write lock 内、已组装的 transaction candidate 之上生成；guide-only 更新逐字节
     继承，多书 Collection 缺失该文件时 fail-closed。
```

Decision 122 切换清单加入 `qualityReviewSchema.schemaVersion` 1→2、
`QUALITY_REVIEW_CONTRACT_VERSION` `2.0.0`→`3.0.0`、以及新增 authority 文件
`connection-closure.lock.json`。数字 Schema 版本与语义合同版本是两个字段，不混写成“Schema v3”。
本项目仍在开发阶段，不提供 legacy multi-book lock 自动兼容或伪 backfill：旧 authority 缺 lock 时
明确提示运行一次 connections recuration，由真实候选/receipt 生成证明；single-book 不受影响。
`p1c3-product-contract.test.ts` 断言 126 含「组合」「不可豁免」,127 含「不对称孤立」、
`minCrossBookEdgeCount` 与 `connection-closure.lock.json`,且规格中不存在
`acknowledgedIsolatedBookKeys`。

- [ ] **Step 9: Wire the stage gate and Skill docs**

`actions.ts` 的 book-maps 语义验证分支末尾调用 `assertBookMapRetrievalQuality()`——
让 Agent 在 stage 阶段就拿到可读反馈，而不是等到发布才失败。
`stages.md` 的 quality-review 行加入 `quality-facts.json` 输入；`quality-rubric.md` 删除
「Agent 填写数量」表述，写明 Agent 只提交 `notes`,并写明单一主题吞掉全部节点且节点摘要雷同
是必须修正的硬性问题。`connection-closure.lock.json` **不得**出现在任何 Agent declared outputs。

- [ ] **Step 10: Run everything and commit atomically**

```fish
uv run --with pyyaml /Users/yijing/.codex/skills/.system/skill-creator/scripts/quick_validate.py .agents/skills/curate-book-collection
npx vitest run packages/compiler/src/workflow/workflow-publication.test.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/publication/overlay.test.ts packages/compiler/src/publication/publish.test.ts packages/compiler/src/publication/authority-inventory.test.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/agent-curation/security.test.ts packages/compiler/src/agent-curation/actions.test.ts packages/schema/src/curation-quality-review.test.ts packages/schema/src/curation-quality-facts.test.ts packages/compiler/src/agent-curation/validate-quality.test.ts packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/agent-curation/skill-content-contract.test.ts packages/compiler/src/agent-curation/generic-flow.e2e.test.ts packages/compiler/src/p1c3-product-contract.test.ts
npm test
npm run typecheck
npm run lint
npm run build
git add packages/compiler/src/workflow/workflow-publication.ts packages/compiler/src/workflow/workflow-publication.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/publication/overlay.ts packages/compiler/src/publication/overlay.test.ts packages/compiler/src/publication/publish.test.ts packages/compiler/src/publication/authority-inventory.ts packages/compiler/src/publication/authority-inventory.test.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/agent-curation packages/schema/src/curation-quality-review.ts packages/schema/src/curation-quality-review.test.ts packages/schema/src/curation-quality-facts.ts packages/schema/src/curation-quality-facts.test.ts docs/product/product-spec.md packages/compiler/src/p1c3-product-contract.test.ts .agents/skills/curate-book-collection
git commit -m "feat(compiler): validate and seal the publication candidate in-transaction"
```

Expected: PASS。

---

## Final acceptance checklist

- [ ] workflow 权威验证发生在 `writeNonReceiptCandidateFiles` 末尾——write lock 内、候选组装
      完成后、`finishPublish` 与 precommit CAS 之前；generic republish 在 frozen
      `AuthorityInventory` 复核后、`finishPublish` 之前验证 authority。
- [ ] 删除 `progress.json` 后，三处检查全部照常执行。
- [ ] 伪造 `curationScope: view_guides` 不再降低产品不变量集合。
- [ ] 从 `requiredStages` 删掉 `connections` 不再减少任何检查。
- [ ] 清空 `promotionCommitments` 不再使 promotion 校验变成「不需要」——判据是 publication delta。
- [ ] `connection-closure.lock.json` 由 Compiler 在事务内生成并随 `collection-curation`
      目录目标提升；**未修改** `computeWorkflowTransactionTargets`。
- [ ] 它**不是**run-private receipt 的复制；不含 `priorAuthoritySnapshotHash`；持久化 mode、
      deterministic/final candidate hashes、supplements、历史 prior connections、无自由文本的逐
      subject dispositions、accepted connections、route/book/SHA 绑定、sourceRunId 和自身 hash，
      足以完整重放 closure。
- [ ] guide-only 更新逐字节继承该文件并通过校验；Book Maps 或 connections 变化时 SHA 失配而失败。
- [ ] 多书 Collection 缺该文件时 `connection_closure_lock_missing` fail-closed，**不**回退为跳过。
- [ ] workflow validator 接收 `candidateRoot`；generic republish validator 接收冻结
      `AuthorityInventory`/reader；二者都不接收可写 `WorkflowRun` 作为产品适用性开关，且不存在
      `FinalPublicationView` 之类的重复 overlay 解析。
- [ ] quality-review 的 `stage_candidate` 在 lock 产生前使用 run-private receipt；
      `publication_candidate` 必须使用新生成或完整 replay 的 authority lock。
- [ ] 验证前后候选树逐字节不变（closure lock 的写入是 Gate 的产物，不是验证器的副作用）。
- [ ] `stageRoots()` 与 `snapshotInputFiles()` 已移入 `stage-roots.ts` 并导出。
- [ ] `qualityCheckIdSchema` 每个成员都有 Compiler 事实；`chapter-coverage` 归为**产品不变量**;
      不适用项标 `not_applicable`,不伪造 pass。
- [ ] `connection-disposition-closure` 计候选 + prior；候选数另有 `connection-candidate-count`。
- [ ] `computeQualityFacts()` 是纯函数，I/O 在 `collectQualityInputs()`;
      `factsHash` 覆盖 `byId` 与 `candidateHash`,排除自身；失败统一由
      `assertQualityFactsPass()` 抛出。
- [ ] `quality-facts.json` 通过 strict Schema；`byId` 的 TypeScript key 是
      `z.infer<typeof qualityCheckIdSchema>`，运行时精确覆盖全部 id；candidateHash 由实际读取文件的
      sorted path→SHA manifest 得出。
- [ ] `quality-facts.json` 复用既有 `coverage_report` artifact kind，**未新增枚举成员**。
- [ ] Agent 的 quality review 无 `curationScope`/`requiredStages`/`requiredQualityChecks`/
      `candidateHash`/`checks`/`passed`/`actualCount`;
      `qualityReviewSchema.schemaVersion` 为 2，`QUALITY_REVIEW_CONTRACT_VERSION` 为 `3.0.0`。
- [ ] Book Map 硬门禁是组合条件；测试记录了 `title_only_restatement` 在真实数据上**不**触发。
- [ ] 全 Collection 零关系不被不对称检查阻断；能否发布仍服从 `minCrossBookEdgeCount`。
- [ ] `computeBookParticipation()` 校验 `candidateCountsByBook` 且无 waiver 参数。
- [ ] 事故 fixture 12 项全部写全、通过 `bookMapSchema.parse()`、theme summary 2–3 句；
      outcome fixture 经 Schema 解析而非类型断言；workflow tests 复用现有
      `gate-4-fixtures.ts`，纯函数 fixtures 在所属 test 内完整实现；全仓测试无 `as never`。
- [ ] 路径访问使用 `assertNoSymlinkAncestors()` 做逐级祖先检查。
- [ ] 回归测试无最低关系数量断言；12 个候选被拒绝不被当作错误。
- [ ] `validateStageSemantics()` 与 `validateConnectionDispositionClosure()` 语义未改。
- [ ] 本计划任何 commit 都没有触碰工作区那 269 项未提交变化。

## Reviewer rejection rules

拒绝这样的实现：

- 把权威验证放在 publication write lock 之外，或放在其对应内容视图冻结之前；
- 任何以「控制文件是否存在」为条件的检查——`pathExists(progress.json)` 一类；
- 依据 `requiredStages`、`currentStageIndex` 或 `curationScope` 决定**产品不变量**是否检查；
- 用「`promotionCommitments` 是否为空」决定是否需要 promotion 校验；
- 把 run-private disposition receipt 原样复制成 authority closure lock，
  或让 closure lock 携带 `priorAuthoritySnapshotHash`;
- 只在 closure lock 存 count/SHA/accepted key，不能重放 supplements、priors 与逐 subject
  disposition；把 lockHash 当成可信签名；
- 多书 Collection 缺 closure lock 时跳过关系检查，而不是 fail-closed；
- 让 guide-only 更新重新生成 closure lock，而不是逐字节继承；
- guide-only 无条件读取本次 run receipt；normal connections quality-review 在 authority lock
  生成之前就要求该 lock；
- 把 `connection-closure.lock.json` 列入 Agent declared outputs；
- 修改 `computeWorkflowTransactionTargets` 或新增 transaction target kind——目录目标已覆盖；
- 重新引入 `FinalPublicationView` 之类的 overlay 解析器——候选树已是解析结果；
- 只接 workflow `writeNonReceiptCandidateFiles` 而漏掉
  `publication/overlay.ts:runPublicationOverlayUnderLock()` 的 generic republish；
- 在最终 Gate 调用 `validateStageSemantics()`——它限定 `awaiting_curation`、会 finalize
  promotion、写 lock、并把 disposition artifact 改写成 receipt；
- 复制一份 `stageRoots()` / `snapshotInputFiles()` 而不是导出共用；
- 新增 artifact kind 而不复用既有 `coverage_report`;
- 把 `chapter-coverage` 归为过程审计——它的输入是最终 manifests 与 digests；
- 只把一部分质量数字交给 Compiler，或对不适用的检查伪造 pass；
- 让 `computeQualityFacts()` 变成异步，或让 `factsHash` 包含自身；
- 把 Book Map 硬门禁做成单信号触发，或可由生成该 Book Map 的 Agent 自批；
- 把全 Collection 零关系也一并阻断，或把「未被孤立检查阻断」写成「一定能发布」;
- 把孤立豁免存进 `collection.yaml`、`releasePolicy` 或任何 Agent 可写位置；
- `computeBookParticipation()` 透传 `candidateCountsByBook` 而不校验；
- 只改 prompt version 而不升 `QUALITY_REVIEW_CONTRACT_VERSION`,或不修订 Decision 126/127；
- 用 `as never`、数组形 `sources`、单句 theme summary，或省略 fixture 的任何一项；
- 新建只有函数声明、没有完整实现的 test helper；workflow 测试应复用
  `workflow/gate-4-fixtures.ts`；
- 只 lstat 末级路径而不做逐级祖先 symlink 检查；
- 为了让新增书不孤立而设置最低关系数量或自动生成关系；
- 在本计划内修复事故数据，或让执行 Agent 对那 269 项变化执行 `git restore`;
- 在脚本中使用 `xargs -a` 或引用 `.work/collections/<runId>/publication-receipt.json`。
