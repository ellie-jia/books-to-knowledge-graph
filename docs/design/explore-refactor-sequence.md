# 探索页重构：数据合同与实施顺序

目标是把探索页改成样张 F（导读）和 B′（专家）的形态。这份文档确定**合同**——数据会变，
代码和合同不变。实例数据只用来验证合同能不能推出来，不用来定顺序。

---

## 1. 现状

### 路由

| 事实 | 位置 |
| --- | --- |
| 探索页只有 `/collections/:routeKey/explore/:viewKey` 一条路由 | `product-spec.md:418` |
| 裸 `/explore/*` 深链归一化到 `?preset=full-graph` | `product-spec.md:426-428` |
| 导航「探索」指向 `${base}/graph` | `CollectionWorkspaceNav.tsx:69` |
| 没有索引页 | `ExplorePage.tsx` |

### 页面结构（`ExplorePage.tsx:277-302`）

```
ViewPicker
└─ 桌面且有导读 → 双栏：[导读 sticky] [画布]
   否则          → 单栏堆叠
```

导读默认只显示 `summary` + `conclusion`，步骤藏在「如何理解这张图」后面。图版只有
`KnowledgeCanvas` / `MobileKnowledgeCanvas` / `MethodChainView` 三种。**没有矩阵组件。**

### F 的六个区块对应的数据

| # | 区块 | 数据来源 | 合同齐了吗 |
| --- | --- | --- | --- |
| 1 | 元信息 + 标题 + 导语 + 书籍色标 | `preset.title` / `reason` / `node.bookKey` | ✅ |
| 2 | 一句话结论 | `guide.conclusion` | ✅ |
| 3 | 四步走 | `guide.steps` | ✅（UI 折叠着而已） |
| 4 | **矩阵** | 见 §2 | ⚠️ 可派生，但缺一条收紧 |
| 5 | 图版 | `positions` / `groups` / `layoutEdgeIds` | ✅ |
| 6 | 适用条件 / 局限 | `guide.conditions` / `limitations` | ✅ |

---

## 2. 矩阵的数据合同

### 2.1 投影在什么条件下良定义

矩阵是同一份分组数据的另一种投影：**行 = 分组，列 = 书，格 = 分组 ∩ 书**。

这个投影只在**分组与书正交**时有意义。三种 grouping 里只有一种满足：

| grouping | 分组与书的关系 | 投影结果 |
| --- | --- | --- |
| `book-structure` | 每组绑定一本书（`bookKey` 有值） | 对角退化——每行只有一格 |
| `book-columns` | 组就是书 | 1×N 退化——只有一行 |
| **`custom`** | 组不绑定书（`bookKey: null`） | **真正的二维矩阵** |

编译后 custom 分组的运行时签名是唯一可判别的（`grouping.ts:150-181`）：

```
kind === "semantic" && bookKey === null && parentGroupId === null
```

Book Map 主题组同样是 `semantic`，但带 `bookKey` 和 `parentGroupId`，不会混淆。

**合同第一条：矩阵的定义域是 custom 分组的预设。** 这不是策展约定，是投影的良定义条件。

### 2.2 判定是派生的，不是新写的字段

样张 F 每行右侧的「结论一致 / 结论分歧」徽章，看上去是要新增一个策展字段。不是——
`primitives.ts:21-37` 已经有 14 个语义关系类型，其中就包含 `convergent_conclusion` 和
`diverges`。徽章是**该行内部跨书边的关系类型归类**。

提议的归类（一次定死，前端不再判断，同 §7.3 书籍配色的纪律）：

| 徽章 | 关系类型 |
| --- | --- |
| 结论一致 | `convergent_conclusion`、`different_methods_same_goal`、`supports` |
| 结论分歧 | `diverges`、`contradicts` |
| 互补 | `complementary_combination`、`different_levels`、`multiple_perspectives`、`different_contexts`、`partial_overlap`、`knowledge_to_action`、`condition_limits` |
| 仅同域 | `common_question`、`shared_domain` |
| **未比较** | 该行没有跨书边 |

一行同时有一致边和分歧边时**分歧优先**——分歧是读者最需要知道的，掩盖成"一致"是误导。

这样定的三个好处：

1. **判定自带证据**。跨书边强制 `provenance: agent_curated` 且 `evidenceSourceKeys ≥ 2`
   （`knowledge.ts:88-105`），所以徽章可以直接下钻到两端来源。
2. **和连接页同源**。同一批跨书边驱动两个页面，不会出现矩阵说"一致"而连接页说"分歧"。
3. **不新增策展负担**。作者本来就要策展跨书边。

### 2.3 完整合同

| 矩阵元素 | 来源 | 性质 |
| --- | --- | --- |
| 行 | §2.1 签名的运行时分组 | 派生 |
| 列 | collection 的书名单 | 派生 |
| 格 | `group.nodeIds` 按 `node.bookKey` 分区 | 派生 |
| 格空（未涉及） | 该书在该行无节点 | 派生 |
| 覆盖 N / M | 非空格数 / (行数 × 书数) | 派生 |
| 行徽章 | §2.2 的归类 | 派生 |
| **行结论文字** | `customGroupSchema.summary` | **策展**（字段已存在，现为 optional） |

**唯一需要改 schema 的地方**：`summary` 对矩阵视图从 optional 收紧为必填。没有它，行右侧
只有徽章没有结论，矩阵就退化成一张计数表。

之前设想的 `crossBookTheme` 实体**不需要**。

### 2.4 渲染代码接受任何形状

数据会变，所以渲染不做质量判断：

- 单书行 → 其余格显示「未涉及」。这是信息，不是缺陷。
- 无跨书边的行 → 徽章「未比较」，不是「一致」。
- 全部行都是单书 → 矩阵照常渲染，读者看到的就是"这两本书没有共同维度"这个事实。

**质量由策展门禁把关，不在渲染时报错。** 这条区分是合同稳定的关键。

---

## 3. 矩阵需要怎么策展

### 3.1 作者要写什么

一个矩阵视图就是一个 `multi-perspective`（或 `layered`）canvas preset：

```yaml
type: canvas-preset
key: sources-of-negotiation-power
kind: multi-perspective          # 触发 subject 必填 + custom 分组 ≥2 组
title: 谈判力量来自哪里？
subject: 谈判力量的来源
grouping:
  type: custom                   # ← 矩阵的定义域
  groups:
    - key: personal-position
      title: 个人位置与情境       # ← 矩阵的一行
      order: 1
      summary: …                 # ← 这一行的结论，矩阵视图必填
      nodeKeys:                  # ← 跨书取节点，格由 bookKey 自动分区
        - advantage/legitimate-power-item
        - harvard/…-item
layout: radial
guide: …
```

外加**同一行内部的跨书边**——它们在 `connections.yaml` 里，不在预设里，但没有它们就没有徽章。

### 3.2 唯一真正的纪律：先定子维度，后问书

这是矩阵成败的分水岭。

- ❌ **从书的结构推子维度** → 每个子维度天然只有那本书有内容 → 矩阵退化成互不相交的单书条纹
- ✅ **先把问题拆成它本身就有的子维度，再逐本书问"这本书在这一维度说了什么"** → 空格是真实的
  信息（这本书确实没谈），非空格是真实的对比

拆维度的检验方法：**子维度的名字里不能出现任何一本书特有的术语**。「ICAP 分析」是哈佛书的
概念，不能当行名；「理解对方」可以，因为两本书都能在这一维度上被追问。

### 3.3 策展门禁

写成可执行的验收，不靠人眼：

| 门禁 | 阈值 | 理由 |
| --- | --- | --- |
| 行数 | 3–6 | 少于 3 行不成矩阵；多于 6 行读者扫不完（F 的自述前提） |
| 多书行占比 | ≥ 1/2 | 半数以上的行至少两本书有内容，否则不是矩阵是条纹 |
| 多书行的跨书边 | 每行 ≥ 1 | 没有跨书边 → 徽章「未比较」→ 那一行没有回答"它们说的一样吗" |
| 行 `summary` | 必填 | 见 §2.3 |
| 行名术语 | 不含单书专有名词 | §3.2 的检验，需人工复核 |

前四条可以进编译期校验，第五条是复核项。

### 3.4 现有数据对照（仅用于验证合同，不用于定顺序）

`sources-of-negotiation-power` 是目前唯一 custom 分组的预设，按上述合同算出来：

| 子维度 | 优势谈判 | 哈佛谈判课 | 行内跨书边 | 徽章 |
| --- | --- | --- | --- | --- |
| 个人位置与情境 | 3 节点 | 未涉及 | 0 | 未比较 |
| 架构与流程 | 未涉及 | 3 节点 | 0 | 未比较 |
| 理解对方 | 1 节点 | 2 节点 | 1（`knowledge_to_action`） | 互补 |

覆盖 4/6，多书行 1/3 < 1/2 → **按 §3.3 的门禁不达标**。三行 `summary` 全部未填。

这说明合同能从现有数据完整推出来（包括「未比较」和「互补」这两个非平凡结果），同时也说明
现有策展是按画布布局写的，不是按矩阵写的。**这是策展待办，不是合同缺陷。**

---

## 4. 图版怎么处理

F 折叠图版是因为矩阵接管了主证据的位置。规则按**视图有没有矩阵**分：

| 视图 | 主证据 | 图版 |
| --- | --- | --- |
| custom 分组（矩阵成立） | 矩阵 | 折叠，标题「这些结论之间怎么连起来」 |
| 其余 grouping | 画布 / 方法链 | 常显，桌面吸附在视口底部 |

判据是 §2.1 的运行时签名，不是硬编码的视图名单。数据里多出或少掉 custom 分组的预设，
这条规则都不用改。

---

## 5. 顺序

按**合同依赖**排，不按现有实例数量排。

```
P0  ViewIndex 数据契约 ──→ P2 索引页
P1  矩阵（合同 + 组件）──→ P3 导读重排
```

### P0 · ViewIndex 数据契约 —— 计划已写

[`plans/2026-08-12-view-index-data-contract.md`](../superpowers/plans/2026-08-12-view-index-data-contract.md)

纯编译器增量，不动渲染。与 P1 无依赖，可并行。

### P1 · 矩阵

1. **Schema**：`customGroupSchema.summary` 对矩阵视图收紧为必填；§2.2 的关系归类落成一个
   纯函数（放 schema，前端和编译器共用）；§3.3 前四条门禁进编译期校验。
2. **Compiler**：矩阵投影随预设一起编译产出——归类是语义决定，按 §7.3 的纪律不能留给前端。
3. **Web**：矩阵组件，按 §2.4 接受任何形状。
4. **策展**：按 §3.2 重写 `sources-of-negotiation-power` 的子维度，补 `summary`，补行内跨书边。

前三步不依赖第四步——合同完整，代码可以先落地，用现有的退化数据（含「未比较」「未涉及」）
当测试用例，这正好是 §2.4 要求覆盖的形状。

### P2 · 索引页 —— 待写计划

裸 `/explore` 变索引页，`/graph` 保留为别名。已定：分面计数排除自身维度，组内 OR、组间 AND。
同时改 `product-spec.md:418`、`:426-428`、`:438` 和 `CollectionWorkspaceNav.tsx:69`。
视觉参考 [`explore-samples/d-explore-index.html`](explore-samples/d-explore-index.html)。

依赖 P0。

### P3 · 导读重排 —— 计划已写，需按 §4 补分支

[`plans/2026-08-12-guided-reading-view.md`](../superpowers/plans/2026-08-12-guided-reading-view.md)

结论 → 四步走（默认展开）→ 图版 → 适用条件/局限。

**排在矩阵之后的理由**：图版的处理按 §4 分两支。矩阵先落地，这个计划一次实现两支；反过来
就要先实现常显、再回来加折叠，同一段布局代码碰两次。

如果要先做导读重排（它对全部视图立即生效、零新数据），代价是明确的：Task 2 只实现常显分支，
折叠分支留到 P1 回填。计划里已经把分支点在 CSS 注释中标出。**这是可接受的取舍，取决于想
先看到全站可见的改善，还是想少改一次布局代码。**

---

## 6. 未决

- **B′ 专家模式的定位**：和导读模式是「用户可切换的两种排版」，还是「不同视图类型各用一种」。
  不影响 P0–P3 顺序，影响 P3 之后的工作量。
- **`common_question` / `shared_domain` 归入「仅同域」是否够用**——这两个关系很弱，也可以直接
  并进「未比较」。§2.2 的归类表是提议，落 schema 前值得确认一次。
- **`common-question` 预设要不要也做成矩阵**：它现在是 `book-columns`（列是书、没有行），
  按 §2.1 投影退化。要套矩阵得重新策展成 custom 分组。
- **其余 6 个页面的 IA 清理**：已审计，见 [`page-ia-audit.md`](page-ia-audit.md)，与本文独立。
