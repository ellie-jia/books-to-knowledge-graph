# Curation Gate 接口清点（2026-08-18）

目的：在写实施计划**之前**，把「发布路径上真正存在哪些闸门、它们信任什么」查清楚。
过去四轮计划返工的每一条阻断项都属于「没查的集成点」，本文件用带行号的事实取代猜测。

核查范围：`packages/*/src`，排除 `dist/`、`node_modules/`。所有行号为核查当日 HEAD 工作区实际值。

---

## 1. Gate 的生产调用点（4 处，行为各不相同）

| # | 位置 | 触发条件 | 缺少 `progress.json` 时 |
|---|---|---|---|
| 1 | `compile/cli.ts:794` | `if (await pathExists(.../agent-curation/progress.json))` | **静默跳过整个 Gate** |
| 2 | `compile/cli.ts:1037` | republish 路径（`--agent-run`），无条件调用 | 抛错（`readAgentProgress` 失败） |
| 3 | `compile/cli.ts:972` | `completeAgentCuration` | 抛错 |
| 4 | `compile/cli.ts:1092` | `agent-curation complete` 子命令 | 抛错 |

**关键事实**：只有 #1 是静默跳过，而 #1 正是正常发布路径。#2 因为无守卫反而更安全。
修复不能一刀切——#1 要改成按候选 Collection 实际组成判断是否需要 Gate。

## 2. 信任 `progress.json` 的位置（生产代码 4 处，其中 3 处静默跳过）

| 位置 | 语句 | 缺失/篡改时的效果 |
|---|---|---|
| `compile/cli.ts:793` | `pathExists(progress.json)` 守卫 | **静默跳过 Gate 7** |
| `workflow-publication.ts:265` | `if (!(await pathExists(progressPath))) return;` | **静默跳过 connection authority 重验** |
| `workflow-publication.ts:267` | `if (!progress.requiredStages.includes("connections")) return;` | **同上，改 requiredStages 即可跳过** |
| `workflow-publication.ts:623-626` | `usesPromotionFinalization = pathExists(progressPath) && progress.requiredStages.includes("book-maps")` | **静默跳过 promotion finalization 与 curation lock 的一致性校验** |

另有 `actions.ts:594/607/615/670/694/701/750` 属于 stage 流程内部的正常读写，
以及 `packages/web/scripts/prepare-published-e2e.ts:52`（测试基础设施）。

**结论**：「删掉 progress 就能绕过」不是一个洞，是**三个**，分布在两个文件里。
`workflow-publication.ts` 的两处位于 publication exclusive lock 之内，是最后一道防线。

## 3. `curationScope` / `requiredStages` 作为控制开关的位置

`curationScope` 定义在 `workflow-run.ts:383`，属于 `runIdentityShape`,**所有状态都带**，
且与 `progress.json` 同在 `.work/collections/<runId>/` 内。

| 位置 | 作用 |
|---|---|
| `validate-quality.ts:7` | `scope === "view_guides" && requiredStages 全是 guides/quality-review` → 只要求 5 项 `GUIDE_CHECKS`,而不是 18 项 `FRESH_CHECKS` |
| `actions.ts:587` | `validateQualityReview(review, profile, run.curationScope, stages)` — scope 直接取自 run |
| `workflow-publication.ts:360` | `if (run.curationScope === "view_guides")` 分支 |
| `workflow-publication.ts:491` | `if (currentRun.curationScope !== "view_guides") return null;` |
| `workflow-publication.ts:588` | `if (run.curationScope === "view_guides")` 分支 |
| `guide-recuration-validation.ts:63` | `if (run.curationScope !== "view_guides") return;` |
| `curation-handoff.ts:499/515` | guide-only 分支 |
| `chapter-analysis/finalize.ts:204` | 要求 `source_changes` |

**结论**：把 `curationScope` 改成 `view_guides` 可以让质量检查从 18 项缩到 5 项
（`validate-quality.ts:7` 是唯一入口），同时改变 publication 的三处分支行为。
任何「最终检查不依赖可写控制数据」的设计都必须同时处理 scope，不只是 `requiredStages`。

## 4. 发布路径上的独立门槛

### 4a. `release-gate.ts` 的 9 个阻断理由码

```text
connection_recommendation_missing      :97
required_presentation_isolated         :110
node_count_below_floor                 :119
chapter_digest_coverage_below_floor    :132
cross_book_edge_count_below_floor      :144
cross_book_edges_eliminated            :152
default_canvas_preset_missing          :165
router_has_no_presentation             :173
optional_presentation_isolated         :184
```

这套门槛**独立于** agent-curation Gate，读的是 `collection.releasePolicy`。
其中 `cross_book_edge_count_below_floor` 意味着：「全 Collection 零关系」能否发布，
取决于 `releasePolicy.minCrossBookEdgeCount` 是否为 0，与孤立检查无关。

### 4b. 其他 assert 型门槛（部分）

```text
publication/authority-inventory.ts:401  assertAuthorityInventoryUnchanged
publication/transaction.ts:1090         assertNoActivePublication
publication/portable-budget.ts:325      assertPortablePublication
workflow/curation-handoff.ts:264        assertReadyCurationCandidateUnchanged
workflow/curation-handoff.ts:352        assertGuideAuthoritySnapshotUnchanged
workflow/workflow-publication.ts:258    assertConnectionDispositionAuthoritySnapshot
workflow/prepare-anchor-locks.ts:103    assertAuthorityLockUnchangedSince
workflow/guide-recuration-validation.ts:59  assertGuideOnlyCandidateMutation
```

## 5. Candidate 与 Authority 的叠加规则

`workflow-publication.ts:503-518`：

```ts
for (const bookKey of options.allBookKeys) {
  await copyPreferringSource(
    join(runOwnRoot, "compiled/books", bookKey),
    join(authorityRoot, COMPILED_BOOKS_DIR, bookKey),
    join(candidateRoot, "compiled/books", bookKey),
  );
  await copyPreferringSource(
    join(runOwnRoot, "curation/books", bookKey),
    join(authorityRoot, CURATION_BOOKS_DIR, bookKey),
    join(candidateRoot, "curation/books", bookKey),
  );
}
```

**结论**：实际发布的是**逐书 overlay**——本次 run 有的用 run 的，没有的回落到正式 authority。
只验证 `.work/<runId>/curation` 会验到与实际发布不同的内容。任何最终验证器都必须先解析出
「这本书最终用的是哪一份」，再验证解析后的有效视图。

## 6. Run 字段按状态的可用性

`runIdentityShape`（**所有状态**都有）：

```text
schemaVersion, runId, operation, revision, previousHash, createdAt, updatedAt,
targetCollectionId, targetRouteKey, candidateRoot, inputSnapshot, changeSetHash,
curationScope, guideRecurationAuthoritySnapshotHash
```

`curationRoot`、`affectedBookKeys`、`chapterAnalysisRoot` **只在 `awaiting_curation`**
（`workflow-run.ts:499-502`）。

**结论**：签名写成 `Extract<WorkflowRun, {status: "awaiting_curation" | "ready_to_publish" | "published"}>`
然后访问 `run.curationRoot` **不能编译**。最终验证器必须接收一个解析好的只读视图，
其中 `candidateRoot`（通用）可用，而候选策展树路径需要由调用方按状态推导。

## 7. 枚举现状

`curationTransferArtifactKindSchema`（`curation-transfer.ts:27-42`）已含 14 个成员：

```text
chapter_digest, chapter_source_registry, book_map, source_span,
promotion_assessment, promotion_finalization, connection,
theme_documents, connection_candidates, connection_disposition_receipt,
presentation, guide, coverage_report, curation_lock
```

**其中已有 `coverage_report`。** Compiler 计算的质量事实文件可以归入这一类，
**不需要**新增 artifact kind，也就不需要升级 transfer 合同。

`qualityCheckIdSchema`（`curation-quality-review.ts:8`）现有 18 项；
`QUALITY_REVIEW_CONTRACT_VERSION` 现值 `"2.0.0"`。

---

## 对实施计划的直接影响

1. **「最终 Gate 不信任 progress」要改 3 处而不是 1 处**：`cli.ts:793`、
   `workflow-publication.ts:265-267`、`workflow-publication.ts:623-626`。
   后两处在 publication exclusive lock 内，必须同批修改。
2. **必须同时处理 `curationScope`**，否则改一个字段就能把 18 项检查降到 5 项
   （唯一入口 `validate-quality.ts:7`）。
3. **最终验证器不能接收裸 `WorkflowRun`**——`curationRoot` 在目标状态上不存在，
   且实际发布是逐书 overlay。需要先解析出有效视图。
4. **`coverage_report` 已存在**，质量事实文件不需要新 artifact kind——比原计划少一次合同升级。
5. **`release-gate.ts` 的 9 个理由码与本次改动正交**，其中
   `cross_book_edge_count_below_floor` 决定「零关系能否发布」，
   验收标准必须写成「不被孤立检查阻断；是否发布仍服从 `minCrossBookEdgeCount`」。
6. `cli.ts:1037` 的 republish 路径行为与 `cli.ts:794` 不同（无守卫、缺 progress 直接抛错），
   修复方案要分别对待，不能套用同一个补丁。

---

# 扩展清点：发布事务（2026-08-18 第二轮）

第一轮清点覆盖了闸门入口与信任依赖，但没有覆盖**验证在发布事务中的位置**。
后续 review 的四个阻断项全部落在这个主题上，因此补做此轮。

## 8. Write lock 内的完整序列

`finalize-run.ts:71` `withPublicationWriteLock(workspaceRoot, async (lockContext) => {`

```text
1. recoverPublication()                    ← 拿到锁后无条件第一件事
2. checkFresh(initialRun)                  ← 仅当 precommitIntent === null
3. checkNoChanges(initialRun)              ← 仅当 precommitIntent === null
4. publishWorkflowCandidateWithReceipt({...})
   4a. writeNonReceiptCandidateFiles(candidateRoot)   ← 候选树在此组装
   4b. finishPublish()  = overlay.ts Steps 9-14:
       构建候选 → 写 build-report → seal → Git preflight
       → 可选 final inventory CAS → dry-run preview 或 commit
5. ReleaseBlockedError → 标记 blocked（不推进 run）
```

`finalize-run.ts:65-67` 的注释给出了关键保证：

> Blocked is always detected inside `writeNonReceiptCandidateFiles`/`buildReport`,
> both called **strictly before this attempt's own precommitIntent CAS**

## 9. 候选树组装的确切顺序与钩子点

`workflow-publication.ts:503` `writeNonReceiptCandidateFiles`:

```text
1. assertConnectionDispositionAuthoritySnapshot(...)      :504
2. for (bookKey of allBookKeys):                          :507-518
     copyPreferringSource(runOwn/compiled/books/<k>,  authority, candidate)
     copyPreferringSource(runOwn/curation/books/<k>,  authority, candidate)
        ↑ compiled 与 curation 是两次【独立】回落，可能一边 candidate 一边 authority
3. 目标 route 的 collection curation 复制（source 用 pre-rename key）
4. 其它所有 route：整份从 authority 直取，含各自的 source-manifest.json
5. ← 此处候选 compiled/curation 全部字节已就位
```

第 5 步的代码注释逐字写明：

> Every candidate compiled/curation byte is assembled at this point ... nothing has touched the
> transaction's own journal/promote machinery yet, so a fault here must leave authority completely
> untouched and simply discard this attempt's never-activated candidate on the next
> `recoverPublication`

**结论**：这是仓库自己文档化的「全部组装完毕、尚未提交任何东西」边界。
最终验证与 closure lock 生成都应放在这里——失败是安全的（候选丢弃，authority 不动），
且验证对象正是即将提交的那棵树。

## 10. 事务目标粒度：新增 authority 文件不需要额外接线

`build-candidate.ts:207` `computeWorkflowTransactionTargets`（P0-F workflow 变体，
与 D1-D3 的 `computeTransactionTargets` 不同）使用**目录**目标：

```text
dist                                    (目录)
local-sources                           (目录)
compiled/books/<bookKey>                (目录, 仅 rewrittenBookKeys)
curation/books/<bookKey>                (目录, 仅 rewrittenBookKeys)
curation/collections/<routeKey>         (目录, 每个 collection 恒有)
compiled/collections/<collectionId>/source-manifest.json  (文件)
<skillRelativePath>                     (目录)
build-report.json                       (文件)
```

**结论一**：写进 `candidateRoot/curation/collections/<routeKey>/` 的**任何**新文件都会随
`collection-curation` 目录目标一起提升为 authority。新增
`connection-closure.lock.json` **不需要**修改 `computeWorkflowTransactionTargets`,
也不需要新增 transaction target kind。

**结论二**：`rewrittenBookKeys` 是调用方过滤过的列表——`unchanged` 与纯 `renamed` 的书
其 `curation/books/<k>` 根本不在目标里，字节不被触碰。guide-only run 没有任何 rewritten book，
但 `curation/collections/<routeKey>` **恒是目标**,因此该目录会被整体重新提升：
guide-only 必须在候选树中**逐字节携带**已有的 closure lock，否则它会随本次提升而消失。

## 11. 对计划的直接影响（取代第一轮的部分结论）

1. **`FinalPublicationView` 解析器可以删掉。** transaction candidate 本身就是解析好的 overlay——
   逐书回落、compiled/curation 各自回落、pre-rename key 映射，全部已由
   `writeNonReceiptCandidateFiles` 完成。验证器只需接收 `candidateRoot`。
2. **权威验证位置**：`writeNonReceiptCandidateFiles` 末尾（第 5 步之后）、`finishPublish` 之前。
   此处在 write lock 内、precommit CAS 之前，失败即安全丢弃候选。
3. **`compile/cli.ts` 的验证降级为提前报错**，不再是信任根。
4. **closure lock 落在 `candidateRoot/curation/collections/<routeKey>/connection-closure.lock.json`**,
   随 `collection-curation` 目录目标自动提升，无需事务改动。
5. **guide-only 继承**：候选树里该文件来自 authority 复制（第 3 步的 collection curation 复制），
   内容不变即逐字节继承；Book Maps 或 connections 变了，lock 里绑定的 SHA 自然失配。
6. **promotion commitment 的判据**改为 publication delta：对比候选树与 authority 得出哪些
   Book Map 新增/变化，对这些书要求 commitment 与 finalization receipt。判据同样只依赖候选树。

---

# 第三轮清点：闭包可重放性与三条执行路径（2026-08-18）

第二轮确认了 workflow transaction candidate 的钩子，但把它误写成了所有发布的唯一入口，也没有
区分 quality-review 与 publication 的生命周期。以下事实取代“只要验证 candidateRoot 即可”的
过宽结论。

## 12. Closure validator 实际需要的输入

`packages/compiler/src/agent-curation/connection-disposition.ts:24-33`
`ConnectionDispositionClosureInput` 需要：

```text
candidates
mode
deterministicCandidateSetHash
agentSupplementThemePairs
priorConnections
priorAuthoritySnapshotHash
dispositions
acceptedConnections
```

现有 receipt 持久化 mode、两个 candidate-set hash、supplements、pre-publication snapshot hash、
dispositions、acceptedRelations 与 receiptHash，但不持久化 `priorConnections` 本体。只有
route/book/SHA、主体数和 accepted keys 的新 lock 无法重放：Agent 或其他写入者可同时修改
Book Maps、connections 和所有摘要 hash，Compiler 无法知道历史 prior subjects，也不能验证每个
candidate/prior 是否恰好有一条 disposition。

**结论**：authority lock 必须持久化可重放的规范化 proof：mode、deterministic/final hashes、
supplements、历史 priorConnections、无自由文本的逐 subject disposition、accepted connections，
再加内容 SHA 与 canonical lock hash。hash 是损坏检测，不是签名或信任根。最终验证必须从当前
Book Maps 重建 candidates，并调用与 stage 共用的 closure 语义。

## 13. 生命周期分成 stage 与 publication

`packages/compiler/src/workflow/guide-recuration.ts:152` 的 guide-only required stages 只有
`guides`、`quality-review`，不会产生本次 connections receipt。

`packages/compiler/src/workflow/workflow-publication.ts:258-283` 的现有
`assertConnectionDispositionAuthoritySnapshot()` 在 progress/requiredStages 守卫之后无条件读取本次
receipt。若只把守卫改成 `collection.bookKeys.length > 1`，guide-only 会在读取不存在的 receipt 时
失败。

反方向也一样：normal build 的 quality-review 在 publication transaction 之前运行，此时新的
authority closure lock 尚未写入；若 quality inputs 只支持 authority lock，正常 build 会在
quality-review 被错杀。

**结论**：

- `stage_candidate`：内容变化时用 run-private Compiler receipt 计算 provisional facts；guide-only
  内容未变时可 replay 继承 lock；不写 authority lock。`run.curationRoot` 只保证 affected 内容，
  因此 stage collector 必须在 publication shared lock 内按书执行 run-candidate 优先、authority
  回落，不能把 run root 当作完整 Collection。
- `publication_candidate`：内容未变且 inherited lock 完整 replay 才能继承；内容变化必须有 current
  receipt、prior freshness 通过并重新生成 lock；缺失 fail-closed。
- inherit/regenerate 由 Book Maps 与 connections 的真实内容绑定决定，不能由
  `requiredStages`/`curationScope` 决定。

## 14. Generic republish 不经过 workflow candidate 钩子

`packages/compiler/src/publication/publish.ts:205-233` 的 `compile publish --agent-run` 进入
`runPublicationOverlayUnderLock()`。`packages/compiler/src/publication/overlay.ts:300+` 在 write lock 内：

1. capture `AuthorityInventory`；
2. 用 inventory reader 加载 `loadedAuthority`；
3. 再 capture 并 `assertAuthorityInventoryUnchanged()`；
4. 调用 `finishPublish()`。

它不调用 workflow 的 `writeNonReceiptCandidateFiles`。generic
`buildPublicationCandidate()` 只组装 dist、local-sources、identity/source manifest、skills 等目标，
不是包含全部 Book Maps/connections 的 workflow overlay，不能把 workflow candidate validator 套上去。

**结论**：在步骤 3 之后、步骤 4 之前，用同一 frozen inventory reader 对每个 multi-book authority
Collection 读取 Book Maps、connections 和 closure lock 并完整 replay。workflow 新/更新候选仍在
`writeNonReceiptCandidateFiles` 末尾验证。二者共用纯 closure/quality 内核，但适配不同的冻结视图。

`captureAuthorityInventory()` 当前显式枚举 `connections.yaml`、`synthesis.yaml`、
`curation.lock.json`、`identity.lock.json`，尚未 capture 新的 `connection-closure.lock.json`。
新增 authority 文件必须加入这份显式清单；仅因为 collection 目录 membership 捕获到了文件名，
`InventoryReader.readText()` 仍不会拥有文件 bytes。

## 15. Schema 与实现归属

- `packages/schema/src` 没有 `hash.ts`；canonical hash 在 Compiler
  `packages/compiler/src/fingerprint.ts`。
- Zod `.superRefine()` 返回 `ZodEffects`，测试不能再访问 `.shape`。
- Schema 只做 strict structure、排序/字段约束；`lockHash`/`factsHash` 重算和语义 replay 属于
  Compiler。测试用 `safeParse({...valid, forbiddenField})` 验 strict rejection。
- `CandidateBookMapFacts` 必须含 duplicate/unresolved/unsupported relation 计数；
  `CandidateConnectionFacts` 必须分别含 candidateCount、priorCount 与完整 subject count。
- `quality-facts.json` 是持久化输入，必须有 strict Schema，`byId` 精确覆盖
  `qualityCheckIdSchema.options`；TypeScript 使用 `z.infer<typeof qualityCheckIdSchema>`，不能退化成
  `Record<string, ...>`。

## 16. 对计划的新增硬约束

1. 三个入口都要测试：normal workflow、guide-only、generic republish。
2. 改内容并重算所有公开 hash 的 adversarial test 必须失败，证明 closure 是语义重放而非 hash 信任。
3. quality-review 必须在 authority lock 尚不存在时通过 `stage_candidate` 正常完成。
4. 不允许留下只有签名没有函数体的 seed/validator helper；workflow tests 复用
   `gate-4-fixtures.ts` 的真实 bootstrap/update/publish 工厂。
