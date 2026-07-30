# Gate 2a 验收记录：运行时知识数据

## 验收范围

- 日期：2026-07-30
- Collection：谈判策略
- `routeKey`：`negotiation-strategy--a13f2c`
- Collection id：`019d02d4-8a10-7a68-bc37-12825b7b3caa`
- 阶段：P0-D1
- 结论：**通过**

本次验收覆盖 `nodes`、`edges`、`sources`、书籍运行时数据、Collection
概览数据、身份候选、本地来源分片及其确定性重建。所有结果写入
`.work/staging/e1/`，未执行正式发布。

## 输入快照

| 项目 | advantage | harvard |
|---|---|---|
| Parser fingerprint | `parser_3dede115135e` | `parser_3dede115135e` |
| Source SHA-256 | `sha256:90adb2c987d3e044486e99d0a3884aea26590c7f8c2f5947e9a38e34640d778f` | `sha256:b3889e7c631a9c17518b0fd276846da2c03265765be8e158fe81f80624cd99b0` |
| 章节 | 66 | 21 |
| 段落 | 2,191 | 1,017 |
| Traceability | `paragraph / ready` | `paragraph / ready` |

- Gate 1 `curationFingerprint`：
  `sha256:44fbce2081c388308ecb57e1292b29c70cae124b65d5f4ffc5393ed7f7361397`
- D1 `publicationFingerprint`：
  `sha256:df31c33da8a36397b8a8bb503798dc4ea063e142af31cb262acd6f9378aa641f`

## 运行时数据

| 产物 | 数量 |
|---|---:|
| Knowledge nodes | 24 |
| Sources | 24 |
| Book-internal edges | 1 |
| Cross-book edges | 4 |
| Theme groups | 8 |
| Book outlines | 87 章 |

关系类型分布：

| 类型 | 数量 |
|---|---:|
| `complementary_combination` | 2 |
| `diverges` | 1 |
| `knowledge_to_action` | 1 |
| `followed_by` | 1 |

本地来源指纹：

- `advantage`：`lsrc_c84b28b51ead`
- `harvard`：`lsrc_4ec6e0bd39cd`

两个指纹均同时出现在 `dist/data` 与对应的 `local-sources` 索引中。

## 可携带引文预算

| 书籍 | 正文字符 | 允许上限 | 实际使用 | 使用率 | 剩余 |
|---|---:|---:|---:|---:|---:|
| advantage | 203,084 | 4,061 | 272 | 6.70% | 3,789 |
| harvard | 134,277 | 2,685 | 264 | 9.83% | 2,421 |

所有单条引文与每书总量均在可携带预算内。`dist/data` 不包含完整章节正文，
完整段落仅存在于本地专属的 `local-sources/`。Registry 同时登记
`curation/`、UI 与 Skill 对同一短引文的使用，并按唯一文本只计一次。

## 确定性与回源

- 两本真实 EPUB 在删除 `compiled/`、`dist/`、`local-sources/` 与
  `identity-next/` 后均可完整重建；
- 两次重建的全部 staging 文件逐字节一致；
- 重建后的三个身份候选文件逐字节一致；
- 编译产物不包含 `generatedAt` 或其他运行时日期字段；
- 正式编译会重新核对当前 Gate 1 assessment、report、curation 与 evaluator，
  旧报告或未评估关系不能进入运行时产物；
- 来源显示范围使用章内段落位置，不使用全书段落序号；
- `resolve` 已验证节点范围和章节范围两种读取模式；
- `resolve` 可区分来源可用、本地来源缺失和来源指纹不匹配；
- 本地章节分片在读取时校验内容 hash、来源身份、段落身份与锚点。

## 身份连续性

编译器生成两份书籍级身份候选和一份 Collection 级身份候选。候选基于当前
权威 `identity.lock.json` 计算，不会重置既有 `firstPublished` 记录，也不会
绕过已退休 key 的复用检查。P0-D1 不提交候选；正式提升和原子发布属于
P0-D3。

## 安全分区

- `data/`、`.work/`、`compiled/`、`local-sources/` 与 `identity-next/`
  均被 Git 忽略；
- 上述本地专属目录中没有已跟踪文件；
- `dist/data` 只包含知识数据、元数据和限长引文；
- `curation/` 与 `compiled/` 在编译前后保持不变；
- 正式 Collection 编译不修改 Book Map、连接或锚点锁。
- 一次 E1 编译可以接收多个 `--route`，原子生成完整 Collection 索引，不会由
  后一次构建静默删除先前 Collection；

## 已知边界

- P0-D1 不生成 Canvas 预设、ELK 坐标或 Method Chain 运行时数据；这些属于
  P0-D2；
- P0-D1 不生成 Collection Skill、不执行生成物安全扫描、不提交身份账本，
  也不原子发布；这些属于 P0-D3；
- `presentationCount` 在本阶段为 `0`，`hasSkill` 为 `false`；
- 《优势谈判》当前没有书内结构边，P0-E1 按已确定的主题分组卡片呈现，
  不为展示效果推断或补造顺序；
- P0-E1 可以在 P0-D1 后开始，Knowledge Canvas 相关交互保持禁用或不显示，
  直到 P0-D2 完成。

## Gate 2a 结论

**通过。** 当前真实策展数据可以稳定编译为 E1 所需的运行时知识数据，
可携带数据与本地全文严格分区，来源可以按锚点回读，删除可重建目录后产物
保持逐字节一致。P0-E1 可以开始，P0-D2 可并行推进。
