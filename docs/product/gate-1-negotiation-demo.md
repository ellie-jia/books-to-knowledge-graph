# Gate 1 可行性记录：谈判策略 Demo

## Collection 与书籍

- Collection：谈判策略（`negotiation-strategy--a13f2c`，id `019d02d4-8a10-7a68-bc37-12825b7b3caa`）
- 书籍：
  - `advantage`《优势谈判》
  - `harvard`《哈佛商学院谈判课》

## 评估身份

- 日期：2026-07-30
- 最终 `curationFingerprint`：`sha256:4134055dd3d5d66ad9e507bce4fb9c23ef840a19b2e38e91908dc1b4c1c08533`
- 最终 `gateEvaluatorFingerprint`：`sha256:dcd5d2c6c1b4eae620baf1e431e524b2bd2f31b44eaffcd1aa174d0985cc75d4`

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
