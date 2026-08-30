# 完整书籍知识与学习综合：实现验收记录

> 状态：Task 1–10 全部实现并通过完整自动化验证（`testedImplementationCommit`：`b85db3c`）；
> Task 11 中依赖真实内容生成的产品级验收（Step 3 端到端产品验收、Step 4 部分）**按已记录的同一
> 原因保持未完成**——本代码库尚无真实模型/LLM 集成，也没有任何真实书籍生成过 Book Knowledge。
> Task 11 Step 5（retention/GC dry-run 行为）与 Step 1/2（干净提交 + 完整自动化验证）已完整完成。
>
> 依据：[Plan](../superpowers/plans/2026-08-28-complete-book-knowledge-learning-synthesis.md)、
> [ADR 0001](../adr/0001-whole-book-hash-invalidation.md)、
> [ADR 0002](../adr/0002-one-deep-book-baseline.md)、
> [ADR 0003](../adr/0003-collection-learning-synthesis.md)、
> [ADR 0004](../adr/0004-request-keys-and-content-ids.md)、
> [ADR 0005](../adr/0005-isolation-before-synthesis.md)、
> [ADR 0006](../adr/0006-scope-semantic-identities-to-collections.md)、
> [ADR 0007](../adr/0007-reset-ledgers-at-plan-b-cutover.md)。

## 背景：为什么产品级验收范围被收窄

Task 9 与 Task 11 都要求对真实内容（现有三个 Collection：`negotiation-collection--ae142f`、
`negotiation-strategy--a13f2c`、`regenerative-growing--477e79`）做端到端验证。执行前核查发现：

- 本代码库中不存在任何真实模型/LLM 客户端（`anthropic`、`@anthropic-ai`、`ANTHROPIC_API_KEY` 等
  关键字在生产代码中零匹配）。Book Knowledge（Task 4）与 Collection Learning Synthesis（Task 6）
  的生成步骤本就设计为注入式回调，供测试或未来的真实生成器调用，而非自带生成能力。
- `library/book-knowledge/` 目录尚不存在——本工作区内没有任何真实书籍生成过 Book Knowledge。

在没有真实生成路径的情况下，真实迁移或真实新建 Collection 只能通过两种方式之一完成：接入一个
真实模型（超出本计划范围的独立基础设施工作），或由我本人阅读真实书籍并手写 Book
Knowledge/Synthesis 内容来产出/替换真实生产数据。用户已就 Task 9 明确指示：两者都不做，仅在
fixture 上完整证明机制本身；真实三个 Collection 保持不动。Task 11 的产品级步骤（Step 3、Step 4
的服务器实际访问部分）依赖同一条真实内容生成路径，因此按相同原则处理：机制与架构保证已通过自动化
测试完整证明，真实产品验收留待真实生成路径接入后执行。

## Task 9：rebuild-experiment 迁移机制——已证明的行为

以下行为全部通过 `packages/compiler/src/migration/rebuild-experiment.test.ts`（9 个测试）与
`packages/compiler/src/migration/import-baseline-seeds.test.ts`（3 个测试）针对内存/临时目录
fixture 证明，未涉及本工作区任何真实 Collection：

1. **Review 门禁**：`prepareRebuildExperimentCandidate` 密封一个候选 build，返回
   `{status: "needs_input", nextAction: "review_rebuild_experiment", candidateBuildId}`，
   `current.json` 与整个 active roster 保持逐字节不变。
2. **接受即原子化**：`acceptRebuildExperimentCandidate` 激活候选 build；新 Plan B ledger
   （`previousLedgerId: null`、`retiredKeys: []`、`activeBindings` 对应候选的完整活跃节点集合）
   与候选 build 一起被密封进同一份不可变 build，因此"候选与其 ledger 同时生效"不需要任何独立的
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

## Task 10：build retention 与 library GC——已证明的行为

对应 Task 11 Step 5 的三条具体要求，全部通过自动化测试证明：

- **保留的 previous build 保护其语义对象**：`gc.test.ts`「keeps objects referenced only by a
  retained previous build」直接构造"current build 引用 A、previous build 引用 B"的 retention
  roots，证明 mark-sweep 报告的可删除集合既不包含 A 也不包含 B，只包含真正无人引用的第三个 id。
- **进行中的候选保护其输入**：`gc-cli.test.ts` 用 `prepareLearningBuild` 密封一个从未激活的候选
  build（与 Task 9 的 rebuild-experiment 候选形状完全相同），并放入 Task 9 CLI 会写入的同一个
  `.work/rebuild-experiments/<buildId>.json` handoff 文件。测试证明：(a) `prune-builds --prune
  <该 buildId>` 抛出 `BuildRetentionError`，(b) `gc-library` 的可删除知识对象集合不包含该候选
  引用的 book knowledge id。这一保护最初存在缺口——`runPruneBuildsCommand` 计算了
  `pinnedBuildIds` 但从未计算 `inProgressBuildIds`，导致显式 `--prune` 一个待审候选本会成功——
  已在 commit `b85db3c` 修复并补充回归测试。
- **原始 source 字节永不出现在删除集合中**：`gc.ts`/`gc-cli.ts` 的每一条代码路径都只枚举、读取
  `library/book-packages/`、`library/book-knowledge/`、`library/collection-synthesis/`，从不
  枚举或触碰 `library/sources/`；`gc.test.ts`「never mentions library/sources anywhere in its
  shape」对报告的完整字段集合做了显式断言。

## 明确遗留

- **真实内容生成**：本代码库仍无真实模型集成；Book Knowledge/Synthesis 的注入式回调仍待接入真实
  生成器或由人工策展流程产出。
- **真实 Collection 迁移 / 真实新建 Collection**：`negotiation-collection--ae142f`、
  `negotiation-strategy--a13f2c`、`regenerative-growing--477e79` 三者的 legacy active build
  未被读取、未被迁移、未被激活替换；`current.json` 对三者均未变更。Task 11 Step 3 要求的"一次
  unchanged-source reuse、一次使用现有书籍新建 Collection、一次 changed-source rebuild"三个端到端
  场景均依赖同一条真实生成路径，因此未执行。
- **临时命令移除**：`packages/schema/src/rebuild-experiment.ts`、
  `packages/compiler/src/migration/rebuild-experiment.ts`、
  `packages/compiler/src/migration/rebuild-experiment-cli.ts` 以及 `compile/cli.ts` 中的
  `rebuild-experiment` 分支均保留，未执行计划 Task 9 Step 5 的删除；`rg -n
  "review_rebuild_experiment|rebuild-experiment"` 目前仍应在生产代码中有匹配，这是预期状态，不是
  遗漏。
- **Task 11 Step 4 的服务器级验证**：生产输出不包含原文与 `library/` 链接这一保证，由 Plan A 已
  验收的 `buildDistData`/portable excerpt registry/local-sources 机制承担，Plan B 的 adapter
  （Task 8）未修改这条管线、只是把新模型投影成同一个 `CompileInput` 契约后原样复用它——这一点由
  `synthesis-adapter.test.ts`「produces a CompileInput the existing dist-data emitter accepts
  end to end」证明。但"启动一个真实 `dist/` 并通过 `npm run serve:published` 实际访问、检查网络
  请求"这一步，本次未对 Plan B 产出的内容执行，因为没有真实 Plan B 内容可供启动服务。
- **最终 Plan B 产品验收**（Overview/Explore/Book Map/Sources/Skill 页面的浏览器级检查、键盘/
  响应式/缩放/来源链接行为）：本次未执行，因为没有任何真实、面向用户的页面因本次改动而变化。

## 自动化验收

`testedImplementationCommit`：`b85db3c25aede27dd7cf4a2cca2f968024f09d35`

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck`（`tsc -b packages/schema packages/compiler && tsc -p packages/web/tsconfig.json --noEmit`） | PASS |
| `npm test`（完整套件，仓库根目录） | PASS：337 files；3348 passed，6 skipped |
| `npm run build` | PASS：`@bkg/web` vite build 成功产出 `dist/` |
| `uv run --directory parser pytest -q` | PASS：545 passed，2 skipped |

`npm test` 在完整套件中一次通过，未使用分拆复跑掩盖失败；`rebuild-experiment.test.ts` 中两个较重的
用例（各自完成两次完整的 prepare+activate 周期）显式设置了 60 秒超时，以在完整套件并行负载下保持
稳定——独立运行时二者均在 5 秒内完成。

## 自动化覆盖

- `packages/compiler/src/runtime/synthesis-adapter.test.ts`（Task 8）：新模型到现有 `CompileInput`
  契约的投影，含端到端 `buildDistData` 接受性证明。
- `packages/compiler/src/runtime/learning-build.test.ts`（Task 8）：prepare/activate 分离、并发、
  幂等、隔离、校验失败、崩溃恢复。
- `packages/compiler/src/migration/import-baseline-seeds.test.ts`、
  `packages/compiler/src/migration/rebuild-experiment.test.ts`（Task 9）：见上文"Task 9"9 条。
- `packages/compiler/src/workflow/operation-liveness.test.ts`、
  `packages/compiler/src/library/retention.test.ts`、
  `packages/compiler/src/library/gc.test.ts`、
  `packages/compiler/src/library/gc-cli.test.ts`（Task 10）：见上文"Task 10"三条。

## 后续建议

真实产品验收应作为独立的、后续任务执行：先接入真实内容生成路径（模型或人工策展），再对三个真实
Collection 依次运行 `compile rebuild-experiment prepare` → 人工审阅 → `compile rebuild-experiment
accept`，并对至少一个新建 Collection 和一次 changed-source rebuild 走完整 `build`/`update` 流程；
在验收文档中补充真实 build ID、真实 ledger hash、浏览器级检查结果与 `npm run serve:published`
下的网络请求检查，最后执行 Task 9 Step 5 删除临时命令。
