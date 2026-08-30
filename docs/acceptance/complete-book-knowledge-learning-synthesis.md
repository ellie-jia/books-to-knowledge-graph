# 完整书籍知识与学习综合：Task 9 迁移机制验收记录

> 状态：机制验证通过；真实内容生成与真实 Collection 迁移**尚未开始**（按用户明确指示范围）
>
> 范围：仅验证 `rebuild-experiment` 迁移机制本身（review 门禁、接受、拒绝、Plan B ledger 重置、
> retired-key 规则、幂等性、隔离性、崩溃恢复），全部基于 fixture；不对本工作区内任何真实
> Collection 做任何变更。
> 依据：[Plan](../superpowers/plans/2026-08-28-complete-book-knowledge-learning-synthesis.md) Task 9、
> [ADR 0001](../adr/0001-whole-book-hash-invalidation.md)、
> [ADR 0002](../adr/0002-one-deep-book-baseline.md)、
> [ADR 0003](../adr/0003-collection-learning-synthesis.md)、
> [ADR 0005](../adr/0005-isolation-before-synthesis.md)、
> [ADR 0006](../adr/0006-scope-semantic-identities-to-collections.md)、
> [ADR 0007](../adr/0007-reset-ledgers-at-plan-b-cutover.md)。

## 背景：为什么范围被收窄

Task 9 原计划对本工作区内现有的三个 Collection（`negotiation-collection--ae142f`、
`negotiation-strategy--a13f2c`、`regenerative-growing--477e79`）执行真实迁移。执行前核查发现：

- 本代码库中不存在任何真实模型/LLM 客户端（`anthropic`、`@anthropic-ai`、`ANTHROPIC_API_KEY` 等
  关键字在生产代码中零匹配）。Book Knowledge（Task 4）与 Collection Learning Synthesis（Task 6）
  的生成步骤本就设计为注入式回调，供测试或未来的真实生成器调用，而非自带生成能力。
- `library/book-knowledge/` 目录尚不存在——本工作区内没有任何真实书籍生成过 Book Knowledge。

在没有真实生成路径的情况下，真实迁移只能通过两种方式之一完成：接入一个真实模型（超出本计划
范围的独立基础设施工作），或由我本人阅读三本真实书籍并手写 Book Knowledge/Synthesis 内容来
替换真实生产数据。用户明确指示：两者都不做，仅在 fixture 上完整证明迁移机制本身；真实三个
Collection 保持不动；`rebuild-experiment` 临时命令与 schema 予以保留，直到真实迁移路径出现为止。

## 结论：机制已证明的行为

以下行为全部通过 `packages/compiler/src/migration/rebuild-experiment.test.ts`（9 个测试）与
`packages/compiler/src/migration/import-baseline-seeds.test.ts`（3 个测试）针对内存/临时目录
fixture 证明，未涉及本工作区任何真实 Collection：

1. **Review 门禁**：`prepareRebuildExperimentCandidate` 密封一个候选 build，返回
   `{status: "needs_input", nextAction: "review_rebuild_experiment", candidateBuildId}`，
   `current.json` 与整个 active roster 保持逐字节不变。
2. **接受即原子化**：`acceptRebuildExperimentCandidate` 激活候选 build；新 Plan B ledger
   （`previousLedgerId: null`、`retiredKeys: []`、`activeBindings` 对应候选的完整活跃节点集合）
   与候选 build 一起被密封进同一份不可变 build，因此“候选与其 ledger 同时生效”不需要任何独立的
   第二次激活步骤。
3. **拒绝可诊断、可重新发起**：候选未被接受时，其 build 目录仍完整可读（可供人工检查
   `build-manifest.json` 等产物）；current 指针不变；换一个 `curationFingerprint` 立即可以发起
   新的候选请求，且新旧候选 build ID 不同。
4. **不查询 legacy ledger**：一个与"legacy 系统中已 retired 的 key"同名的候选 item key 正常导入
   并成功接受——因为 `prepareRebuildExperimentCandidate` 根本没有任何参数或代码路径可以读取旧的
   per-scope identity ledger。
5. **retired key 不得复用（跨两次后续 Plan B build）**：先接受一次迁移候选（book 节点 A 活跃），
   再构造一次"普通" Plan B build（A 从活跃集合中消失，被 ledger 标记为 retired），随后尝试第三次
   构造把 A 重新纳入活跃集合的 ledger 时，`advancePlanBIdentityLedger` 抛出
   `PlanBIdentityLedgerError`。
6. **幂等**：对同一个已 prepare 的候选重复调用 accept，第二次直接收敛到同一个 build，不重复物化。
7. **隔离**：迁移一个 Collection 不影响另一个 Collection 的 active build 与其（若存在的）Plan B
   ledger。
8. **崩溃恢复**：在 accept 的激活步骤中途注入失败，候选与 current 指针保持未提交前状态；对同一个
   已 prepare 的候选重新调用 accept 能正确完成激活。
9. **窄导入**：`importBaselineSeeds` 只从一个 legacy Book Map 的 `items` 投影出
   `{legacyItemKey, title, titleSource, summary}`，不读取、不校验任何 retired-key 记录，也不调用
   任何模型。

## 明确遗留（按用户指示，本次验收不覆盖）

- **真实内容生成**：本代码库仍无真实模型集成；Book Knowledge/Synthesis 的注入式回调仍待接入真实
  生成器或由人工策展流程产出。
- **真实 Collection 迁移**：`negotiation-collection--ae142f`、`negotiation-strategy--a13f2c`、
  `regenerative-growing--477e79` 三者的 legacy active build 未被读取、未被迁移、未被激活替换；
  `current.json` 对三者均未变更。
- **临时命令移除**：`packages/schema/src/rebuild-experiment.ts`、
  `packages/compiler/src/migration/rebuild-experiment.ts`、
  `packages/compiler/src/migration/rebuild-experiment-cli.ts` 以及 `compile/cli.ts` 中的
  `rebuild-experiment` 分支均保留，未执行计划 Step 5 的删除；`rg -n
  "review_rebuild_experiment|rebuild-experiment"` 目前仍应在生产代码中有匹配，这是预期状态，不是
  遗漏。
- **最终 Plan B 产品验收**（Overview/Explore/Book Map/Sources/Skill 页面的浏览器级检查）：本次未
  执行，因为没有任何真实、面向用户的页面因本次改动而变化。

## 自动化验收

测试实现 commit：`67d9206`

| 命令 | 结果 |
| --- | --- |
| `npx tsc -b packages/schema packages/compiler` | PASS |
| `npm test`（完整套件，仓库根目录） | PASS：333 files；3322 passed，6 skipped |

`npm test` 在完整套件中一次通过，未使用分拆复跑掩盖失败；`rebuild-experiment.test.ts` 中两个较重的
用例（各自完成两次完整的 prepare+activate 周期）显式设置了 60 秒超时，以在完整套件并行负载下保持
稳定——独立运行时二者均在 5 秒内完成。

## 自动化覆盖

- `packages/compiler/src/migration/import-baseline-seeds.test.ts`：窄导入的投影、顺序、字段集合，
  以及"不做任何 retired-key 校验"的显式证明。
- `packages/compiler/src/migration/rebuild-experiment.test.ts`：见上文"结论"9 条。
- `packages/compiler/src/runtime/learning-build.test.ts`（Task 8，本次未修改行为，仅提取共享
  fixture 到 `learning-build.test-support.ts`）：确认提取重构未改变任何既有断言的结果。

## 后续建议

真实迁移应作为独立的、后续任务执行：先接入真实内容生成路径（模型或人工策展），再对三个真实
Collection 依次运行 `compile rebuild-experiment prepare` → 人工审阅 → `compile rebuild-experiment
accept`，并在验收文档中补充真实 build ID、真实 ledger hash 与浏览器级检查结果，最后执行计划
Step 5 删除临时命令。
