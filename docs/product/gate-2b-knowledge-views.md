# Gate 2b 验收记录：知识视图与确定性布局

## 验收范围

- 日期：2026-07-31
- Collection：谈判策略
- `routeKey`：`negotiation-strategy--a13f2c`
- Collection id：`019d02d4-8a10-7a68-bc37-12825b7b3caa`
- 阶段：P0-D2
- 结论：**通过**

本次验收覆盖 Collection 综合节点、Canvas 预设、编译期 ELK 坐标、方法链、
展示索引、推荐关联和单书画布。结果写入本地 staging，未执行正式发布。

## 输入与编译指纹

- Gate 1 `curationFingerprint`：
  `sha256:5a93678f09ba48e198afcd0cbb85e0bcca4108d9712146acc8ac0b5c21d2b6e4`
- D2 `publicationFingerprint`：
  `sha256:11e8bc0009e8911e6fda8a38cff6a1355a5c42050909aea5c7de6113ef3b93c7`
- Compiler publication version：`1.1.0`
- `layoutFingerprint`：`lay_9a2c90d124ab2a5e`

以上版本与指纹是 2026-07-31 Gate 2b 验收时的历史值。2026-08-04，书名展示合同加入
策展短名称后，当前 Compiler publication version 已提升为 `1.2.0`；本节历史记录不回写。

本轮新增显式书内关系依据、综合节点与视图策展，因此 Gate 1 assessment 已基于
新的 curation fingerprint 重新生成。四条跨书关系的类型、端点和增量判断未改变，
Gate 1 仍通过。

## 运行时知识数据

| 产物 | 数量 |
|---|---:|
| 书内知识节点 | 24 |
| Collection 综合节点 | 1 |
| Knowledge edges | 5 |
| Canvas presets | 7 |
| MethodChain views | 1 |
| 展示总数 | 8 |

综合节点 `restart-stalled-negotiation-synthesis` 由两本书中的 6 个知识节点支持，
不归属任何单书。其运行时节点使用中性来源类型，不包含新增原文摘录。

## Canvas 预设

| Priority | Key | Kind | 发布必需 | 快捷入口 |
|---:|---|---|---|---|
| 0 | `full-graph` | `full-graph` | 是 | 是 |
| 1 | `restart-stalled-negotiation` | `common-question` | 是 | 是 |
| 2 | `sources-of-negotiation-power` | `multi-perspective` | 否 | 是 |
| 3 | `stalemate-process-bridge` | `local-bridge` | 是 | 是 |
| 4 | `set-aside-audience-bridge` | `local-bridge` | 否 | 是 |
| 5 | `information-icap-bridge` | `local-bridge` | 否 | 否 |
| 6 | `impasse-empathy-bridge` | `local-bridge` | 否 | 否 |

`full-graph` 由 Compiler 从两份 Book Map 合成，Agent 不重复维护节点分组。
其他预设来自 Collection 策展文件。每个预设都保留全部 25 个节点和 5 条
KnowledgeEdge；聚焦只改变布局与视觉权重，不删除上下文。

## MethodChain

`stalemate-to-audience` 是 required MethodChain，目标是让停滞的谈判恢复推进，
并让双方能向幕后听众交代。主链包含 3 个步骤和 2 条有明确端点、方向与原文依据的
transition：

```text
辨认困境
→ 优先掌控谈判流程
→ 让协议照顾双方幕后听众
```

方法链运行时数据只保存步骤、角色、阶段和关系引用，不保存 ELK 坐标。其线性与分支
布局由专用渲染器根据顺序语义确定。

## 未生成的预设

本轮没有生成 `layered` 预设。当前两本书的知识节点之间可以形成方法互补、观点分歧、
知行递进和多视角关系，但没有足够依据将节点稳定排列为尺度、包含或条件约束层级。
为了凑齐视图类型而添加层级会把展示结构误写成知识判断，因此保持缺省。

## Gate 2b 核验

| 判据 | 结果 |
|---|---|
| 相同输入、固定 ELK 版本与配置重复编译得到逐字节一致的预设与坐标 | 通过 |
| 每个运行时节点和边在所有 Canvas 预设中保持相同身份 | 通过 |
| required Canvas 预设和 MethodChain 均可解析且无悬空引用 | 通过 |
| 每个 Canvas 预设的分组与坐标恰好覆盖全部运行时节点 | 通过 |
| 所有 Canvas 预设保留完整 KnowledgeEdge 集合 | 通过 |
| 编译产物不包含构建时间或其他非确定字段 | 通过 |

两次独立正式编译的全部 staging 文件经递归逐文件比较，无差异。完全删除
`compiled/`、`dist/`、`local-sources/` 和 `identity-next/` 后重新解析两本 EPUB，
再次编译所得的全部文件也逐字节一致。

## 产品边界

- D2 不提交权威 `identity.lock.json`，只生成 `identity-next/` 候选；
- D2 不生成 Collection Skill、不执行生成物安全扫描、不原子发布，这些属于 D3；
- 当前产物已经足够实现 KnowledgeCanvas、预设切换、Collection 概览中的书间关系呈现和 MethodChain UI；
- E2 编码前仍需按产品规格补齐 Canvas 的窄屏退化线框；
- 多视角预设的 radial 布局使用固定版本与固定配置的编译期 ELK，浏览器 bundle
  不包含 `elkjs`。

## Gate 2b 结论

**通过。** 当前真实策展数据可以稳定编译为统一知识画布和方法链运行时数据，
所有 required 展示均无悬空引用，跨预设节点与边身份一致，重复编译和完整重建均保持
逐字节确定。P0-E2 的 Canvas、Collection 概览关系呈现与 MethodChain 部分可以开始；依赖 Skill 的
功能仍需等待 Gate 2c。
