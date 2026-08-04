# Gate 2c 验收记录：安全发布与双出口 Agent Skill

## 验收范围

- 日期：2026-08-01
- Collection：谈判策略
- `routeKey`：`negotiation-strategy--a13f2c`
- Collection id：`019d02d4-8a10-7a68-bc37-12825b7b3caa`
- 阶段：P0-D3
- 结论：**通过**

本次验收覆盖 `compile publish` 的完整原子发布链路：workspace publication lock、
journal-only crash recovery、immutable authority inventory（load 前/后/最终三次
capture-and-compare）、drift-aware Gate 1 绑定、候选构建与生成物安全扫描、
Git 边界预检、Skill 双出口 byte-for-byte 校验、write-ahead transaction、
以及 `--dry-run` 的只读预览生命周期。真实的谈判策略 Collection 已经完成正式发布并
提交权威产物。

## 输入与发布指纹

- Gate 1 `curationFingerprint`：
  `sha256:52104358e8753e85b817aaef5f7abe6b17f629bd78955423632a2e6f44c51490`
- Gate 1 `gate1SemanticFingerprint`：
  `sha256:a53932d1413d754b3be4b90ba404b1ec8b0ee49861d2db70fddfddcfc0e9152e`
- Gate 1 `gateEvaluatorFingerprint`：
  `sha256:dcd5d2c6c1b4eae620baf1e431e524b2bd2f31b44eaffcd1aa174d0985cc75d4`
- `publicationFingerprint`：`pub_17616ba1bcef`
- `inputSnapshotHash`（authority inventory）：
  `sha256:f25b93d8db08ca3aeea13bef75546ccbcf1db69eed3f5d2d54e7e0babdf50669`
- `outputManifestHash`（候选全量文件哈希）：
  `sha256:edee5974695c2b976f5c0cb9d91c623cc729e0d633bdbb8896de3269f8862791`
- Compiler 版本：`1.2.0`

以上指纹是 2026-08-01 Gate 2c 验收时的历史值。2026-08-04，正式发布在书名展示合同
升级后重新生成，当前 `publicationFingerprint` 为 `pub_7543aa252d2f`；原验收值保留用于追溯。

本轮 Book Package 因 `parserDescriptor` 新增字段重建，`curationFingerprint` 第三次
刷新；同一批还给 Gate 1 Schema 加了 `gate1SemanticFingerprint`。四条跨书关系的
端点、类型、依据、增量判断和可执行路径均未改变，详见
`docs/product/gate-1-negotiation-demo.md`。

## Gate 2c fixture 验收

`packages/compiler/src/publication/gate-2c.test.ts`（四组独立场景，均对
`fixtures/ui/publication` 的隔离副本运行真实 `runPublish`）：

| 场景 | 触发方式 | 结果 |
|---|---|---|
| normal publish | 全部来源已解析 | `published` |
| optional drift → degraded | 隔离一个不影响跨书关系的来源 | `degraded`，Skill 双出口仍逐字节一致 |
| degraded → repaired | 修复该来源后重新发布 | `published`，dist/local-sources/Skill 双出口/`curation` identity 与初次发布逐字节一致，被临时隔离过的 identity key 全程未退休、`firstPublishedManifestHash` 未变 |
| required drift → blocked | 隔离跨书关系唯一证据来源 | 抛错阻断，`dist`/`local-sources`/双出口 Skill/identity/SourceManifest/`build-report.json` 与发布前逐字节一致 |
| scanner block | 向 Book Map 注入 prompt-injection 短语 | 抛错阻断，产物同样逐字节保持发布前状态 |

## 正式发布产物

| 产物 | 数量 |
|---|---:|
| 知识节点（node） | 25 |
| 跨书关系（cross-book edge） | 4 |
| 展示（presentation） | 8 |
| Skill 文件（单侧出口） | 40 |

书籍身份账本（首次晋升，全部 `active`）：

| 书籍 | items | 书内 relations | sources |
|---|---:|---:|---:|
| `advantage` | 13 | 0 | 13 |
| `harvard` | 11 | 1 | 11 |

Collection 身份账本（首次晋升，全部 `active`）：综合 items 1 个、跨书 relations 4
个（`impasse-third-party-vs-empathy`、`information-gathering-to-icap`、
`set-aside-and-audience-framing`、`stalemate-momentum-and-process-control`）、
presentations 8 个。

## Skill 双出口

- `dist/skills/negotiation-strategy--a13f2c/` 与 `.agents/skills/negotiation-strategy/`
  各 40 个文件，相对路径集合完全相同；
- 两侧文件按路径排序后逐文件 SHA-256、再整体聚合的 tree hash 完全一致：
  `097cff86457aacb824c96b22a9b9972f5c0417b64f2ec536c24a49fa0424f2e1`；
- `build-report.json` 记录的 `skillManifestHash`：
  `sha256:3d985f859129c144b383f07e71b16fa5e547c689bcbe44a883996a43f8b325ab`。

人工检查 `SKILL.md`、`knowledge-map.md`、`modules/stalemate-to-audience.md`、
`references/index.json`：两本书的声音在 module 的 Source Perspectives 中分开陈述；
Combined Workflow/Differences and Tensions 明确标注了哪些判断来自单本书、哪些是
跨书综合，不编造书中未声明的有序关系；`references/index.json` 中的 `quote`
字段与对应 `curation/books/*/book-map.yaml` 的 `quoteHint` 逐项比对完全一致；
未发现完整章节、本机路径或 `localPath` 字段；`SKILL.md` frontmatter 只有
`name`/`description`，没有 `allowed-tools`。

## 引文预算

每书去重后的可携带引文总量：536 graphemes，工作区预算上限 6746 graphemes
（两本书合计，`portableQuoteMaxRatioPerBook` 默认策略）。

## 安全扫描

- Rules version：`scan-rules-1`；
- 正式候选 findings：0（含 candidate 全树扫描与 curation authority 文档扫描）；
- Gate 2c fixture 的 scanner-block 场景验证了 `prompt.ignore_previous` 规则能在真实
  发布链路中命中并正确阻断（不记录具体注入文本，见测试源码）。

## Git 边界核验

```text
git check-ignore --no-index -q -- data/            # exit 0
git check-ignore --no-index -q -- .work/           # exit 0
git check-ignore --no-index -q -- compiled/        # exit 0
git check-ignore --no-index -q -- local-sources/   # exit 0
git check-ignore --no-index -q -- build-report.json # exit 0
git ls-files -- data .work compiled local-sources build-report.json  # 无输出
```

`dist/` 中未发现 `.epub`、`full-text.md` 或 `paragraphs.jsonl`。`build-report.json`
存在于工作区根目录，不在 `dist/` 内，因而不会随 Skill 或 UI 数据分发。

## dry-run 安全生命周期

`compile publish --route negotiation-strategy--a13f2c --dry-run` 完成 load、build、
Gate 1 绑定、安全扫描、Git preflight、Skill 双出口校验后，仅将限长诊断副本写入
`.work/releases/dry-run/<inventoryHash>/preview/`（人工检查用，扁平化直接包含
`SKILL.md`、`knowledge-map.md`、`modules/`、`references/`，不含 `local-sources`
正文），从未调用 `beginPublicationTransaction` 之外的落盘路径、从未推进
`curation/*/identity.lock.json`。命令返回后 `.work/releases/transactions/` 与
`ACTIVE.json` 均不存在，只有 preview 保留；随后正式发布使用同一份已验证的候选重新
构建并提交。

## Gate 2c 核验矩阵

| 验收 | 状态 |
|---|---|
| Skill 双出口同 bytes | 通过（本文件“Skill 双出口”一节） |
| 每书去重引文预算 | 通过 |
| normal / optional drift degraded / degraded→repaired / required drift blocked / scanner block | 通过（`gate-2c.test.ts` 四组场景） |
| Git 边界（`.work`/`compiled`/`local-sources`/`data`/`build-report.json` 均被忽略且未跟踪） | 通过 |
| dry-run 不推进 transaction/identity，preview 限定在固定 `.work` 子树 | 通过 |
| identity 首次晋升，账本 diff 可审计 | 通过 |
| 正式谈判 Collection 真实发布 | 通过（本文件） |

其余矩阵行（fault-injection transaction 测试、crash recovery、authority inventory
三次 CAS、Skill 目标安全、SourceManifest、MIT attribution 等）由 Task 7-13 各自的
自动化测试覆盖，已在对应任务的回归中验证，不在本文件重复列出。

## Gate 2c 结论

**通过。** `compile publish` 已经过 fixture 化的 normal/degraded/repaired/blocked/
scanner-block 五类场景验证，且对真实谈判策略 Collection 完成了一次端到端的正式
发布：Gate 1 通过、候选构建与安全扫描无 blocking finding、Git 边界干净、双出口
Skill 逐字节一致、身份账本首次晋升记录完整、`dist`/`local-sources` 分区边界正确。
Gate 2c 通过后，P0-E2 可以开始实现 Skill 浏览页，P0-E1 与不依赖 Skill 的 P0-E2
页面可以直接读取已发布的 `dist/data`；`build`/`update`、增量更新与完整 Agent
命令闭环仍留到 P0-F。
