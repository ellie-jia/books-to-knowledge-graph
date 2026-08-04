# Gate 1 可行性记录：谈判策略 Demo

## Collection 与书籍

- Collection：谈判策略（`negotiation-strategy--a13f2c`，id `019d02d4-8a10-7a68-bc37-12825b7b3caa`）
- 书籍：
  - `advantage`《优势谈判》
  - `harvard`《哈佛商学院谈判课》

## 评估身份

- 日期：2026-07-30（最近一次刷新：2026-08-04，见下方短书名说明）
- 最终 `curationFingerprint`：`sha256:928bc55f6e66ae1e001e865bf353840170b5a09255d4032e5f610c48ab468e08`
- 最终 `gate1SemanticFingerprint`：`sha256:a53932d1413d754b3be4b90ba404b1ec8b0ee49861d2db70fddfddcfc0e9152e`
- 最终 `gateEvaluatorFingerprint`：`sha256:dcd5d2c6c1b4eae620baf1e431e524b2bd2f31b44eaffcd1aa174d0985cc75d4`

> `curationFingerprint` 在 P0-D1 Task 2 重新计算过一次：`bookMapRelationSchema` 新增了
> `evidenceSourceRefs`（书内关系必须显式声明依据，不得由编译器从两端节点来源推导并集），
> `harvard/control-process-then-manage-audience` 因此补充了 `evidenceSourceRefs:
> [process-before-substance]`——第八章原文明确主张"谈判流程先于实质内容"，是书中直接谈到
> 两阶段先后顺序的段落。这是 Schema 缺陷修复，不是策展语义变更：四条跨书关系与可执行路径的
> 判断均未改变，用同一份 `gate-1-assessment.yaml` 重新评估后仍然 `passed: true`、
> `gateEvaluatorFingerprint` 不变。按 P0-C 的规则，Schema 缺陷修复不消耗 Gate 1 的三轮策展
> 额度，本次仍是第 1 轮（attempt 1）。

> P0-D2 加入 `synthesis.yaml`、Canvas 预设、局部桥梁、MethodChain，以及连接到推荐预设的
> 导航字段后，再次刷新了 `curationFingerprint`。四条跨书关系的端点、类型、依据、增量判断和
> 可执行路径均未改变；同一 assessment 绑定新快照后仍然 `passed: true`，
> `gateEvaluatorFingerprint` 不变。这是展示策展接线，不是 Gate 1 语义重试，仍不消耗策展轮次。

> P0-D3 重建了两本书的 Book Package（`parserDescriptor` 新增字段），`curationFingerprint`
> 因此第三次刷新；同一批 Task 还给 Gate 1 Schema 加了 `gate1SemanticFingerprint`
> （decision ten 的漂移感知语义身份：覆盖 Book Map/connection 语义与上一版 confirmed 来源
> 身份，排除 anchorId、display range、sourceSha、Parser/Resolver fingerprint 与迁移诊断），
> 这里一并写入。两者都是 evaluator/schema 层面的修复——四条跨书关系的端点、类型、依据、
> 增量判断和可执行路径均未改变，用同一份 `gate-1-assessment.yaml`（补上新字段、更新完整
> fingerprint）重新评估后仍然 `passed: true`，`gateEvaluatorFingerprint` 不变，attempt
> 仍是第 1 轮，没有产生新的 semantic-attempt 提交。

> P0-E1 为 Collection 增加了阅读入口使用的 `description` 展示元数据，完整
> `curationFingerprint` 因此刷新为当前值。重新运行 `curate validate` 后，
> `gate1SemanticFingerprint` 仍为 `sha256:a53932d…`；四条跨书关系、依据、增量判断和可执行
> 路径均未变化。同一 assessment 只机械更新完整 fingerprint 后重新评估，结果仍为
> `passed: true`，`gateEvaluatorFingerprint` 不变，attempt 仍是第 1 轮。

> 2026-08-04 为每本书增加了页面统一使用的策展 `short_title`，完整
> `curationFingerprint` 因策展文件字节变化刷新为当前值。`short_title` 是展示元数据，已明确
> 排除在 Gate 1 语义身份之外，因此 `gate1SemanticFingerprint` 保持
> `sha256:a53932d…`；四条跨书关系、依据、增量判断和可执行路径均未改变。同一 assessment 仅机械
> 更新完整 fingerprint 后重新评估，不消耗新的策展轮次。

## 规模统计

| 项目 | advantage | harvard | 合计 |
|---|---|---|---|
| 节点（item） | 13 | 11 | 24 |
| 来源（source） | 13 | 11 | 24 |
| 书内关系（relation） | 0 | 1（`followed_by`） | 1 |

跨书关系（`connections.yaml`）：4 条，全部通过评估，均高于 `releasePolicy.minCrossBookEdgeCount`（3）。

## 跨书关系类型分布

| 类型 | 数量 |
|---|---|
| `complementary_combination` | 2 |
| `diverges` | 1 |
| `knowledge_to_action` | 1 |

四条全部属于高价值类型（`complementary_combination` / `condition_limits` / `diverges` / `knowledge_to_action` 之一），不存在 `shared_domain` / `convergent_conclusion` 弱类型关系。

## 通过评估的跨书关系

| connectionKey | 类型 | 增量贡献类别 |
|---|---|---|
| `impasse-third-party-vs-empathy` | `diverges` | `counterexample`, `mechanism` |
| `information-gathering-to-icap` | `knowledge_to_action` | `action` |
| `stalemate-momentum-and-process-control` | `complementary_combination` | `mechanism`, `action` |
| `set-aside-and-audience-framing` | `complementary_combination` | `mechanism` |

## 可执行路径

- 标题：从困境诊断到流程掌控再到双方体面收场
- 节点：
  1. `advantage/stalemate-rebuild-momentum-item`
  2. `harvard/control-the-process-item`
  3. `harvard/audience-behind-the-table-item`
- 连接：
  1. `collection/stalemate-momentum-and-process-control`（跨书，passing）
  2. `harvard/control-process-then-manage-audience`（书内 `followed_by`）

## 尝试次数

1 轮（首次评估即通过，未出现语义失败，无需进入三轮受限失败循环）。

## 最终结果

**通过（passed: true）**

## 遗留的语义风险

- 全部策展工作由单一 Agent 完成，缺少独立于策展者本人的第二人复核；四条跨书关系的语义判断（尤其是增量贡献类别的归类）目前只反映策展时的单次判断。
- `advantage` 对"僵局／困境／死胡同"给出了清晰的三级定义，但真实谈判中的僵局程度往往是连续的、混合的，两本书对同一类情境的划分方式并不完全对齐，跨书关系中的类比存在一定简化。
- 可执行路径目前只使用了 4 条跨书关系中的 1 条；另外 3 条（`impasse-third-party-vs-empathy`、`information-gathering-to-icap`、`set-aside-and-audience-framing`）虽然各自通过了语义评估，但尚未被组织进某条可执行路径，其实际可执行性只在两两关系层面被验证过。
- 当前 Collection 仅覆盖两本书、24 个节点，样本较小；Gate 1 的通过说明这两本书之间存在足够扎实的跨书关系支撑一次可行性验证，但不代表任意两本谈判类书籍都能达到同样的连接密度。
