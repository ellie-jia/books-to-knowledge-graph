# Books to Knowledge Graph 产品规格

> 状态：v1
>
> 日期：2026-07-28
>
> 首个 Demo Collection：谈判策略
>
> 样书：《优势谈判》《哈佛商学院谈判课》

## 1. 产品定义

Books to Knowledge Graph 是一个把一本或多本书编译成“可探索知识网络”的阅读与学习产品。

系统先保留每本书自己的结构和来源，再组织书内知识，并在存在多本书时发现真实存在的共同主题、问题、方法链、尺度差异、互补视角和局部连接。

一句话描述：

> 把书库从一排彼此孤立的书，变成一张保留来源、可以比较、能够继续展开的知识地图。

### 1.1 产品不是

- 单本书摘要生成器；
- PDF 聊天工具；
- 自动摘录软件；
- 把关键词连成线的装饰性知识图谱；
- 将多本书混成一篇来源不明的 AI 总结；
- 要求所有书籍必须回答同一个问题的比较工具。

### 1.2 核心价值

用户应该能够：

1. 快速看懂每本书主要关注什么；
2. 发现多本书在哪些局部存在有来源依据的关联；
3. 比较不同书籍对同一主题或问题的处理方式；
4. 理解方法背后的原理、条件、步骤和局限；
5. 识别每本书不可被其他书替代的独特内容；
6. 从任何重要结论返回章节和原文上下文；
7. 使用“展示知识图谱”等自然语言打开 Collection 列表；
8. 将多个来源组合成可执行方案，同时保留来源边界。

## 2. 产品原则

### 2.1 来源边界优先

每个书内知识项必须保留：

- 来自哪本书；
- 位于哪一章；
- 对应哪些原文段落；
- 知识判断是作者明确表达、据原文推得还是 Collection 层 AI 综合；
- 标题使用作者术语还是 AI 命名；
- 概要是 AI 生成的压缩表达，原文引用单独保存；
- 是否通过来源解析和自动校验。

新书可以补充旧书，但不能回写并声称旧书表达了它没有表达的内容。

### 2.2 连接必须有依据

“两本书互补”不能只作为一句书级判断保存。系统需要指出：

- 哪两个具体知识项发生连接；
- 连接类型是什么；
- 为什么认为它们有关；
- 使用了哪些原文作为依据；
- 当前是否通过 Agent 自检和确定性校验。

### 2.3 不强迫建立共同问题

Collection 可能表现为：

| 模式 | 书籍之间的关系 | 推荐展示 |
|---|---|---|
| 共答一问 | 对同一问题给出不同答案 | Canvas 共答聚焦预设 |
| 同一领域 | 涉及同一领域但关注点不同 | Collection 概览的主题覆盖 |
| 知行递进 | 原理、判断、方法和行动形成链路 | MethodChainView |
| 层级有别 | 个体、团队、组织或制度层次不同 | Canvas 分层预设 |
| 视角多元 | 不同学科或作者解释同一对象 | Canvas 多视角预设 |
| 部分交叉 | 只有少量章节或知识项存在连接 | Canvas 局部桥梁预设 |
| 暂无关联 | 当前没有足够证据连接 | Collection 概览与单书知识地图 |

“暂无关联”是有效结果，不是处理失败，也不是独立视图。

#### 2.3.1 UI 关系文案

| 内部语义名称 | UI 文案 | 具体含义，不显示在 UI |
|---|---|---|
| 共同问题 | **共答一问** | 两本书都在回答同一问题，但答案可能相同或不同 |
| 共同主题 | **同一领域** | 讨论同一领域，但关注点不一定相同 |
| 共识 | **结论趋同** | 两本书的主要判断基本一致 |
| 互补 | **互补搭配** | 两种方法分别解决不同环节，组合后更完整 |
| 上下游关系 | **知行递进** | 原理、判断、方法和行动可以前后衔接 |
| 方法不同 | **殊途同归** | 解决同一问题，但采用不同路径 |
| 不同尺度 | **层级有别** | 讨论同一对象，但观察层级不同 |
| 多视角 | **视角多元** | 从心理学、经济学等不同角度解释同一件事 |
| 适用条件不同 | **场景各异** | 方法不冲突，只是使用场景不同 |
| 限制关系 | **条件约束** | 一本书指出另一种方法何时不适用 |
| 支持关系 | **提供佐证** | 一本书为另一书的结论提供解释或证据 |
| 分歧 | **观点分歧** | 两本书的判断不一致 |
| 冲突 | **相互矛盾** | 在相同条件下给出了相反建议 |
| 局部交集 | **部分交叉** | 整体关注不同，只有少数章节可以连接 |
| 未建立关联 | **暂无关联** | 各书保持独立，不强行建立跨书边 |

运行时使用稳定枚举，UI 通过 translation key 获取文案。下列为 `zh-CN` 显示值：

```text
common_question             → 共答一问
shared_domain               → 同一领域
convergent_conclusion       → 结论趋同
complementary_combination   → 互补搭配
knowledge_to_action         → 知行递进
different_methods_same_goal → 殊途同归
different_levels            → 层级有别
multiple_perspectives       → 视角多元
different_contexts          → 场景各异
condition_limits            → 条件约束
supports                    → 提供佐证
diverges                    → 观点分歧
contradicts                 → 相互矛盾
partial_overlap             → 部分交叉
no_reliable_connection      → 暂无关联
```

前 14 个值构成 `SemanticRelationType`。`no_reliable_connection` 是
`CollectionConnectionState`，不属于关系枚举，不写入 `edges.json`，也不生成对应 Canvas
预设。

#### 2.3.2 结构关系

书内逻辑骨架还使用独立的 `StructuralRelationType`：

```text
followed_by → 前后顺序
branches_to → 条件或备选分支
```

类型合同为：

```ts
type SemanticRelationType =
  | 'common_question'
  | 'shared_domain'
  | 'convergent_conclusion'
  | 'complementary_combination'
  | 'knowledge_to_action'
  | 'different_methods_same_goal'
  | 'different_levels'
  | 'multiple_perspectives'
  | 'different_contexts'
  | 'condition_limits'
  | 'supports'
  | 'diverges'
  | 'contradicts'
  | 'partial_overlap';

type StructuralRelationType = 'followed_by' | 'branches_to';
type KnowledgeEdgeType = SemanticRelationType | StructuralRelationType;
type CollectionConnectionState = 'no_reliable_connection';
```

结构关系规则：

- 只允许连接同一本非空 `bookKey` 的两个 KnowledgeNode；
- 参与书内逻辑骨架和知识全景，但不进入跨书关系呈现；
- 不出现在具体语义关系类型聚焦控件中；选择“书内关系”时仍会被强调；
- `followed_by` 渲染为书籍色有向实线，`branches_to` 渲染为书籍色分支箭头；
- 不显示“互补搭配”“提供佐证”等语义关系标签；
- 为读屏和键盘说明提供独立的结构文案 key，但该文案不作为关系 badge 或筛选项；
- MethodChain 的条件分支仍使用 `branches` 数据合同；跨书步骤之间必须引用语义 KnowledgeEdge，
  不能用结构关系绕过跨书关系校验。

Schema 应分别导出 `semanticRelationTypeSchema`、`structuralRelationTypeSchema` 和二者 union
形成的 `knowledgeEdgeTypeSchema`。不得把 Collection 状态混入任一 KnowledgeEdge Schema。

### 2.4 图是结构视图，不是默认首页

默认页面先回答：

- 这个 Collection 包含什么；
- 每本书各自贡献什么；
- 已发现哪些书间关联；
- 用户接下来可以探索什么。

只有当图形能帮助理解关系时才显示图。来源、解释和阅读路径始终比节点数量更重要。

### 2.5 AI 负责语义，程序负责工程细节

Agent 负责：

- 提炼知识项；
- 选择原文锚点；
- 判断关系；
- 编写关系说明；
- 组织面向 UI 的 Canvas 预设和方法链。

确定性 Compiler 负责：

- 生成 UID；
- 解析本地标签；
- 定位 source span；
- 生成 JSON；
- 校验 schema；
- 检查悬空边和重复项；
- 计算依赖；
- 编译前端数据和 Collection Skill。

### 2.6 Collection 支持 1–N 本书

Collection 至少包含一本书。

V1 中，每本书必须先通过 `analyze` 入库资格预检，并达到
`sourceGranularity=paragraph`、`traceabilityStatus=ready`。不允许把只有 chapter 或 document
粒度的来源混入 Collection。

只有一本书时：

- 执行 Parser、Book Map、来源追溯、知识展示数据和 Collection Skill 生成；
- 跳过跨书候选发现和跨书关系生成；
- `edges.json` 可以为空；
- 从 Collection 列表进入时直接打开单书知识地图；
- Collection 概览路由自动重定向到单书知识地图；
- 不显示书间关系入口；
- 后续加入新书时沿用原 Collection UUID 和已有单书产物。

## 3. 首个 Demo 范围

### 3.1 样书

- `data/books/优势谈判.epub`
- `data/books/哈佛商学院谈判课.epub`

### 3.2 Demo Collection

```text
谈判策略
├── 《优势谈判》
└── 《哈佛商学院谈判课》
```

### 3.3 首批策展内容

优先从真实书籍内容中确认适合展示、且能形成证据闭包的主题或问题，不预先假定下面所有问题都
一定成立：

- 如何打破谈判僵局；
- 如何应对无决策权的谈判对象；
- 如何获取没有主动透露的信息；
- 如何处理情绪与对抗；
- 如何识别双方力量差异。

如果原文不能充分支持某个问题，则将其替换为更忠于书籍内容的主题或局部桥梁。

### 3.4 Demo 数据取得方式

Demo 数据采用“完整解析、代表性策展”的方式生成：

```text
两本 EPUB 原书
→ 程序完整解析全部章节、段落和来源锚点
→ Agent 从真实内容中选择能覆盖当前切片核心语义的代表性主题或问题
→ Agent 回读相关章节，生成轻量 Book Map、书内关系和跨书关系
→ Compiler 校验来源、provenance、titleSource、关系端点和 schema
→ 同一份策展真源编译为 UI JSON 与 Collection Skill
```

“完整解析”指 Parser 覆盖两本书的全部可用章节和段落，不代表 Agent 要把全书逐句转成知识
节点。“代表性策展”指首版只抽取足以验证产品闭环的知识切片，但切片内的数据合同必须完整：

- 每个知识节点都有类型、标题、概要、provenance、`titleSource` 和可解析来源；
- 每条书内和跨书关系都有明确端点、关系类型、解释和来源依据；
- 每个 Canvas 预设或方法链都只引用已经编译的节点和边；
- UI、来源详情和 Collection Skill 使用同一组节点、关系与来源。

首批策展规模以理解质量为准，可参考：

- 两本书合计约 20–30 个核心知识节点；
- 至少 3 个有原文依据的书间关联；
- 3–5 个 Canvas 预设或方法链；
- 至少 1 条可以组合为实际行动方案的方法链。

这些数量用于控制 Demo 范围，不作为产品质量或覆盖率评分。正式 Demo 数据必须由上述真实
流水线生成，不由开发者搜索原书后直接手写 `nodes.json`、`edges.json` 或 Canvas 运行时数据。

为了并行开发 UI，可以临时使用极小的 synthetic fixture，但必须满足：

- 存放在独立的 `fixtures/ui/`，不写入 `curation/`；
- manifest 明确标记 `dataOrigin: synthetic_fixture`；
- 不宣称内容来自样书，也不用于验证来源追溯；
- 只用于组件状态、布局和交互开发；
- 正式 Demo 构建不得从 fixture 读取，发布前必须替换为 Agent 与 Compiler 生成的数据。

人工工作的作用是发现 Parser、Prompt、Schema 或 Compiler 的问题并修正生成流程，不是绕过
流程手写正式知识结论。第一版仍不设置产品内人工审核门。

### 3.5 Demo 成功标准

用户能够在十几分钟内：

1. 看懂两本书各自的关注重点；
2. 找到至少三个有来源依据的局部连接；
3. 展开一个连接，比较两本书的方法与差异；
4. 获得一个可执行的组合方案；
5. 从每个关键判断返回原文核验；
6. 通过“展示知识图谱”等自然语言打开 Collection 列表；
7. 生成一个可被 Agent 按任务调用的 Collection Skill。

节点数量、边数量和图形复杂度不作为成功指标。

### 3.6 首版不做

- 用户账户与权限；
- 在线上传和删除书籍；
- 多人协作策展；
- 人工检查工作台；
- 独立的处理进度页面；
- 数据库存储；
- 向量数据库；
- 全书逐句原子化知识抽取；
- 跨所有 Collection 的全局知识图谱；
- 医学等高风险领域的专业证据合同。

首版的质量门由 Agent 自检和确定性校验完成。Agent 在对话中告知解析、策展和编译进度，不为这些内部步骤建设产品页面。

## 4. 产品信息架构

```text
应用
├── Collections
│   └── Collection Workspace
│       ├── 概览
│       ├── 书籍
│       │   └── 单书知识地图
│       ├── 概览内的书间关系
│       │   └── 关系详情入口
│       ├── 探索
│       │   ├── KnowledgeCanvas
│       │   │   ├── 知识全景（`full-graph`）
│       │   │   ├── 共答聚焦
│       │   │   ├── 分层
│       │   │   ├── 多视角
│       │   │   └── 局部桥梁
│       │   └── MethodChainView
│       ├── Collection Skill
│       └── 来源
└── Agent
    └── 在对话中执行解析、策展、校验、编译和进度告知
```

### 4.1 Collection 身份与命名

Collection 创建时，Agent 先根据书籍主题提出名称并向用户确认：

```text
建议创建：

Collection 名称：谈判策略
Skill 名称：negotiation-strategy

Collection slug 将直接使用 Skill 名称：negotiation-strategy

是否使用这个 Collection 名称和 Skill 名称？
```

确认后保存身份和命名字段：

```yaml
id: 019c1e7a-4db2-7a68-bc37-12825b7b3c9a
name: 谈判策略
skill_name: negotiation-strategy
slug: negotiation-strategy
```

- `id`：系统生成的 UUID，作为不可变身份，不需要用户确认；
- `name`：用户可见名称，可以修改；
- `skill_name`：Agent 提议并由用户确认，遵循 Agent Skill 命名规则；
- `slug`：直接使用 `skill_name`，不作为独立问题询问用户，用于可读 URL 和文件目录。

路由使用 `<slug>--<shortId>`，既可读又能避免重名：

```text
negotiation-strategy--a13f2c
```

系统根据短 ID 查找 Collection。修改名称或 slug 时，Collection 身份不变。

### 4.2 Collection 与 Skill 重命名

重命名现有 Collection Skill 不创建新 Collection：

```text
修改前
id: 019c1e7a-4db2-7a68-bc37-12825b7b3c9a
skill_name: negotiation-strategy
routeKey: negotiation-strategy--a13f2c

修改后
id: 019c1e7a-4db2-7a68-bc37-12825b7b3c9a
skill_name: negotiation-playbook
routeKey: negotiation-playbook--a13f2c
```

- UUID 保持不变；
- `slug` 同步为新的 `skill_name`；
- 新路由继续使用原短 ID；
- 旧 route key 重定向到新 route key；
- 只有“创建新 Collection”或“创建副本”才生成新 UUID。

### 4.3 核心路由建议

| 路由 | 页面 |
|---|---|
| `/collections` | Collection 列表 |
| `/collections/:collectionSlug--:shortId` | Collection 概览；单书 Collection 重定向到单书知识地图 |
| `/collections/:collectionSlug--:shortId/books/:bookKey` | 单书知识地图 |
| `/collections/:collectionSlug--:shortId/explore` | 专题视图索引 |
| `/collections/:collectionSlug--:shortId/graph` | `full-graph` 知识全景的便捷别名 |
| `/collections/:collectionSlug--:shortId/explore/:viewKey` | 统一探索页 |
| `/collections/:collectionSlug--:shortId/skill` | Collection Skill 内容浏览 |
| `/collections/:collectionSlug--:shortId/sources` | 来源浏览 |

旧 `/connections` 深链不重定向，统一显示找不到页面。

`/explore` 是可搜索的专题视图索引；`/graph` 仍是 canonical `full-graph` 的 alias。
full-graph 使用书籍—主题矩阵和关系矩阵呈现知识全景；authored Canvas 预设继续使用节点
图，MethodChain 继续使用独立阅读器。Canvas 统一使用
`/explore/knowledge-canvas?preset=<presetKey>`，`viewKey` 只决定使用 `canvas` 或
`method-chain` 渲染模式。

专题索引的筛选在同一筛选维度内取并集，不同筛选维度之间取交集；搜索、书籍和类型筛选使用重复
query key 保留在 URL 中。知识全景支持 1–N 本书的选择，但最多同时选择两本书进行比较。

单书 Collection 不建立第二套 Collection 探索入口：工作区隐藏“书间关系”和“探索”；直接访问其
`/graph` 或 `/explore/*` 深链时使用 history replace 规范化到 canonical
`/books/<bookKey>` Book Map，且不保留已废弃的 graph 查询参数。多书 Collection 的 `/graph`
才 replace 到 `/explore/knowledge-canvas?preset=full-graph`。replace 必须使用路由框架的 replace-state
语义，不能用普通 302 redirect 冒充。

全局品牌链接、Collection 工作区入口和语言选择器位于同一条 sticky application bar。
品牌链接是返回 `/collections` 的全局入口，不再额外显示一个重复的 `Collections` 文本 tab。
Collection 工作区入口仍只包含概览、探索、Collection Skill 和来源；书间关系在概览页内呈现，不作为独立入口；不可用入口继续按
运行时合同隐藏。

面包屑只表达工作区入口之下的层级，不重复 application bar 已经表达的信息：Collection 概览、
canonical `full-graph` 知识全景、Collection Skill 和来源不显示面包屑；多书
Collection 的单书地图显示“概览 › <策展短书名>”；除 `full-graph` 外的 Canvas 预设和
MethodChain 显示“探索 › <视图标题>”。`defaultCanvasPresetKey` 只控制未指定 preset 时加载
哪个视图，不决定 shell 层级。
嵌套页面让所属工作区入口使用 `aria-current="location"`，精确顶层页面使用
`aria-current="page"`。

### 4.4 页面跳转结构

打开网页默认进入 Collection 列表。因为 Demo 后会继续增加金融类 Collection，不自动跳过列表页。

```mermaid
flowchart TD
    START["打开网页"] --> COLLECTIONS["Collection 列表<br/>/collections"]

    COLLECTIONS -->|打开多书 Collection| OVERVIEW["Collection 概览"]
    COLLECTIONS -->|打开单书 Collection| BOOK["单书知识地图"]

    OVERVIEW -->|查看某本书| BOOK["单书知识地图"]
    OVERVIEW -->|顶部导航：探索| CANVAS["KnowledgeCanvas<br/>知识全景预设"]
    OVERVIEW -->|顶部导航：Collection Skill| SKILL["Collection Skill 内容浏览"]
    OVERVIEW -->|顶部导航：来源| SOURCES["来源浏览页"]

    BOOK -->|打开跨书主题| CANVAS
    BOOK -->|点击知识节点| DRAWER["节点与来源详情 Drawer"]

    CANVAS -->|切换预设| CANVAS
    CANVAS -->|打开方法链路| METHOD["MethodChainView"]
    CANVAS -->|点击知识节点| DRAWER
    CANVAS -->|查看某本书| BOOK

    METHOD -->|点击知识节点| DRAWER

    SKILL -->|打开关联模块| SKILL

    DRAWER -->|展开完整章节| SOURCES
    SOURCES -->|查看引用该段落的节点| DRAWER

    AGENT["Agent 自然语言入口"] -. "展示知识图谱" .-> COLLECTIONS
```

节点与来源详情是覆盖当前页面的 Drawer，不是独立路由。

## 5. 全局 UI 框架

### 5.1 视觉方向

产品采用附件所示的轻盈知识卡风格：淡绿色画布、白色内容面、绿色编号和充足留白。整体应像一本经过编辑设计的学习手册，而不是数据分析后台或炫技式图谱 Demo。

#### 颜色

| Token | 建议值 | 用途 |
|---|---|---|
| `--canvas` | `#F4FAF3` | 应用和图谱画布底色 |
| `--surface` | `#FFFFFF` | 卡片、阅读面板、来源面板 |
| `--surface-soft` | `#F8FCF7` | 引用、选中节点、次级区域 |
| `--green-strong` | `#47B85B` | 品牌标题、主操作、当前路径 |
| `--green-mid` | `#78CD87` | 章节标题、图谱主关系 |
| `--green-soft` | `#A8DCB0` | 圆形编号、标签、浅色节点 |
| `--green-line` | `#DDEEDF` | 虚线分隔和次级连接 |
| `--synthesis-border` | `#8A908C` | 不归属单书的 AI 综合节点 |
| `--synthesis-surface` | `#F3F5F3` | AI 综合节点浅底色 |
| `--text` | `#4C504D` | 正文 |
| `--text-muted` | `#858C87` | metadata 和辅助说明 |

书籍颜色使用独立 palette：

| Token | 强调色 | 浅底色 |
|---|---|---|
| `book-1` | `#9A5D18` | `#F7EFE4` |
| `book-2` | `#2F6B4A` | `#E7F1EA` |
| `book-3` | `#2F6288` | `#E7EFF5` |
| `book-4` | `#A8453F` | `#F8EAE9` |
| `book-5` | `#1C6F6C` | `#E5F1F0` |
| `book-6` | `#5F4A86` | `#EEEAF4` |

Compiler 按 `displayIndex` 确定 `colorToken`：第 1–6 本依次使用 `book-1`–`book-6`，
第 7 本起按六色循环复用。`displayIndex` 不循环，始终是 Collection 内稳定的书籍主标识；
前端必须消费 Book 数据中的 `colorToken`，不得根据 `displayIndex` 重新计算颜色。

绿色不用于表示“正确”。关系类型和来源边界通过标签、线型和文字说明表达。

#### 组件语言

- 绿色圆形编号用于步骤、书籍轨道和关系排序；
- 画布上的主要知识块使用白色卡片，圆角 `16px`；
- 引用和说明卡使用左侧 `4px` 浅绿竖线；
- 卡片阴影使用 `0 8px 28px rgba(56, 96, 62, 0.08)`，避免厚重悬浮感；
- 分隔线使用浅绿色虚线，不使用大面积深色边框；
- 页面间距遵循 8px 网格，主要区块间距为 32–48px；
- 正文采用清晰的中文无衬线字体，知识引文可使用适量斜体；
- 图谱节点沿用白色纸张感，但关系线和布局保持清晰紧凑；
- 每本书在 Collection 内获得稳定的颜色和编号，所有 Canvas 预设和 MethodChainView 使用同一映射；
- 页面所有可见书名统一使用 `book-map.yaml` 的策展短名称，不从 Parser 标题自动截断；
- Parser 原始完整书名只在 Collection 概览的书籍卡标题悬停提示中显示；键盘聚焦时通过可访问
  描述向辅助技术提供同一信息；
- 画布节点只用书籍色标识来源，不重复书名或“第 N 本”；书籍编号与短名称保留在图例、聚焦
  对话框、节点提示和详情 Drawer，避免节点 metadata 重复占位；
- 书内关系使用对应书色实线，书间 KnowledgeEdge 使用中性色虚线和关系标签；
- 跨书虚线随画布缩放，但设置屏幕线宽保护：普通状态保持在 `1–2px`，选择“跨书关联”时保持在
  `1.5–2.5px`；不能使用完全固定的粗线，也不能在 `fitView` 缩小时淡化到不可见；
- React Flow 的关系父层与节点父层必须显式排序，不能只设置单条 edge 的 `z-index`；普通关系线位于
  节点层之下，选择“书内关系”或“跨书关联”后，关系父层提升到节点层之上，并隐藏不匹配的关系线，
  确保用户当前检查的连接不会被节点层遮蔽或被其他关系干扰；
- 线型只表达书内或跨书，不表达可信度；
- 单书节点使用稳定书籍色；`ai_synthesis` 使用中性灰卡片和“AI 综合”provenance 标签；
- 图谱默认使用稳定布局，不使用持续漂移的力导向动画；
- 右侧来源面板覆盖画布，不因打开来源而挤压知识结构。
- 按钮、标签和导航允许英文文案扩展，不依赖中文字符长度设置固定宽度。

节点 provenance 是画布的一等视觉语言：

| 节点 provenance | 画布标签 | 来源样式 |
|---|---|---|
| `author_explicit` | 作者观点 / Author | 书籍色实线卡片 |
| `author_implied` | 原文推断 / Inferred | 书籍色实线卡片 |
| `ai_synthesis` | AI 综合 / Synthesis | 中性灰实线卡片 |

`author_explicit` 与 `author_implied` 不通过边框深浅或粗细区分，避免缩放和淡化后信号消失。
CanvasNode 第一行左侧显示单行标题，右侧显示 provenance 标签；标题使用弹性空间并在超长时
省略，provenance 不收缩。第二行显示最多两行概要，整个节点固定为 `260×96` CSS px。
`titleSource=curated_label` 不再增加独立可见标记，避免与 provenance 重复占用卡片空间；它仍
进入卡片整体 accessible name，并且不进入 `title`、Skill 引用或后续版本的搜索索引。

```html
<div
  class="knowledge-node"
  aria-label="暂时搁置核心争议。AI 命名，本书未直接使用此名称。方法，作者观点，来自《优势谈判》"
>
  <span class="node-title">暂时搁置核心争议</span>
  <span class="node-provenance">作者观点</span>
</div>
```

标题和 provenance 不创建独立 tab stop。辅助技术通过卡片整体 accessible name 获取标题来源、
节点类型、provenance、策展短书名和稳定书籍编号。

画布固定图例文案：

```text
书籍颜色表示节点来自哪本书
作者观点、原文推断和 AI 综合标签表示节点 provenance
节点概要由 AI 生成，不是原文引用
实线表示同一本书内的关系，虚线表示跨越不同书籍的关系
所有连线均为系统依据原文整理的结构化关系
```

### 5.2 Shared application shell

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ BOOKS TO KNOWLEDGE GRAPH │ 概览 探索 Collection Skill 来源 │ 中文 / EN │
├─────────────────────────────────────────────────────────────────────────────┤
│ 探索 › 从困境诊断到双方体面收场                                  （按需） │
├─────────────────────────────────────────────────────────────────────────────┤
│                            当前页面内容                                     │
└─────────────────────────────────────────────────────────────────────────────┘
```

- application bar sticky 在视口顶部，内部行、面包屑内部行和页面内容容器共享
  `max-width: 80rem`，宽度响应式为 `width: 100%`；
- Collection 列表只显示品牌入口和语言选择器；Collection 子路由才显示工作区入口；
- 面包屑不是第二条全局导航，只在单书地图和专题阅读页等嵌套页面出现；
- 品牌入口、工作区入口和语言选择器在视觉上保持一行；空间不足时只允许中间的工作区入口列
  在自身区域内横向滚动，文档本身不得产生横向溢出；
- 品牌入口窄屏显示 `BKG`，语言入口窄屏显示 `中 / EN`，可访问名称仍保留完整含义。
- 所有可见的壳层导航、语言选择器和面包屑控件的触控目标最小为 `44×44 CSS px`。

### 5.3 Mobile 原则

- 工作区入口在移动端横向滚动，不换行成第二条 header；
- 右侧详情改为底部全屏 sheet；
- 图谱优先退化为书籍轨道和连接卡，不强行缩小完整画布；KnowledgeCanvas 的移动阅读顺序、
  画布初始化限制见 §6.4「移动呈现」，MethodChainView 见 §6.6.2「移动呈现」；
- 同一时间只展示一个主要比较维度；
- 原文上下文保持单列阅读。

#### 断点与覆盖层合同

断点行为是合同，不按具体设备型号判断：

| 视口宽度 | 结构 |
|---|---|
| `< 48rem` | 移动结构 |
| `>= 48rem` | 桌面结构 |

Shared application shell 使用独立的 density breakpoint：视口小于 `52rem`（CSS 写作
`max-width: 51.9375rem`）时，品牌和语言标签收缩、工作区入口间距缩小。它只改变壳层密度，
不改变页面内容结构；页面内容继续使用既有 `48rem` 移动端/桌面端断点。因此
`48rem–51.9375rem` 区间是“桌面内容 + 紧凑壳层”的有意组合，不是未定义状态。

- 断点判定使用 CSS 视口宽度（`min-width: 48rem` media query），不按 User-Agent 或设备型号分支；
- 所有页面必须在 320 CSS px 视口宽度下完整可用，不出现横向滚动；
- 所有页面必须在浏览器原生 200% 文本缩放下保持可读、可操作，标题、正文与操作控件不重叠、不裁切；
- 移动端同一时间最多打开一层覆盖：目录层（原书章节树、来源章节树等）与节点/来源详情
  Drawer、bottom sheet 不能同时显示；目录层展开时若触发打开节点详情，先关闭目录层再打开详情。

### 5.4 多语言与 i18n

首版使用 `i18next` 和 `react-i18next` 管理 UI 文案，支持：

- `zh-CN`：简体中文；
- `en-US`：英文。

语言选择器位于全局顶部导航，是一个二按钮单选组，不使用原生 `select`。语言优先级为：

```text
localStorage["bkg.locale"]（用户上次选择）
→ navigator.languages 中第一个受支持语言
→ zh-CN
```

- 用户选择写入浏览器 `localStorage` 键 `bkg.locale`，不写入 Collection 数据，路由不包含
  locale；
- `navigator.languages` 按顺序匹配 `zh-CN`/`en-US`，取第一个受支持的语言标签作为浏览器回退；
  都不受支持时使用 `zh-CN`；
- 无 `window`（服务端渲染或测试环境）时直接使用 `zh-CN`，不访问 `localStorage` 或
  `navigator`；
- `localStorage` 读取异常（禁用存储、隐私模式抛出异常等）按“无有效用户选择”处理，继续走
  浏览器语言判断，不中断页面渲染。

所有用户可见的固定文案必须使用 translation key，包括：

- 页面标题和导航；
- 按钮、聚焦控件、列表筛选器和空状态；
- 关系类型；
- 节点类型；
- 数量、日期和时间；
- 错误提示和来源操作。

前端组件中不硬编码中文或英文。目录结构：

```text
src/i18n/
├── index.ts
└── locales/
    ├── zh-CN/
    │   ├── common.json
    │   ├── navigation.json
    │   ├── relations.json
    │   └── knowledge.json
    └── en-US/
        ├── common.json
        ├── navigation.json
        ├── relations.json
        └── knowledge.json
```

动态关系类型通过稳定枚举映射到 translation key：

```text
common_question             → relations.commonQuestion
shared_domain               → relations.sharedDomain
convergent_conclusion       → relations.convergentConclusion
complementary_combination   → relations.complementaryCombination
knowledge_to_action         → relations.knowledgeToAction
different_methods_same_goal → relations.differentMethodsSameGoal
different_levels            → relations.differentLevels
multiple_perspectives       → relations.multiplePerspectives
different_contexts          → relations.differentContexts
condition_limits            → relations.conditionLimits
supports                    → relations.supports
diverges                    → relations.diverges
contradicts                 → relations.contradicts
partial_overlap             → relations.partialOverlap
no_reliable_connection      → collectionStates.noReliableConnection
```

结构关系不进入语义关系筛选或 badge，但无障碍说明使用独立 key：

```text
followed_by → structure.followedBy
branches_to → structure.branchesTo
```

来源范围同样由结构化参数和 translation key 组合：

```text
source.paragraphRange({start: 42, end: 44})
→ zh-CN：段落 42–44
→ en-US：Paragraphs 42–44
```

书名、章节标题和原文保持来源语言，不进入 UI 翻译资源。

数量和日期使用 `Intl.NumberFormat`、`Intl.DateTimeFormat` 和 i18next plural rules，不拼接固定中文单位。

#### UI 语言与内容语言

- UI locale 控制界面固定文案；
- Collection 和 Book 分别记录 `contentLocale` 与 `language`；
- 书名、作者名、原文引用和章节标题保持来源语言；
- Agent 生成的摘要、知识点和关系说明使用 Collection 的 `contentLocale`；
- 切换 UI locale 不自动翻译知识内容或 Collection Skill；
- 内容翻译属于后续独立生成能力，不由 i18n translation files 承担。

## 6. 页面规格与线框图

## 6.1 Collection 列表

### 目的

查看已有 Collection、书籍数量、知识展示和 Collection Skill，并进入 Collection。

### 线框图

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Books to Knowledge Graph                                                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│ Collections                                                                │
│ 把相关书籍组织成可探索、可追溯的知识网络。                                  │
│                                                                             │
│ [搜索 Collection……]                                      [全部状态 ▾]      │
│                                                                             │
│ ┌─────────────────────────────────────────────────────────────────────────┐ │
│ │ 谈判策略                                                                 │ │
│ │ 2 本书 · 5 个知识展示 · 8 个来源可追溯关联 · 1 个 Collection Skill      │ │
│ │                                                                         │ │
│ │ 《优势谈判》  《哈佛商学院谈判课》                        [打开]          │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

窄屏使用单列结构，不把桌面卡片等比压窄：

```text
┌────────────────────────────┐
│ Books to Knowledge Graph   │
├────────────────────────────┤
│ Collections                │
│ 把相关书籍组织成可探索、    │
│ 可追溯的知识网络。          │
│                            │
│ [搜索 Collection……      ] │
│ [全部状态 ▾              ] │
│                            │
│ ┌────────────────────────┐ │
│ │ 谈判策略                │ │
│ │ 2 本书 · 5 个知识展示   │ │
│ │ 8 个来源可追溯关联      │ │
│ │ 1 个 Collection Skill   │ │
│ │                        │ │
│ │ 《优势谈判》            │ │
│ │ 《哈佛商学院谈判课》    │ │
│ │                        │ │
│ │           整卡可点击打开 │ │
│ └────────────────────────┘ │
└────────────────────────────┘
```

- 每张 Collection 卡整卡可点击、可键盘激活打开，不依赖某个角落的独立“打开”按钮作为唯一
  可交互区域；
- 搜索框和排序控件占满可用宽度；统计信息在窄屏自动换行，不横向裁切或省略；
- 卡片、搜索框、排序控件和其中的可交互元素，最小触控目标均不小于 44×44 CSS px。

### 数据来源与生成方式

页面直接读取 `dist/data/index.json`。

- Collection 名称、说明和 route key 由 Compiler 在双出口编译阶段聚合进 `index.json` 本身；
  列表页只读取这一份 index，不逐个请求各 Collection 的 `collection.json`；
- 书籍摘要使用最小 portable 身份结构（`bookKey`、策展短名称 `title`、`displayIndex` 与
  `colorToken`），同样由 Compiler 按 Collection 的 `bookKeys` / `displayIndex` 顺序聚合进
  `index.json`；列表卡直接消费这些字段显示书名和非唯一颜色徽章，不自行推断书籍颜色，不携带
  Parser 原始完整书名，也不代表完整 Book 详情；
- 知识展示数量由 Compiler 汇总 Canvas 预设和方法链；
- 来源可追溯关联数量由 Compiler 统计最终 `edges.json` 中的书间关系；
- Collection Skill 状态来自对应 `CollectionSkillManifest`；
- `index.json` 是确定性 portable data，不写入“生成时间”等非确定性字段；构建诊断时间戳只保留
  在本地 build report；
- `index.json` 在双出口编译结束时统一生成，页面加载时不调用 Agent 或 LLM；
- Collection 列表搜索只匹配 index.json 已发布的名称、说明和策展短书名；搜索在浏览器内完成，
  不为每个 Collection 追加请求。查询先做 NFKC 规范化并按空白拆分，所有非空 token 都必须在
  合并后的可搜索文本中出现；因此 `哈佛 商学院` 可以匹配 `哈佛商学院谈判课`。
- `q` 与 `sort` 是 URL 参数。排序值只有 `name`、`relations`、`books`；空查询会从 URL 移除，
  无效排序值规范化为 `name`。默认按当前 UI locale 的名称排序，不以跨书关系数量作为价值排名；
  关系数和书数排序只在用户明确选择时生效，并以名称和稳定 route key 作为并列顺序。
- 搜索输入使用 history replace，用户主动切换排序使用 history push；默认 `name` 不写入 URL，
  显式选择 Name 也删除 `sort`。空发布索引与有索引但无匹配结果是两个诚实的空状态。

## 6.2 Collection 概览

### 目的

在不进入复杂图谱前，让用户看懂书单构成、各书贡献、书间关系和可探索入口。书间关系在本页
内按策展顺序阅读，不另设独立关系页面。

### 线框图

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ 谈判策略                                                                   │
│ 用两本谈判书比较策略、利益、信息与决策结构。                              │
├─────────────────────────────────────────────────────────────────────────────┤
│ [仅 degraded 时] 部分内容因原文变化暂不可用，已隐藏待核对内容。            │
│                                                                             │
│ 书架（书籍纵向排列，不使用横向轮播）                                        │
│                                                                             │
│ ┌─────────────────────────────────────────────────────────────────────────┐ │
│ │ 01 《优势谈判》 · 作者 · 主题数量 · 章节数量 · 知识点数量                 │ │
│ │    关注重点……                                                             │ │
│ │    [主题 A 3] [主题 B 9] [主题 C 4]                                      │ │
 │ │    [主题摘要展开]                                        [打开单书地图]   │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                             │
│ ┌─────────────────────────────────────────────────────────────────────────┐ │
│ │ 02 《哈佛商学院谈判课》 · 作者 · 主题数量 · 章节数量 · 知识点数量         │ │
│ │    关注重点……                                                             │ │
│ │    [主题 A 1] [主题 B 6] [主题 C 7]                                      │ │
│ │    [主题摘要 disclosure]                                [打开单书地图]   │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                             │
│ 这些书为什么放在一起                              [在知识全景中查看全部] │
│                                                                             │
│ ┌─ 01 关系标题 ───────────────────────────────────────────────────────────┐ │
│ │ 两端知识项 · 两本书 · 关系类型；策展人解释……              [打开专题视图] │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                             │
│ ┌─ 02 关系标题 ───────────────────────────────────────────────────────────┐ │
│ │ 两端知识项 · 两本书 · 关系类型；策展人解释……              [打开专题视图] │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│                              [展开其余 N 条关系]                            │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

概览不重复“浏览 Skill / 展示知识图谱”页级操作；这些目的地由同一行顶部工作区
导航提供。窄屏纵向堆叠：书籍卡改单列，主题覆盖保持逐主题的纯文本书籍清单，
关系行单列排列：

```text
┌────────────────────────────┐
│ 谈判策略                    │
│ 用两本谈判书比较策略、利益、 │
│ 信息与决策结构。            │
├────────────────────────────┤
│ 书架（按书籍纵向排列，不使用横向轮播） │
│                            │
│ ┌────────────────────────┐ │
│ │ 《优势谈判》 · book1    │ │
│ │ 侧重：策略、节奏、让步  │ │
│ │ 12 个核心知识点         │ │
│ │       整卡进入单书地图  │ │
│ └────────────────────────┘ │
│ ┌────────────────────────┐ │
│ │ 《哈佛商学院谈判课》    │ │
│ │ book2                   │ │
│ │ 侧重：利益、决策、关系  │ │
│ │ 11 个核心知识点         │ │
│ │       整卡进入单书地图  │ │
│ └────────────────────────┘ │
│                            │
│ 每本书内联主题摘要          │
│ 策略技巧                    │
│ 先打开谈判空间，再用节奏…   │
│ book1  3 个知识点           │
│ book2  4 个知识点           │
│ 利益分析                    │
│ 先识别真正关心什么，再决…   │
│ book1  2 个知识点           │
│ book2  4 个知识点           │
│                            │
│ 这些书为什么放在一起 [在知识全景中查看全部] │
│ ┌────────────────────────┐ │
│ │ 打破谈判僵局            │ │
│ │ 互补搭配 · 4 个知识点   │ │
│ │ [查看完整主题说明]      │ │
│ └────────────────────────┘ │
└────────────────────────────┘
```

- 单书 Collection 不经过本页：loader 直接重定向到该书的单书知识地图；本页只处理多书 Collection；
- 书籍卡标题后显示稳定的 `book<displayIndex>` 标签；每个主题下直接列出参与书籍和知识点数量，
  不使用容易被误解为百分比或完成度的条形图；窄屏下保持同一文本结构纵向排列；
- 书架按书籍纵向排列，不使用横向轮播；九本书也保持九张可读的纵向书籍 sheet；
- 每本书的主题芯片按 BookRuntime 顺序展示；同一本书一次最多展开一个主题摘要，重复选择已展开主题
  时收起它；主题交互不改变 URL；
- 关系行按 `overview.connections` 的策展顺序展示，不显示“推荐”徽章；窄屏不压缩或省略作者、关系类型和解释。

### 数据来源与生成方式

页面读取：

```text
dist/data/collections/<routeKey>/
├── collection.json
├── nodes.json
├── edges.json
└── views/overview.json
```

- Collection 描述和默认 Canvas 预设来自 `collection.yaml`，由 Compiler 写入 `collection.json`；
- `sourceMaintenanceStatus` 来自 Compiler 的锚点迁移与隔离结果，只在 degraded 发布时显示；
- 每本书的短名称 `short_title`、`focus_summary` 和策展知识项来自对应 `book-map.yaml`；
- `books/<bookKey>.json` 将 `short_title` 发布为页面统一使用的 `title`，并将 Parser 原始标题
  单独发布为 `fullTitle`；Web 只允许 Collection 概览书籍卡的标题提示读取 `fullTitle`；
- 正式 Book Map 主题必须提供 `themes[].summary`；它是唯一允许发布到 Web、Collection Skill
   和 overview preview selection 的主题说明真源；
- 概览书架默认显示每个主题摘要的首句 `lead`，点击“查看完整主题说明”后展开同一字段的
  `disclosure` 句子；Web 不重新总结或拼接主题摘要；
 - `themes[].summary` 是必填的来源可追溯转述：2–3 句话、40–320 grapheme，且所有判断都必须落在
   当前主题成员 `itemRefs` 与其 `sourceRefs` 构成的 source closure 内；概览书架默认显示首句
   `lead`，点击“查看完整主题说明”后展开同一字段的 `disclosure` 句子；
- 主题名称来自 Book Map 和 Collection 策展数据，覆盖率由 Compiler 根据主题关联节点数计算；
- 主题覆盖只用于概览索引，不生成独立 Canvas 预设或 KnowledgeNode；
- Collection 概览书架直接使用 BookRuntime 的 `themes[].summary`，不在 Web 端重新改写、续写或从标题/节点摘要拼接；
- `connections.yaml` 仍是跨书关系的策展真源；Compiler 将其与 `views/overview.yaml`、`edges.json` 和
  `nodes.json` 校验后投影为 `overview.connections`；
- 连接类型、说明、参与书籍和节点数量由 Compiler 从 `edges.json` 聚合；
- 每条连接的 `title` 原样投影自 `connections.yaml` 对应条目，不由 Compiler 或 Web 重新生成
  或截断；
- 每条连接携带 nullable `target`：存在已校验的 `recommendedPresetKey` 时指向对应 Canvas
  预设或 MethodChain；`recommendedPresetKey` 缺失或指向已失效的预设/链路时 `target` 为
  `null`；
- 卡片按钮只在 `target` 非空时可点击并跳转到 Compiler 提供的探索 URL；target 为空时不得生成伪链接，
  关系行仍显示关系类型、参与书籍、两端知识项和 explanation；
- `recommendedConnectionKeys` 仍可存在于运行时 schema v2 以保持兼容，但概览不读取 recommendedConnectionKeys 决定概览呈现，
  不用它选择、排序、标记或隐藏关系；
- 关系行展示的节点范围只来自该连接自身的两个端点，不借用 Canvas 预设的 `focusNodeIds` 扩大范围；
- 页面内容在 Agent 编译阶段生成，网页只做静态渲染。

### 交互

- Collection 概览首屏展示前 4 条关系；若超过 4 条，使用“展开其余 N 条关系”显示其余关系，展开后
  改为“收起”，不改变 `overview.connections` 的顺序；
- 概览关系不按 `recommendedConnectionKeys` 筛选或排序，也不显示推荐标记；
- 点击“在知识全景中查看全部”进入当前 Collection 的 `/graph` alias，并落到 `full-graph`
  预设；
- `target` 非空时，关系行提供对应的探索 URL；target 为空时不得生成伪链接，不显示禁用态按钮，
  改为诚实的无专题视图说明；
- 多书 Collection 没有可靠关联时，显示“暂无关联”状态，并保留页面已有的书籍卡与“查看单书
  地图”入口，不新增额外的单书内容区块。

## 6.3 单书知识地图

单书知识地图是主题分组、章节锚定的阅读列表，不是图谱，也不再提供 cards / graph toggle。
它只投影当前书的 `BookRuntime`、portable nodes、sources、relations 与 ViewIndex，不创建新的
知识或关系 authority。主题顺序来自 `BookRuntime.themes`，章节顺序来自 `BookRuntime.outline`，
主题内节点顺序来自主题的 `nodeIds`。

单书阅读的证据路径固定为：**主题摘要 → 节点摘要 → ChapterDigest → 段落定位**。
Book Map 模型只携带 ChapterDigest descriptor（`chapterKey`、`digestState`、`digestPath`），不读取
Digest 正文；只有 ready 行被展开时才调用现有可取消的 ChapterDigest lazy loader。节点按其来源
首次出现的 outline 章节放置一次；跨多个章节的节点保留全部 chapter keys 并标记 `spansChapters`。
非连续章节覆盖必须显式显示 gap，不能渲染成连续范围。source location 只显示章节标题和段落
范围，不暴露本地文件路径。

矩阵 cell 保持多关系选择状态，在 inspector 中直接展示该主题组合的全部 authored edge，
不再为每条关系提供第二层“关系说明” action。`relation=<edgeId>` 仅作为其他页面进入全景的
精确关系深链。关系 URL 的 repeated `book`
参数按 BookRuntime `displayIndex` 排列，失效 edge、错误端点或非跨书关系使用 `replace` 清理，
不得猜测另一条关系。

Loader 必须同时校验 `collection.bookKeys`、完整 BookRuntime roster 与 `ViewIndex.books` 的
`bookKey`、标题和 `displayIndex` 身份；缺失、重复、额外或不匹配的 roster 成员直接拒绝渲染。

桌面 NodeDetails 使用 workspace-owned `CollectionWorkspaceRailProvider` 注册的非模态 rail，
以 reactive `railOpen` 推动工作区让位；provider 外打开 rail 必须抛出明确 invariant。低于
48rem 内容断点时改用 modal bottom-sheet；51.9375rem shell density 断点不决定 NodeDetails
placement。prototype 的说明文字不是产品内容，也不得进入 Web 文案。

### 目的

在跨书综合之前，展示一本书自己的知识结构和独立声音。页面同时保留两层结构：

- **原始目录**：Parser 从 EPUB/PDF 目录和章节标题中确定性提取；
- **本书的核心观点与方法**：Agent 阅读章节后提炼的主题、方法、步骤和书内关系。

进入页面时默认显示核心知识概览。点击原始目录中的章节后，主区域聚焦该章相关的知识项。

P0-E1 使用**主题分组卡片**呈现单书知识，不依赖 P0-E2 的 KnowledgeCanvas、Canvas 预设或
预计算坐标。P0-E2 再使用同一批 KnowledgeNode 与书内 KnowledgeEdge 提供图形化知识结构，
不改变节点身份、主题归属或来源引用。

### 线框图

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ ← 返回书单      《优势谈判》                                  来源可追溯 │
├───────────────────────┬─────────────────────────────────────────────────────┤
│ 原书目录              │ 本书主要关注什么                                    │
│                       │                                                     │
│ 01 <原书章节标题>     │ 通过策略、节奏、信息和让步设计影响谈判过程。          │
│ 02 <原书章节标题>     │                                                     │
│ 03 <原书章节标题>     │ 本书的核心观点与方法                                 │
│ 04 <原书章节标题>     │                                                     │
│ 05 <原书章节标题>     │ 开局定价策略                                         │
│                       │ 先用高锚定打开议价空间，再用节奏与让步控制交换条件。 │
│                       │ [查看完整主题说明]                                   │
│                       │ [狮子大开口] [拒绝首次报价] [钳子策略]               │
│ [查看完整章节]        │                                                     │
│                       │ 僵局、困境与死胡同                                   │
│                       │ 先区分停滞类型，再决定是重排议题、重建动力还是引入他方。│
│                       │ [查看完整主题说明]                                   │
│                       │ [暂时搁置争议] [重建动力] [第三方介入]               │
└───────────────────────┴─────────────────────────────────────────────────────┘
```

窄屏不缩放桌面布局，改为单列阅读流：

```text
┌──────────────────────────────┐
│ ← 书单          来源可追溯   │
│ 《优势谈判》                  │
├──────────────────────────────┤
│ 本书主要关注什么              │
│ 通过策略、节奏、信息和让步…   │
│                              │
│ [查看原书目录]                │
│                              │
│ 开局定价策略                  │
│ 先用高锚定打开议价空间，再…   │
│ [查看完整主题说明]            │
│ ┌──────────────────────────┐ │
│ │ 狮子大开口与夹叉法        │ │
│ │ 概要最多显示两行…         │ │
│ └──────────────────────────┘ │
│ ┌──────────────────────────┐ │
│ │ 永远不要接受首次报价      │ │
│ │ 概要最多显示两行…         │ │
│ └──────────────────────────┘ │
│                              │
│ 僵局、困境与死胡同            │
│ [知识卡片]                    │
└──────────────────────────────┘
```

窄屏点击“查看原书目录”打开可关闭的目录层；知识项保持单列，不把桌面卡片网格压缩成小卡片。

### 数据来源与生成方式

Compiler 构建输入：

```text
compiled/books/<bookKey>/
├── manifest.json
└── chapters.json

curation/books/<bookKey>/
└── book-map.yaml
```

页面运行时只读取：

```text
dist/data/
├── books/<bookKey>.json
└── collections/<routeKey>/
    ├── edges.json
    └── views/*.json
```

- 左侧原始目录来自 Parser 输出的 `chapters.json`，标题必须是原书目录或正文识别出的章节标题；
- 页面短书名由 Agent 明确写入 `book-map.yaml` 的 `short_title`，Compiler 不得从 Parser 完整标题
  截断或猜测；所有页面可见书名读取编译后的 `title`；
- “本书主要关注什么”由 Agent 根据目录、章节摘要和反复出现的主题生成，写入 `book-map.yaml` 的 `focus_summary`；
- `focus_summary`、主题、策展知识项和书内关系来自 Agent 生成的 `book-map.yaml`，UI 显示为
  “核心知识点”；
- `themes[].summary` 是正式主题的必填字段：必须使用 2–3 句话完成主题级转述，总长度为
  40–320 grapheme，不得为空、不得只写数量、不得退化成章节目录解释；
- P0-E1 的主题分组来自 `themes[].itemRefs`；主题顺序和主题内知识项顺序只用于稳定展示，
  **不表示** `followed_by`、因果关系或方法执行顺序；
- 每个主题卡默认只显示 `themes[].summary` 的首句 lead；点击“查看完整主题说明”后展开剩余
  disclosure 句子。首句与 disclosure 都来自同一字段，不允许前端、Skill 或 Compiler 为了版面
  重新总结；
- 主题 summary 的每个判断都必须能由该主题成员的证据闭包支持；不得引用原文，不得借用其他主题
  的节点或 source label 补齐含义，也不得由标题或节点摘要自动拼接；
- P0-E1 不根据数组位置、章节顺序或语义相似度推导书内关系；已有书内关系可以在节点 Drawer
  的“相关知识”区显示，但不为缺少关系的节点自动连线；
- P0-E2 的图形化“核心知识结构”来自同一 Book Map 的知识项、显式书内关系和 Compiler
  生成的布局，不等于章节目录；
- 主题 summary 只服务单书阅读与 Collection 概览预览，不生成独立 Canvas、阶段摘要节点、
  主题聚合边或新的图关系真源；
- “参与书间关联”的可点击入口只在对应 Canvas 预设或方法链已经生成并通过校验后显示；
- 默认页内容由 Compiler 从 `book-map.yaml` 生成到 `dist/data/books/<bookKey>.json`，UI 运行时不重新抽取或总结。

### 知识结构呈现

产品 UI 不使用 Mermaid 渲染单书知识结构。Mermaid 和 ASCII 图只用于产品文档。

P0-E1 按主题渲染响应式卡片区：

```text
主题标题
主题摘要首句
[查看完整主题说明]
N 个核心知识点

[知识卡片] [知识卡片] [知识卡片]
```

- 每个可用知识项恰好出现在一个主题分组中；
- 主题标题下方固定显示 `themes[].summary` 的首句 lead，并提供“查看完整主题说明” disclosure；
- 桌面端主题内使用自适应卡片网格；窄屏使用单列卡片流；
- 没有书内关系的书仍能完整展示主题和知识项，不创建装饰性连接线；
- 存在书内关系时，P0-E1 在 Drawer 中列出关系类型、另一端节点和说明；
- P0-E2 才将同一批节点和显式书内关系交给 KnowledgeCanvas，以 React Flow 和 Compiler
  预计算坐标显示图形化结构。

每个知识项使用统一的精简卡片：

```text
┌──────────────────────────────┐
│ 1 · 方法          作者观点   │
│ 暂时搁置核心争议  AI         │
│ 核心问题无法推进时，先处理…  │
└──────────────────────────────┘
```

- `title` 必填，作为节点主标题；
- `summary` 必填，使用 1–2 句说明该知识点是什么；
- 卡片默认显示最多两行概要，超出部分截断；
- provenance 标签必显，用户无需打开 Drawer 即可区分作者观点、原文推断和 AI 综合；
- 标题后的 `AI` 是 `titleSource=curated_label` 派生的渲染标记，不属于标题文本；
- 书籍编号、策展短名称和颜色共同标识节点来源；
- 卡片尺寸不因完整详情长度无限增长。

### 交互

- 点击章节，筛选并重组为与该章来源有关的主题分组卡片；
- 点击知识项，打开右侧详情；
- 单书页面始终是主题分组、章节锚定的阅读列表；章节行展开 ChapterDigest，知识项打开统一
  NodeDetails，不提供“主题卡片 / 图形结构”切换，也不接受 `?view=graph`；不把来源章节关联
  伪装成图布局；
- 一本书没有任何 `internalEdgeIds` 时，Book Map 仍完整显示该书全部主题、章节和知识项，
  关系注释显示诚实空态，不补线、不借助节点顺序或主题分组伪造连接；
- P0-E1 不显示尚无 Canvas 预设或方法链承接的书间关联入口，也不渲染禁用的假入口；
- P0-E2 可以标记哪些核心知识点已参与书间关联，并从有效入口进入对应探索页。

点击“打破僵局”等书间关联入口时，进入该关联对应的 Canvas 预设或方法链：

```text
/collections/<routeKey>/explore/knowledge-canvas?preset=<presetKey>
或
/collections/<routeKey>/explore/<methodChainKey>
```

只有已经生成并通过校验的 Canvas 预设或方法链才显示为可点击入口。点击具体观点、方法、条件
或案例节点时，才打开节点与来源详情 Drawer。

点击左侧原书章节标题后保持在单书知识地图页面，并写入章节查询参数：

```text
/collections/<routeKey>/books/<bookKey>?chapter=<chapterKey>
```

主区域切换为：

```text
本章标题
本章主题分组知识点
查看完整章节
```

E1 没有独立的“本章摘要”运行时数据来源，前端不得拼接该章匹配节点的 `summary` 冒充章节摘要；
若未来需要展示本章摘要，必须新增独立的策展字段（例如 `book-map.yaml` 的 chapter 级摘要）和
对应的 Compiler 发布合同，不能由 UI 层自行生成或拼接。

“查看完整章节”进入来源浏览页；清除 `chapter` 参数后恢复整本书主题分组概览。

### 节点详情

点击任意节点后，右侧 Drawer 使用现有节点、关系和来源数据组合展示：

```text
节点类型与标题
简短概要
所属书籍与章节
与其他知识点的关系
原文引用与上下文
查看完整章节
```

第一版不要求为每个节点额外生成独立长文。方法、条件或案例需要补充说明时，可以在
`book-map.yaml` 中增加可选的 `details`、`steps`、`when_to_use` 或 `limitations`。

## 6.4 统一知识画布与知识全景

### 目的

Knowledge Canvas 负责 authored Canvas 预设的节点图渲染。知识全景 `full-graph` 改由书籍—主题
矩阵和 KnowledgeEdge 关系矩阵呈现；共答聚焦、分层、多视角和局部桥梁仍使用 KnowledgeCanvas，
方法链路因包含有序 transition、条件分支和适用边界，继续使用专用渲染器。所有 renderer 仍
消费同一套 KnowledgeNode、KnowledgeEdge 和 ViewIndex 数据，不创建第二套图谱真源。

底层完整图始终是：

```text
Collection Knowledge Graph
= 每本书当前已策展并编译的全部 KnowledgeNode
+ 每本书内部的 KnowledgeEdge
+ 不同书籍节点之间的 KnowledgeEdge
```

`full-graph` 在 UI 中统一显示为“知识全景”。它表示不切割当前已编译的知识图，不表示 Agent
已穷尽两本书的全部知识。Demo 使用代表性策展切片，因此知识全景只对当前切片保持完整。

书籍、阶段、层级、视角、问题和桥梁标题都是画布分组或页面元数据，不是知识边端点。所有真实
关系始终连接具体 KnowledgeNode：

```text
advantage/suspend-core-dispute → advantage/build-peripheral-agreement：书内关系
harvard/identify-interests → harvard/create-options：另一本书的书内关系
advantage/build-peripheral-agreement → harvard/identify-interests：跨书关系
```

### 第一版线框图

```text
[知识全景]  问题探索：[选择一个问题 ▾]
            跨书主题：[选择一个跨书主题 ▾]
            方法路径：[选择一条方法路径 ▾]

[聚焦书籍：已选 2 本 ›] [聚焦内容：全部 ›] [聚焦关系：全部 ›]

┌─ ● 1 优势谈判 ───────────────────────────────────────────────────────────┐
│ 识别谈判僵局                                          作者观点           │
│ 当核心问题无法继续推进时……                                              │
│                    ╲                                                     │
└─────────────────────╲─────────────────────────────────────────────────────┘
                       ╲ 互补搭配
┌─ ● 2 哈佛谈判课 ─────╲────────────────────────────────────────────────────┐
│                       区分立场与利益                  作者观点           │
│                       从表面要求进入真实关切……                           │
└──────────────────────────────────────────────────────────────────────────┘

图例：书籍颜色表示来源；实线表示书内关系；虚线表示跨书关系。
      节点概要由 AI 生成，不是原文引用；所有连线均为系统依据原文整理。
```

V1 为谈判 Demo 的全部节点和边生成坐标并保持在 React Flow 数据中。聚焦只改变视觉权重，不
删除节点或边，因此任何聚焦组合都不会产生孤儿边。

桌面 Canvas 首次挂载和每次切换预设时都对当前 `fitNodeIds` 执行一次 `fitView`，使知识全景、
问题、跨书主题和方法路径返回 Canvas 时都从完整可见的缩放状态开始。聚焦条件只改变强调状态，
不触发重新布局或重置用户在当前预设内的手动缩放。

### 移动呈现

`< 48rem` 不挂载桌面 React Flow 画布实例，也不对完整图执行整体缩放去容纳全部节点。移动
KnowledgeCanvas 退化为纵向阅读流，阅读顺序固定为：

```text
┌────────────────────────────┐
│ 如何打破谈判僵局？          │ ← 视图说明（标题/目标/问题）
│ 问题探索：[共答聚焦 ▾]      │ ← view picker
├────────────────────────────┤
│ [聚焦书籍：已选 2 本 ›]     │ ← 点击后打开焦点对话框：书籍
│ [聚焦内容：全部 ›]          │ ← 焦点对话框：内容来源
│ [聚焦关系：全部 ›]          │ ← 焦点对话框：关系
├────────────────────────────┤
│ ● 1 优势谈判                │ ← 书籍/语义轨道（按 groups.order）
│ ┌────────────────────────┐ │
│ │ 1·判断 识别谈判僵局      │ │ ← 该轨道全部知识卡
│ └────────────────────────┘ │
│ ● 2 哈佛谈判课              │
│ ┌────────────────────────┐ │
│ │ 2·方法 区分立场与利益    │ │
│ └────────────────────────┘ │
├────────────────────────────┤
│ 关系                        │ ← layoutEdgeIds 显式关系卡
│ ┌────────────────────────┐ │
│ │ 互补搭配                │ │
│ │ 识别谈判僵局 ↔ 区分立场  │ │
│ └────────────────────────┘ │
├────────────────────────────┤
│ 支持综合                    │ ← common-question 专属 support card
│ ┌────────────────────────┐ │
│ │ 综合建议：先恢复推进…    │ │
│ └────────────────────────┘ │
└────────────────────────────┘
                                 ↓ 点击知识卡
                        节点 bottom sheet（§6.7 移动呈现）
```

- 移动端不初始化桌面 `.react-flow` 画布实例，不提供画布横向拖动手势，也不通过整体缩放把
  完整图塞进屏幕；知识结构完全通过上述纵向轨道和关系卡表达；
- 书籍/语义轨道按 runtime `groups.order` 排列，轨道标题使用该组 `title`；同一轨道下按该组
  节点原始顺序列出该组全部知识卡；非聚焦项排在核心项之后并降低视觉权重，但不得删除；
- 关系区只渲染当前预设 `layoutEdgeIds` 中的显式关系，不得从轨道顺序、空间关系或语义相似度
  推断连接；
- `common-question` 预设额外渲染独立“支持综合”卡片区，来自 `supportLinks` 的中性汇聚投影，
  不进入关系类型筛选，也不作为语义关系文案出现在 NodeDetails 或关系列表中；
- 上述轨道、关系卡和 support card 在 320 CSS px 视口宽度下不得产生横向滚动；卡片内容换行
  展示，不得横向压缩或截断书名/标题；
- 点击知识卡打开节点 bottom sheet（§6.7），一次只允许一层覆盖：关系展开层或其他目录层与节点详情
  不能同时展开，触发打开节点详情时先关闭当前目录层。

### 画布预设

第一版 Canvas 预设包括：

| `kind` | 用途 | 分组与布局 |
|---|---|---|
| `full-graph` | 查看“知识全景”（完整 Collection Knowledge Graph） | 按书籍和 Book Map 结构分组，容器布局 |
| `common-question` | 比较多本书如何回答同一问题 | 按书分栏，综合节点位于汇聚位置 |
| `layered` | 按尺度、包含或约束顺序组织节点 | 自定义层级分组，纵向层带 |
| `multi-perspective` | 并列展示对同一对象的解释框架 | 自定义视角分组，辐射布局 |
| `local-bridge` | 聚焦一组经过确认的跨书边及其上下文 | 按书分组，高亮桥梁核心 |

主题地图不再作为 Canvas 预设。共享主题和覆盖率显示在 Collection 概览，作为进入书籍、关系
或其他预设的索引。

`full-graph` 固定为第一个“知识全景”按钮。其余发布展示按意图分组：`common-question` 与
`multi-perspective` 进入“问题探索”，`local-bridge` 与 `layered` 进入“跨书主题”，所有
`method-chain` 进入“方法路径”。每个分类内部按 `priority` 排序，不再使用“更多视图”混合
Canvas 与 MethodChain。V1 每个 Collection 最多编译 8 个 Canvas 预设；每个预设必须包含
唯一 `key`、`priority` 和适用理由 `reason`，并明确 `requiredForRelease`。

### 分组数据合同

节点的 `bookKey` 是稳定来源归属；预设分组只是显示方式。同一个节点可以在分层预设中位于
“组织层”，在多视角预设中位于“决策视角”，但底层仍是同一个节点。

分组使用 discriminated union：

```yaml
# 引用 Book Map 的稳定书籍与阶段结构
grouping:
  type: book-structure
  groupRefs:
    - advantage/preparation
    - harvard/interests

# 只按书籍分栏，不复制 Book Map 阶段
grouping:
  type: book-columns
  bookKeys:
    - advantage
    - harvard

# 预设自带的层级或视角分组
grouping:
  type: custom
  groups:
    - key: organization
      title: 组织与权限
      order: 1
      nodeKeys:
        - advantage/decision-authority
```

`groupRefs`、`bookKeys` 和内联 `groups` 不能同时出现。`book-structure` 只能引用 Book Map
分组，不能在预设中复制或覆盖标题、概要和节点列表。

V1 的所有 Canvas 预设都保留完整节点集。预设语义分组没有收录的节点，由 Compiler 自动归入
上下文区域，不要求 Agent 为了布局把无关节点强行归层或归入某个视角：

```yaml
grouping:
  type: custom
  groups:
    - key: organization
      title: 组织与权限
      order: 1
      nodeKeys:
        - advantage/decision-authority
  ungrouped:
    placement: context-periphery
    title: 其他
```

`ungrouped.placement` 只能是：

| 值 | 用途 |
|---|---|
| `context-periphery` | 将未归组节点放在主要语义分组外围，适用于辐射和容器布局 |
| `trailing-band` | 将未归组节点放在最后一个弱化背景带，适用于纵向层级 |
| `side-column` | 将未归组节点放在弱化侧栏，适用于按书分栏 |
| `below-convergence` | 将无书籍归属的综合节点放在各书回答下方的汇聚区 |

需要对特定系统节点使用不同位置时，Compiler 输出确定性覆盖规则：

```yaml
ungrouped:
  placement: side-column
  overrides:
    - match: ai-synthesis
      placement: below-convergence
```

`match` 是 Compiler 支持的固定枚举，不接受任意表达式。V1 只定义 `ai-synthesis`，匹配
`provenance=ai_synthesis` 且 `bookKey=null` 的节点。

Compiler 根据预设 `kind` 和 `layout` 提供默认值：`layered` 使用 `trailing-band`，
`multi-perspective` 使用 `context-periphery`，`local-bridge` 使用
`context-periphery`。`common-question` 中 `bookKey=null` 的 `ai_synthesis` 节点固定进入
Compiler 生成的综合分组并使用 `below-convergence`；其他未参与回答的节点进入
`side-column` 上下文区。系统生成的上下文区和综合分组是布局容器，不是 KnowledgeNode，也
不能成为 KnowledgeEdge 端点。

“每个 KnowledgeNode 恰好归入一个逻辑分组”只约束 Book Map 的书内逻辑结构。Canvas 的
`custom` 分组只表达当前预设需要强调的语义组织，不要求覆盖全部节点。Compiler 必须保证每个
运行时节点最终具有一个语义分组或系统生成的上下文分组，并为全部节点生成坐标。

### 聚焦规则

画布内不使用“筛选”或“仅看”。书籍、内容来源和关系类型显示为同一行、同一视觉规格的三个
“聚焦”按钮；按钮正文同时显示当前选择摘要，超长短书名省略，完整值保留在 `title` 和
accessible name 中。点击按钮打开草稿对话框：

- 书籍对话框按稳定编号和策展短名称列出 1–N 本书，允许多选；“全选”选择全部书籍，
  “取消全选”回到第一本书，任何时刻至少保留一本；选择全部时运行时用 `bookKeys=null` 表示，
  选择子集时按 Collection 稳定顺序保存精确 `bookKeys`；
- 内容与关系对话框使用单选项；
- “确认”才应用草稿并重绘强调状态；“取消”、关闭按钮、Escape 和背景点击都丢弃草稿并恢复
  触发按钮焦点；
- 三个维度相互独立，切换 Canvas 预设时全部恢复为该预设的初始聚焦状态。

聚焦的强调合同：

- 非聚焦节点和边降低视觉权重，但仍保留、可点击和可访问；
- 用户聚焦匹配集合由书籍、内容来源和关系类型三类聚焦条件共同计算；
- 未选择书籍子集时，强调节点集合为 `preset.focusNodeIds ∪ userFocus.matchingNodeIds`；
- 选择书籍子集后，书籍条件是显式边界：不属于已选书籍的普通节点不能因预设核心继续保持
  明亮；无书籍归属的 AI 综合节点只有在预设核心声明时才可保留；
- 强调边集合为通过书籍边界的 `preset.highlightEdgeIds ∪ userFocus.matchingEdgeIds`，并且一条边
  只有两端都强调时才可强调；
- 知识全景没有固定核心时，用户聚焦可以独立决定强调集合；
- Canvas 下方关系列表随当前视图的 `layoutEdgeIds`/support links 切换，但不随三个聚焦条件
  删除条目；聚焦只改变画布和移动关系卡的明暗，完整文字关系列表继续承担无障碍核验；
- 探索索引等真正移除列表项的页面仍然可以使用“筛选”。

V1 不实现会移除节点的 Canvas 筛选、阶段折叠或聚合边；书籍多选只改变强调状态，不移除节点。

### URL 与历史记录

预设切换、节点开关和 `/graph` 别名遵循统一的浏览器历史合同：

- 切换到另一个合法 Canvas 预设使用 push 语义（不带 `replace`），使浏览器 Back 能够恢复
  上一个预设；
- 当前预设在 URL 中缺失或指向不存在的 preset 时，使用 `replace()` 规范化为
  `defaultCanvasPresetKey`，不产生可回退的历史记录；
- 打开节点详情写入 `?node=<nodeId>` 使用 push；关闭详情（关闭按钮、Escape、点击背景）从
  URL 移除 `node` 使用 `replace()`；因此 Back 会跳过“已关闭的节点”，恢复到打开节点之前的
  预设或页面状态，不会重新弹出刚关闭的详情；
- 无效的 `preset`、`node` 或 `viewKey`（不存在、格式非法、指向未通过校验的预设）一律在
  loader 或 effect 边界 `replace()` 清除或规范化，不渲染部分损坏的画布；
- `/collections/<routeKey>/graph` 固定 `replace()` 到
  `/explore/knowledge-canvas?preset=full-graph`，即使 `defaultCanvasPresetKey` 指向其他
  合法预设，也不借用它作为别名目标；
- 单书 Collection 访问 `/graph` 或任意 `/explore/*` 深链同样使用 `replace()` 规范化到
  `/books/<bookKey>`（见 §4.3），并清理废弃的 graph 查询参数；Back 不会返回这些别名 URL；
- MethodChainView 复用相同的节点 push/replace 规则，但切换到 `/explore/<methodChainKey>`
  时移除 `preset` 参数，不保留上一个 Canvas 的预设查询串。

### 编译期布局

`containers`、`columns`、`vertical-bands` 和 `radial` 是不同 ELK 布局配置。Compiler 在
Node.js 中为每个预设运行固定版本的 ELK，并将所有渲染节点的位置写入运行时 JSON：

```yaml
key: decision-authority
type: canvas
kind: local-bridge
title: 决策权限
reason: 三本书在决策权限与实际决策链上存在明确衔接。
priority: 3
requiredForRelease: false
grouping:
  type: book-structure
  groupRefs:
    - advantage/authority
    - harvard/interests
  ungrouped:
    placement: context-periphery
layout: containers
focusNodeIds:
  - n_verify_authority
  - n_identify_decision_chain
highlightEdgeIds:
  - e_authority_to_decision_chain
positions:
  # 实际编译产物必须包含当前预设中全部渲染节点
  n_verify_authority: {x: 320, y: 180}
  n_identify_decision_chain: {x: 620, y: 180}
fitNodeIds:
  - n_verify_authority
  - n_identify_decision_chain
fitPadding: 48
dimNonFocus: true
```

`positions`、`fitNodeIds` 和 `fitPadding` 只存在于 Compiler 输出，不由 Agent 编写。运行时
不保存固定 `defaultViewport`；客户端根据容器尺寸对 `fitNodeIds` 调用 `fitView`。
`fitPadding` 的数值单位固定为 CSS px；例如 runtime 的 `48` 必须作为 React Flow 的
`"48px"` 传入，不能直接传 legacy numeric padding `48`。

Compiler 与 Web 从 browser-safe 的 `@bkg/schema/src/canvas-layout-metrics.ts` 共用唯一布局指标：

```ts
CANVAS_NODE_SIZE_PX = { width: 260, height: 96 }
CANVAS_CENTER_NODE_SIZE_PX = { width: 40, height: 40 }
CANVAS_GROUP_PADDING_PX = 20
CANVAS_CONTAINER_PADDING_PX = 12
CANVAS_FIT_PADDING_PX = 48
```

ELK 输入、layout fingerprint、Web 节点 DOM 和 group bounds 都使用这些常量，不复制数字。
`CANVAS_GROUP_PADDING_PX` 控制叶级虚线分组相对节点的留白，父级容器在子 group 并集之外
只增加 `CANVAS_CONTAINER_PADDING_PX`；`CANVAS_FIT_PADDING_PX` 只控制镜头 `fitView` 留白，
三者不能混用。同一父分组下的兄弟 group 边界不得出现正面积相交；
父 group 包含子 group 属于有意的层级嵌套，不视为重叠缺陷。
Canvas 节点固定为 260×96 CSS px：第一行标题与 provenance 标签并排，标题弹性占位、单行
省略，provenance 不收缩；概要最多两行，内容不得撑大节点。这里约束的是图形 CanvasNode；
E1 主题卡仍按响应式内容高度展示。

编译布局必须使用固定节点尺寸、稳定节点排序、固定 ELK 版本和固定配置。切换预设时，前端在
两组已知坐标之间执行位置过渡；节点 ID、书籍颜色和来源保持不变。动画支持
`prefers-reduced-motion`，关闭动效时直接切换坐标。

V1 浏览器 bundle 不包含 ELK，也不在客户端重新计算知识布局。

### 数据来源与生成方式

```text
dist/data/
├── books/<bookKey>.json
└── collections/<routeKey>/
    ├── nodes.json
    ├── edges.json
    ├── knowledge-canvas.json
    └── views/<methodChainKey>.json
```

### P1-A 证据化视图导读

Guided visual source of truth: h-question-solving-codex.html。question: one ruled step stack followed by the authored figure。cross-book and method: one shared vertical path template。guided pages do not render a local Explore mode switch。guided pages use normal reading density, not panorama expert density。prototype selector roles map one-to-one to guided production components；使用设计 token 不能替代对最终计算样式和原型构图的验证。

问题探索使用 guide 步骤与 authored Canvas 图版；跨书主题按 guide.steps 的声明顺序阅读；方法路径的顺序、角色、阶段、转换与分支只来自 MethodChainRuntime。浏览器不得从位置、相似度或边方向生成新的阅读顺序。

专题阅读页使用共享十级字阶：页面标题使用 display，结论使用 lede，正文使用 prose；控件、元数据和标签分别使用 ui、meta、micro/nano，不得新增页面局部字号。

P0 的 Canvas `reason`、MethodChain `goal`、KnowledgeEdge `explanation` 和节点摘要已能说明
“当前视图为什么存在”，但还不足以让用户只看视图就理解完整道理。P1-A 在现有
Canvas 和 MethodChain 上增加统一 `guide`，不建立第二套节点、关系或方法顺序真源：

```yaml
guide:
  summary: 两本书先区分停滞类型，再分别重建继续谈判的动力与流程。
  conclusion: 让停滞重新推进，需要同时降低继续行动的阻力，并改变持续制造僵局的结构。
  steps:
    - key: diagnose-stalemate
      title: 先判断谈判为什么停滞
      explanation: 普通僵局、困境和接近放弃的死胡同会需要不同干预。
      why: 如果没有分清状态，直接施加压力或让步都可能放大原有问题。
      how:
        - 检查是利益冲突、缺乏动力、流程失控还是决策权不足。
      nodeKeys:
        - advantage/stalemate-rebuild-momentum-item
        - harvard/control-the-process-item
      edgeKeys: []
      sourceRefs:
        - advantage/stalemate-rebuild-momentum
        - harvard/control-the-process
  conditions:
    - text: 双方仍有至少一项可以调整的议题、流程或参与者。
      sourceRefs:
        - advantage/stalemate-rebuild-momentum
  limitations:
    - text: 谈判已经进入双方都接近放弃的死胡同时，仅改变现有流程可能不足以恢复推进。
      sourceRefs:
        - advantage/impasse-third-party
```

固定合同：

- `guide` 是已有知识结构的证据化解说，不是独立的 KnowledgeNode、KnowledgeEdge
  或问答记录；
- P1-A 对所有 Agent 创作的非 `full-graph` Canvas 预设和 MethodChain 要求 `guide`；
  Compiler 合成的 `full-graph` 保留简短 `reason`，不伪造一条覆盖全图的线性论证；
- `guide.steps[].nodeKeys` 至少引用一个已策展节点，`sourceRefs` 至少引用一个已确认
  SourceSpan；`edgeKeys` 只能引用现有关系，不能以导读文字替代关系策展；
- `conditions` 和 `limitations` 都是可校验的证据声明，每条至少引用一个 `sourceRef`；
- Canvas 的节点与边仍是图形真源；导读步骤只能聚合和解释它们，不能声明图中
  不存在的结构关系；
- MethodChain 的 `steps`/`transitions`/`branches` 仍是方法顺序真源。`guide.steps`
  必须按主链顺序引用节点，不得重排、增加或绕过 transition；
- `guide` 可以说明方法怎么做、为什么有效以及使用边界，但不根据当前用户情况生成
  个人行动方案、执行勾选状态或个性化问答；后三者仍属于 P2；
- 前端不生成、补全或改写导读；策展 YAML 是唯一文字真源，Compiler 只解析 scoped
  refs、校验证据和投影运行时 ID；
- 桌面端和移动端共用同一份运行时导读。页面默认显示 `summary` 和 `conclusion`，
  问题页按结论 → guide 步骤 → authored Canvas 图版 → 条件与限制阅读；跨书主题和方法路径使用共享的单列编号路径，证据披露保持原生折叠；
- 选中导读步骤时仅高亮其声明的 `nodeIds` 和 `edgeIds`；关闭导读或选中另一步
  不改变 URL 中的当前视图，也不覆盖用户已确认的书籍、内容和关系聚焦条件。

P1-A 的第一批正式导读基于当前两书代表性策展切片生成，只承诺“在当前已策展
知识范围内完整解释”，不宣称已经考虑两本书的全部内容。P1-B 扩展逐章知识后，
使用同一 `guide` 合同重新生成受影响导读，不重做前端和运行时合同。

- Book Map 提供书内节点、书内边和稳定逻辑分组；
- `connections.yaml` 提供具体节点之间的跨书边；
- Agent 继续输出问题、层级、视角和桥梁的语义数据；
- Compiler 将语义数据规范化为 Canvas 预设，计算聚焦节点、强调边和全部节点位置；
- React Flow 只渲染编译结果、执行坐标过渡和视觉聚焦，不调用 Agent 或布局引擎；
- `/collections/<routeKey>/graph` 是
  `/collections/<routeKey>/explore/knowledge-canvas?preset=full-graph` 的便捷别名；
- 第一版使用文件，不需要数据库或图数据库。

### P1 大图能力

节点和边增长到无法在一屏清晰阅读后，再引入阶段折叠、局部展开、阶段摘要和聚合边无损还原。
这些能力不属于谈判 Demo 的 P0。是否启用由节点数、边数、布局面积和设备尺寸共同决定，不使用
单一固定节点阈值。

## 6.5 书间关系呈现边界（无独立页面）

### 目的

跨书关系由 Collection 概览内的关系行逐条呈现，用于阅读和核验策展关系；不创建独立关系页面，也不在
工作区导航中提供“书间关系”入口。需要查看各书当前策展逻辑骨架及全部已编译跨书边时，
进入 Collection 知识画布的“知识全景”预设。

### 线框图

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ 这些书为什么放在一起                                  [查看知识全景]       │
├─────────────────────────────────────────────────────────────────────────────┤
│ 首屏显示前 4 条关系；其余关系通过本地展开，不提供独立筛选目录。          │
│                                                                             │
│ 关系按 `overview.connections` 的策展顺序排列                              │
│                                                                             │
│ 01  如何打破谈判僵局？                         共答一问 · 互补搭配           │
│     调整谈判节奏 + 重构利益问题          2 本书 · 4 个核心知识点   [打开]   │
│ ─────────────────────────────────────────────────────────────────────────── │
│ 02  如何获取没有主动透露的信息？               同一领域 · 殊途同归           │
│     行为试探 + 结构化提问                 2 本书 · 5 个核心知识点   [打开]   │
│ ─────────────────────────────────────────────────────────────────────────── │
│ 03  谈判力量来自哪里？                         视角多元 · 部分交叉           │
│     心理感知 + 决策结构                   2 本书 · 3 个核心知识点   [打开]   │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 数据来源与生成方式

概览读取：

```text
dist/data/collections/<routeKey>/
├── nodes.json
├── edges.json
└── views/overview.json
```

- 跨书关系由 Agent 写入 `curation/collections/<routeKey>/connections.yaml`；connections.yaml 仍是跨书关系的策展真源，
  不因 Web 关系行的呈现方式改变；
- Compiler 验证关系两端、来源锚点、semantic edge 类型和 schema 后生成 `edges.json`，并将已校验的
  关系投影到 `views/overview.json` 的 `overview.connections`；
- 连接标题、解释、排序和已校验的 Canvas 预设或 MethodChain 目标来自 `connections.yaml` 与 authored
  views；Web 不重新判断语义关系，也不生成第二套关系真源；
- 参与书籍和节点数量由 Compiler 从 `nodes.json`、`edges.json` 聚合；`target` 为空时不得生成伪链接，
  关系行仍完整展示关系类型、参与书籍、两端知识项和 explanation；
- Agent 未选择的候选关系不进入 `edges.json`、UI 或 Collection Skill；
- 全量的书内骨架和跨书 semantic edges 仍进入知识全景；知识全景通过 `/graph` alias 进入
  `/explore/knowledge-canvas?preset=full-graph`；
- 同一批经 Compiler 校验的关系继续投影到 Collection Skill 的关系模块，Skill 与 Web 使用相同的
  `connections.yaml`、semantic edges 和来源边界；
- Collection 只有一本书时不生成跨书关系，概览不显示书间关系区块。

旧 `/connections` 深链不重定向，统一显示找不到页面。

## 6.6 统一探索页

### Explore visual source of truth

Explore visual source of truth: g-knowledge-panorama-codex.html。生产页面必须保持该批准原型的
阅读顺序、编辑式留白、层级、密度、响应式折叠和 inline detail 交互；原型对应的设计系统页面
`docs/design/design-system.html` 是颜色、字体、间距、规则和表面 token 的来源。

- topic index: editorial rows, not a card grid。专题索引使用扁平、可搜索、可筛选的分类行，保留五项展开/收起和 URL 筛选语义，不恢复 dashboard 卡片网格。
- panorama: horizontal book/theme stage plus sticky inspector。知识全景把所有书籍和主题放进同一横向 stage，宽屏右侧 inspector sticky，小屏按顺序落到 stage 后方。
- full-graph、Authored Canvas、MethodChain 和单书地图统一使用 NodeDetails。点击节点写入
  `?node=<id>`；NodeDetails 在 `48rem` 以上使用 desktop non-modal rail，以下使用 modal
  bottom-sheet，并保留来源、关系、序列与专题视图链接。PanoramaInspector 只负责主题和关系
  inspector，不内嵌节点详情。
- matrix viewport: max-height 68vh with sticky row and column headings。关系矩阵允许双轴滚动，空关系单元为非交互的斜线纹理，非空单元打开同一 inspector。

该视觉合同不改变 ViewIndex v2、Compiler、Schema、发布产物、路由、筛选、KnowledgeEdge 或
Authored Canvas/MethodChain 的运行时数据合同；它只规定 Explore 生产表面的呈现与详情位置。

### 目的

统一探索页承载两种渲染模式：

- `KnowledgeCanvas`：知识全景、共答聚焦、分层、多视角和局部桥梁预设；
- `MethodChainView`：有序步骤、条件分支和适用边界。

固定区域包括顶部意图式视图选择、同一行的三个聚焦按钮、主内容区域、图例、可访问关系列表和
节点详情 Drawer。页面内容区不重复显示“探索”视觉标题；顶部主导航的“探索”承担当前页视觉
标识，页面仍保留视觉隐藏的 `h1`。

### 通用线框

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ [知识全景]  问题探索[如何打破谈判僵局？ ▾]  跨书主题[选择 ▾]  方法路径[选择 ▾] │
│ [聚焦书籍：已选 2 本 ›] [聚焦内容：全部 ›] [聚焦关系：全部 ›]               │
├─────────────────────────────────────────────────────────────────────────────┤
│                              KnowledgeCanvas                                │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 数据来源与生成方式

两种渲染模式共用节点、边和来源数据：

```text
dist/data/collections/<routeKey>/
├── nodes.json
├── edges.json
├── sources.json
├── knowledge-canvas.json
└── views/<methodChainKey>.json
```

- Agent 根据当前知识结构生成 Canvas 语义预设或 `method-chain`；
- Compiler 将 Canvas 语义预设规范化并写入 `knowledge-canvas.json`；
- `view.type` 只允许 `canvas` 或 `method-chain`；
- 节点内容来自 `nodes.json`，关系解释来自 `edges.json`，引用预览来自 `sources.json`；
- `displayIndex` 和 `colorToken` 来自 Book 数据，在 Collection 内保持稳定；
- 切换 Canvas 预设只切换已编译分组、坐标和聚焦数据，不调用 Agent 或 ELK；
- Canvas 预设、节点详情的 push/replace 规则和 `/graph` 别名合同见 §6.4「URL 与历史记录」，
  MethodChainView 复用同一套节点规则。

### 画布聚焦交互

- 书籍聚焦按钮显示短书名或“已选 N 本”，对话框用稳定编号、短书名和颜色列出全部书籍；
- 内容聚焦使用“作者观点”“原文推断”“AI 综合”；
- 关系聚焦使用“书内关系”“跨书关联”和具体语义关系类型；`followed_by / branches_to` 不作为
  独立聚焦选项；
- 未聚焦内容只降低视觉权重，不从画布移除；
- 未选择书籍子集时保留当前预设核心；选择书籍子集时以已选书籍作为核心强调边界；
- 节点悬停提示和详情 Drawer 显示策展短名称，不读取 Parser 原始完整书名。

## 6.6.1 Canvas 预设：共答聚焦

```text
问题：如何打破谈判僵局？

┌──────────────────────┐             ┌────────────────────────┐
│ 1 · 暂时搁置核心争议  │             │ 2 · 区分立场与真实利益   │
└──────────┬───────────┘             └────────────┬───────────┘
           ↓                                      ↓
┌──────────────────────┐             ┌────────────────────────┐
│ 1 · 先解决外围问题    │             │ 2 · 找到背后的真实关切   │
└──────────┬───────────┘             └────────────┬───────────┘
           ↓                                      ↓
┌──────────────────────┐             ┌────────────────────────┐
│ 1 · 积累合作惯性      │             │ 2 · 创造多个可选方案     │
└──────────┬───────────┘             └────────────┬───────────┘
           └──────────────┬───────────────────────┘
                          ↓
               ┌──────────────────────┐
               │ 综合建议             │
               │ 先恢复推进，再重构问题│
               └──────────────────────┘

关系说明
两条路径可以互补搭配：左侧改变谈判节奏，右侧改变问题定义。
```

适用于存在明确共同问题、各书都有可靠回答路径的情况。问题标题是页面元数据，不是
KnowledgeNode；各书回答节点按 `book-columns` 分栏。综合建议是 `ai_synthesis` 节点，使用
中性来源样式，并通过 `supportedBy` 连接至少两本书的书内节点。

共答聚焦使用 KnowledgeCanvas，不建设独立图渲染器。页面外壳只负责显示问题标题、关系说明
和综合建议区域。

## 6.6.2 专用视图：方法链路

```text
方法链路：获取隐藏信息 ▾
其他链路：打破谈判僵局 · 应对无决策权的人

原理                  判断                  方法                  行动

2 · 信息不会自动披露 → 当前信息是否足够？ → 选择获取方式 → 2 · 结构化提问
                         │                   └──────────→ 1 · 行为试探
1 · 策略会改变对方反应 ──┘

适用边界
└─ 对抗已经升级时，直接试探可能降低信任。
```

适用于一本书解释原理、另一本书提供方法，或多个来源共同组成行动链的情况。

方法链路不是将 Collection 中所有原理、判断、方法和行动连接成一张大图。每条链路围绕一个
明确目标组织，例如“打破谈判僵局”“获取隐藏信息”或“应对无决策权的人”。同一 Collection
可以生成多条方法链路，用户通过链路选择器切换。

### 链路生成规则

- Agent 从各书 Book Map 中识别可执行目标，并为每个目标选择直接相关的知识节点；
- Agent 根据原文和节点关系判断步骤之间的前后依赖，不按语义相似度直接排列；
- Agent 保留完成该目标所需的全部必要节点，不设置固定节点数量；
- UI 首屏优先展示主干，通常同时展开约 `4–8` 个节点；
- 优先保留会改变下一步判断或行动的节点；
- 重复观点可以放在同一步骤中比较，但不同书籍的来源节点保持独立；
- 补充方法、案例、适用条件和限制默认收进节点详情；
- 存在不同情形或替代方案时生成分支，分支默认折叠，不强行合并成唯一线性路径；
- 无法证明前后依赖的节点不进入该链路；
- 复杂链路按“评估、决策、执行、复核”等语义阶段分组，用户可以逐段展开；
- 只有目标实际不同或能够独立使用时才拆成多条链路，不为控制节点数而拆分。

`原理 → 判断 → 方法 → 行动` 是通用组织框架，不要求每条链路包含全部四类，也不要求每类
只出现一次。节点角色用于辅助布局，真实顺序由该链路中的依赖关系决定。

### 分支示例

```text
识别僵局原因
      │
      ├── 利益没有被识别 → 重构问题 → 创造备选方案
      │
      ├── 谈判节奏停滞   → 暂时搁置 → 处理外围问题
      │
      └── 权限不足       → 确认决策链 → 转向真正决策者
```

### 数据来源与生成方式

Agent 生成独立的 `MethodChainView`。首版结构：

```yaml
type: method-chain
title: 打破谈判僵局
goal: 让已经停滞的谈判重新进入可协商状态
requiredForRelease: true
entryNodeKeys:
  - advantage/diagnose-stalemate
steps:
  - nodeKey: advantage/diagnose-stalemate
    role: judgment
  - nodeKey: harvard/identify-interests
    role: principle
  - nodeKey: harvard/reframe-dispute
    role: method
  - nodeKey: harvard/create-options
    role: action
transitions:
  - from: advantage/diagnose-stalemate
    to: harvard/identify-interests
    edgeKey: collection/diagnose-requires-interest-analysis
  - from: harvard/identify-interests
    to: harvard/reframe-dispute
    edgeKey: harvard/interests-support-reframing
  - from: harvard/reframe-dispute
    to: harvard/create-options
    edgeKey: harvard/reframing-enables-options
branches:
  - when: 双方拒绝讨论核心争议
    fromNodeKey: advantage/diagnose-stalemate
    nodeKeys:
      - advantage/defer-core-issue
      - advantage/solve-peripheral-issues
      - advantage/return-to-core-issue
    edgeKeys:
      - advantage/defer-before-peripheral
      - advantage/peripheral-before-return
phases:
  - key: diagnosis
    title: 评估僵局
    nodeKeys:
      - advantage/diagnose-stalemate
      - harvard/identify-interests
  - key: response
    title: 形成应对方案
    nodeKeys:
      - harvard/reframe-dispute
      - harvard/create-options
```

- `goal` 决定该方法链解决的具体任务；
- `steps` 保存主链节点及其布局角色；
- `transitions` 显式引用步骤之间已经建立的知识边；
- `branches` 保存分支条件、起点、节点顺序和知识边；
- `phases` 是复杂链路的可选分组；P0 只显示阶段名称并始终展开，不提供折叠状态；
- `branches` 在 P0 默认折叠并可由用户展开；branch disclosure 不等于阶段折叠；
- MethodChain 属于 Collection 级文件，所有 node 和 edge 引用必须使用 scoped ref；
- 节点正文、概要和来源仍从 `nodes.json`、`sources.json` 读取；
- 步骤之间的书内关系和跨书关系从 `edges.json` 读取；
- Compiler 校验节点、边和来源是否存在，并编译为 `views/<viewKey>.json`；
- 独立 MethodChainView 只渲染编译后的节点、顺序和分支，不调用 React Flow，也不在浏览器中
  重新识别或生成链路。

### 移动呈现

窄屏不缩放桌面的“原理 → 判断 → 方法 → 行动”横向流程，改为按 `phases`（若存在）分组的纵向
步骤列表：

```text
┌────────────────────────────┐
│ 方法链路：获取隐藏信息      │ ← 目标（title/goal）
├────────────────────────────┤
│ 评估僵局                    │ ← phase 标题，始终展开，无折叠控件
│ ┌────────────────────────┐ │
│ │ 2·原理 信息不会自动披露  │ │ ← 主链步骤，纵向排列
│ └────────────────────────┘ │
│         ↓ 转换说明文字      │ ← transition 的 explanation
│ ┌────────────────────────┐ │
│ │ 1·判断 当前信息是否足够  │ │
│ └────────────────────────┘ │
│                            │
│ [▾ 查看分支：对抗已升级]    │ ← branch disclosure，默认折叠
├────────────────────────────┤
│ 形成应对方案                │ ← 下一个 phase
│ …                          │
└────────────────────────────┘
```

- 纵向步骤保持 `steps` 声明顺序，不按 `role` 重新分栏；`phases` 存在时在步骤之间插入阶段
  标题作为纯 section heading，始终展开，不提供折叠按钮或 `aria-expanded`；阶段折叠属于 P1；
- 每个 transition 的 `explanation` 以可见文字显示在相邻步骤之间，不只用箭头图形表达；
- `branches` 默认折叠为一个可展开的 disclosure 按钮，展开后按 `nodeKeys`/`edgeKeys` 顺序
  纵向列出分支步骤，不并入主链；
- 步骤是可键盘激活的按钮，点击打开节点 bottom sheet；若此时关系展开层或 Skill 页遗留的目录
  overlay 处于打开状态，先关闭目录层再打开节点详情；phase 标题本身
  不是覆盖层，不占用该层级；
- 全部内容在 320 CSS px 宽度下纵向排列，不出现横向滚动。

## 6.6.3 Canvas 预设：分层

```text
制度层      ┌───────────────────────────────────────────────────┐
            │ 2 · 外部规则、行业惯例、客观标准                   │
            └───────────────────────────────────────────────────┘

组织层      ┌───────────────────────────────────────────────────┐
            │ 2 · 决策权限、内部审批、真实决策者                 │
            └───────────────────────────────────────────────────┘

关系层      ┌───────────────────────────────────────────────────┐
            │ 1 · 信任、冲突、长期关系                           │
            └───────────────────────────────────────────────────┘

个人层      ┌───────────────────────────────────────────────────┐
            │ 1 · 话术、情绪、让步、心理压力                     │
            └───────────────────────────────────────────────────┘

当前选择：应对无决策权的谈判对象
```

图中的“制度层、组织层、关系层、个人层”只用于谈判 Demo，不是产品预设的固定分类。
分层视图的层级名称、数量和顺序由 Agent 根据当前 Collection 动态生成。

### 适用条件

分层视图必须同时满足：

- 各层讨论同一个观察对象，例如谈判结果、疾病发展或资产价格；
- 各层之间存在尺度、包含、约束、作用范围或上下游顺序；
- 节点能够明确归入某一层；
- 跨层连线能够说明上层如何影响、约束或构成下层。

只有内容类别、关键词或语义相近，不足以生成分层预设。Agent 无法证明层级顺序时，只在
Collection 概览保留主题覆盖；多个框架只是并列解释同一对象时，应生成多视角预设。

### 跨学科示例

```text
谈判：制度环境 → 组织决策 → 双方关系 → 个人行为
医学：分子 → 细胞 → 组织 → 器官 → 个体 → 人群
金融：宏观经济 → 金融市场 → 金融机构 → 企业 → 个人投资者
环境：全球气候 → 区域生态 → 局部环境 → 物种与个体
经济：制度 → 市场 → 企业与家庭 → 个人决策
```

这些示例只说明可能的尺度结构。Agent 只能使用当前书籍实际支持的层级，不补齐原文没有讨论
的层次，也不要求每个学科采用固定模板。

### 数据来源与生成方式

```yaml
type: canvas-preset
kind: layered
title: 影响谈判结果的不同层级
subject: 谈判结果
grouping:
  type: custom
  groups:
    - key: institution
      title: 制度环境
      order: 1
      nodeKeys:
        - harvard/objective-standards
    - key: organization
      title: 组织决策
      order: 2
      nodeKeys:
        - advantage/decision-authority
    - key: relationship
      title: 双方关系
      order: 3
      nodeKeys:
        - harvard/trust-and-conflict
    - key: individual
      title: 个人行为
      order: 4
      nodeKeys:
        - advantage/concession-tactics
layout: vertical-bands
highlightEdgeKeys:
  - collection/authority-limits-commitment
  - collection/trust-affects-concession
```

- `subject` 是所有层共同解释的对象；
- `grouping.groups` 保存动态生成的层级名称、顺序和所属节点；
- `highlightEdgeKeys` 只引用已经存在的跨层知识边；
- 同层节点可以来自一本或多本书，并继续使用各书固定的颜色和编号；
- Compiler 使用 `vertical-bands` ELK 配置生成完整节点坐标；
- KnowledgeCanvas 渲染节点和跨层边，层级背景带由分组容器渲染；
- 点击节点仍打开统一详情面板，展示概要、来源和相关知识边。

## 6.6.4 Canvas 预设：多视角

```text
                      ┌────────────────────────┐
                      │ 心理与感知             │
                      │ 1 · 优势感知           │
                      │ 2 · 情绪压力           │
                      └───────────┬────────────┘
                                  │
┌────────────────────────┐        │        ┌────────────────────────┐
│ 组织与权限             │────────┼────────│ 选择与交换             │
│ 2 · 决策权限           │     谈判力量     │ 1 · 替代选择           │
│ 3 · 资源控制           │                 │ 3 · 信息不对称         │
└────────────────────────┘                 └────────────────────────┘

点击视角：聚焦该组知识点
点击知识点：查看概要、关系与原文
```

适用于不同作者或学科使用并列框架解释同一对象的情况。各视角之间没有高低、包含、流程或固定
顺序。图中的中心主题和普通辐射线只负责组织视图，不表示因果、方向或 KnowledgeEdge。

### 适用条件

多视角地图必须同时满足：

- 多组知识节点围绕同一个观察对象；
- 每组节点采用不同的解释框架、分析方法或证据类型；
- 各视角可以并列成立，没有固定的上下层级或先后顺序；
- 每个视角都有当前书籍内容和可解析的来源支持。

“心理、经济、组织”等不是产品预设分类。Agent 根据当前 Collection 动态生成视角名称和
数量，不补充书中没有出现的分析框架。

### 跨学科示例

```text
谈判：心理与感知、选择与交换、组织与权限、关系与信任
医学：生物机制、临床诊断、患者体验、公共卫生
金融：基本面、市场行为、风险管理、监管制度
环境：生态、经济、社会、政策与治理
教育：认知、教学设计、社会环境、教育制度
```

### 交互规则

- 不同书籍的节点继续使用固定颜色和编号；
- 点击一个视角后，画布聚焦该组节点，其他视角降低视觉权重；
- 点击知识节点打开统一详情面板；
- 中心主题默认不是 KnowledgeNode，不可作为原文观点引用；
- 中心到各视角使用无方向的中性连接线；
- 只有具体知识节点之间确实存在“提供佐证、观点分歧、条件约束”等关系时，才显示带关系
  文案的 KnowledgeEdge；
- 用户可以通过书籍聚焦查看一个或多个来源在各视角中的覆盖情况。

### 数据来源与生成方式

```yaml
type: canvas-preset
kind: multi-perspective
title: 如何理解谈判力量
subject: 谈判力量
grouping:
  type: custom
  groups:
    - key: psychological
      title: 心理与感知
      summary: 关注双方如何感知优势、压力和替代选择。
      nodeKeys:
        - advantage/perceived-power
        - advantage/emotional-pressure
    - key: organizational
      title: 组织与权限
      summary: 关注决策权、审批结构和资源控制。
      nodeKeys:
        - advantage/decision-authority
        - advantage/approval-structure
    - key: economic
      title: 选择与交换
      summary: 关注替代方案、信息不对称和交换条件。
      nodeKeys:
        - harvard/alternatives
        - advantage/information-asymmetry
layout: radial
highlightEdgeKeys:
  - collection/authority-supports-perceived-power
  - collection/alternatives-limit-pressure
```

- `subject` 是所有视角共同解释的对象，也是画布的组织锚点；
- `grouping.groups` 保存动态视角、简短概要和所属知识节点；
- `highlightEdgeKeys` 只引用具体知识节点之间已经存在的知识边；
- Compiler 使用 `radial` ELK 配置计算完整节点坐标并合并到 `knowledge-canvas.json`；
- KnowledgeCanvas 渲染知识节点和真实知识边，分组容器渲染视角与中心主题。

### 与其他视图的边界

- 存在尺度、包含或约束顺序：使用分层视图；
- 存在行动步骤和前后依赖：使用方法链路；
- 只是按内容领域进行分类：在 Collection 概览显示主题覆盖；
- 对同一对象提供多个并列解释框架：使用多视角地图。

## 6.6.5 Canvas 预设：局部桥梁

```text
关联主题：决策权限
[聚焦书籍：已选 3 本 ›] [聚焦内容：全部 ›] [聚焦关系：全部 ›]

1 · 识别谈判停滞 ──→ 1 · 核验对方权限 ──→ 1 · 保留谈判空间
                              ╲
                               ╲ 知行递进
                                ╲
3 · 分析审批结构 ─────→ 3 · 识别实际决策链 ──→ 3 · 接触真正决策者
                                ╱
                               ╱ 提供佐证
                              ╱
2 · 区分表面立场 ──→ 2 · 寻找真实关切
```

局部桥梁是在多本书的局部逻辑骨架上，高亮展示经过确认的跨书 KnowledgeEdge。书内逻辑关系
使用各书颜色的实线；跨书桥梁使用中性虚线，并显示“知行递进”“提供佐证”等关系文案。

“决策权限”等桥梁标题只用于选择和概括当前局部子图，不是 KnowledgeNode，也不参与连线。
一个局部桥梁可以包含一条或多条跨书 KnowledgeEdge，并连接 2–N 本书。

### 默认聚焦范围

局部桥梁重点强调：

- 跨书桥梁边及其两端核心节点；
- 每个核心节点向前 `1–2` 个书内节点；
- 每个核心节点向后 `1–2` 个书内节点；
- 理解桥梁关系所需的少量同级节点和书内边。

V1 中其他节点和边仍然渲染，只降低视觉权重。桥梁核心节点和核心边始终保持强调，内容聚焦
不能将其淡化。用户可以点击淡化节点或切换预设继续探索，不会进入孤立子图。

### 数据来源与生成方式

Agent 继续使用轻量语义格式描述桥梁：

```yaml
type: local-bridges
title: 决策权限
bridges:
  - key: decision-authority
    title: 决策权限
    coreEdgeKeys:
      - collection/authority-to-decision-chain
      - collection/interests-support-decision-chain
    defaultContext:
      upstreamDepth: 1
      downstreamDepth: 1
      nodeKeys:
        - advantage/detect-stalemate
        - advantage/verify-authority
        - advantage/preserve-room
        - advantage/analyze-approval
        - advantage/identify-decision-chain
        - advantage/reach-decision-maker
        - harvard/distinguish-position
        - harvard/identify-interests
      edgeKeys:
        - advantage/detect-before-verify
        - advantage/verify-before-preserve
        - advantage/approval-before-chain
        - advantage/chain-before-contact
        - harvard/position-before-interests
```

- `coreEdgeKeys` 是局部桥梁必须始终强调的跨书知识边；
- `defaultContext` 用于计算桥梁的 `focusNodeKeys` 和必要书内上下文；
- Compiler 将桥梁语义规范化为 `kind=local-bridge` 的 Canvas 预设，使用 `book-structure`
  分组并预计算所有节点位置；
- 前端不重新判断桥梁关系，也不删除非聚焦节点；
- 节点邻域展开、阶段折叠和聚合边属于 P1。

## 6.7 节点与来源详情面板

### 目的

让用户从任何知识项返回来源，并理解节点和关系为什么成立。

### 线框图

```text
                                      ┌──────────────────────────────────────┐
                                      │ 方法                                │
                                      │ 暂时搁置核心争议                    │
                                      │                                      │
                                      │ 当核心问题无法推进时，暂时转向较容易  │
                                      │ 达成一致的外围问题。                  │
                                      │                                      │
                                      │ 来源                                │
                                      │ 《优势谈判》· 第 7 章                │
                                      │ 段落 42–44                           │
                                      │                                      │
                                      │ “限长原文引用……”                    │
                                      │                                      │
                                      │ [查看本章]                           │
                                      │                                      │
                                      │ 关系                                │
                                      │ → 下一步：先解决外围问题             │
                                      │ ↔ 互补搭配：区分立场与利益           │
                                      │                                      │
                                      │ 内容说明                            │
                                      │ 作者观点                            │
                                      │ 标题：AI 命名，本书未直接使用此名称   │
                                      │ 概要：AI 生成，不是原文引用           │
                                      └──────────────────────────────────────┘
```

移动端使用全屏 bottom sheet 承载相同内容，只切换外层容器和进入方向：

```text
┌──────────────────────────────┐
│ 方法                    [✕] │ ← 固定标题/关闭区，不随内容滚动
├──────────────────────────────┤
│ 暂时搁置核心争议              │
│                              │ ↕ 可滚动内容区
│ 当核心问题无法推进时，暂时转  │
│ 向较容易达成一致的外围问题。  │
│                              │
│ 来源                        │
│ 《优势谈判》· 第 7 章        │
│ 段落 42–44                   │
│ “限长原文引用……”             │
│ [查看本章]                     │
│                              │
│ 关系                        │
│ → 下一步：先解决外围问题     │
│ ↔ 互补搭配：区分立场与利益   │
│                              │
│ 内容说明                    │
│ 作者观点                    │
├──────────────────────────────┤
│        （底部安全区）         │ ← env(safe-area-inset-bottom)
└──────────────────────────────┘
```

- 标题与关闭按钮固定在 sheet 顶部，不随内容滚动；关闭按钮最小触控目标 44×44 CSS px；
- 内容区域独立滚动，来源在前、关系其次、内容说明最后，顺序与桌面 Drawer 完全一致；
- 底部预留 `env(safe-area-inset-bottom)` 安全区，避免操作按钮被设备手势条遮挡；
- 桌面 Drawer 的内容不得被等比压窄塞进移动宽度；移动端复用同一份内容结构，仅切换外层
  placement（`side` → `bottom-sheet`）和开合动效方向。

### 数据来源与生成方式

Drawer 根据被点击的 `nodeId` 读取：

```text
dist/data/collections/<routeKey>/
├── nodes.json
├── edges.json
└── sources.json
```

- 节点类型、标题、解释、`provenance` 和 `titleSource` 来自 `nodes.json`；
- 书内与跨书关系列表来自以该节点为端点的 `edges.json` 条目；
- 书籍、章节、显示范围和限长引用来自 `sources.json`；
- 来源数据由 Compiler 根据 node 的 `sourceKeys` 从 Book Package 中截取；
- Drawer 只显示 `SourceSpan.quote` 的限长引文，不在详情面板内重复加载局部前后文；
- “查看本章”是唯一完整原文入口，跳转到来源浏览页，URL 携带
  `book=<bookKey>&chapter=<chapterKey>&source=<sourceKey>`，
  不再携带 `anchorIds`；来源浏览页只从已通过 Schema 校验的 `SourceSpan` 解析 `anchorIds` 用于
  定位并高亮完整章节中的来源范围，不信任 URL 中可被篡改的锚点列表；
- 本地来源不可用时，Drawer 仍显示 `sources.json` 中的限长引用，并禁用“查看本章”；
- 本地来源存在但指纹不匹配时显示“本地原文版本不匹配，请重新生成”，不得尝试用章节 key
  或段落序号兜底定位。

## 6.8 Agent 自然语言唤起

### 目的

自然语言入口位于 Agent 对话中，不是网页页面。静态 UI 不调用 LLM，也不显示命令输入框。
第一版只负责把用户带到 Collection 列表，由用户在网页中继续选择 Collection 和知识视图。

### 自然语言行为

| 用户表达 | 系统行为 |
|---|---|
| “展示知识图谱” | 打开 `/collections` |

首版只定义一个受控 UI 动作：

```json
{
  "action": "open_collections",
  "path": "/collections"
}
```

首版不通过自然语言直接打开某个 Collection、知识画布预设、节点、来源或 Collection Skill
页面，也不通过自然语言修改网页筛选状态。

## 6.9 Collection Skill

### 目的

以 delivery-first 的交付 Skill 为首要任务，帮助用户理解它能做什么、如何调用以及有哪些已编译的 authored
modules。这个页面只读取和渲染严格 manifest 白名单内的 Markdown/JSON，不安装 Skill、不调用
LLM，也不把文件树当作首屏主内容。

### 线框图

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Collection Skill：谈判策略                                                │
│ 说明、调用方式与能力事实                                                    │
├─────────────────────────────────────────────────────────────────────────────┤
│ 如何使用 Skill                 [复制调用] [下载 SKILL.md]                    │
│ `展示谈判策略 Collection Skill…`                                            │
├─────────────────────────────────────────────────────────────────────────────┤
│ 能力：来源核验 · 关系比较 · 方法链 · ……                                     │
├─────────────────────────────────────────────────────────────────────────────┤
│ authored modules                                                            │
│ 打破僵局       question       调用对应的正式导读                             │
│ 隐藏信息       cross_book     调用对应的正式导读                             │
│ 谈判力量       method         调用对应的正式导读                             │
├─────────────────────────────────────────────────────────────────────────────┤
│ 技术文件（展开）                                                           │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 交付与交互边界

- 页面固定顺序是：标题/说明 → invocation → capabilities → authored modules → 折叠的完整文件。
  “如何使用” invocation 是唯一占主导的带边框面板；能力是紧凑的状态行，modules 是单列规则行，
  不能改成卡片网格。
- 主操作复制包含 `manifest.key` 的本地化调用示例；复制失败时保留可见文本并显示非阻塞提示，
  下载 `SKILL.md` 是同一操作组中的次要操作。
- Skill 模块标题、类别、结论和网页目标由 Compiler 写入严格 manifest。Web 不从文件名或 Markdown 标题猜测模块展示信息，
  也不与 ViewIndex 拼接来补造展示字段。
- 多书 Collection 的 Canvas 与 MethodChain module 只有在 manifest 提供已校验 `webPath` 时才显示
  导读链接；单书 MethodChain 模块的 webPath 为 null，不生成会被重定向的虚假导读链接；单书
  authored Canvas module 直接拒绝发布。
- 能力状态全部来自 `manifest.capabilities`，`false` 仍然显示为事实；`authoredReasoningModules`
  必须与 `modules.length > 0` 双向一致。
- 完整安全文件浏览器保留在原生 `<details>` 折叠区内。文件树只能来自
  `CollectionSkillManifest.files`，内部链接只能切换到白名单内安全相对路径；桌面保留树状浏览，
  窄屏使用现有目录 Overlay，不能把文件探测、外部 URL 或清单外路径交给浏览器。
- 窄屏保持单列，正文在 320 CSS px 与 200% 文本缩放下可读且不产生 document-level 横向溢出；
  共享 shell 负责应用栏、工作区导航、语言切换和面包屑。

### 数据来源与生成方式

页面直接读取 Skill 输出目录：

```text
dist/skills/<collectionSlug>--<shortId>/
├── SKILL.md
├── knowledge-map.md
├── glossary.md
├── patterns.md
├── cheatsheet.md
├── books/
├── modules/
└── references/
```

页面不显示生成日期。portable `CollectionSkillManifest` 没有时间字段，本地
`build-report.generatedAt` 不进入 `dist/`，Web 不得读取它或用当前 wall-clock 虚构日期。

- 文件树只由已校验的 `CollectionSkillManifest.files` 生成；Compiler 从实际 Skill 输出建立该排序
  白名单，前端不做目录探测、不猜文件名，也不请求清单外路径；
- 当前文件内容直接读取 Markdown 或 JSON，不从 UI 数据中复制一份；
- `SKILL.md`、supporting files、book perspectives 和 modules 由 Compiler 从同一份策展数据生成；
- `references/` 来自已解析 Book Package 中实际被 Skill 引用的限长片段和锚点索引，不复制
  完整章节；
- Markdown 内部文件链接只有解析到 `CollectionSkillManifest.files` 内的安全相对路径时，才在当前
  Skill 浏览页中切换文件；raw HTML、外部 URL、绝对路径、`..` 越界和清单外目标不可执行；
- UI 只读取文件，不调用 LLM；页面不显示生成日期，也不能从 wall-clock 虚构日期。

### CollectionSkillManifest v4

保持 Agent 使用的 `moduleKeys` 拓扑，同时增加给 Web 交付使用的严格 `modules` 投影。两个数组
必须描述完全相同的、按 `moduleKey` 排序的模块键集合：

```ts
type CollectionSkillModule = {
  moduleKey: string;
  title: string;
  category: "question" | "cross_book" | "method";
  conclusion: string;
  webPath: string | null;
};

type CollectionSkillManifestV4 = Omit<CollectionSkillManifestV3, "schemaVersion"> & {
  schemaVersion: 4;
  modules: readonly CollectionSkillModule[];
};
```

Canvas full-graph 不生成 module；Canvas 的共答聚焦或多视角映射为 `question`，分层或局部桥梁映射
为 `cross_book`，MethodChain 映射为 `method`。多书 Canvas 的 `webPath` 是
`/collections/<routeKey>/explore/knowledge-canvas?preset=<presetKey>`，多书 MethodChain 是
`/collections/<routeKey>/explore/<viewKey>`。单书时所有 module 都必须是 `method` 且 `webPath`
为 `null`，以遵守单书 `/explore/*` 统一重定向到 Book Map 的合同。

每个 `moduleKey` 必须同时存在于 `moduleKeys` 和 `modules/<moduleKey>.md` 文件名；`modules` 不得
有重复键或重复非空目标，完整键列表必须与 `moduleKeys` 相等。多书目标必须以当前 Collection 的
精确编码 route prefix 开始，不能包含 scheme、fragment、反斜杠或 `..`，并满足类别对应的精确
路径形状。Compiler 使用权威 ViewIndex 重建完整 module projection，并深比较 `moduleKey`、
`title`、`category`、`conclusion` 和 `webPath`；schema-valid 但展示字段漂移也必须拒绝。
这是 public runtime contract 变更，`COMPILER_PUBLICATION_VERSION` 从 `1.8.0` 升为 `1.9.0`，
`SKILL_TEMPLATE_VERSION` 保持 `skill-template-6`。

## 6.10 来源浏览页

### 目的

从知识网络返回完整章节，查看当前 Collection 使用了哪些原文。

来源页分为 URL 驱动的“原文阅读”和“证据索引”两个模式。页面固定顺序是：eyebrow → 标题 →
说明 → 两段式模式切换 → 横向书籍选择 → 当前模式内容。原文阅读关注一章完整正文和定位，证据
索引关注 portable runtime 中可审计的 SourceSpan；两者共享书籍、章节和 source 的身份语义，但
不共享本地来源能力判断。

### 原文阅读的线框图（正文细节）

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ 来源                                                                        │
├──────────────────────┬──────────────────────────────────────────────────────┤
│ 《优势谈判》         │ 第 7 章                                              │
│  第 1 章             │                                                      │
│  第 2 章             │ [p041] ……                                            │
│  第 7 章 ●           │                                                      │
│                      │ [p042] 当谈判进入……                                  │
│ 《哈佛谈判课》       │        └─ 被 2 个知识项引用                          │
│  第 4 章             │                                                      │
│  第 6 章             │ [p043] ……                                            │
│                      │                                                      │
│                      │ [查看引用它的节点]                                   │
└──────────────────────┴──────────────────────────────────────────────────────┘
```

窄屏把书籍/章节树改为可关闭的目录层，正文保持单列，当前 source 高亮：

```text
┌────────────────────────────┐
│ ← 返回节点   [目录 ▾]  来源 │
├────────────────────────────┤
│ 第 7 章                    │
│                            │
│ [p041] ……                  │
│                            │
│ ┃[p042] 当谈判进入……      │ ← 当前 source 高亮
│  └─ 被 2 个知识项引用      │
│                            │
│ [p043] ……                  │
│                            │
│ [查看引用它的知识点]        │
└────────────────────────────┘
```

点击「目录」后覆盖打开可关闭的目录层：

```text
┌────────────────────────────┐
│ 目录                  [✕] │
├────────────────────────────┤
│ 《优势谈判》                │
│  第 1 章                   │
│  第 2 章                   │
│  第 7 章 ●                 │
│                            │
│ 《哈佛谈判课》              │
│  第 4 章                   │
│  第 6 章                   │
└────────────────────────────┘
```

- 目录层通过顶部「目录」控件打开，覆盖正文；选择章节或点击关闭后回到正文单列视图；
- 「返回节点」按钮固定在顶部操作区，不悬浮在正文内容之上，不遮挡任何段落；
- 目录层展开时节点详情 Drawer 不可同时打开；若此时触发查看节点详情，先关闭目录层再打开。

### 证据索引

- 证据索引只读取 portable runtime，在本地原文不可用时仍可浏览；它不探测、不请求
  `/local-sources`，也不把本地可用性投影为发布包的证据完整度。
- 证据模式按书籍显示 `ready outline chapters / total outline chapters`、SourceSpan 数量和按
  章节分组的来源列表。它不宣称 semantic-unit 或 promoted-node 数量，因为这些值不在 portable
  runtime 中。
- SourceSpan.quote 是限长定位片段，不冒充完整章节原文；来源行展示 location、quote 和解析到
  `nodes.json` 的知识点标题，并链接到 `mode=reader&book=...&chapter=...&source=...`。
- 证据模式从 portable model 独立解析 `book`、`chapter`、`source`；reader 模式才执行 local
  availability resolution。切换书籍清除 source，切换章节也清除 source。

### 原文阅读的可用性与响应式边界

- 原文阅读受 ready / unavailable / mismatch 三态约束：只有本地来源存在且逐书 fingerprint 匹配
  才能加载完整章节；unavailable 显示“完整原文仅在本地可用”，mismatch 显示“本地原文版本
  不匹配，请重新生成”，两者都不得伪造正文或用章节 key 猜测原文。
- `62rem` 以上使用 sticky chapter rail；`48rem` 到 `62rem` 之间只显示一个位于正文前的
  `.source-chapter-select`；低于 `48rem` 隐藏该 select，使用现有移动 Overlay/context control。
  三种宽度只能暴露一种章节导航，且都保留同一 URL-backed chapter identity。

### 数据来源与生成方式

页面读取：

```text
local-sources/
├── index.json
└── books/<bookKey>/
    ├── index.json
    └── chapters/<chapterKey>.json

dist/data/collections/<routeKey>/
└── sources.json
```

- Compiler 将 Book Package 确定性投影为按章 JSON，浏览器不读取 `compiled/` 或整包
  `paragraphs.jsonl`；
- 左侧书籍与章节树来自 `local-sources/books/<bookKey>/index.json`；
- 正文和段落锚点来自当前 `chapters/<chapterKey>.json`，只按需加载当前章节；
- “被几个知识项引用”读取 `sources.json` 中每条 `SourceSpan` 自带的 `referencedByNodeIds`
  （§7.3）；该反向索引由 Compiler 在编译期写入，Web 只展示其数组长度，不在运行时重新聚合、
  缓存或用它参与来源身份判断；
- 从节点 Drawer 进入时，使用 URL 参数携带 source key，并以 `anchorIds` 定位和高亮段落；
- 开发服务器为 `local-sources/` 配置独立 static root；生产部署 `dist/` 时不会包含该目录。

### 本地来源可用性

可用性必须在浏览器运行时探测，不能由编译期标志推断。应用首次需要来源能力时请求
`local-sources/index.json`，结果只缓存在当前内存；打开具体书籍时继续读取该书
`index.json` 并比对逐书指纹：

| 状态 | 判断 | UI |
|---|---|---|
| `ready` | 本地来源存在且 `localSourceFingerprint` 匹配 | 允许浏览并定位完整章节 |
| `unavailable` | 本地来源目录或该书不存在 | 显示“完整原文仅在本地可用”并禁用入口 |
| `mismatch` | 本地来源存在但指纹不同 | 显示“本地原文版本不匹配，请重新生成”并禁用入口 |

探测结果不写入 `localStorage`，避免用户切换部署环境后沿用旧状态。根索引只表示本地来源服务
可访问，具体书籍是否可用仍以逐书指纹比对为准。

### Collection delivery 页面实现合同

以下设计文件是 Collection delivery 的视觉参考与 source of truth，必须按代码检查并保持其构图、
阅读顺序、层级、密度、规则线和响应式折叠；它们不是可随意替换的灵感图：

| 视觉表面 | 参考文件 | SHA-256 |
|---|---|---|
| Collection directory | `docs/design/explore-samples/o-collection-list-codex.html` | `c2175116f145b2212907a0f4948a5dbeaf300638e8cd668e4dd54636f64c6df9` |
| Skill delivery | `docs/design/explore-samples/n-skill-codex.html` | `b929095f58e21aa1fd9833e937f0cdee8fc3fee5264501212575a5898042fc16` |
| Sources | `docs/design/explore-samples/m-sources-codex.html` | `2620d572e67827af68f209c246badd26f10ad3a0fbc67712ef5c19972d7ead0e` |
| Shared shell and typography | `docs/design/design-system.html` | `82cd3324472dc12e4f91ba3215cba933fea039a3e7cce8e21e101f4c02404492` |

指定 searchable tokens：

```text
Collection delivery visual source: o-collection-list-codex.html。
Collection directory: one full-width ruled list, never a card grid。
Skill delivery: one invocation panel followed by capability grid and ruled modules。
Sources: segmented mode, horizontal books, sticky chapter rail and one content column。
delivery routes use normal reading density, not panorama expert density。
prototype selector roles map one-to-one to delivery production components；使用共享 token 不能替代
对最终计算样式、页面边界和原型构图的验证。
```

设计 token 角色必须复用 `packages/web/src/styles.css` 与共享 shell 的语义 token，不复制 prototype
中的 `:root`：

| 角色 | token |
|---|---|
| 页面标题 | `--font-size-display`, `--font-serif` |
| Collection/module 标题 | `--font-size-item`, `--font-serif` |
| 区块标题 | `--font-size-title`, `--font-serif` |
| 长文阅读 | `--font-size-prose`, `--font-serif`, `--line-height-prose` |
| 说明 | `--font-size-meta`, `--font-sans` |
| count、path、category | `--font-size-micro` 或 `--font-size-nano`，monospace stack |
| 控件 | `--font-size-ui`, `--font-sans` |

所有间距使用 `--space-1..8`，颜色使用共享 semantic/book token，交互目标至少为
`--touch-target-min`；页面使用 `--page-max-width`，引言和章节正文使用 `--content-max-width`，
Collection 控件使用共享 `--delivery-control-max-width: 44rem`。`--radius-sheet: 2px` 是 route-owned
bordered sheet 的唯一 radius。结构性 content breakpoint 是 `48rem`，shared-shell density breakpoint
是 `51.9375rem`；Sources 只在 `62rem` 折叠宽章节工作区。`62rem` 以上为 20rem sticky chapter
rail 加一列正文，`48rem` 到 `62rem` 改为 native chapter select，低于 `48rem` 使用 Overlay。

三条 delivery route 的精确构图为：Collection directory 是 editorial header、search + sort、result
tally 和 full-width ruled rows（never cards or tiles）；Collection Skill 是 editorial header + facts、
one invocation panel、compact capability grid、ruled module list 和 collapsed technical files；Sources
是 editorial header、two-part mode switch、horizontal book selector、evidence coverage rows（仅
evidence mode）以及 sticky chapter rail + one content column。目录/module entry 必须是 ruled row，
不能变成卡片；Skill invocation 是唯一 dominant bordered panel；reader/evidence 是一个 joined
two-segment switch。delivery routes use normal reading density, not panorama expert density。

生产 selector 与 prototype role 一一对应：目录使用 `.collection-list-tools`、
`.collection-list-tally`、`.collection-directory-row`；Skill 使用 `.skill-usage`、
`.skill-capability-list`、`.skill-module-row`、`.skill-technical`；Sources 使用
`.source-mode-switch`、`.source-book-strip`、`.source-coverage`、`.source-chapter-rail`、
`.source-workspace` 和 `.source-evidence-item`。使用共享 token 不能替代对最终计算样式、页面边界
和原型构图的验证；不得添加 route padding、额外 wrapper、渐变、阴影或圆角 card family。

## 7. UI 数据模型

首版采用“Agent 可读策展格式 + Compiler 生成 UI JSON”的双层合同。

### 7.1 知识项术语

“策展知识项”是内部术语，表示 Agent 从原书中选择、归类并保留来源的知识单元。每个知识项至少包含：

- 类型；
- 标题；
- 简要说明；
- 所属书籍；
- 原文章节和段落锚点；
- provenance；
- titleSource。

知识项类型包括问题、观点、原理、方法、步骤、适用条件、案例、限制、反对意见和未解决问题。

UI 不显示“策展知识项”：

| 内部术语 | UI 文案 |
|---|---|
| 策展知识项 | 核心知识点 |
| 策展知识项数量 | 核心知识点数量 |
| 策展知识结构 | 本书的核心观点与方法 |
| Book Map | 知识结构 |
| 单个 KnowledgeNode | 按类型显示为观点、方法、条件、案例等 |

### 7.2 Agent 不直接维护 UID

Agent 使用可读、稳定的语义 key 和 source label，不写运行时 UID，也不把段落序号当作来源
身份：

```yaml
book: advantage

sources:
  deadlock-peripheral-issues:
    chapterHint: 第10节 遇到僵局时怎么办
    rangeHint: p042-p044
    quoteHint: <从该范围复制的连续原文摘录>

items:
  - key: suspend-core-dispute
    title: 暂时搁置核心争议
    type: method
    sourceRefs:
      - deadlock-peripheral-issues
    provenance: author_explicit
    titleSource: curated_label

relations:
  - key: suspend-before-peripheral-progress
    from: suspend-core-dispute
    to: build-peripheral-agreement
    type: followed_by
    explanation: 先搁置核心争议，再从外围问题恢复推进。
    provenance: agent_curated

retiredKeys:
  items: []
  relations: []
  sources: []
```

source label 是策展证据声明的稳定身份。`chapterHint`、`rangeHint` 和 `quoteHint` 帮助 Agent
与人理解当时引用的内容，但不直接充当运行时地址。`quoteHint` 必须是 source span 中真实存在
的连续原文摘录，不允许写转述。

新 source label 首次出现时，Compiler 使用这些 hint 定位原文并建立 lock；之后以 lock 和内容
指纹执行迁移。`rangeHint` 保留首次声明时的人类可读位置，不自动改写；UI 当前显示位置来自
lock 的 `resolvedDisplayRange`。

本地 item key 和 relation key 必须使用 kebab-case 语义 slug。Compiler：

- 拒绝 `A1`、`H1`、`1` 等匹配 `^[A-Z]?\d+$` 的纯序号 key；
- 拒绝不符合 `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$` 的 key；
- 要求同一本书中的 item key、relation key 和 source label 各自唯一；
- 将 `KnowledgeNode.id` 由 `bookKey + item key` 确定性生成；
- 将 Collection 层综合节点 ID 由 `collectionId + item key` 确定性生成；
- 将书内边 ID 由 `bookKey + relation key`、跨书边 ID 由 `collectionId + relation key`
  确定性生成；
- 不使用来源锚点、标题、类型或显示顺序生成 KnowledgeNode 或 KnowledgeEdge ID。

语义 key 在第一次成功发布后不可改名，也不得把已删除 key 复用于其他概念。标题可以修改，
key 不随标题变化。删除 item、relation 或 source label 时写入 `retiredKeys` 对应分组；恢复
内容时也不能重新启用 retired key，必须创建新 key。V1 不提供 retired key 恢复机制。

Agent 单向写入 `book-map.yaml`，Compiler 永不回写。Compiler 将 source label 解析为当前
anchorId，并把结果写入同目录的 `anchors.lock.json`。多个 item 可以引用同一个 source label，
一次锚点迁移即可修复全部引用者。

`retiredKeys` 只表达 Agent 的删除意图，不能作为历史事实的唯一来源。Compiler 另外维护
进入版本控制的 `identity.lock.json`，记录所有成功发布过的语义 key：

```text
curation/books/advantage/
├── book-map.yaml
├── anchors.lock.json
└── identity.lock.json

curation/collections/<routeKey>/
├── collection.yaml
├── connections.yaml
└── identity.lock.json
```

```json
{
  "schemaVersion": 1,
  "publishedKeys": {
    "items": {
      "suspend-core-dispute": {
        "status": "active",
        "firstPublishedManifestHash": "sha256:..."
      }
    },
    "relations": {},
    "sources": {},
    "presentations": {}
  }
}
```

书级账本记录 source label、item 和书内 relation；Collection 级账本记录综合 item、跨书
relation、Canvas preset 和 method-chain key。Compiler 只在成功完成安全发布事务后更新账本：

- 当前 YAML 中首次出现的 key 追加为 `active`；
- 曾发布但从当前 YAML 消失的 key 自动转为 `retired`，即使 Agent 忘记写入 `retiredKeys`；
- `retired` key 再次出现时，V1 默认编译失败，不能静默指向新概念；
- key 的 `status`、类型或作用域与历史账本冲突时编译失败；
- 账本使用 canonical JSON、稳定排序和产物 manifest hash，不写影响确定性 diff 的当前时间。

编译期间的新账本只能写入 staging 中的 `identity.lock.next.json`。结构校验、视图编译、Skill
生成、安全扫描和发布门槛全部通过后，才原子替换 `curation/` 中的权威
`identity.lock.json`；失败构建不得消耗、激活或退休任何 key。

`anchors.lock.json` 只负责 source label 到当前原文地址的连续性；
`identity.lock.json` 只负责知识语义 key 的历史连续性，两者不能相互替代。

### Collection scoped ref

item、relation、source 和 Book Map group 的本地 key 只要求在所属书籍内唯一。因此：

- `book-map.yaml` 内部引用同一本书的 item、relation 和 source 时继续使用无前缀短 key；
- `curation/collections/<routeKey>/` 下的所有引用必须使用 `<scope>/<key>`；
- 书籍节点、书内边、来源和分组使用 `<bookKey>/<localKey>`；
- Collection 综合节点、跨书边和 Collection 自有对象使用 `collection/<localKey>`；
- `collection` 是保留 scope，不能作为 `bookKey`；
- 不提供“如果只有一个同名 key 就自动解析”的隐式规则，无限定引用一律编译失败。

示例：

```text
advantage/suspend-core-dispute
harvard/identify-interests
collection/deadlock-combined-workflow

advantage/suspend-before-peripheral-progress
collection/deadlock-complements-interest-analysis

advantage/deadlock-peripheral-issues
advantage/preparation
```

基础语法 Schema：

```ts
const localKeyPattern = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*';

const scopedRefSchema = z.string().regex(
  new RegExp(`^(?:collection|${localKeyPattern})/${localKeyPattern}$`)
);
```

实现时在共同语法之上导出有类型的 `scopedNodeRefSchema`、`scopedEdgeRefSchema`、
`scopedSourceRefSchema` 和 `scopedGroupRefSchema`。Compiler 还必须验证：

- scope 为当前 Collection 中实际存在的 `bookKey` 或保留值 `collection`；
- scoped node ref 指向 KnowledgeNode，scoped edge ref 指向 KnowledgeEdge；
- `collection/<nodeKey>` 只指向 Collection 综合节点；
- `collection/<edgeKey>` 只指向跨书边或连接综合节点的 Collection 边；
- `scopedGroupRef` 只能使用书籍 scope，不能使用 `collection`；
- 引用对象类型与字段匹配，不能用语法合法的 edge ref 填入 `nodeKeys`。

Collection 级策展 YAML 中的引用字段继续使用 `*Keys` 或 `sourceRefs` 命名，但值必须是上述
scoped ref。Compiler 解析后，运行时 JSON 的对应字段统一使用 `*Ids` 或完整 source key。
前端不解析 Agent scoped ref。

### 7.3 UI 运行时核心对象

#### Collection

```json
{
  "id": "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  "name": "谈判策略",
  "slug": "negotiation-strategy",
  "routeKey": "negotiation-strategy--a13f2c",
  "contentLocale": "zh-CN",
  "skillName": "negotiation-strategy",
  "skillBrowsePath": "dist/skills/negotiation-strategy--a13f2c",
  "bookKeys": ["advantage", "harvard"],
  "defaultCanvasPresetKey": "full-graph",
  "sourceMaintenanceStatus": null,
  "schemaVersion": 1
}
```

这是写入 `dist/data` current mirror 的可携带运行时对象，不包含 `skillOutputPath`、
`sourceInputs`、`sourceManifestPath` 或其他本机项目路径。上述构建字段封存在
`compiled/collections/<collectionId>/builds/<buildId>/build-manifest.json` 及其 `authority/`
树中；`collections/<routeKey>/current.json` 只记录当前 `collectionId`、`buildId` 与
`manifestHash`，这些本机信息都不能投影到运行时 JSON。

构建时间不写入可携带运行时对象或 build identity，否则相同输入的重复构建无法得到相同
`buildId` 和逐字节一致的 `dist/`。需要展示诊断时间时，只能读取 workflow run 的本地审计
元数据，前端知识数据不承担该职责；工作区根不再维护可变 `build-report.json`。

正常产物的 `sourceMaintenanceStatus` 为 `null`。degraded 激活时写入
`{"state":"degraded","isolatedNodeCount":3,"messageKey":"collection.sourceChanged"}`；
不把候选内容、相似度或置信度写入该对象。

#### SourceManifest

```json
{
  "collectionId": "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  "sourceInputs": ["data/books/negotiation"],
  "parserVersion": "1.0.0",
  "parserConfigHash": "cfg_781ac2",
  "parserFingerprint": "parser_4e91c2",
  "anchorResolverFingerprint": "resolver_b812d0e4a1c2",
  "scannedAt": "2026-07-27T10:10:00+08:00",
  "files": [
    {
      "sourceKey": "src_a81f",
      "relativePath": "优势谈判.epub",
      "format": "epub",
      "size": 1827364,
      "modifiedAt": "2026-07-26T15:20:00+08:00",
      "sha256": "a81f...",
      "bookKey": "advantage",
      "sourceGranularity": "paragraph",
      "traceabilityStatus": "ready"
    }
  ]
}
```

每个 Book Package manifest 必须持久化产生当前 `parserFingerprint` 的完整
`parserDescriptor`，至少包含 Parser code version、config hash、extraction backend、Python/Unicode
版本和 fingerprint。SourceManifest 的 Parser 元数据只能从历史 Book Package descriptor 聚合，不能
读取当前 Parser 默认值冒充旧包配置。V1 要求同一 Collection 的书使用相同 descriptor；混合时先
重建 Book Package。

#### Book

```json
{
  "key": "advantage",
  "displayIndex": 1,
  "title": "优势谈判",
  "author": "罗杰·道森",
  "language": "zh-CN",
  "focusSummary": "侧重谈判策略、节奏、让步和权力运用。",
  "colorToken": "book-1",
  "localSourceFingerprint": "lsrc_7f21a9"
}
```

可携带 Book 对象不包含 `sourceFile`。原书路径只存在于本地 Book Package manifest 和 source
manifest；UI 通过 `bookKey` 与 `localSourceFingerprint` 使用来源，不读取文件路径。

#### SourceSpan

```json
{
  "key": "advantage/deadlock-peripheral-issues",
  "bookKey": "advantage",
  "chapterKey": "ch07",
  "anchorIds": ["pa_a81f", "pa_b23c", "pa_c99d"],
  "quote": "用于 UI 的短引用",
  "display": {
    "chapterLabel": "第10节 遇到僵局时怎么办",
    "paragraphStart": 42,
    "paragraphEnd": 44
  },
  "referencedByNodeIds": ["n_1a2b3c", "n_7d8e9f"]
}
```

`display.chapterLabel` 来自 `chapters.json` 并保持来源语言；段落范围通过
`t('source.paragraphRange', {start, end})` 组合，不保存拼死的本地化标签。`display` 只用于
渲染，不参与来源身份、迁移、UID 生成或任何兜底定位。运行时来源有效性只由 `anchorIds` 及其
对应的 lock 解析状态决定。

`referencedByNodeIds` 是 Compiler 在所有节点生成后、按 `node.sourceKeys` 建立的去重、按 node id
排序的反向索引，随 `sources.json` 一起写入发布产物；Web 只读取展示（§6.10 的“被 N 个核心知识点
引用”），不在运行时重新聚合或缓存另一份计数。它只反映知识项引用，不混入 theme `sourceRefs`
或 edge `evidenceSourceRefs`；没有节点引用的 source 精确得到空数组，仍然正常发布。字段本身
不参与来源身份、锚点迁移或摘录预算——一个来源是否可携带、是否需要重新锚定，与它被多少个
知识项引用无关。

实现时将运行时对象拆成只读类型：

```ts
type SourceLocator = {
  bookKey: string;
  chapterKey: string;
  anchorIds: readonly string[];
};

type SourceDisplay = {
  chapterLabel: string;
  paragraphStart: number;
  paragraphEnd: number;
};
```

Resolver API 只接受 `SourceLocator`，不导入 `SourceDisplay`。类型检查或 lint 规则必须阻止
Resolver、迁移器和 anchor 查找代码访问 `display` 字段。

#### 可携带摘录预算

V1 使用确定性的产品摘录预算，避免 Compiler 校验依赖未定义的“合理长度”：

```yaml
portableExcerptPolicy:
  quoteHintMaxGraphemes: 100
  sourceSpanQuoteMaxGraphemes: 150
  skillQuoteMaxGraphemesPerSource: 150
  portableQuoteMaxRatioPerBook: 0.02
  portableQuoteMaxGraphemesPerBook: 20000
```

- V1 要求 `sourceSpanQuoteMaxGraphemes` 与 `skillQuoteMaxGraphemesPerSource` 相等；
  Compiler 拒绝两个出口使用不同预算；
- 长度按 Unicode grapheme cluster 计算，不按 UTF-8 字节或 JavaScript code unit 计算；
- 每本书的总预算为
  `min(normalizedBodyGraphemeCount × 0.02, 20000)`；
- Compiler 为每个 SourceSpan 生成一份 canonical portable quote；UI、Skill 浏览副本和实际
  Skill 复用逐字节相同的 150-grapheme 以内引文，不允许各出口独立选择或扩写；
- portable excerpt registry 以 `bookKey + anchorIds + normalizedTextHash` 标识唯一原文范围，
  记录只用于预算核算的 `meteringQuote`、对应的 `normalizedTextHash`、`graphemeCount` 和全部
  `usedBy` 出口；`meteringQuote` 不得作为 UI、Skill 或 resolver 的展示引文；
- `meteringQuote` 合同使用 portable excerpt registry schema version 2，该版本进入
  Compiler/publication fingerprint，不进入 Parser fingerprint；
- 同一 `meteringQuote` 出现在多个出口时只计一次；相同文字来自不同来源范围时分别计量；
- 如果未来允许不同出口选择同一 span 的不同文字范围，按范围并集计量，不能简单取最长；
- `curation/`、`dist/data/`、`dist/skills/` 和实际 Skill 输出都参与扫描，不能通过拆文件、
  重复 source label 或多个 module 绕过总预算；
- 超出单条预算时优先在预算内最近的段落或句子边界截断；没有自然边界时按 grapheme 上限
  硬截断并显示省略标记，不能改写成看似原文的句子；
- `quoteHint` 只服务来源迁移交叉校验，不是原文存档；
- `full-text.md` 和完整章节不进入 `dist/data` 或 Collection Skill；
- Drawer 默认只显示 canonical portable quote；更多上下文从匹配版本的 `local-sources/`
  按需读取；
- 配置、grapheme 计数算法和去重算法进入版本化 Compiler/publication fingerprint 与发布
  manifest，不进入 Parser fingerprint；修改引文预算不得触发重解析或改变 anchorId。
- 使用 `Intl.Segmenter` 时，publication fingerprint 同时记录 Node.js 与 ICU 版本，避免不同
  Unicode 数据版本产生不同截断结果却得到相同指纹。

这是产品输出限制，不代替具体地区、书籍授权或使用场景下的版权判断。详细边界见
[`copyright-and-source-boundaries.md`](./copyright-and-source-boundaries.md)。

#### KnowledgeNode

```json
{
  "id": "n_f3a821",
  "type": "method",
  "title": "暂时搁置核心争议",
  "summary": "核心问题无法推进时，暂时处理较容易达成一致的外围问题。",
  "bookKey": "advantage",
  "sourceKeys": ["advantage/deadlock-peripheral-issues"],
  "provenance": "author_explicit",
  "titleSource": "curated_label"
}
```

#### KnowledgeEdge

```json
{
  "id": "e_14bc02",
  "from": "n_f3a821",
  "to": "n_8ac109",
  "type": "complementary_combination",
  "explanation": "前者通过调整节奏让谈判恢复推进，后者提供推进后重新定义争议的方法；组合使用可以避免恢复谈判后再次回到原有僵局。",
  "evidenceSourceKeys": [
    "advantage/deadlock-peripheral-issues",
    "harvard/reframe-position-as-interest"
  ],
  "provenance": "agent_curated"
}
```

跨书 KnowledgeEdge 的 `explanation` 必须写出该关系带来的新增理解：

- `complementary_combination` 或 `knowledge_to_action`：说明组合后的新增步骤、覆盖范围或
  单独使用的缺口；
- `condition_limits`：说明哪项条件改变了另一方法的适用边界；
- `diverges` 或 `contradicts`：说明在什么共同前提下出现差异或冲突；
- `supports` 或 `convergent_conclusion`：说明新增的独立证据、机制解释或佐证价值。

说明不能只复述两个端点的 summary、只写“二者相关”或把两个观点并列。该要求不强制使用
“B 相对 A”的方向表达。跨书 `explanation` 使用 1–3 句且不超过 500 个 Unicode grapheme
clusters；Compiler 检查字段非空、长度和引用合法，增量语义由 Agent 自检。

#### KnowledgePresentation

```json
{
  "key": "knowledge-canvas",
  "type": "canvas",
  "presets": [
    {
      "key": "breaking-deadlock",
      "kind": "common-question",
      "title": "如何打破谈判僵局？",
      "requiredForRelease": true,
      "grouping": {
        "type": "book-columns",
      "bookKeys": ["advantage", "harvard"],
      "ungrouped": {
          "placement": "side-column",
          "overrides": [
            {
              "match": "ai-synthesis",
              "placement": "below-convergence"
            }
          ]
        }
      },
      "focusNodeIds": ["n_f3a821", "n_8ac109", "n_syn_210a"],
      "highlightEdgeIds": ["e_14bc02"],
      "positions": {
        "n_f3a821": {"x": 120, "y": 120},
        "n_8ac109": {"x": 520, "y": 120},
        "n_syn_210a": {"x": 320, "y": 420}
      },
      "fitNodeIds": ["n_f3a821", "n_8ac109", "n_syn_210a"],
      "fitPadding": 48,
      "dimNonFocus": true
    }
  ]
}
```

KnowledgePresentation 的 `fitPadding` 沿用 §6.4 的 CSS px 合同；Web 必须从共享 layout metrics
取得节点尺寸，并把数值 padding 转为带 `px` 的 React Flow 参数。

#### CollectionSkillManifest

```json
{
  "key": "negotiation-strategy",
  "name": "谈判策略",
  "collectionId": "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  "sourceBookKeys": ["advantage", "harvard"],
  "skillBrowsePath": "dist/skills/negotiation-strategy--a13f2c",
  "entryFile": "SKILL.md",
  "files": [
    {"path": "SKILL.md", "mediaType": "text/markdown"},
    {"path": "books/advantage.md", "mediaType": "text/markdown"},
    {"path": "books/harvard.md", "mediaType": "text/markdown"},
    {"path": "cheatsheet.md", "mediaType": "text/markdown"},
    {"path": "glossary.md", "mediaType": "text/markdown"},
    {"path": "knowledge-map.md", "mediaType": "text/markdown"},
    {"path": "modules/breaking-deadlock.md", "mediaType": "text/markdown"},
    {"path": "modules/hidden-information.md", "mediaType": "text/markdown"},
    {"path": "modules/no-decision-authority.md", "mediaType": "text/markdown"},
    {"path": "patterns.md", "mediaType": "text/markdown"},
    {"path": "references/README.md", "mediaType": "text/markdown"},
    {"path": "references/index.json", "mediaType": "application/json"}
  ],
  "moduleKeys": [
    "breaking-deadlock",
    "hidden-information",
    "no-decision-authority"
  ]
}
```

发布使用 `CollectionSkillManifest v4`。它保留 Agent-facing `moduleKeys`，并增加严格的 Web
delivery projection：

```ts
type CollectionSkillModule = {
  moduleKey: string;
  title: string;
  category: "question" | "cross_book" | "method";
  conclusion: string;
  webPath: string | null;
};

type CollectionSkillManifestV4 = Omit<CollectionSkillManifestV3, "schemaVersion"> & {
  schemaVersion: 4;
  modules: readonly CollectionSkillModule[];
};
```

`modules` 必须按 `moduleKey` 排序，且完整键列表与 `moduleKeys` 相等；每个 module key 必须匹配
`modules/<moduleKey>.md`，不得有重复键或重复非空 `webPath`。Canvas full-graph 不生成 module；
共答聚焦或多视角是 `question`，分层或局部桥梁是 `cross_book`，MethodChain 是 `method`。多书
Canvas 目标为 `/collections/<routeKey>/explore/knowledge-canvas?preset=<presetKey>`，多书
MethodChain 目标为 `/collections/<routeKey>/explore/<viewKey>`；单书所有模块必须为 `method`，
并且单书 MethodChain 模块的 webPath 为 null，不生成会被重定向的虚假导读链接。单书 authored
Canvas module 拒绝发布。

多书 `webPath` 必须以当前 Collection 的精确编码 route prefix 开始，不能包含 scheme、fragment、
反斜杠或 `..` segment，并满足 category 对应的精确路径形状。`capabilities.authoredReasoningModules`
必须与 `modules.length > 0` 双向一致。Compiler 从权威 ViewIndex 重建完整 projection，并深比较
`moduleKey`、`title`、`category`、`conclusion` 和 `webPath`，schema-valid 的展示字段漂移也必须
拒绝。该 public runtime contract 令 `COMPILER_PUBLICATION_VERSION` 从 `1.8.0` 升至 `1.9.0`，
`SKILL_TEMPLATE_VERSION` 保持 `skill-template-6`。

可携带 `CollectionSkillManifest` 只保存浏览路径；实际 `skillOutputPath` 是本地构建配置，不写入
`dist/data` 或 Skill 内容。

### 7.4 Provenance

节点 provenance 只描述知识判断从哪里来，不描述当前 `summary` 由谁措辞，也不表示可信度等级。

#### KnowledgeNode provenance

| 值 | 含义 | 画布标签 |
|---|---|---|
| `author_explicit` | 作者明确表达该知识判断 | 作者观点 |
| `author_implied` | 来源可以较强支持，但作者未直接表述为该判断 | 原文推断 |
| `ai_synthesis` | AI 在 Collection 层组合多个来源形成新判断 | AI 综合 |

所有节点 `summary` 都是 AI 生成的压缩表达，不是原文引用，因此不再使用节点级
`ai_summary`。需要核验时必须打开 Drawer 查看原文。

`ai_synthesis` 节点：

- 不能归属于某一本书，`bookKey` 必须为空；
- 使用“AI 综合”provenance 标签和中性灰卡片，不使用任何单书颜色；
- 必须通过 `supportedBy` 连接至少两本不同书籍的书内知识节点。

问题标题、主题、逻辑阶段、分析层级、分析视角和桥梁标题都是知识展示元数据，不是
KnowledgeNode。节点 provenance 不允许使用 `agent_curated`。

#### TitleSource

| 值 | 含义 |
|---|---|
| `author_term` | 标题使用来源原文中真实出现的作者术语 |
| `curated_label` | 标题由 Agent 为组织和理解而命名 |

`titleSource` 对所有 KnowledgeNode 必填。`author_term` 的确定性校验为：

```text
对 title 和每个 sourceKey 覆盖的原文分别执行
Unicode NFKC
→ 英文大小写归一
→ 全角/半角归一
→ 标点归一或移除
→ 合并空白
→ 检查 title 是否为单个来源范围内的连续子串
```

不能把多个来源片段拼接后匹配。Compiler 只检查字面存在；Agent 负责判断该词是否确实作为
作者术语使用，拿不准时必须降级为 `curated_label`。

`curated_label` 的 AI 命名说明只在渲染层的 accessible name 中派生，不写入 `title`，也不
增加独立可见标记。UI 运行时数据、Skill、节点引用以及后续版本的搜索索引始终使用干净标题。

#### KnowledgeEdge provenance

| 值 | 含义 |
|---|---|
| `author_explicit` | 同一本书作者明确表达了该关系 |
| `agent_curated` | Agent 根据来源整理、推断或建立该关系 |

只有两端属于同一本非空 `bookKey` 时，边才允许使用 `author_explicit`。两端书籍不同、任意
一端没有 `bookKey`，或边连接 `ai_synthesis` 时，provenance 必须是 `agent_curated`。

边的实线与虚线只表示书内或跨书，不表示 provenance、置信度或验证状态。

### 7.5 第一版输出规则

- `candidate` 只用于生成过程中的临时候选，不进入运行时数据；
- Agent 选择的关系经过 Compiler 结构校验后写入最终数据；
- `nodes.json`、`edges.json`、Canvas 预设、方法链和 Collection Skill 不包含 `candidate`、
  `passed`、`failed` 或 `confidence`；
- UI 不显示候选、置信度、评分或“自动校验通过”标签；
- 来源迁移状态不属于置信度。UI 允许显示 Collection 级 `sourceMaintenanceStatus`，例如
  “部分内容因原文变化暂不可用”；
- 结构性错误中止编译并交给 Agent 修复；
- `changed`、`ambiguous` 和 `missing` 锚点先隔离受影响节点及其依赖闭包，再判断是否满足
  发布门槛；
- 正式 Demo 构建的数据来源必须是 `pipeline_generated`，Compiler 不接受
  `dataOrigin=synthetic_fixture` 的输入作为正式 Collection；
- synthetic fixture 只能由 UI 开发和组件测试配置显式加载。

## 8. 数据生成流程

整体流程借鉴 `book-to-skill` 的“Agent 内调用确定性解析器 + Agent 加工 + 编译产物”模式。流程在 Agent 会话中执行，Agent 用自然语言告知用户当前阶段，不建设独立处理进度页面。

```text
00 Agent Preflight
   │  扫描输入，识别操作模式和每本书的内容类型
   ▼
原始书籍
   │
   ▼
01 Deterministic Parse
   │  章节、段落、来源锚点、metadata
   ▼
02 Automatic Parse Validation
   │  检查目录区间、边界、锚点、byte-identical 和入库资格
   │  非 paragraph / 非 ready 在此停止
   ▼
02.5 Generation Confirmation
   │  展示书单、名称、路径、成本和产物，询问是否生成
   ▼
02.6 Generation Configuration
   │  应用综合用途默认值，按需修改名称或选择 Skill root
   ▼
03 Book Map Curation
   │  Agent 为每本书生成轻量知识结构
   ▼
04 Collection Candidate Discovery
   │  程序发现可能相关的主题和节点
   ▼
05 Agent Connection Curation
   │  Agent 判断关系并生成 Canvas 预设、方法链与 Skill 草稿
   ▼
06 Agent Self-check + Deterministic Validation
   │  回读来源、检查关系、schema 和引用
   ▼
07 Dual Compile
   │  UI JSON + Collection Skill
   ▼
07.5 Generated Artifact Security Scan
   │  分级扫描可执行指导文件、来源引用和 UI 数据
   ▼
08 Atomic File Output
      UI 展示，Agent 可加载 Skill
```

## 8.1 Agent 命令与生成前确认

### 命令与恢复合同

`build` 与 `update` 是**可恢复的 Agent 工作流**，不是一次性完成语义策展的黑盒命令：它们在需要
Agent/用户输入时停在明确的等待态，由 Agent 完成对应动作后用同一 `runId` 恢复。命令只接受以下
四种互斥形态：

```text
build  <INPUT> [<INPUT> ...] --skill-name <SKILL_NAME> [--focus <TEXT>] [--candidate-seed <ABS>] --workspace <ABS> [--json]
build  --resume <RUN_ID>     --workspace <ABS> [--json]
update <TARGET> [<INPUT> ...] [--rebuild <BOOK_KEY> ...] [--keep-previous <BOOK_KEY> ...] [--focus <TEXT>] --workspace <ABS> [--json]
update --resume <RUN_ID>      --workspace <ABS> [--json]
```

--workspace 必须是绝对路径——在调用 `uv` 之前由 fish 展开（用 `(pwd)` 或等价方式）；不接受用
单个 `.` 之类的相对路径代替，因为 `uv run --directory parser` 会把子进程 cwd 切到 `parser/`，
相对路径会在错误的目录下被解析：

```fish
set bkg_workspace (pwd)
uv run --directory parser books-to-knowledge-graph build data/books/优势谈判.epub data/books/哈佛商学院谈判课.epub --workspace $bkg_workspace --json
```

- `<INPUT>` 之外出现的所有相对路径都以 `--workspace` 为基准解析，不以 `uv --directory parser`
  切换后的进程 cwd 为基准；
- `build --skill-name` 是首次创建时必填的 kebab-case Skill 名称，也是新 Collection route 的稳定
  slug 来源；不得根据文件夹名、书名或模型输出暗中猜测；
- `build --candidate-seed <ABS>` 是 Agent 使用的可选迁移入口，只接受绝对路径。它只把既有正式
  策展中的 semantic YAML 导入当前 run 的 candidate curation，丢弃旧 UUID、route、identity lock、
  source manifest、workflow receipt、dist 和 Skill owner；
- `--rebuild <BOOK_KEY>` 只允许出现在 `update` 的 prepare 形态，可重复，用于强制重新解析实际
  未变化的来源（见 §11.1 的 `explicit_rebuild`）；
- `--keep-previous <BOOK_KEY>` 只允许用于完整文件 hash 已改变的现有书，可重复；它明确固定上一版
  Book Package/Book Knowledge，不谎称新文件没有变化，也不能与同一本书的 `--rebuild` 并用；
- `--focus <TEXT>` 是可选学习重点，只影响 Collection synthesis 的附加 focus 视图，不改变或过滤
  可复用的完整单书 Book Knowledge；
- `--json` 只切换 stdout 的呈现形式：开启时 stdout 恰为一个 canonical workflow response
  JSON，关闭时是人类摘要；它不改变状态推进、产物或退出码。**Agent 与调用方只消费 JSON
  字段，不解析人类摘要文案判断状态**（见 `AGENTS.md`）。

以上是 Agent/用户实际输入的 Python 命令行 grammar；它只是外壳。`books-to-knowledge-graph`
的 `build`/`update` 子命令把已解析的 positional `<INPUT>`/`<TARGET>` 转成一次
`packages/compiler/src/compile/cli.ts` 子进程调用，flag 化为 `--input`（可重复）/`--target`，
`--resume`/`--rebuild`/`--keep-previous`/`--focus`/`--workspace`/`--json` 原样传递；prepare 与 resume 互斥的强校验、未知
flag、重复 singleton 等只在 TypeScript 侧统一实现一次，Python 层不重复一份规则。子进程的
`cwd` 固定为代码仓库根（不是 Parser 自身 cwd，也不是 `--workspace` 指向的数据 workspace），
stdout/stderr/exit code 原样转发给调用方——`--json` 模式下两侧输出的 canonical JSON 因此逐字节
相同。

首次调用完成扫描/hash 后创建可恢复运行目录 `.work/collections/<runId>/`，并返回：

```json
{
  "runId": "run_01k1...",
  "operation": "build",
  "status": "awaiting_book_keys",
  "nextAction": "assign_book_keys",
  "requestPath": ".work/collections/run_01k1.../book-key-request.json"
}
```

Agent 完成 `nextAction` 要求的动作后，把决定写入当前 run 的固定 decision 路径，再用同一
`runId` 恢复：

```fish
uv run --directory parser books-to-knowledge-graph build --resume run_01k1... --workspace $bkg_workspace --json
```

每次 resume 最多消费当前 `nextAction` 对应的一个决定并推进一个显式状态；不得跳过前序等待态，
也不得通过修改 `workflow-run.json` 提交决定：

| `nextAction` | Agent 写入的 canonical JSON |
|---|---|
| `confirm_removals` | `.work/collections/<runId>/decisions/removal-decision.json` |
| `assign_book_keys` | `.work/collections/<runId>/decisions/book-key-assignment.json` |
| `choose_skill_conflict` | `.work/collections/<runId>/decisions/skill-conflict-choice.json` |
| `confirm_generation` | `.work/collections/<runId>/decisions/generation-decision.json` |
| `generate_book_knowledge` | Agent 按 hash-bound request 写入声明的 `learning-curation/books/<bookKey>/candidate.json`，再调用 `learning-curation complete-book` |
| `generate_collection_synthesis` | Agent 按 hash-bound request 写入声明的 `learning-curation/synthesis/candidate.json`，再调用 `learning-curation complete-synthesis` |
| `edit_curation` | `.work/collections/<runId>/curation-complete.json` |

decision 文件必须通过对应 strict Schema，必须引用当前 request hash/decision hash；未知字段、旧 hash、
提前出现的下游决定和 operation 不匹配都阻断本次 resume。成功消费后文件保留为审计证据，但后续
resume 只依据新的 `workflow-run.json.status/nextAction`，不会重复消费旧决定。

Compiler 写出 `generation-request.json` 时，同时把其 canonical `generationRequestHash` 固定在
`awaiting_confirmation` run revision 中。消费生成决定时必须满足“request 内容重算 hash = run 绑定
hash = decision 引用 hash”；同时替换 request 与 decision 也不能改变已经进入确认态的请求。

`status` 至少覆盖：

| `status` | 含义 |
|---|---|
| `awaiting_book_keys` | 需要为新增书籍确认语义 bookKey |
| `awaiting_generation_review` | 生成请求已构建，等待展示给 Agent/用户复核 |
| `awaiting_confirmation` | 需要确认生成请求（书籍范围、Skill 名称、用途、depth 等） |
| `awaiting_skill_conflict_choice` | 检测到同名 Skill，需要选择 Update/Fold-in、Overwrite 或 Rename |
| `awaiting_removal_confirmation` | 检测到来源被删除，需要逐项确认 `remove` 或 `keep_previous` |
| `awaiting_curation` | 需要 Agent 编辑候选策展（新增/修改书籍或连接） |
| `awaiting_book_knowledge` | 等待 Agent 为尚未命中内容寻址缓存的书生成完整、逐章、有来源的 Book Knowledge；缓存命中不会调用模型 |
| `awaiting_collection_synthesis` | 等待 Agent 基于本次固定的 Book Knowledge IDs 生成领域总览、主题、书籍角色、跨书关系和学习视图 |
| `handoff_pending` / `handed_off` | build 遇到同名 Skill 并选择 Update/Fold-in owner 后，原 build run 的过渡态与不可发布终态 |
| `awaiting_handoff_activation` | 因 handoff 新建的 update run 在激活前的状态 |
| `completed` | 直接构建并激活成功：Compiler 编译、封版、原子替换 `current.json` 一步完成，没有独立发布事务 |
| `no_changes` | 未检测到任何变化的严格终态，不产生任何新 build |
| `blocked` | 命中不可恢复的错误（如 degraded 门槛不足） |
| `stale` | 恢复前发现权威状态漂移，必须重新 prepare |
| `cancelled` | Agent/用户主动取消 |

所有等待 Agent/用户输入的状态都以退出码 0 返回；损坏、漂移、门禁失败或激活失败返回非零。

运行目录中的候选文件（候选 Book Package、候选策展、候选 lock）只在同一 `runId` 的最终事务
激活成功后才成为新的当前产物；激活失败或运行被判 `stale` 都不改写权威状态：

```text
data/books/**                                                   原始输入，永不改写
library/sources/<sourceSha256>/**                                内容寻址的原始来源
library/book-packages/<packageId>/**                             内容寻址的不可变 Book Package
.work/collections/<runId>/**                                    可恢复运行与候选 authority
compiled/collections/<collectionId>/builds/<buildId>/**         不可变完整 Collection build
collections/<routeKey>/current.json                              当前 route 的激活指针
dist + local-sources + Skill                                     当前 build 的可替换消费镜像
```

恢复前重新校验原始输入 hash、前驱 build manifest 和 `current.json.manifestHash`；任何会改变
既有计划的漂移都令运行进入 `stale`，要求重新 prepare，不能继续使用旧确认。旧式
`curation/**`、`compiled/books/**` 仅由一次性 `import-legacy-seeds` 读取，普通 build/update
不得把它们当作权威状态。

### 创建 Collection

自然语言：

```text
把 data/books/negotiation 目录中的书生成一个 Collection
```

Agent 内部命令：

```fish
uv run --directory parser books-to-knowledge-graph build data/books/negotiation --workspace $bkg_workspace --json
```

命令接受一个目录、一个文件、多个文件或 quoted glob：

```fish
uv run --directory parser books-to-knowledge-graph build \
  data/books/优势谈判.epub \
  data/books/哈佛商学院谈判课.epub \
  --skill-name negotiation-strategy \
  --workspace $bkg_workspace --json
```

目录递归扫描以下格式：

```text
.pdf .epub .docx .html .htm .md .markdown .txt .rst .adoc
.rtf .mobi .azw .azw3
```

扫描器可以识别这些格式并在 `analyze` 中报告能力。第一批正式 ready 格式是 `epub`、
`text`（`.txt .text .md .markdown .rst .adoc .asciidoc`）、`html`（`.html .htm .xhtml`）、
`docx` 与 `pdf_text`（带可提取文本层的 PDF）；`build` 只接受这五种格式中通过
paragraph-level 资格预检的书。其余格式在报告中给出稳定 blocked reason，不能静默忽略，
也不得以 document 粒度混入 Collection：扫描图片 PDF 为 `ocr_required`，复杂版式/公式/
跨栏 PDF 为 `layout_profile_required`，RTF 为 `format_not_enabled`，MOBI/AZW/AZW3 为
`external_converter_required`。用户仍只需要说“把这个目录里的书做成 Collection”；只有
文件不合格或需要高成本 capability 时才需要 Agent 解释具体原因并询问，不擅自丢弃文件、
不自动安装依赖、不静默换 backend。

隐藏目录、`compiled/`、`curation/`、`dist/`、`.work/` 和 Skill 输出目录不参与扫描。

### 入库资格预检

自然语言：

```text
只解析并预览 data/books/negotiation，不生成 Collection
```

Agent 内部命令：

```fish
uv run --directory parser books-to-knowledge-graph analyze data/books/negotiation --workspace $bkg_workspace --json
```

`analyze` 是入库资格预检。它只生成可重建的 Book Package 和 `parse-report.json`，不生成
Book Map、跨书连接、UI 数据或 Collection Skill。报告必须显示每本书的：

- `sourceGranularity`：`paragraph | chapter | document`；
- `traceabilityStatus`：`ready | degraded | unsupported`；
- Parser fingerprint；
- NCX/nav 解析与内容区间覆盖情况；
- 逐字节确定性复跑结果；
- 阻止进入 Collection 的具体原因。

V1 只有 `sourceGranularity=paragraph` 且 `traceabilityStatus=ready` 的书可以进入 Collection。
当前通过资格预检的 `epub`、`text`、`html`、`docx` 与 `pdf_text` 都支持完整生成；同一
Collection 可以混合不同格式的书，不要求它们共享同一个 parser fingerprint——每本书携带
自己的逐书 parser descriptor（`sourceFormat` + `parserProfile` + format config），source
manifest 与 publication candidate 按书绑定各自的历史 descriptor。`build` 在内部强制执行
同一预检；用户也可以先显式运行 `analyze`，在产生 Agent 策展成本前确认书籍是否合格。
用户确认后的输入清单 fail-closed：任何一本确认书籍解析失败，run 不得静默跳过后继续发布。

### 更新 Collection

自然语言：

```text
更新“谈判策略”Collection，重新扫描 data/books/negotiation
```

Agent 内部命令：

```fish
uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c data/books/negotiation --workspace $bkg_workspace --json
```

Collection 已记录 `sourceInputs` 时可以省略输入路径，coordinator 复用上一次权威 source
manifest 的 `sourceInputs`：

```fish
uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c --workspace $bkg_workspace --json
```

`update` 接受完整 UUID 或 route key。名称只用于交互查找；存在重名时必须由 UUID 或
route key 消除歧义。

需要强制重新解析实际未变化的来源时（例如 Parser 修复后要求重跑），重复传入 `--rebuild`：

```fish
uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c --rebuild advantage --rebuild harvard --workspace $bkg_workspace --json
```

`--rebuild` 只允许用于 update 的 prepare 形态；每个 key 必须属于目标 Collection，coordinator
把对应 unchanged 来源显式提升为 `rebuild-required`（reason=`explicit_rebuild`），并把排序后的
key 列表纳入本次运行的确认摘要与 request hash。build、resume、未知 key 和重复 key 一律拒绝。

若完整文件 hash 已改变、但用户明确要求暂时沿用旧解析和旧节点，则使用 `--keep-previous`：

```fish
uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c --keep-previous advantage --workspace $bkg_workspace --json
```

该选择会写入 build manifest；默认仍是重新解析并生成新基线。`--focus` 可用于新建或完整 update，
例如 `--focus "如何重新推进僵局"`；它只进入跨书综合 request，不进入单书 request key。

#### 组合变更的唯一等待顺序

一次 update 可能同时出现新增、修改、删除和 Skill 同名冲突。coordinator 固定按以下顺序推进，
每次状态响应只暴露当前唯一 `nextAction`，任何后续阶段都不得越过尚未完成的前置等待态：

1. 定位 Collection → 展开/hash 来源 → 计算变更分类（见 §11.1）；
2. 出现 `removed` 时先进入 `awaiting_removal_confirmation`（见 §11.2）；
3. 出现新增来源且尚未确定身份时进入 `awaiting_book_keys`；
4. 只对 `modified`、`rebuild-required` 和需要重新解析的新增来源运行 Parser；
5. 检查 Skill ownership，需要选择时进入 `awaiting_skill_conflict_choice`；
6. 进入 `awaiting_confirmation`，确认生成请求；
7. 确认后进入 `awaiting_book_knowledge`：逐书按 `packageId + Book Knowledge contract` 查缓存，
   只为未命中的书生成完整基线；同一精确来源和合同在不同 Collection 中复用同一不可变 `knowledgeId`；
8. 固定全部 `knowledgeId` 后进入 `awaiting_collection_synthesis`，按书单、综合合同和可选 focus 查缓存或生成综合；
9. Compiler 校验证据、完整章节覆盖、书籍角色、跨书引用和全节点可达性；遗漏节点确定性落入书籍专属区域并写入 review；
10. 校验通过后直接编译、封版并原子激活到 `completed`，没有独立 publish/review 闸门。旧 run 显式返回
    `awaiting_curation` 时才继续兼容六阶段协议。

早到的决定一律拒绝：例如尚未完成删除确认时提交 bookKey 或 Skill 选择会被拒绝；任何前序决定
改变都会使后续确认的 request hash 失效，需要重新确认。

### 自动内容类型识别

Parser 为每本书分别识别：

- `technical`：公式、表格、代码或复杂图示较多；
- `text`：以连续文字为主。

检测结果写入每本书的 manifest。只有类型无法确定，或切换技术解析器需要安装依赖时，
Agent 才询问用户。

### 生成确认

解析完成后，Agent 一次展示并确认：

```text
准备生成 Collection：

书籍：
1. 《优势谈判》
2. 《哈佛商学院谈判课》

Collection 名称：谈判策略
Skill 名称：negotiation-strategy
Skill 路径：.agents/skills/negotiation-strategy/
用途：综合模式

解析结果：<analyze 实际章节数> 章 · <analyze 实际段落数> 段 · paragraph · ready
Parser fingerprint：parser_4e91c2
Anchor Resolver fingerprint：resolver_b812d0e4a1c2
处理模式：本地模型 | 远程模型
模型提供方：<remote 时显示实际 provider>
内容传输：远程模式只发送生成当前知识项所需的相关原文
预计输入/输出 tokens：……
预计耗时：……
预计生成：知识网络 UI 数据 + Collection Skill（不含完整章节）

[完整生成] [修改配置] [取消]
```

- Collection 名称和 Skill 名称由 Agent 提议；
- `slug` 直接等于最终 `skill_name`，不单独询问；
- 用途默认使用综合模式，包含探索比较、实际应用、课程学习和快速查询；
- `DEPTH` 取值为 `reference | study`，默认使用 `study`；
- `reference` 生成偏向快速查找的精简内容，`study` 保留更多推理、例子与学习路径；
- 用户选择“修改配置”时可以修改名称、用途和 Skill 路径；
- 书籍范围不明确时，在生成确认前先确认实际书单。
- 远程模式必须在用户确认后才发送原文；确认信息必须来自实际模型提供方和当前配置，不能推测
  输入是否留存或用于训练；
- 本地模式不得产生远程模型请求；两种模式都执行相同的可携带摘录预算。
- 最终确认的书单必须与 Compiler 生成的候选书单精确一致；Collection 的 `name`、`purpose`、
  `depth`、`skill_name` 和 `skillOutputPath` 必须与已确认决定一致。
- 配置修改后的最终 Skill 目标必须重新执行 allowlist、owner 和 legacy-directory 冲突检查；旧路径的
  Overwrite/Rename 选择不能授权另一个目标。

### Skill 目录选择规则

Agent 探测当前 host 可以发现的 Skill roots：

```text
项目目录：.agents/skills、.github/skills、.claude/skills 等
```

- V1 只支持工作区内、经过 allowlist 的项目目录；个人目录 Skill root 推迟到 P1；
- 个人目录可能位于工作区和文件系统之外，需要独立的跨根事务、recovery、Git 与 `EXDEV` 合同，
  不能复用 V1 的项目发布协议；
- 有效 root 必须是当前 host 支持的约定路径、是目录、可写，并能被当前 Agent 发现；
- 当前项目固定使用 `/Users/yijing/projects/books-to-knowledge-graph/.agents/skills/` 作为默认 root；
- 当前项目默认 root 不存在时，在第一次完整生成前直接创建；
- 只有一个有效 root 时直接使用，不询问；
- 有多个有效 root 时，展示选项并记住本次会话的选择；
- 没有有效 root 时，询问要创建哪个与当前 host 匹配的 root；
- 无法识别 host 时，询问用户正在使用 GitHub Copilot CLI、Amp 还是 Claude Code；
- 用户明确要求项目本地时，优先 `.agents/skills/<skill_name>/`；
- 目标目录已存在时，询问 `Update / Overwrite / Rename`；
- 最终选择写入 Collection manifest 的 `skillOutputPath`。

### 同名 Skill 处理

Compiler 维护一个 `skillOutputPath → collectionId` 的唯一 owner 索引；发布后每个 Skill 路径
只能有一个 authority owner。

| 操作 | 行为 | 允许场景 |
|---|---|---|
| `Update / Fold-in` | 保留现有 Skill，只合并新增或修改书籍，并重建受影响的模块和索引 | 目标目录属于另一个 Collection（该 Collection 成为 owner），或属于当前 update 自身 |
| `Overwrite` | 从当前 Collection 来源完整生成到临时目录，校验通过后替换现有 Skill | 目标目录未被任何 Collection 声明（遗留目录），或属于当前同一 Collection |
| `Rename` | 保留同名 Skill，为当前生成任务选择新的 `skill_name`，并同步更新 `slug` 和 route key | 任意冲突场景 |

**禁止跨 Collection Overwrite**：目标路径已被另一个 Collection 声明为其 `skillOutputPath`
时，Overwrite 不是合法选择，只能选择 `Update/Fold-in` 该 owner 或 `Rename`。

`build` 遇到同名 Skill 且 Agent 选择 `Update/Fold-in owner` 时，不会把当前 build run 原地
改成 update：coordinator 通过持久 handoff 状态机结束原 build run（先 `handoff_pending` 后
`handed_off`，一个不可发布的终态），创建一个绑定该 owner UUID/route 的新 update run
（`awaiting_handoff_activation` → 正常 update prepare）；build 阶段产生的候选 UUID、bookKey
assignment 和确认全部失效。Agent 收到 handoff 后改为恢复新的 update run；原 build run 永远
不能发布。`build` 中选择 `Overwrite` 或 `Rename` 时，当前 build run 正常进入
`awaiting_confirmation` 并继续作为新 Collection 发布；`update` 对自身 owner 选择
Update/Fold-in、Overwrite 都不改变 run 的 operation。

重命名现有 Collection 的 Skill 时，Collection UUID 保持不变；旧 Skill 目录只有在新目录和全部
发布目标提交成功后才移除，且该移除本身也是发布事务的目标之一。创建新 Collection 或创建
Collection 副本时生成新 UUID。

### 已有 Collection 检测

权威清单是：

```text
curation/collections/<routeKey>/collection.yaml
```

`dist/data/index.json` 是编译后的查询索引，不作为身份真源。

检测顺序：

1. `update` 命令给出 UUID 或 route key 时，直接定位对应 Collection；
2. 用户给出名称时，在索引中查找，名称唯一时解析为 UUID，重名时要求选择；
3. `skill_name` 或 Skill 输出目录完全相同时，标记为同名候选并进入同名处理；
4. 输入书籍 hash 已出现在其他 Collection 时只提示复用情况，不自动合并；
5. 主题相似、书名相同或部分书籍重合不表示它们属于同一 Collection。

一本书可以同时属于多个 Collection。

### UI 浏览副本

实际 Skill 写入最终选定的 `skillOutputPath`。为了让静态 UI 浏览 Skill，Compiler 将相同文件原样复制到：

```text
dist/skills/<collectionSlug>--<shortId>/
```

这个目录只是浏览副本，不进行第二次语义生成。UI 和 Agent 使用的 Skill 内容必须通过文件 hash 校验证明一致。

## 8.2 阶段一：确定性解析

在 `book-to-skill` 的格式读取层之上新建结构感知解析层；`book-to-skill` 只提供读取层参考
（EPUB 容器读取、可选依赖探测思路、HTML 文本提取与清理、安全检查基础），本项目拥有结构、
锚点、资格和发布合同本身，不把参考来源误标为本项目原创解析能力。首版可以复制和改造：

- EPUB 容器、OPF、manifest 和 spine 读取；
- optional dependency 探测与 fallback 思路（不复制其运行时环境驱动换后端的行为）；
- HTML 文本提取和清理；
- metadata 与文件统计；
- 安全检查和相关测试。

`book-to-skill` 现有的章节检测只提供数量、标题样本和目录存在性，不提供章节边界、层级或
段落锚点；现有 EPUB extractor 也会把文档合并为纯文本，也没有 DOCX/HTML/text/PDF 的
逐段结构化坐标。因此章节归一化、段落切分、来源地址和迁移机制都是本项目新建的结构感知
解析层，不描述为简单复制。

解析层由一个 format adapter registry 驱动，registry 只根据经过验证的 source format（而
不是本机安装了什么库）唯一选择 adapter：**禁止根据本机安装情况静默换后端**。换 backend
就是换 parser profile，必须得到不同 parser fingerprint 并触发 rebuild。第一批正式支持
`epub`、`text`（`.txt .text .md .markdown .rst .adoc .asciidoc`）、`html`
（`.html .htm .xhtml`）、`docx` 与 `pdf_text`（带文本层的 PDF）；每个 adapter 只把不可信
源文件转换为共同内部合同——带稳定 `documentRef` 和物理位置 `sourcePosition` 的结构块，
再由本项目统一做章节归一化、Unicode 规范化、paragraph anchors、Book Package 组装、资格
判定和 workflow 推进。`documentRef` 是 anchor 身份的一部分：EPUB 使用规范化 href，PDF 使用
`page/000001`，DOCX 使用 `word/document.xml`，HTML/text 使用单一文档 ref。`sourceFormat`
与 `parserProfile` 都是同一个逐书 parser descriptor 的必填字段，一起进入 Book Manifest 与
parser fingerprint；Book Package 的 Parser identity 因此是逐书、逐格式事实，同一 Collection
可以包含不同格式、不同 parser descriptor 的书，不要求全 Collection 共享一个 fingerprint。

所有格式共享同一个确定性 metadata fallback 规则集 `metadata-fallback-v1`：title 依次取
显式 metadata、首个文档标题、文件名 stem；author 缺失时写 `Unknown`；language 缺失或非法
时写 BCP 47 的 `und`。fallback 规则版本进入 parser descriptor，规则变化必然改变 fingerprint。

不可信格式必须在读取前后同时受预算约束：source bytes、archive/object/page count、单页与
总提取字符、Parser wall-clock timeout（`parser_timeout_seconds`、
`max_extracted_characters_per_page`、`max_extracted_characters_total` 等）均进入格式配置和
parser fingerprint；超限产生稳定 blocked reason，不能先无限消耗资源再做资格判断。

P0 已实现 EPUB 的段落级结构化解析，P1-D 在同一共同合同上新增 text/Markdown、HTML、DOCX 与
带文本层 PDF 四个 adapter：

```text
EPUB container
→ OPF manifest 与 linear spine
→ NCX/nav 树与 target
→ nav target 映射到 spine 顺序区间
→ front matter / part / chapter / section 归一化
→ HTML block 与段落提取
→ anchorId、上下文指纹和 Book Package
```

其余格式各自的物理坐标读取链改造自各自读取层参考（PDF 逐页、DOCX `word/document.xml`
body 顺序、HTML/text 结构块），归一化、anchor 和 Book Package 组装步骤与 EPUB 共用同一
下游合同。

NCX/nav 中的书名页、版权页、目录、部分、章节、小节和案例必须分类，不把每个 navPoint 直接
视为章节。Calibre 拆分产生的连续 spine documents 可以归入同一 nav-derived interval；所有
linear spine document 都必须被解析、明确排除或归入“未编目”，不能因没有直接 nav target
而丢弃。

改造目标不是输出合并后的 `full_text.txt`，而是输出完全可重建的 Book Package：

```text
compiled/books/advantage/
├── manifest.json
├── chapters.json
├── paragraphs.jsonl
├── anchors.json
├── full-text.md
└── parse-report.json
```

### 受保护 EPUB 边界

产品只处理标准 Parser 可以直接读取的正文，不提供、集成或指导规避访问控制。不能仅凭
`META-INF/encryption.xml` 存在就判定整本书受保护，因为标准 IDPF/Adobe 字体混淆也会使用
该文件。

Parser 必须区分：

- 无加密声明且正文可读：正常解析；
- 仅标准字体混淆且正文可读：正常解析正文；
- spine 正文被加密：标记 `traceabilityStatus=unsupported`，在本地 `parse-report.json` 写入
  `unsupportedReason=protected_content`，并中止该书；
- 未知加密算法或受保护资源导致正文边界不可读：同样标记 unsupported 并中止；
- 元数据异常但正文可读：写入诊断报告，不擅自作出 DRM 法律判断。

判定「仅标准字体混淆」时，必须逐条解析 `EncryptedData`，把算法与它保护的
`CipherReference URI` 配对，并**正面确认目标确实是字体**（受控字体扩展名或 manifest
中声明的字体 media type）。只确认"不在 spine 里"不够——那样图片等资源顶着字体算法也能
通过，于是我们声称"只混淆了字体"，却从未验证过这一点。已知字体算法指向 spine 正文或
任何非字体资源，都说明声明本身不可信，一律按受保护正文处理。

错误信息只说明当前文件的受保护正文不受支持，不提供解除保护工具、步骤或变通方法。

### Parser fingerprint 与逐字节确定性

Parser fingerprint 必须覆盖：

```text
parser code version
+ anchor schema version
+ normalization config hash
+ selected extraction backend
+ relevant dependency versions
```

相同 source SHA-256 和 parser fingerprint 在任意两次解析中必须生成逐字节一致的：

- `chapters.json`；
- `paragraphs.jsonl`；
- `anchors.json`。

读取 EPUB 内的 XML 与内容文档时按 BOM 与 XML 声明选择编码，只接受 EPUB 3 允许的 UTF-8 与
UTF-16；其他声明一律拒绝而不是猜测，解码失败也不得用 `errors="replace"` 兜底——猜错或用
`U+FFFD` 顶替都会产出一份看似 `ready` 实则损坏的来源，宁可让这本书解析失败。Parser 输出
一律 UTF-8。

为保证 byte-identical：

- 使用固定 UTF-8、LF 和 Unicode normalization；
- 固定章节、段落、对象 key 和数组排序；
- JSON 使用 canonical serialization；
- 同一 fingerprint 只能选择同一 HTML/EPUB 解析后端；
- 生成时间、机器路径和运行耗时只能写入 `parse-report.json`，不能进入上述三个核心文件；
- 跨机器运行时必须使用相同依赖版本和 normalization 配置。

锚点迁移使用独立的 Anchor Resolver fingerprint，不与 Parser fingerprint 混为一项：

```text
resolver algorithm version
+ resolver normalization version
+ candidate ordering and truncation rule version
+ max reported candidates
+ unicode data version
```

`anchorResolverFingerprint` 必须写入 source manifest 和 `anchors.lock.json`。任何一项变化都
触发重新迁移并生成可审查的 lock diff。Parser fingerprint 决定当前 Book Package 是否可重复
生成，Resolver fingerprint 决定 source label 如何可重复地迁移到当前地址。

V1 的迁移**不做语义相似度判断**，因此指纹中没有相似度度量、候选阈值和并列容差（见下方
「迁移顺序」）。将来引入相似度时，这些配置连同它所依赖的运行时版本一并进入指纹。

Unicode 数据版本必须入指纹：匹配用规范化使用 NFKC，结果随 Unicode 数据版本变化。运行时
版本只取到 minor——当前算法只用 hashing 与集合运算，没有版本敏感的标准库行为，取到 patch
会让每次补丁升级都产生无意义 lock diff。

### 段落地址

每个段落生成当前解析版本下的确定性地址，跨全部格式使用同一公式：

```text
anchorId =
hash(documentRef, normalizedTextHash, occurrenceIndexAmongSameHash)
```

`documentRef` 取代了 EPUB 专属的 `spineHref` 作为跨格式的稳定逻辑坐标；EPUB 内部仍使用
规范化 href 作为自己的 `documentRef` 取值。`occurrenceIndexAmongSameHash` 只区分同一逻辑
文档内完全相同的段落，不参与内容是否变化的语义判断。段落序号、`sourcePosition` 中的
page/block/line 位置只作为显示与调试 hint，不能静默兜底，且**不进入 anchorId**——允许同一
逻辑文档内的物理位置因无关结构调整而迁移。DOM path 同样只用于审计显示，不进入稳定身份。

`sourcePosition` 按格式携带各自的物理坐标（EPUB 为 href/fragment，PDF 为
`pageNumber`/`blockIndex`，DOCX 为 `word/document.xml` 的 `blockIndex`，HTML 为
`blockIndex`/`domPath`，text 为 `lineStart`/`lineEnd`）。Compiler 只从已验证 anchors 把这些
坐标投影成 portable 的 `SourceSpan.display.physicalLocation`（PDF 为页码、DOCX/HTML 为
block 范围、text 为行范围）；绝对路径、DOM 原文和 mutable source 路径不进入 `dist`。

`anchors.json` 中每个地址至少包含：

```json
{
  "anchorId": "pa_a81f",
  "documentRef": "text/part0004_split_000.html",
  "fragment": null,
  "textHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "occurrenceIndexAmongSameHash": 0,
  "previousHash": null,
  "nextHash": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "chapterKey": "ch07",
  "paragraphOrder": 42
}
```

`previousHash` 和 `nextHash` 只用于同文候选消歧，不参与正文是否变化的判定。上下文限定在同一
spine document；Calibre split 边界或文档首尾没有相邻段落时明确写 `null`。

#### chapterKey 合同

```text
chapterKey = "ch" + order，至少两位补零
示例：ch01、ch07、ch99、ch100
Schema：^ch[0-9]{2,}$
```

`chapterKey` 是**按当前章节归一化顺序确定性生成的导航键**，不是跨 Parser 版本保持稳定的内容
身份，也不是显示顺序本身——显示顺序由 `order` 表示，段落身份只由 `anchorId` 承担。

- 章节归一化规则变化时 `chapterKey` 允许改变；旧章节路径由 `localSourceFingerprint`
  阻止被误用（§8.7 逐书版本配对）；
- anchor lock 通过 `anchorId` 迁移，不依赖 `chapterKey`；
- 不使用中文标题 slug：需要音译依赖，且无法保证唯一；
- 固定形态同时收窄了注入面——`chapterKey` 会被拼进
  `local-sources/books/<bookKey>/chapters/<chapterKey>.json`。

`chapterKeySchema` 在 `packages/schema/src/primitives.ts` 统一定义，Book Package、
SourceSpan、local-source 与 Skill reference 一律引用它，不各自写 `z.string().min(1)`。

### Source label 与 anchor lock

Agent 在 `book-map.yaml` 中写可读 source label，Compiler 在同目录维护解析结果：

```text
curation/books/advantage/
├── book-map.yaml
└── anchors.lock.json
```

lock 必须**自足**：`anchorId = hash(documentRef, textHash, occurrenceIndex)` 是单向的，无法
反推 textHash；而 `compiled/` 可删除重建，parser fingerprint 变化后旧 Book Package 更是无法
重建。因此旧内容指纹必须存在 lock 里。

lock 把「最后确认的锚定」与「本次迁移尝试」分开：

```json
{
  "deadlock-peripheral-issues": {
    "confirmed": {
      "anchors": [
        {
          "anchorId": "pa_a81f",
          "textHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "previousHash": null,
          "nextHash": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        },
        {
          "anchorId": "pa_b23c",
          "textHash": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "previousHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "nextHash": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
        }
      ],
      "sourceSha256": "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "parserFingerprint": "parser_old"
    },
    "migration": {
      "status": "changed",
      "anchorOutcomes": [
        {
          "anchorId": "pa_a81f",
          "status": "unchanged",
          "candidateAnchorIds": ["pa_a81f"],
          "candidateBasis": "exact_hash",
          "candidatesTruncated": false
        },
        {
          "anchorId": "pa_b23c",
          "status": "changed",
          "candidateAnchorIds": ["pa_new"],
          "candidateBasis": "between_surviving_neighbours",
          "candidatesTruncated": false
        }
      ],
      "sourceSha256": "sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      "parserFingerprint": "parser_new",
      "anchorResolverFingerprint": "resolver_b812d0e4a1c2"
    }
  }
}
```

- `unchanged` / `moved`：内容按 hash 精确命中、无歧义，**自动提升**为新的 `confirmed`；
- `changed` / `ambiguous` / `missing`：`confirmed` **原样保留**，候选只写进 `migration`，由
  Agent 回读确认后才提升。清空已确认锚定会让 lock 丢掉唯一的迁移依据，下次运行既无法重试
  也解释不了候选来源；
- `confirmed.anchors` 使用对象数组而非多个平行数组，字段天然对齐；
- 一个 source span 的 `confirmed.anchors` 必须位于同一逻辑章节，并按 Book Package 顺序构成
  连续范围；逻辑章节跨 Calibre split 时允许跨 spine document，但不能跳段、倒序或跨章节；
- **迁移结果逐 anchor 记录**。一个 span 可能三段中两段 `unchanged`、一段 `changed`；把候选
  平铺到 span 级会同时产生三个候选，与「`changed` 恰好一个候选」自相矛盾。`anchorOutcomes[]`
  让「恰好一个候选」这条约束落在单个 anchor 上，也保留了每个 anchor 各自的推断依据；
- `migration.status` 是 span 级**聚合**，等于全部 `anchorOutcomes` 中最严重的那个；
- `anchorOutcomes` 与 `confirmed.anchors` **条数必须一致、顺序一一对应**。
  `anchorOutcomes[].anchorId` 记录的是**迁移前**的地址：隔离状态下 `confirmed` 未被提升，
  两者的 `anchorId` 必须逐一相等；`unchanged` / `moved` 已提升为新地址，此时只约束条数与顺序；
- `candidatesTruncated` 只影响诊断输出，**绝不改变 `status`**，也不参与 `quoteHint` 交叉
  校验与提升——校验必须使用完整候选集，否则一个超过报告上限的有效来源会被误降为
  `ambiguous`。

`book-map.yaml` 由 Agent 单向写入，Compiler 永不回写。当前位置和迁移状态只写
`anchors.lock.json`。`compiled/anchors.json` 是当前地址目录，可以确定性重建；
`curation/books/<bookKey>/anchors.lock.json` 承载 source label 的跨版本解析连续性，必须进入
版本控制。lock 使用 canonical JSON、稳定排序且不写运行时间；相同 Book Map 与 Book Package
不得产生无意义 lock diff。

重新解析时按以下顺序迁移：

```text
1. textHash 在当前书中唯一命中
   → unchanged 或 moved；上下文变化不影响结果

2. textHash 在当前书中有多个候选
   → 使用同一 spine document 内的 previousHash / nextHash 消歧
   → 并列一律 ambiguous，不按段落顺序或 anchorId 挑选

3. textHash 无命中
   → 在幸存邻居之间寻找旧位置上的替代候选
     窗口必须落在同一 spine document 内，且只取**最近邻**配对：
     previousHash 原本紧邻其前、nextHash 原本紧邻其后，跨越另一份邻居副本的
     "窗口"不可能是原来的邻域，两两配对会把幸存邻居自己也算成候选
     · 间隙 0 段 → missing
     · 间隙 1 段 → changed，该段为唯一候选
     · 间隙 >1 段 → ambiguous，全部列为候选
     · 邻居重复出现导致多个最近邻窗口 → ambiguous，合并全部候选
     · 两侧邻居分处不同 spine document → 不成窗口，退回单侧规则
     · 只有单侧邻居幸存 → ambiguous 并给出候选：无法区分"被改写"与"被删除后新插入"

4. 多个候选无法消歧
   → ambiguous

5. 没有候选
   → missing
```

V1 的第 3 步**不做语义相似度判断**。它不推断"新旧文本语义相似"，只确定性地回答"旧位置
现在是什么"。因此：

> `changed` 表示**存在唯一、可解释的待核对候选**，不表示系统确认正文语义保持不变。

相似度度量需要旧正文，而把它存进 lock 会占用可携带引文预算（`curation/` 参与去重总量
计量）；`changed` 本来就必然隔离并交给 Agent 回读，不值得为一个候选提示付出这个代价。
相似度候选、阈值和并列容差留待 P1，届时可用真实样本校准。

迁移结果为 `unchanged | moved | changed | ambiguous | missing`。当 hash 判定可以迁移时，
Compiler 还必须把规范化后的 `quoteHint` 与完整 resolved span 交叉校验；`quoteHint` 不在 span
中时降级为 `ambiguous`，不得静默通过。自动提升前还必须重新校验 resolved span 仍然同章、
顺序正确且连续；任一条件不成立时以 `span_structure_mismatch` 记录为 `ambiguous`，保留旧
`confirmed` 并交给 Agent 回读。

### 来源粒度与入库资格

Book manifest 必须包含：

```yaml
sourceGranularity: paragraph | chapter | document
traceabilityStatus: ready | degraded | unsupported
```

V1 的 `ready` 当且仅当：

- `sourceGranularity=paragraph`；
- 所有 linear spine documents 已解析、明确排除或保留为“未编目”；
- 所有有效 NCX/nav target 都能解析；
- nav target 按 spine 顺序扩展为内容区间后，段落或正文字符覆盖率达到配置阈值；
- 每个规范化章节至少包含 1 个段落；
- 每个段落都有唯一且可解析的 anchorId，且不存在 anchorId 碰撞；
- `chapters.json`、`paragraphs.jsonl` 和 `anchors.json` 通过 byte-identical 复跑；
- 段落总数和正文字符数通过显式配置的最低门槛，避免只提取到目录或封面；
- 没有会导致正文或来源边界不可信的解析错误。

覆盖率阈值、最低段落数和最低字符数必须写入 parser config 并进入 parser fingerprint；候选
排序与截断规则以及最大报告候选数必须进入 Anchor Resolver config 与 fingerprint，不允许由
Agent 主观判断。未达到 `ready` 的书不能在 V1 加入 Collection 或参与知识策展。

### 自动解析报告

`parse-report.json` 至少记录：

- Parser 名称、版本和 fingerprint；
- 原文件 hash；
- `sourceGranularity` 和 `traceabilityStatus`；
- NCX/nav target 数量、可解析数量和内容区间覆盖率；
- linear spine document 的已解析、已排除和未编目数量；
- 章节数量；
- 段落数量；
- 字数；
- 空章节；
- 异常短章节；
- 重复内容候选；
- 不可见字符清理数量；
- 乱码候选；
- 解析 warnings；
- byte-identical 复跑结果；
- 自动校验结果和不满足 `ready` 的具体原因。

## 8.3 阶段二：单书 Book Map

Agent 不对整本书执行无差别原子化抽取。首版按照 §3.4 的“完整解析、代表性策展”策略，从
Parser 已完整解析的书中提升有原文支持、能覆盖当前切片核心语义的正式主题，生成轻量、可读、
可自动校验的 Book Map。主题数量由证据闭包与核心语义覆盖决定，不由 profile 或固定配额驱动：

```text
curation/books/advantage/
├── book-map.yaml
├── anchors.lock.json
├── identity.lock.json
└── notes.md
```

`book-map.yaml` 建议包含稳定 source label、语义 item key 和语义 relation key：

```yaml
book: advantage
short_title: 优势谈判
focus_summary: 侧重谈判策略、节奏、让步和权力运用。

sources:
  deadlock-overview:
    chapterHint: 第10节 遇到僵局时怎么办
    rangeHint: p040-p060
    quoteHint: <从该范围复制的连续原文摘录>

  deadlock-peripheral-issues:
    chapterHint: 第10节 遇到僵局时怎么办
    rangeHint: p042-p044
    quoteHint: <从该范围复制的连续原文摘录>

themes:
  - key: deadlock
    title: 僵局处理
    summary: >
      先区分谈判停滞是核心争议卡住、外围议题未展开，还是整体动力已经衰减，再决定是否暂时转移战场。
      本主题只概括已纳入成员节点的做法与适用边界，不替其他主题补写背景。
    sourceRefs:
      - deadlock-overview
      - deadlock-peripheral-issues
    itemRefs:
      - suspend-core-dispute

items:
  - key: suspend-core-dispute
    type: method
    title: 暂时搁置核心争议
    summary: 核心问题无法推进时，先处理外围问题。
    sourceRefs:
      - deadlock-peripheral-issues
    provenance: author_explicit
    titleSource: curated_label

relations:
  - key: suspend-before-peripheral-progress
    from: suspend-core-dispute
    to: build-peripheral-agreement
    type: followed_by
    explanation: 先搁置核心争议，再寻找可以推进的外围问题。
    provenance: agent_curated

retiredKeys:
  items: []
  relations: []
  sources: []
```

Agent 可以按章节分批读取，使用目录和关键词定位，但最终引用必须通过 source label 和
`anchors.lock.json` 解析到当前 anchorId。`quoteHint` 必须是连续原文摘录。
Agent 只抽取当前 Demo 切片所需的知识节点，不需要填满每个章节。后续扩大知识覆盖时继续使用
相同 Book Map schema 和生成流程，不以人工补写运行时 JSON 的方式扩展。

正式主题合同：

- `themes[].summary` 必填，且必须是来源可追溯的主题级转述，不是标题补语、节点数量标签或给 UI
  的临时描述；
- `themes[].summary` 固定为 2–3 句话、40–320 grapheme；不得留空、不得复制原文、不得用标题、
  `itemRefs` 顺序或成员节点 `summary` 自动拼接；
- 主题 summary 的每个判断都必须由该主题成员 `itemRefs` 的来源闭包支持；如果一句话需要借用
  未纳入该主题的节点、其他主题的 source label 或跨书关系才能成立，就不得写入该主题 summary；
- Agent 必须为每个正式主题完成一条私有 `theme-summary-grounding` assessment，记录 summary
  每句绑定的成员证据与不确定点；该 assessment 只存在于私有候选/审核上下文，不进入发布数据、
  Web 或 Collection Skill；
- Web 与 Collection Skill 都只渲染同一份 `themes[].summary`：默认显示首句 lead，剩余句子作为
  disclosure；不得因为版面差异改写措辞；
- Collection 概览的 overview preview selection 只能从正式主题中挑选，并且只取已发布
  `themes[].summary` 的首句；单书页的“查看完整主题说明” disclosure 也只能展开同一字段；
- 主题 summary 只服务单书阅读、概览预览与 Skill 呈现，不生成独立 Canvas、主题专属预设、
  主题聚合边或其他图结构真源；“在知识全景中查看全部”查看的是现有编译图，而不是主题 summary
  自动生成的新视图；
- grapheme 计数、lead/disclosure 切分和 Skill 渲染使用发布时记录的 runtime versions
  （至少 Node.js 与 ICU），避免不同运行时把同一 summary 切出不同长度或句界。

### 书内关联生成

`book-to-skill` 的 `chapters/*.md` 中，“关联”对应生成模板里的 `Connects To`。生成说明要求
Agent 读取当前章节并填写该部分；Agent 可以使用此前的结构分析、目录和按需语料检索上下文。
它不是 Parser 提取或确定性程序计算的关系，也没有独立的关系抽取与语义校验步骤。

本项目沿用 Agent 轻量判断书内关联的方式，但不保存自由文本段落。Agent 将关联写入
`book-map.yaml` 的 `relations`：

```yaml
relations:
  - key: suspend-before-peripheral-progress
    from: suspend-core-dispute
    to: build-peripheral-agreement
    type: followed_by
    explanation: 先搁置核心争议，再寻找可以推进的外围问题。
    provenance: agent_curated
```

Compiler 负责解析本地 key、校验两端知识项存在并生成运行时 edge。Agent 负责关系类型和
关系说明的语义正确性。

## 8.4 阶段三：候选连接发现

Collection 只有一本书时跳过本阶段，直接基于 Book Map 编译 P0-E1 的单书主题分组卡片数据；
P0-E2 需要图形化结构时，再基于该书的显式书内关系生成单书 Canvas 预设与坐标。

首版不需要向量数据库。可以组合使用：

1. Book Map 中的主题和标题；
2. 中文分词后的关键词重合；
3. BM25；
4. 小规模 embedding，结果保存为本地文件；
5. Agent 对紧凑 Book Map 的整体比较。

程序只产生候选：

```yaml
- left: advantage/suspend-core-dispute
  right: harvard/reframe-position-as-interest
  candidate_reason: 都涉及僵局处理
  signals:
    lexical: 0.42
    semantic: 0.81
```

候选相似不等于关系成立。

候选只存在于 Agent 工作目录或当前会话：

```text
.work/collections/<collectionId>/connection-candidates.yaml
```

Agent 回读相关内容后：

- 选择建立关系：写入 `curation/collections/<routeKey>/connections.yaml`；
- 不建立关系：候选不进入策展数据；
- 第一版不为候选或正式关系生成置信度分数。

## 8.5 阶段四：跨书策展与知识展示生成

Agent 判断候选节点，必要时通过 source label 回读当前 resolved span，然后输出：

```text
curation/collections/negotiation-strategy--a13f2c/
├── collection.yaml
├── connections.yaml
├── identity.lock.json
└── views/
    ├── overview.yaml
    ├── breaking-deadlock.yaml
    ├── hidden-information.yaml
    └── negotiation-power.yaml
```

`full-graph`（UI“知识全景”）预设始终生成。Agent 只为能够改善理解的结构生成额外 Canvas 预设或方法链路，不为
每个主题生成图。

每个 Canvas 预设和方法链必须包含 `requiredForRelease: true | false`：

- `full-graph` 固定为 `true`；
- Demo 核心体验依赖的预设或方法链标记为 `true`；
- 可选的局部桥梁、补充视角或次要方法链可以标记为 `false`；
- 该字段只用于锚点漂移后的发布门槛，不表示内容可信度。

`collection.yaml` 同时保存最低可用门槛：

```yaml
releasePolicy:
  minNodeCount: 12
  minCrossBookEdgeCount: 3
```

数值由 Demo 范围确定并进入版本控制，不由 Compiler 临时猜测。Collection 原本没有跨书关系时，
`minCrossBookEdgeCount` 可以为 `0`。

选择规则：

| 数据形态 | 编译结果 |
|---|---|
| Collection 完整 Book Graph 与跨书边 | `canvas / full-graph` |
| 多书存在明确回答路径 | `canvas / common-question` |
| 共享主题但没有共同问题 | Collection 概览的主题覆盖 |
| 原理、判断、方法和行动可连接 | `method-chain` |
| 节点位于明显不同尺度 | `canvas / layered` |
| 多种解释围绕同一对象 | `canvas / multi-perspective` |
| 书籍整体关注不同，只有局部知识点通过书间边连接 | `canvas / local-bridge` |
| 没有书间关联 | 不生成跨书预设；概览显示“暂无关联”并提供单书地图入口 |

Agent 可以继续使用面向语义的 YAML 描述问题、层级、视角和桥梁。Compiler 负责统一成 Canvas
预设、计算聚焦集合、选择 ELK 配置并生成运行时坐标。

## 8.6 阶段五：Agent 自检与确定性校验

首版不设置人工检查门。质量控制由 Agent 的语义自检和 Compiler 的确定性校验共同完成。

### 确定性校验

- 所有参与 Collection 的书均为 `sourceGranularity=paragraph` 且 `traceabilityStatus=ready`；
- 当前 `sourceInputs` 中每个原始文件的 SHA-256 必须等于对应 Book Package
  `manifest.sourceSha256`，否则先重建 Book Package；
- Book Package `parserDescriptor` 必须存在、与顶层 `parserFingerprint` 自洽，且同一 Collection
  内完全一致；
- source SHA-256 与 parser fingerprint 对应的核心解析文件通过 byte-identical 复跑；
- `paragraphs.jsonl` 的当前正文必须重新计算出与 `anchors.json` 一致的 `textHash`、
  `occurrenceIndexAmongSameHash`、`previousHash`、`nextHash` 和 `anchorId`；
- `chapters.json`、`anchors.json`、`paragraphs.jsonl` 的逐文件内容 hash 汇总为
  `bookPackageContentFingerprint`，并进入 Collection 策展快照指纹；
- 所有 source label 都存在于 `book-map.yaml`，并能通过 `anchors.lock.json` 解析；
- `quoteHint` 经归一化后是完整 resolved span 的连续子串；
- 所有 resolved anchorId 存在于当前 `anchors.json`，且 anchorId 无碰撞；
- source label、item key 和 relation key 在各自作用域内唯一；
- 所有正式主题都有非空 `key`、`title`、`summary`、`sourceRefs` 和 `itemRefs`；
- `themes[].summary` 使用 2–3 句话且长度为 40–320 grapheme；
- `themes[].summary` 不得包含原文引用，不得由标题、`itemRefs` 顺序或成员节点 `summary`
  自动拼接；
- `themes[].summary` 的每个判断都能由该主题成员证据闭包支持，且存在对应的私有
  `theme-summary-grounding` assessment；
- item key 和 relation key 使用 kebab-case 语义 slug，不匹配 `^[A-Z]?\d+$`；
- 当前书级和 Collection 级 key 与对应 `identity.lock.json` 一致；
- 已发布后从 YAML 消失的 key 自动记为 retired，即使 Agent 没有更新 `retiredKeys`；
- 已发布或已退休 key 没有被复用于其他概念；
- 所有本地标签可以解析；
- `book-map.yaml` 内部短引用只能解析到当前书籍；
- Collection 级 node、edge、source 和 group 引用全部符合 `<scope>/<key>`，不存在无前缀引用；
- scope 必须是当前 Collection 的 `bookKey` 或保留值 `collection`，任何书籍不得使用
  `collection` 作为 `bookKey`；
- scoped ref 的对象类型与字段匹配，`collection` scope 不得用于 Book Map group；
- 所有 KnowledgeNode 都有非空 `title` 和 `summary`；
- `summary` 使用 1–2 句且不超过 280 个字符；
- KnowledgeNode provenance 只能是 `author_explicit`、`author_implied` 或 `ai_synthesis`；
- KnowledgeNode provenance 为 `agent_curated` 或 `ai_summary` 时编译失败；
- 每个 KnowledgeNode 的 `titleSource` 必须是 `author_term` 或 `curated_label`；
- `author_term` 经确定性归一化后，必须作为连续子串出现在某一个 resolved source span 的
  原文范围内；
- `curated_label` 的 AI 命名说明不进入 `title`、UI 数据、Skill 或后续搜索索引；
- 同一 Collection 中每本书的 `displayIndex` 唯一且稳定；`colorToken` 稳定，但第 7 本起允许按六色循环复用；
- 不存在悬空边；
- 节点标题和来源组合没有明显重复；
- `ai_synthesis` 的 `bookKey` 为空，至少引用两本不同书籍的书内知识节点；
- KnowledgeEdge type 必须属于 `SemanticRelationType` 或 `StructuralRelationType`；
- `no_reliable_connection` 只能出现在 Collection 状态，出现在 KnowledgeEdge 时编译失败；
- `followed_by` 和 `branches_to` 只能连接同一本非空 `bookKey` 的节点；
- 结构关系不得进入跨书关系呈现、语义关系 badge 或具体语义关系聚焦选项；
- KnowledgeEdge provenance 只能是 `author_explicit` 或 `agent_curated`；
- 只有两端属于同一本非空 `bookKey` 的边才允许使用 `author_explicit`；
- 跨书边、连接综合节点的边和任意一端没有 `bookKey` 的边必须使用 `agent_curated`；
- 跨书边 `explanation` 非空，使用 1–3 句且不超过 500 个 Unicode grapheme clusters；
- Canvas 预设和方法链引用的节点与边存在；
- `method-chain` 包含非空 `goal` 和至少一条可执行路径；
- `method-chain` 的入口、分支起点、节点、知识边和转移两端都可以解析；
- `method-chain` 的节点角色属于 `principle`、`judgment`、`method` 或 `action`；
- `method-chain` 的主链和分支不存在循环依赖；
- Canvas 知识全景引用 Collection 当前策展切片中全部已编译的 Book Graph 节点和边；
- Canvas 预设 key 唯一，总数不超过 8，快捷入口不超过 5，`priority` 和 `reason` 非空；
- 每个 Canvas 预设和方法链都有 `requiredForRelease`，`full-graph` 固定为 `true`；
- `releasePolicy.minNodeCount` 和 `minCrossBookEdgeCount` 是非负整数；
- Canvas `grouping` 只能使用 `book-structure`、`book-columns` 或 `custom`；
- `groupRefs`、`bookKeys` 和内联 `groups` 只能出现一种，引用和节点都可以解析；
- 同一 `custom` 分组预设中 group key 唯一，节点不能重复归组；
- `ungrouped.placement` 属于允许枚举，并与预设 `kind` 和 `layout` 兼容；
- 每个运行时节点最终归入一个预设语义分组或 Compiler 生成的上下文分组；
- `common-question` 中 `bookKey=null` 的综合节点归入 `below-convergence` 综合分组；
- 策展数据中的 `focusNodeKeys`、`highlightEdgeKeys` 和关系端点都可以解析；
- 运行时数据中的 `focusNodeIds`、`highlightEdgeIds`、`fitNodeIds` 和关系端点都可以解析；
- 每个 Canvas 预设的 `positions` 覆盖该预设渲染的全部节点；
- Canvas 运行时数据不包含固定 `defaultViewport`；
- `common-question` 至少包含两本书的回答节点，综合节点必须为 `ai_synthesis`；
- `layered` 包含非空 `subject`、至少两个有唯一顺序的自定义层级；
- `multi-perspective` 包含非空 `subject` 和至少两个唯一视角；
- `local-bridge` 至少包含一条连接不同书籍的核心边，默认上下文与核心端点连通；
- 每个可用 KnowledgeNode 在所属书籍的 Book Map 中恰好归入一个书内逻辑分组；Canvas
  `custom` 分组不要求覆盖全部节点；
- 所有书内边和跨书边的真实端点都是 KnowledgeNode，不是书籍容器或阶段摘要节点；
- 非聚焦节点和边仍保留在运行时图数据中；
- 最终数据没有引用解析失败的书；
- UI JSON 通过 schema；
- `quoteHint` 不超过 100 graphemes，SourceSpan 与 Skill 的单条可携带引文都不超过
  150 graphemes；
- 每本书去重后的唯一可携带引文总量不超过正文的 2%，且不超过 20,000 graphemes；
- UI、Skill index 与逐 source Markdown 对同一 SourceSpan 使用逐字节相同的 quote；
- portable excerpt registry 的 `meteringQuote` 是同一 anchor span 在 `quoteHint`、SourceSpan 和 Skill
  实际出口中出现的最长规范化前缀；存在非前缀变体时阻断，不能用“取最长”低估总量；
- portable excerpt registry 覆盖 `curation/`、`dist/data/`、`dist/skills/` 和实际 Skill
  输出，并逐项登记 `references/index.json` 与实际含 quote 的
  `references/books/<bookKey>/<sourceLabel>.md`；相同输入的计数、截断和 `usedBy` 结果确定性一致；
- 可携带产物不包含完整章节、本机绝对路径、`localPath` 或指向 `data/`、`compiled/`、
  `.work/`、`local-sources/` 的项目路径；
- `portableExcerptPolicy`、grapheme 计数和去重算法只进入 Compiler/publication
  fingerprint，不进入 Parser fingerprint。
- publication fingerprint 记录 Node.js 与 ICU 版本。

### 锚点漂移、隔离与发布

结构性错误表示程序或策展数据合同不成立，必须中止编译：

- schema 违规；
- 无法解析的本地 key；
- 悬空节点或边；
- 非法 provenance；
- anchorId 碰撞；
- 非法或重复使用稳定语义 key；
- Canvas、方法链或 Skill 中存在无法解析的引用。

锚点迁移状态是预期维护状态，不等同于结构性错误：

| 状态 | 默认处理 |
|---|---|
| `unchanged` | 直接复用 |
| `moved` | 更新 lock 中的当前地址，直接复用 |
| `changed` | 隔离并交给 Agent 回读确认 |
| `ambiguous` | 隔离，不允许自动选择候选 |
| `missing` | 隔离，等待 Agent 修复来源声明或移除知识项 |

隔离必须计算完整依赖闭包，包括：

- 直接引用该 source label 的 KnowledgeNode；
- 以受影响节点为端点的 KnowledgeEdge；
- 引用受影响节点或边的 Canvas 分组、预设和方法链；
- Collection Skill 中依赖这些知识项的模块、索引和综合判断。

隔离后只有同时满足以下条件才允许发布 degraded 产物：

- 知识全景仍能形成有效结构；
- 所有 `requiredForRelease=true` 的 Canvas 预设和方法链仍然完整；
- 原本存在跨书边的多书 Collection 没有因锚点漂移变成跨书边整体归零；
- 剩余节点、跨书边和核心展示达到 Collection 配置的最低可用数量；
- 剩余 UI JSON 与 Collection Skill 通过全部结构校验。

不满足发布门槛时，不替换当前 `dist` 和 Agent Skill，保留上一份可用产物，并由 Agent 修复。
满足门槛时可以移除失效的可选展示并发布 degraded 版本；Collection 概览显示
`sourceMaintenanceStatus`，例如“部分内容因原文变化暂不可用”。该通知只披露来源维护事实，
不显示候选、置信度或评分。

Compiler 必须在临时目录完成隔离、依赖闭包、双出口编译与校验，最后通过带 journal、backup 和
recovery 的发布事务替换正式产物。

### Agent 语义自检

- 对 `changed`、`ambiguous` 和 `missing` 来源回读原文，不接受序号兜底；
- 确认 `quoteHint` 是支持当前判断的连续原文，而不是摘要或转述；
- 确认可携带引文只保留核验当前判断所需的最小范围，没有不必要地复制完整定义、完整清单、
  完整步骤表或具有明显内容替代性的段落；
- 保留已发布 item、relation 和 source 的语义 key，不因排序或标题修改而改名；
- 不把 retired key 复用于新概念；
- 回读引用段落，判断摘要是否忠于原文；
- 判断标题是否真是作者术语；不确定时使用 `curated_label`；
- 类型是否合理；
- 关系是否真实成立；
- 跨书关系说明是否写出组合贡献、差异、限制或新增证据，而不是只复述端点或声称二者相关；
- 方法链路是否围绕明确目标，每一步是否确实影响后续判断或行动；
- 方法链路是否遗漏关键步骤，或把仅仅语义相似的节点误写成前后依赖；
- 分层预设中的节点是否讨论同一对象，层级顺序和跨层影响是否由内容支持；
- 是否把普通主题分类或并列视角误写成分层结构；
- 多视角预设中的各组节点是否解释同一对象，视角划分是否由内容支持；
- 是否把层级、行动步骤或普通主题分类误写成并列视角；
- 局部桥梁的核心边是否表达有用的跨书关系，而不只是语义相近；
- 局部桥梁默认聚焦范围是否足以解释关系，同时没有强调不必要的节点；
- 知识画布“知识全景”预设的书内逻辑分组是否忠于本书结构，阶段名称是否准确概括所属节点；
- 是否为了布局方便而删除节点、边，或把分组容器误当成知识节点；
- “共同问题”是否由原文支持，还是策展问题；
- 互补、张力和冲突是否被夸大；
- 综合方案是否清楚区分来源和 AI 推断；
- Canvas 预设或方法链是否帮助理解，而不是为了展示图形而连接节点。

自检不能证明语义绝对正确。首版通过来源可追溯和明确 provenance 标识 Agent 整理与作者表达的边界。

### 候选策展交接（P0-F）

`awaiting_curation` 状态把上面两份自检清单封装成一次机器可校验的交接，而不是让 Agent 凭记忆
执行：coordinator 写出 `curation-request.json`，Agent 编辑运行目录中的候选 YAML 后写回
`curation-complete.json`，Compiler 只信任自己重新计算出的候选差异，不信任 Agent 的文字描述。

`curation-request.json` 至少包含：

| 字段 | 含义 |
|---|---|
| `operation` | `build` 或 `update` |
| `candidateBookPackages` | 本次涉及的候选 Book Package 目录（workspace-relative） |
| `changedSources` | §11.1 变更分类结果：modified / renamed / added / removed / rebuildRequired |
| `affectedBookKeys` | Agent 本次允许修改的 bookKey 全集，排序去重 |
| `previousAuthorityInventoryHash` | 上一次发布的 authority inventory hash；`build` 为 `null` |
| `gateProfile` | `normal` 或 `degraded` |
| `candidateCurationRoot` | 候选 curation 根（workspace-relative） |
| `requiredSelfChecks` | 本次必须逐项完成的自检 ID，取自上方"确定性校验"与"Agent 语义自检"两份清单 |
| `requestHash` | 覆盖以上全部字段的 canonical hash |

`build` 的候选 curation 完整位于运行目录，从空白开始由 Agent 创建。`update` 在生成
`curation-request.json` 之前，先把上一次发布的权威 curation（Collection 目录 + 其声明的
每一本书，不只是受影响的书）整份复制进候选根，Agent 得到的永远是完整、连贯的上下文，而不是
需要自己拼出边界的局部片段；但只有 `affectedBookKeys` 对应的书籍目录和 Collection 目录允许
实际发生变化。

Agent 完成编辑后写出 `curation-complete.json`：

| 字段 | 含义 |
|---|---|
| `requestHash` | 必须等于对应 `curation-request.json` 的 `requestHash`，引用旧 hash 一律拒绝 |
| `executionMode` / `provider` | Agent 基于当前实际执行配置填写，本地模式下 `provider` 为 `null` |
| `modifiedFiles` | Agent 声明自己触碰过的候选文件（workspace-relative，相对候选 curation 根） |
| `selfCheckResults` | 每个 `requiredSelfChecks` 条目的通过结果与说明 |

Compiler 收到 `curation-complete.json` 后，独立重新扫描候选 curation 根、与交接前的快照逐文件
比较 hash，得到真实差异，然后双向校验：真实发生变化的文件必须全部出现在 `modifiedFiles`
中（漏报阻断），且每一个真实变化的文件都必须落在 `affectedBookKeys` 对应的书籍目录或
Collection 目录之内（越界阻断，即使 Agent 已经在 `modifiedFiles` 里声明了它）。`modifiedFiles`
中声明了但实际未变化的文件不算错误。

`curation-complete.json` 的 `executionMode` 与 `provider` 还必须逐字段等于生成确认决定；确认 local
之后不得以 remote 模式完成策展，remote provider 也不得在确认后替换。

候选 curation 的加载**复用与权威 curation 完全相同的校验代码路径**（YAML inventory、Schema、
source lock、Gate 1、路径安全），只是把文件读取根从工作区切换到候选根；候选路径位于 `.work/`
不构成降低校验强度的理由。

同名 Skill 的 Update/Fold-in 是 Agent 的语义合并责任——Compiler 不做任何 Markdown 层面的字符串
拼接或补丁；无论选择哪种 Skill 冲突处理方式，最终 Skill 内容都从这份最终候选 curation 完整
重新生成。

## 8.7 阶段六：UI 与 Collection Skill 双出口编译

Compiler 只读取一份策展 YAML，同时生成 UI 数据与 Collection Skill，避免两个出口产生不同结论。

### 发布输出与本地来源输出

```text
dist/                                      # 整目录可发布
├── data/
│   ├── index.json
│   ├── books/
│   │   ├── advantage.json
│   │   └── harvard.json
│   └── collections/
│       └── negotiation-strategy--a13f2c/
│           ├── collection.json
│           ├── nodes.json
│           ├── edges.json
│           ├── sources.json               # 仅限长 quote
│           ├── knowledge-canvas.json
│           └── views/
│               ├── overview.json
│               ├── method-chain-deadlock.json
│               └── method-chain-information.json
└── skills/
    └── negotiation-strategy--a13f2c/      # 限长引用的 Skill 浏览副本

local-sources/                              # 与 dist 平级，仅本地使用
├── index.json
└── books/
    └── advantage/
        ├── index.json
        └── chapters/
            ├── ch01.json
            └── ch07.json
```

知识 UI 只读取 `dist/data`，Skill 浏览页只读取 `dist/skills`，来源浏览按需读取
`local-sources`。前端不读取 `compiled/`、`curation/`、原始书籍或 Agent 中间产物。

`dist/` 是唯一可发布目录，必须保证执行 `deploy dist/` 时不需要排除规则。`local-sources/`
默认加入 `.gitignore`，不进入 `dist/`、Collection Skill、发布包或生产静态站点。

### 逐书版本配对

Compiler 为每本书生成确定性的 `localSourceFingerprint`：

```text
hash(
  source SHA-256,
  Parser fingerprint,
  Book Package schema version,
  chapters.json hash,
  paragraph shards manifest hash
)
```

同一值同时写入：

```json
// dist/data/books/advantage.json
{
  "key": "advantage",
  "localSourceFingerprint": "lsrc_7f21a9"
}
```

```json
// local-sources/books/advantage/index.json
{
  "bookKey": "advantage",
  "localSourceFingerprint": "lsrc_7f21a9",
  "chapters": [
    {
      "chapterKey": "ch07",
      "title": "第10节 遇到僵局时怎么办",
      "path": "chapters/ch07.json",
      "sha256": "sha256:..."
    }
  ]
}
```

`paragraph shards manifest hash` 由稳定排序的章节文件路径与内容 hash 计算，不包含生成时间或
机器路径。全局编译或发布 fingerprint 可以用于诊断，但不能代替逐书版本配对。来源浏览器只有
在对应书籍的两个指纹相同时才允许使用 `chapterKey` 和 `anchorIds` 加载本地正文。

章节切片使用浏览器可直接解析的 JSON：

```json
{
  "bookKey": "advantage",
  "chapterKey": "ch07",
  "title": "第10节 遇到僵局时怎么办",
  "paragraphs": [
    {
      "anchorId": "pa_a81f",
      "order": 42,
      "text": "完整段落正文"
    }
  ]
}
```

`local-sources/index.json` 只列出可用 `bookKey` 与各书 `index.json` 路径，不写“本地来源
可用”的编译期布尔值。浏览器必须以实际请求结果和逐书指纹决定当前运行环境是否可用。

### Collection Skill 固定结构

实际 Skill 生成在最终选定的 `<skillOutputPath>`。下面以项目本地目录为例：

```text
.agents/skills/negotiation-strategy/
├── SKILL.md
├── knowledge-map.md
├── glossary.md
├── patterns.md
├── cheatsheet.md
├── books/
│   ├── advantage-negotiation.md
│   └── harvard-negotiation.md
├── modules/
│   ├── breaking-deadlock.md
│   ├── hidden-information.md
│   ├── no-decision-authority.md
│   ├── emotion-and-conflict.md
│   └── negotiation-power.md
└── references/
    ├── index.json
    └── books/
        ├── advantage/
        │   └── deadlock-peripheral-issues.md
        └── harvard/
            └── reframe-position-as-interest.md
```

Compiler 随后将这棵目录原样镜像到
`dist/skills/negotiation-strategy--a13f2c/`，供 UI 静态浏览。Agent 加载前者，
UI 读取后者；两者必须通过文件清单与 hash 校验保持一致。

#### `SKILL.md`

保持类似 `book-to-skill` 的前置路由和按需读取设计，正文控制在约 4,000 tokens：

```markdown
---
name: negotiation-strategy
description: "Cross-book negotiation knowledge from Advantage Negotiation and Harvard negotiation materials. Use for deadlocks, hidden information, authority, emotion, and power."
---

# Negotiation Collection Skill

## How to Use This Skill

## Source Corpus

## Core Synthesis

## Task Router

## Module Index

## Book Perspective Index

## Supporting Files

## Source and Synthesis Policy
```

#### `books/*.md`

每本书一份独立视角文件，保留：

- 这本书主要解决什么；
- 核心框架与方法；
- 原始章节索引；
- 参与了哪些跨书模块；
- 尚未参与书间关联的核心知识点；
- 如何读取本地 references。

#### `modules/*.md`

每个跨书问题、主题或任务一个模块：

```markdown
# 如何打破谈判僵局

## When to Use

## Source Perspectives

### 《优势谈判》

### 《哈佛商学院谈判课》

## Combined Workflow

## Differences and Tensions

## Conditions and Limits

## Worked Scenario

## Source References

## Related Modules
```

模块不能只写”共识”。如果不同书籍没有共同答案，应保留并列视角、适用条件或明确的暂无连接。
`Conditions and Limits` 或 `Worked Scenario` 等小节没有策展来源支持时，Compiler 写入固定的
边界文案（例如”当前策展数据未声明额外分支条件或限制”），不得由 Compiler 自行编造案例或
条件来填满小节。

#### Supporting Files

- `knowledge-map.md`：问题、主题、方法链、尺度、视角和局部桥梁索引；
- `glossary.md`：跨书术语，标明各书用法差异；
- `patterns.md`：可执行方法，包含使用条件、步骤、权衡和来源；
- `cheatsheet.md`：决策规则、组合顺序、分歧选择和快速判断；
- `references/`：按需加载的限长来源片段和锚点索引，不包含完整章节、本机路径或
  `localPath`。

`references/index.json` 保存 `collectionId`、`sourceKey`、`bookKey`、`chapterKey`、
`anchorIds`、canonical portable quote 和 `localSourceFingerprint`。完整上下文通过统一命令
解析：

```text
books-to-knowledge-graph resolve \
  --collection <collectionId> \
  --source <bookKey/sourceLabel> \
  --context span|chapter
```

Resolver 在当前 workspace 向上查找项目 manifest，校验 Collection 和逐书指纹后读取
`local-sources/`。V1 不把项目路径写入 Skill，也不承诺从任意目录发现其他项目。命令不可用、
项目不可发现或指纹不匹配时返回 `local_source_unavailable`；Agent 只能使用限长引文并明确
说明来源无法展开，不能按章节或段落序号猜测。跨项目本地注册表属于 P1。

Collection Skill 相比单书 Skill 的优势是：

1. Router 按用户任务而不是按书籍章节路由；
2. 每个模块并列展示来源视角；
3. 明确保留共识、互补、分歧、条件和暂无连接；
4. 可以给出跨书组合流程；
5. 每个重要判断都能加载本地来源。

## 8.8 阶段七：生成物安全扫描与可恢复发布

安全检查分为输入解析安全和生成物安全两层。EPUB 容器、路径穿越、压缩炸弹和异常文件大小
由 Parser 层处理；双出口编译完成后，Compiler 扫描将要写入 UI 和 Collection Skill 的全部生成物，
并从同一 immutable authority inventory 扫描可携带 curation。`quoteHint` 使用 quoted 策略，
Book Map、connections、synthesis 和 views 的其它字段使用 portable/generated 策略；扫描器不得在
校验后重新读取磁盘上的另一版 curation。

书级和 Collection 级 identity ledger 在临时目录先写为 `identity.lock.next.json`。只有本节
全部扫描、发布门槛和 hash 校验通过后，才与其他产物一起在发布事务中提交为权威
`identity.lock.json`；任何失败都不得提前消耗或退休语义 key。

degraded 发布的 identity candidate 必须同时读取原始策展输入、隔离后的发布投影和上一版权威
账本：只有从原始策展输入中真正删除的 key 才退休；上一版已经 active、但本次因来源漂移临时
隔离的 key 继续保持 active；首次出现但本次未进入发布投影的 key 暂不激活。来源修复后，这些
临时隔离 key 可以重新进入正常发布，不得被误判为 retired key 复用。

生成物扫描复制并改造 `book-to-skill/tools/scan_generated_skill.py`，至少检查：

- 隐藏或高风险 Unicode 控制字符；
- prompt override、伪造 system/assistant/tool role 和工具调用形状文本；
- 数据外泄、凭证读取、网络发送或模型调用指令；
- Skill frontmatter 中未授权的 `allowed-tools` 或其他能力声明；
- symlink、路径越界、单文件大小、总文件数和总大小；
- UI JSON 中的未转义 HTML、脚本 URL、事件处理属性和不允许的富文本节点。

扫描策略按文件用途分级：

| 文件类型 | 默认策略 |
|---|---|
| `SKILL.md`、`modules/`、`books/`、`glossary.md`、`patterns.md`、`cheatsheet.md` | 生成内容与可执行指导层，命中指令注入形状或越权声明即阻止激活 |
| 类型化 JSON `quote` 字段、`references/books/` 中由 Compiler 生成并明确标记的不可信引用块 | 来源引用层，允许原文讨论提示注入，但引用边界必须由数据结构或 Compiler 标记确定，不能仅按文件路径降级 |
| `dist/data/*.json` | UI 数据层，必须通过 schema、字符串转义和禁止原始可执行 HTML 校验 |
| `local-sources/**/*.json` | 本地原文层，允许原书文本但必须是不可执行纯文本、通过 JSON 转义且不进入 Agent 指令上下文 |

扫描器必须递归覆盖本项目实际生成目录，不能只沿用参考项目的 `chapters/*.md` 范围。扫描报告
写入 run-private candidate；包含阻断项时保留当前 build 并由 Agent 修复。全部结构校验、摘录预算、
安全扫描和 UI/Skill 文件 hash 校验通过后，Compiler 才启动 direct activation。激活前扫描还必须确定性验证：

- `dist/` 中不存在 Book Package、`full-text.md`、完整章节或全文搜索索引；
- `curation/`、`dist/data/sources.json`、`dist/skills/**/references/` 和实际 Skill 输出均符合
  `portableExcerptPolicy`，并通过每书去重总量校验；
- Skill references 不含本机路径或 `localPath`，`dist/data` 不暴露 `data/`、`compiled/`、
  `.work/` 或 `local-sources/` 路径；
- `local-sources/` 与 `dist/` 平级，任何文件清单都不能把它列为 `dist/` 子路径；
- `dist/data/books/<bookKey>.json` 与本地书籍索引的 `localSourceFingerprint` 来自同一次
  Compiler 输入。

如果项目位于 Git worktree，候选构建前和最终 CAS 后、创建 ACTIVE journal 前都必须验证：

- `git check-ignore --no-index -q --` 对 `data/`、`.work/`、`library/`、`compiled/`、
  `collections/` 和 `local-sources/` 均返回 `0`，目录参数使用尾部 `/`；
  返回 `1` 表示未忽略，大于 `1` 表示命令错误，两者都阻止激活；
- `git ls-files -- data .work library compiled collections local-sources` 输出为空，防止
  `.gitignore` 无法保护已经被跟踪的本地文件；
- 初始化器默认忽略可重建的 `dist/`，但不得单独忽略
  本次实际 `skillOutputPath` 下的 `references/`；检查必须从 ValidatedTarget 派生，不能硬编码
  `.agents/skills/`。

通过后先封存不可变 build，再在带 journal、backup 和 recovery 的激活事务中更新：

- `dist/data`；
- `local-sources`；
- Agent 使用的 Collection Skill；
- UI Skill 浏览副本；
- Collection Skill 激活镜像；
- `collections/<routeKey>/current.json`。`identity.lock.json` 与 source manifest 留在 sealed
  build 的 `authority/` 中，由 current pointer 选中，不另写工作区全局权威副本。

`anchors.lock.json` 是 D3 发布快照的 authority 输入：发布过程必须在跨语言逐书 kernel lock 内
读取并在提交前执行 CAS，但没有发生锚点迁移时不重写相同 bytes。只有 `build/update` 的锚点迁移
阶段产生新 lock 时，才把新 `anchors.lock.json` 作为该次更新事务的候选目标。

V1 的多根文件系统事务承诺是：发布命令成功返回后，或下一次启动完成 recovery 后，全部目标属于
同一个版本；捕获到的失败必须立即回滚。普通文件系统无法保证多个独立根目录对无锁读者具有同一
瞬时可见性，因此不宣称 rename 过程中所有读者永远看不到短暂中间状态。Publisher 在完整事务期间
持有 exclusive publication kernel lock；Compiler、Resolver 和本地服务端在整个多文件读取期间持有
shared publication kernel lock。active-journal 检查只用于诊断，不能替代持锁。若未来要求不参与锁
协议的读者也持续无间隙原子可见，需要升级为版本化 release root 与单一 CURRENT 指针。

候选目录以 `0700` 创建，并在第一次目标 rename 前 bottom-up fsync 全部文件和目录、重新封存 tree
hash。固定 ACTIVE pointer、write-ahead journal、COMMITTED 和 CLEANUP_COMPLETE marker 共同定义
恢复状态；ACTIVE 只能在 backup 已清理且 CLEANUP_COMPLETE 持久化后删除，所有 unlink 后都必须
fsync 父目录。

## 9. 自然语言唤起机制

第一版自然语言唤起只提供 Collection 列表入口，不承担知识展示路由、聚焦、节点定位或
Collection Skill 调用。

```text
用户表达“展示知识图谱”
   ↓
Agent 识别展示意图
   ↓
open_collections
   ↓
打开 /collections
   ↓
用户在网页中选择 Collection
```

Action Contract：

```json
{
  "action": "open_collections",
  "path": "/collections"
}
```

Agent 不需要判断当前 Collection、书籍数量、跨书关系状态或默认知识展示。页面打开后，所有后续
跳转由静态 UI 完成。更细粒度的自然语言路由留到后续版本。

Agent 通过以下命令获取这份 canonical JSON：

```fish
npm run compile -- open-collections
```

该命令只向 stdout 输出上面这段 JSON，不启动 Web 服务、不猜测端口、不直接调用 GUI。Agent 读取
`path` 字段后，使用当前会话已有的浏览器能力打开这个站内相对路径；如果当前 host 没有独立的
action registry 机制，Agent 仍通过这同一条命令合同获取 action，不需要、也不应该为此新增 Web
API 或仓库私有的伪 registry。

## 10. 文件优先的存储策略

首版使用文件是合理选择。

### 10.1 推荐目录

```text
data/
└── books/                         原始书籍

.work/
└── collections/                   Agent 临时候选和工作文件

compiled/
└── collections/
    └── <collectionId>/
        └── builds/
            └── <buildId>/         不可变、内容寻址的完整 Collection build
                ├── authority/     source manifest、策展与 identity ledger
                ├── runtime/       可携带 UI 数据
                ├── skill/         Collection Skill
                └── build-manifest.json

library/
├── book-packages/                 内容寻址的解析结果与原文；不得进入 dist
├── book-knowledge/                内容寻址的单书知识基线
└── collection-syntheses/          由固定 Book Knowledge 集合与生成合同寻址的跨书学习综合

collections/
└── <routeKey>/current.json        当前 collectionId/buildId/manifestHash 指针

fixtures/
└── ui/                            仅供组件开发的 synthetic fixture

dist/
├── data/                          当前 build 的可携带知识镜像与限长引用
└── skills/                        当前 Collection Skill 只读浏览镜像

local-sources/
└── <routeKey>/books/              当前 build 的按章本地来源镜像

.agents/
└── skills/
    └── <skill_name>/              当前项目默认的 Agent Skill 输出
```

状态边界：

- `compiled/`、`dist/` 和 `local-sources/` 完全由原书、parser fingerprint 与 `curation/`
  派生，可以删除后重建；
- `dist/` 是唯一可发布产物，整目录部署安全，不依赖发布排除规则；
- `local-sources/` 与 `dist/` 平级，默认加入 `.gitignore`，不部署、不进入 Skill；
- 本地来源按章切片，浏览器不直接读取 `paragraphs.jsonl`；
- 发布数据与本地来源通过逐书 `localSourceFingerprint` 配对；
- `curation/` 是高价值状态，必须进入版本控制；
- `book-map.yaml`、关系和知识展示 YAML 由 Agent 管理；
- `anchors.lock.json` 和 `identity.lock.json` 由 Compiler 管理，Agent 不直接编辑；
- 删除 `anchors.lock.json` 会丢失 source label 的跨版本解析连续性，属于破坏性操作，必须显式
  确认并重新核对该书全部来源声明；
- 删除 `identity.lock.json` 会丢失已发布语义 key 的历史账本，属于破坏性操作，必须显式确认
  并重新核对全部知识身份；
- Compiler 和清理命令不得把 `curation/` 当作缓存删除。

### 10.2 文件优先的优势

- AI 产物可直接阅读和修改；
- Git diff 能显示策展变化；
- 易于回滚；
- 不需要先建设 CRUD 和 migration；
- 前端可以静态加载；
- Skill 可以直接从文件系统加载；
- 与 `book-to-skill` 的编译式工作流一致；
- 适合验证数据合同和 UI 价值。

### 10.3 何时引入数据库

满足任一条件后再评估 SQLite 或 PostgreSQL：

- 用户可以在线上传和删除书籍；
- 多个处理任务并行执行；
- 多人同时策展；
- 节点频繁在线编辑；
- 需要复杂分页、过滤和全文搜索；
- 需要保存用户学习状态；
- 需要多个 Collection 共享和复用大量节点；
- 版本、审核和权限需要事务一致性。

演进路径：

```text
Demo             单机产品             多人产品
JSON / YAML  →   SQLite          →    PostgreSQL
```

暂时不需要图数据库。关系可以先使用 `nodes` 和 `edges` 文件，未来映射为关系数据库表。

## 11. 增量更新

每次 `build` 或 `update` 扫描输入后，生成：

```text
compiled/collections/<collectionId>/builds/<buildId>/authority/source-manifest.json
```

目录快照至少记录：

```json
{
  "collectionId": "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  "sourceInputs": ["data/books/negotiation"],
  "parserVersion": "1.0.0",
  "parserConfigHash": "cfg_781ac2",
  "parserFingerprint": "parser_4e91c2",
  "anchorResolverFingerprint": "resolver_b812d0e4a1c2",
  "files": [
    {
      "relativePath": "优势谈判.epub",
      "sha256": "a81f...",
      "size": 1827364,
      "modifiedAt": "2026-07-26T15:20:00+08:00",
      "bookKey": "advantage"
    }
  ]
}
```

修改时间和文件大小用于快速筛选，SHA-256 是最终变更依据。
`parserVersion`、`parserConfigHash` 和 `parserFingerprint` 从参与 Collection 的 Book Package
`parserDescriptor` 聚合；V1 只接受完全相同的 descriptor，不能从当前运行时补写旧包缺失的元数据。

`sourceInputs` 与 `files[]` 是两个不同的合同：`sourceInputs` 保存用户原始输入表达式（目录、
文件或 quoted glob），只用于 `update` 省略输入时的默认值；`files[]` 是每次 prepare 时按相同
排除与排序规则展开后的工作区相对文件快照，是变更检测与 authority inventory 的唯一依据。两者
数量不要求相等——一个目录表达式可以展开为多个文件，Publisher 不按 basename 把 expression 与
Book Package 一对一配对。

### 11.1 变更分类

变更分类按固定优先级判定，不允许跨优先级猜测：

1. 先以相同 `relativePath` 配对上一快照与当前快照；hash 相同判 `unchanged`，hash 不同判
   `modified`；
2. 未能按路径配对的剩余旧/新文件，只在 SHA-256 一对一唯一匹配时判 `renamed`；
3. 同一 hash 在旧侧或新侧出现多次时不得猜测配对，相关文件分别归入 `added`/`removed`，并在
   报告中标记 `ambiguousRenameHash`；
4. 仍未配对的新文件是 `added`，仍未配对的旧文件是 `removed`；
5. source hash 未变但 Parser fingerprint、Book Package schema 版本或 Anchor Resolver
   fingerprint 改变时，标记为 `rebuild-required`（reason=`descriptor_drift`）；
6. 显式传入的 `--rebuild <BOOK_KEY>` 把目标 Collection 内原本 `unchanged` 的书籍提升为
   `rebuild-required`（reason=`explicit_rebuild`），即使 source hash、descriptor 均未变化；
7. mtime 与 size 只用于避免不必要的 hash 计算，不能作为最终判定依据——两次运行中即使
   mtime 改变，只要字节不变仍判 `unchanged`。

| 状态 | 判断 | 处理 |
|---|---|---|
| `added` | 未配对的新路径 | 先确认 bookKey 身份（见下方“新增来源的身份确认”），再按结果决定是否解析 |
| `modified` | 相同路径、hash 改变 | 重新解析该书，失效其知识项和全部下游依赖 |
| `renamed` | 路径改变、hash 唯一匹配 | 更新来源路径，复用 Book Package 和 Book Map，不重新解析 |
| `removed` | 旧快照中的文件不再存在，或找不到唯一 hash 匹配 | 见 §11.2 删除确认 |
| `unchanged` | 路径和 hash 均未改变 | 复用全部已有产物 |
| `rebuild-required` | hash 未变但工具链 descriptor 漂移，或用户显式 `--rebuild` | 重新解析，保留原 bookKey 与 curation identity |

同一次运行内，`renamed` 继承原 bookKey 且不重新解析；`added` 在完成 bookKey 身份确认前不预先
决定是否需要解析。

#### 新增来源的身份确认

每个 `added` 来源在解析前都必须先分配语义 bookKey，取值三选一：

| assignment | 条件 | 行为 |
|---|---|---|
| `new_key` | 新语义 bookKey，inventory 中不存在 | 正常解析并生成新 Book Package/curation |
| `reuse_active` | 来源 SHA-256 与某个 active bookKey 的 Book Package manifest 完全匹配，且当前 Parser/Resolver/Schema 与该 Book Package 完全兼容 | 直接复用既有 Book Package 与 curation，跳过 Parser |
| `reuse_identity_rebuild` | 来源 SHA-256 匹配但工具链 descriptor 已漂移 | 保留 bookKey 与 curation identity，重新解析并迁移 anchor lock |

相同 bookKey 但来源 SHA、manifest identity 或 curation 不匹配时判为冲突，拒绝复用，要求分配
新的 bookKey。P0-F 没有 Book 级别的 retired 状态；见 §11.2。

锚点级迁移状态：

| 状态 | 判断 | 处理 |
|---|---|---|
| `unchanged` | textHash 唯一命中且地址未变 | 复用 lock |
| `moved` | textHash 唯一命中或经上下文唯一消歧，但地址改变 | 更新 lock 当前地址 |
| `changed` | 无 exact hash，存在唯一相似候选 | 隔离依赖闭包，Agent 回读 |
| `ambiguous` | 多个候选无法消歧，或 `quoteHint` 交叉校验失败 | 隔离，不自动绑定 |
| `missing` | 没有候选 | 隔离，Agent 修复或移除来源声明 |

### 11.2 删除确认与 Book 生命周期

`removed` 来源永远不会静默处理。update 检测到 `removed` 时进入 `awaiting_removal_confirmation`，
逐个文件要求显式决定：

| 决定 | 行为 |
|---|---|
| `remove` | 从当前 Collection 的 source manifest、跨书连接、UI 数据和 Skill 中移除该书的引用 |
| `keep_previous` | 继续把上一次记录的来源路径视为权威输入；若文件实际不可读，本轮阻断，不生成伪造的 local source |

没有默认值——用户不确认，运行停在该等待态。

**`remove` 只影响当前 Collection 的引用，永不删除全局 Book 产物**：不论确认结果如何，Book
Package、`book-map.yaml`、`anchors.lock.json` 和 `identity.lock.json` 都保留在 authority
inventory 中。一本书的引用计数降为 0 后，它成为 **active orphan**——继续在 authority
inventory 中可发现，但暂时不被任何 Collection 引用。

P0-F 不提供全局删除书籍的命令，也不维护 Book 级别的 retired 状态或 ledger：所有曾发布的 Book
身份永久留在 active inventory 中。后续 build/update 只要来源 SHA-256 与某个 active bookKey 的
manifest identity 完全匹配，就可以按 §11.1 的 `reuse_active`/`reuse_identity_rebuild` 安全复用
该身份（包括复用一个当前是 active orphan 的 bookKey）。

两个 Collection 共用同一本书时，其中一个 Collection 的删除确认不影响另一个 Collection 仍在
引用的产物；只有当引用计数真正降为 0，该书才成为 active orphan。

### 11.3 更新执行

```text
扫描 sourceInputs
→ 与 source-manifest.json 比较
→ 解析 added、modified 和 rebuild-required 书籍
→ 复用 unchanged 和 renamed 书籍产物
→ 为受影响书籍重建按章 local-sources 与逐书指纹
→ 以 source label 解析新 anchors.json
→ 迁移 anchors.lock.json
→ 对照 identity.lock.json 校验语义 key 历史
→ 隔离 changed、ambiguous 和 missing 的依赖闭包
→ Agent 回读并修复仍受影响的来源声明
→ 生成新候选连接
→ Agent 判断并自检受影响关系
→ 更新受影响的 Canvas 预设、方法链和 Collection Skill 模块
→ 自动校验并检查 degraded 发布门槛
→ 扫描 UI、Skill 与本地来源生成物
→ 通过后在可恢复发布事务中替换 Book Package、UI 数据、Skill、local-sources、
  本次确实发生变化的 locks 和 source manifest
```

删除书籍不会静默执行。用户确认删除后，Compiler 标记并重建：

- 跨书连接；
- Collection 综合节点；
- Canvas 预设和方法链；
- Collection Skill Router 和受影响模块；
- 后续版本启用的搜索索引。

未受影响的 Book Package 和 Book Map 不重写。

更新在临时目录执行。迁移或发布门槛失败时保留上一份 `compiled`、`dist`、Agent Skill 和
source manifest，不发布只剩空壳的 Collection。

运行在 `.work/collections/<runId>/` 中恢复前，重新校验原始输入 hash、权威 source manifest、
curation inventory 和 publication fingerprint。三者任一发生会改变既有计划的漂移，都会让该
运行进入 `stale`：不能继续使用旧的 bookKey、Skill 或生成确认，必须重新执行 prepare。

## 12. 面向其他书籍与课程的扩展

通用产品不意味着所有内容使用同一种图谱。底层保持统一来源和关系内核，上层通过
Knowledge Profile、Canvas 预设和专用视图适配。

```text
Document Parser
PDF / EPUB / DOCX
        ↓
Knowledge Profile
Argument / Decision / Course / System / Evidence
        ↓
Knowledge Presentation
Canvas 预设 / 方法链 / 课程地图 / 系统视图 / 证据矩阵
```

### 首版 Profile

谈判 Demo 只实现：

- `Argument Profile`：观点、解释、支持、边界和张力；
- `Decision Profile`：场景、判断、方法、步骤和结果。

### 后续 Profile

| Profile | 适用内容 | 主要关系 | 推荐 UI |
|---|---|---|---|
| Course | 金融、经济、医学基础教材 | 先修、推导、应用、特例 | 课程地图 |
| System | 环境、生态、宏观经济 | 因果、反馈、尺度、干预 | 系统视图 |
| Evidence | 医学指南和证据型材料 | 人群、干预、风险、证据等级 | 证据矩阵 |

不要在首版建立包罗万象的超级 ontology。新增 Profile 时应通过真实教材验证。

## 13. 功能优先级

### P0：产品闭环

P0 按 P0-A 至 P0-F 顺序实施。前一阶段 Gate 未通过时，不开始依赖它的下一阶段；特别是
Gate 1 未证明跨书连接具有增量价值前，不投入正式 KnowledgeCanvas UI。

#### P0-A：工程骨架与数据合同

- 建立 Python Parser/CLI、Node.js Compiler 和 React UI 的最小工程；
- 定义 Book Package、Book Map、KnowledgeNode、KnowledgeEdge、SourceSpan、Canvas
  语义预设、MethodChain、`anchors.lock.json` 和 `identity.lock.json` Schema；
- 将 KnowledgeEdge type 拆为 14 个 `SemanticRelationType` 与
  `followed_by | branches_to` 两个 `StructuralRelationType`，Collection 状态使用独立 Schema；
- 写死三层运行时边界：`dist/data` 只含知识数据与限长 quote，`dist/skills` 只含可发布
  Skill 浏览副本，`local-sources` 与 `dist` 平级并按章切片；
- `SourceSpan` 不含 `context`，定位字段与纯渲染 `display` 在类型层隔离；
- 定义 `portableExcerptPolicy`、canonical portable quote 和 portable excerpt registry
  Schema，固定 `quoteHint=100`、UI/Skill 单条引文 `=150` 以及每书 `2%/20000` 总预算；
- 建立 `.gitignore`，至少排除受版权或可重建约束的 `data/`、`.work/`、`compiled/`、
  `dist/` 和 `local-sources/`；
- 建立 i18n 基础设施、禁止硬编码用户文案的 lint/测试规则和组件 a11y 测试基础；
- 在 `fixtures/ui/` 创建 `dataOrigin=synthetic_fixture` 的最小 fixture，至少包含 2 个节点、
  1 条边和 1 个来源。

P0-A 验收：

```text
synthetic fixture
→ schema validation
→ minimal Compiler
→ dist/data + dist/skills + local-sources fixture projection
```

该验收只验证数据合同和编译骨架，不宣称验证 Parser。正式 Demo 构建必须继续拒绝 synthetic
fixture。

#### P0-B：确定性 EPUB Parser 与锚点能力

- 复用 `book-to-skill` 的 EPUB 格式读取、依赖探测、fallback、文本清理和输入安全检查；
- 新建 EPUB 结构感知解析层，处理 NCX/nav、linear spine、Calibre split 和未编目内容；
- 区分标准字体混淆与受保护正文，不因 `encryption.xml` 存在就直接判定 DRM；
- 生成 Book Package、paragraph 级 anchorId、Parser fingerprint、canonical serialization
  和 byte-identical 复跑；
- 实现 source label resolver、`anchors.lock.json` 创建与迁移能力，并使用测试 source label
  覆盖 `unchanged | moved | changed | ambiguous | missing`；
- 实现 Anchor Resolver fingerprint、`analyze` 入库资格预检和自动解析报告；
- 两本样书均生成完整 Book Package，并达到
  `sourceGranularity=paragraph`、`traceabilityStatus=ready`。

Gate 0 通过标准：

- 两本 EPUB 的 `chapters.json`、`paragraphs.jsonl` 和 `anchors.json` 重复运行逐字节一致；
- 测试 source label 可以解析、迁移并返回正确原文；
- 随机抽查的 anchorId 可以返回正确章节与段落。

P0-B 实现 lock 能力，但真实 `anchors.lock.json` 要等 P0-C 的 Book Map 定义 source label 后
生成。`identity.lock.json` 不属于 Parser 产物。

#### P0-C：真实 Book Map 与跨书产品命题验证

- Agent 为两本样书生成轻量 `book-map.yaml`，合计约 20–30 个代表性知识节点；
- 根据真实 source label 生成两本书的 `anchors.lock.json`；
- Agent 生成 `connections.yaml`，至少包含 3 条具有两端来源的跨书关系；
- 可以生成 `views/*.yaml` 或 `method-chain.yaml` 语义草稿，用于说明组合价值，但本阶段不
  生成运行时 Canvas preset、坐标、`nodes.json` 或 `edges.json`；
- 开发阶段对至少 3 条关系做一次性回源检查；发现问题时修正 Parser、Prompt 或 Schema，不
  直接手写运行时 JSON。

Gate 1 对每条计入门槛的跨书关系检查：

1. 两端原文是否支持声明的具体关系类型，而不只是内容相关；
2. 另一端是否带来前一端没有的机制、条件、证据、行动、尺度或反例；
3. 关系说明能否明确写出“新增了什么”，而不是只说两者相似；
4. 整个 Collection 是否至少存在一条可以写成跨书步骤组合的可执行路径。

Compiler 尚未完成时，使用确定性脚本直接统计 `connections.yaml` 的 type 分布。Gate 1 要求：

- 至少 3 条关系通过上述回源和增量价值检查；
- 首个谈判 Demo 的 Gate profile 同时要求 `releasePolicy.minNodeCount >= 12` 和
  `releasePolicy.minCrossBookEdgeCount >= 3`，修改配置不得降低该 profile 的最低门槛；
- 至少 1 条属于 `complementary_combination`、`condition_limits`、`diverges` 或
  `knowledge_to_action`；
- 如果绝大多数关系只是 `shared_domain` 或 `convergent_conclusion`，视为产品命题尚未通过，
  应调整 Prompt、知识切片或样书组合。

关系类型分布是观察信号，不代替语义回源检查。该 Gate 是首个 Demo 的一次性开发可行性门禁，
不是产品内人工审核流程，也不新增审核 UI。

Gate evaluation 与语义尝试计数分离。Parser、Schema、Compiler 或 evaluator 缺陷修复不消耗
Prompt/策展轮次；只有 Agent 明确分类并提交为 Prompt/策展语义调整时才计入最多三次的尝试记录。

Gate 1 assessment 同时记录两种绑定：

- 完整 `curationFingerprint` 用于正常、无漂移的正式编译；
- `gate1SemanticFingerprint` 只覆盖 Collection/Book Map/connection 的语义声明、每条关系的端点
  与 evidence source refs，以及各 source lock 的稳定 confirmed 语义身份；该身份由
  `bookKey + sourceLabel + ordered confirmed textHashes` 计算，不包含 anchorId、display range、
  source SHA、Parser/Resolver fingerprint、`migration.status` 或候选诊断。

完整 fingerprint 仅因纯 `moved` 地址或 Parser/Resolver 元数据变化时，Collection 仍可 normal
发布；发生需要隔离的来源漂移时可以 degraded 发布。两者都不能直接接受 stale 完整 fingerprint，
也不要求对未变化关系重新做一次人工策展判断。Compiler 必须先验证原 assessment/report 与
`gate1SemanticFingerprint` 仍匹配，再通过明确的 projected Gate adapter 处理原始 LoadedCuration
与发布 CompileInput，确认 projection 保留的每个 source 仍通过当前 exact lock/text/context 校验，
并对剩余关系重新执行确定性的 Gate floor、类型分布与可执行路径检查。
任何关系定义、端点、evidence refs 或上一版 confirmed 身份变化仍会使语义绑定失效，必须重新生成
Gate 1 assessment/report。

Gate 1 失败时按固定顺序处理：

1. Parser、Schema 或程序错误直接修复，不计入 Prompt 调整轮次；
2. Prompt 或策展策略最多进行 3 轮实质调整，每轮把失败摘要、关系 type 分布和修改点写入
   `.work/collections/<collectionId>/gate-1-attempts/`；
3. 三轮后仍未通过，由 Agent 提议替换一本样书，并在用户确认后重新执行 P0-B/P0-C 的受影响
   部分；
4. 替换样书后仍未通过，停止正式 UI 投入，重新审视样书范围或跨书知识网络产品命题。

不能通过无限重复“再调一次 Prompt”绕过 Gate 1，也不能为了达到类型分布要求而错误标注关系。

#### P0-D1：知识数据、身份候选与本地来源

- 将 P0-C 的 Book Map 和 connections 编译为 nodes、edges、sources、Collection/Book
  metadata 和概览数据；
- 计算并校验书级与 Collection 级 identity ledger 候选，写入临时发布目录的
  `identity.lock.next.json`，不改写权威 `identity.lock.json`；
- 在 staging 中生成 `dist/data` 的 E1 所需数据；可以供本地 E1 开发读取，但不构成正式发布；
- 从 Book Package 生成按章 `local-sources/`，并以逐书指纹与发布数据配对；
- 实现 `books-to-knowledge-graph resolve --collection ... --source ... --context ...` 本地来源
  契约；无法发现项目或指纹不匹配时明确降级；
- 实施 SourceSpan、引用端点、UI quote/Drawer 摘录预算和三层分区的确定性校验。

Gate 2a 通过标准：

- E1 所需的列表、概览、单书、Drawer 和来源数据可以由正式策展 YAML 生成；
- `dist/` 整目录部署安全，不包含完整原文；
- 保留原书和 `curation/` 时，删除 `compiled/`、`dist/` 和 `local-sources/` 后可以完整重建
  D1 产物；
- 重复编译得到相同运行时 ID、限长摘录和逐书来源指纹。

Gate 2a 通过后，P0-E1 可以开始；P0-D2 可以与 E1 并行。

#### P0-D2：知识视图与确定性布局

- 将 `views/*.yaml` 和 `method-chain.yaml` 语义草稿编译为 Canvas runtime presets 与
  MethodChain runtime data；
- 为需要图形化增强的单书知识地图生成单书 Canvas 预设，只使用显式书内关系，不从主题顺序
  或 `itemRefs` 顺序推导知识边；
- 完成知识全景、共答聚焦、分层、多视角和局部桥梁预设的规范化；
- 完成编译期 ELK 布局、全部节点坐标、未分组节点落位和预设切换数据；
- 校验预设引用、方法链分支、布局位置与 required release 展示。

Gate 2b 通过标准：

- 相同输入、固定 ELK 版本和配置重复编译得到逐字节一致的预设数据与节点坐标；
- 每个运行时节点和边在所有预设中保持相同身份；
- 所有 required Canvas 预设和 MethodChain 都可以解析且没有悬空引用。

P0-E2 的 Canvas、书间关系呈现和 MethodChain 部分依赖 Gate 2b。

#### P0-D3：Skill 双出口与发布安全

- 从同一策展真源生成 Agent 使用的固定结构 Collection Skill 和 `dist/skills` 浏览副本；
- 实施 Skill 出口摘录预算、`SourceSpan.quote` 跨出口一致性、每书去重总量、锚点漂移依赖隔离
  和 degraded 发布门槛；
- 独立实施生成物分级安全扫描，覆盖 UI JSON、Skill 和本地原文投影；
- 校验 Agent Skill 与 UI 浏览副本文件 hash 一致；
- 实施临时目录构建、write-ahead journal、rollback 和 crash recovery；
- 全部检查通过后，将 `identity.lock.next.json` 与其他产物一起提交为权威
  `identity.lock.json`；D1、D2 或 D3 失败时不得提前更新账本；
- 完整构建元数据、输入与输出 hash、引文预算、安全扫描结果以及 Node、ICU 和 Compiler
  版本写入 sealed build 的 `build-manifest.json`；工作区根不再维护可变 build report；
- 保留 `book-to-skill` MIT attribution。

Gate 2c 通过标准：

- Agent Skill 与浏览副本文件 hash 一致；
- 安全扫描和摘录预算校验通过，`dist/` 中不存在完整原文；
- 测试 fixture 可以触发并验证依赖隔离、degraded 激活和上一版本保留；
- 构建或激活失败时 current pointer、权威 identity ledger、`dist`、Skill 和 local-sources
  均保持上一份可用版本。

P0-E2 的 Skill 浏览部分依赖 Gate 2c；不依赖 Skill 的 E2 部分在 Gate 2b 后即可开始。

#### P0-E1：基础阅读与来源体验

实现：

- Collection 列表；
- Collection 概览；
- 单书知识地图的主题分组卡片版；
- 节点与来源 Drawer；
- 本地来源可用性探测、指纹不匹配降级和按章来源浏览。

开始 E1 前补齐这些页面的移动端线框图。i18n 的 `t()` 纪律、缺 key 测试、语义 HTML、键盘
操作和 accessible name 从第一个组件开始执行，不作为阶段末尾补做的功能。节点卡 AI 标记
`aria-hidden`，卡片整体提供完整 accessible name，不增加独立 tab stop。

节点与来源详情使用同一个方向可配置的 Overlay 组件，不建立桌面、移动两套详情组件：

- Desktop：右侧覆盖 Drawer；
- Mobile：底部全屏 sheet；
- 两种形态共享内容结构、焦点陷阱、Escape/返回行为、滚动锁定和 accessible name；
- 断点只改变位置、尺寸和动画方向，移动端结构约束从 E1 首版实现。

Gate 3a 通过标准：不依赖 KnowledgeCanvas，用户能够按主题理解每本书的主要观点与方法，从
任一知识卡片在两步内看到限长原文，并在本地来源可用时进入正确章节。没有书内关系的书仍能
完整显示所有主题和知识项；窄屏下主题卡片、导航、Drawer 和来源阅读保持可用。

#### P0-E2：多书知识网络体验

实现：

- KnowledgeCanvas 的知识全景、共答聚焦、分层、多视角和局部桥梁预设；
- 单书知识地图的 KnowledgeCanvas 图形化增强，渲染显式书内关系和 Compiler 预计算布局；
- Collection 概览内的书间关系呈现；
- MethodChainView；
- 统一探索页和 `/graph` 知识全景便捷入口；
- 预设切换动画、稳定书籍颜色与编号、图例和三类聚焦；
- Collection Skill 文件内容浏览页；
- 全局语言切换、`zh-CN` 与 `en-US` 文案包和本地偏好保存；
- KnowledgeCanvas 的窄屏书籍轨道与关系卡退化方案，不缩小完整桌面画布。

Gate 3b 通过标准：用户能在十几分钟内理解至少 3 条具有增量价值的跨书关系，区分两本书的
不同贡献，获得至少一条可执行组合，并能回到两端原文。桌面和窄屏均满足各自线框与无障碍
合同。

#### P0-F：端到端命令与更新闭环

- 完成 `build`、`analyze` 和 `update` Agent 命令；
- 支持目录、文件列表、glob 和包含 1–N 本书的 Collection；
- 实现来源目录快照和基于 hash 的变更检测；
- 实现锚点迁移、依赖隔离、degraded 发布门槛与上一版本保留；
- 实现同名 Skill 的 `Update / Fold-in`、`Overwrite` 和 `Rename`；
- Agent 通过“展示知识图谱”打开 Collection 列表；
- 由真实 Parser、Agent 和 Compiler 流水线重新生成正式 Demo。

Gate 4 通过标准：新增、修改、重命名、删除和未变化书籍均按 §11 正确处理；发布失败保留上一
份可用产物；两本正式样书从原始输入到 UI、Skill 和本地来源完成端到端验收。“两本书全部解析
章节可通过本地来源完整阅读”不等于穷尽两本书的全部知识——知识图谱仍是 §3.4 定义的代表性
策展切片，Gate 4 验证的是可重建性，不是内容穷尽度。

### P1：策展深度、通用生成与大图能力

P1 以已通过 Gate 4 的 P0-F `build/update/resume` 、候选策展根和可恢复发布为基础，
不新建第二套工作流。实施顺序是 P1-A → P1-B → P1-C；大图与多格式能力可在不
破坏三者合同的前提下后续扩展。

#### P1-A：证据化完整推理视图

- 为所有 Agent 创作的非 `full-graph` Canvas 预设和 MethodChain 增加统一 `guide`；
- 导读说清当前视图回答什么、每一步怎么做、为什么有效、适用条件和限制；
- 每个步骤引用已策展节点、可选关系和已确认 SourceSpan；
- Canvas 导读选中与节点/关系高亮联动，MethodChain 导读不重排方法真源；
- 问题探索使用 guide 步骤与 authored Canvas 图版；跨书主题按 guide.steps 的声明顺序阅读；方法路径的顺序、角色、阶段、转换与分支只来自 MethodChainRuntime。浏览器不得从位置、相似度或边方向生成新的阅读顺序。
- 专题阅读页使用共享十级字阶：页面标题使用 display，结论使用 lede，正文使用 prose；控件、元数据和标签分别使用 ui、meta、micro/nano，不得新增页面局部字号。
- Guided visual source of truth: h-question-solving-codex.html。question: one ruled step stack followed by the authored figure。cross-book and method: one shared vertical path template。guided pages do not render a local Explore mode switch。guided pages use normal reading density, not panorama expert density。prototype selector roles map one-to-one to guided production components；使用设计 token 不能替代对最终计算样式和原型构图的验证。
- 当前两书正式策展作为第一套黄金样本，验收范围限于现有代表性知识切片；
- P1-A 不生成个人行动方案、执行状态或在线问答。

P1-A 的 `guide` 是唯一的视图导读真源：作者使用 scoped `nodeKeys`、`edgeKeys` 和
`sourceRefs`，Compiler 解析后投影为运行时 ID 与 canonical source key；Web 和 Collection
Skill 都只消费同一运行时导读，不生成或重写文字。`guide.steps[].nodeKeys` 只解释已有
KnowledgeNode、KnowledgeEdge、SourceSpan 和 MethodChain 顺序，MethodChain 的
`steps`/`transitions`/`branches` 仍是方法顺序真源，`full-graph.guide` 必须为 `null`。

每一步至少有一个 `how`、节点和来源；每个导读至少有一个 condition 和 limitation，且每个
声明都引用来源。最多 8 步、每步 6 个 how、6 个 condition、6 个 limitation、12 个节点、
12 条边和 16 个来源；全部导读文本最多 12,000 graphemes，正式黄金导读每个最多 6,000。
Compiler 对每一步计算证据闭包：直接 Book 节点来源、递归展开 synthesis `supportedBy`
得到的叶节点来源，以及边的 `evidenceSourceKeys`；声明的来源必须属于闭包。条件和限制
只能引用步骤已声明的来源。导读是可携带的生成 prose，不是 quote，不得包含机器本地路径、
提示注入形状、长段复制文本或隐藏执行指令。

P1-A 另提供严格限定的 `--recurate-guides`。它不是通用 `recuration-required`，不运行
Parser、不改变 source manifest、不允许 rename/overwrite，也不接受 Book Package 或
Book curation 事务目标；只有当前 owner 对当前正式 Collection 使用固定
`update_fold_in`，且只允许修改相对 view 文件中的 `guide` 字段。prepare 时写入运行绑定的
`guide-recuration-authority-snapshot.json`，在 generation、completion、publication lock
和恢复时校验 snapshot hash、Collection/Skill/book identity、文件集合及所有非 guide 值；
检查失败进入 stale，避免 lost update。legacy 缺少 guide 的正式视图只能在该 bootstrap
流程中读取，普通 load/compile/publish 仍严格要求 guide。

版本化的 workflow run、curation request 和 publication receipt 都记录 `view_guides`；
guide-only run 的 affected Book/package/source 数组为空，requiredSelfChecks 必须覆盖 view
Schema、ref resolution、guide evidence closure、portable scan 和 deterministic emit。发布
沿用 P0-F 的 candidate、CAS、lock、transaction、receipt 和 recovery kernel，且
`rewrittenBookKeys` 为空。Gate 5 通过标准还要求 `gate-5-published-reasoning.spec.ts`
在当前正式发布产物上无 mock 完成 UI 与 Skill 同源验收；完整推理只覆盖当前代表性策展切片。

Gate 5 通过标准：当前正式 Collection 的 6 个 Agent 创作 Canvas 预设和 1 个 MethodChain
全部具有可校验导读；每个推理步骤至少引用一个已策展节点和一个已确认来源；
MethodChain 导读与主链顺序一致；桌面和窄屏均能阅读摘要、结论、步骤、条件和限制，
并通过键盘选中某个步骤高亮其已声明节点/关系；UI 和 Collection Skill 使用同一策展
真源，发布扫描和引文预算通过；验收记录明确该 Gate 只覆盖当前代表性知识切片。

#### P1-B：全书逐章知识覆盖

- 为每个可用章节生成独立 `ChapterDigest`，包含摘要、概念、方法、机制、条件、
  限制和稳定来源引用；
- 长章节按 anchor 范围确定性分块，每个分块都有处理状态，章节级合并不丢失来源归属；
- 逐书发布章节覆盖报告：解析章节数、分析章节数、候选知识数、提升节点数和
  没有提升节点的章节理由；
- `ChapterDigest` 保证“每章都经过结构化处理”，不宣称穷尽章节中的每个知识点；
- Book Map 仍只把高价值知识提升为 KnowledgeNode；ChapterDigest、章节、主题和分块
  都不成为图关系端点；
- P1-B 使用 P1-A 同一 `guide` 合同重新生成受影响推理，不重做前端；
- 未变化章节复用已确认 Digest，受影响节点、关系和导读通过明确依赖图增量重建。

#### P1-C / Plan B：通用 Agent 学习综合

- 领域无关项目 Skill 处理 `awaiting_book_knowledge` 与 `awaiting_collection_synthesis`；旧 run 的
  `awaiting_curation` 六阶段流程仅作兼容，不再是普通 build/update 的生成路径；
- CLI 不嵌入模型 SDK。Agent 使用当前宿主的实际 provider/model，读取 hash-bound request，且只写
  request 声明的 candidate；Compiler 独占验证、内容 ID、ledger、封版与激活；
- 每个精确 Book Package 只按固定的完整 Book Knowledge 合同生成一份逐章、有来源的单书基线。
  不再存在 `quick | standard | deep` 产品 profile，也不让 Collection 主题改变单书基线；
- Collection synthesis 基于固定 `knowledgeId` 生成领域总览、完整主题目录、每本书角色、跨书关系和
  topic/question/method-path/book-map/guide/Skill 视图；可选 focus 只能增加视图，不能过滤基线；
- 原始文件 hash 或 Parser 合同变化会产生新的 `packageId` 并提示重新生成；用户明确要求沿用旧书时，
  才可继续固定旧 `knowledgeId`。Prompt/Schema/模型合同变化产生新的 request key，旧内容保持不可变；
- 模型遗漏的合法节点由 Compiler 确定性放入书籍专属区域并记入 review，不为凑覆盖率制造空泛主题；
- 至少使用一组非谈判类、多格式书籍做通用性验收，禁止在 Prompt、Schema、Compiler 或 UI 中硬编码
  正式 Demo 的书名、问题和关系。

#### P1-D：策展效率、多格式与大图

- PDF、DOCX、HTML 等格式的结构感知解析层；
- 新格式达到 paragraph 粒度后的 Collection 入库支持；
- Collection 内知识搜索与搜索 UI；可发布的 `dist/data/search-index.json` 只索引节点、关系、
  预设、章节和 ChapterDigest 的标题与概要；
- 原文全文搜索索引只能写入 `local-sources/search-fulltext/`，不能进入 `dist/`；
- 自动候选连接发现、Canvas 预设和方法链预览；
- 重新编译前后的差异摘要和临时未编译的知识展示草稿；
- 大图阶段折叠与局部邻域展开；
- 阶段摘要节点与跨书聚合边；
- 展开和折叠后的无损关系还原。

2026-08-21 多格式来源接入计划只覆盖上面第一、二项——“结构感知解析层”与“新格式达到
paragraph 粒度后的 Collection 入库支持”；这两项在 `docs/acceptance/2026-08-21-mixed-format-agent.md`
的真实 Agent 验收全部 PASS 后才能标记完成并链接该记录。搜索索引、自动候选连接发现、大图折叠等其余条目仍未开始，不因本计划推进而视为完成。
代码 E2E 通过后仍需真实 Agent acceptance才能关闭这两项——fixture 测试和单元测试的存在本身不构成完成证据。

### P2：可使用的学习产品

- Collection 内问答；
- 方法清单和行动方案；
- 知识卡；
- 学习路径；
- 用户标注和收藏；
- 学习状态。

### P3：持久化与协作

- SQLite/PostgreSQL；
- 在线上传；
- 后台任务；
- 人工审核工作台；
- 多人审核；
- 权限与版本发布；
- Agent/MCP 接入。

## 14. 验收清单

### 来源与语义边界

- 正式 Demo 的知识节点、关系和来源全部由真实样书流水线生成，不使用手写运行时 JSON；
- Agent 使用稳定 source label 声明来源，当前 anchor 地址只存在于 `anchors.lock.json`；
- 多个知识项可以共享同一 source label，锚点迁移后共同更新；
- 每个默认展示的知识项都能打开来源；
- 每个跨书关系至少引用两边来源；
- 画布上的每个节点无需点击即可通过文字标签判断其 provenance，不只依赖颜色或线型；
- `ai_synthesis` 使用中性灰实线卡片和“AI 综合”provenance 标签，不使用任何单书颜色；
- `curated_label` 的 AI 命名说明只进入卡片 accessible name，不显示独立标记，也不进入标题、
  UI 数据、Skill 或后续搜索索引；
- Drawer 显示完整 provenance、`titleSource`、原文引用和上下文；
- 跨书关系详情说明组合贡献、差异、限制或新增证据，不只并列两个端点；
- 图例说明节点概要由 AI 生成且不是原文引用，所有关系均为系统依据原文整理；
- UI 显示“暂无关联”时不会自动补线；
- 共同问题能够标明是作者问题还是策展问题。

### UI

- Collection 首页无需查看图即可理解书单；
- 单书 Collection 可以显示 Book Map、来源和 Skill；
- 从列表打开单书 Collection 时直接进入单书知识地图；
- 单书 Collection 不显示书间关系导航和关系区块；
- P0-E1 的单书知识地图按 Book Map 主题显示知识卡片，不依赖 Canvas 预设或预计算坐标；
- 主题和 `itemRefs` 的数组顺序只提供确定性展示顺序，不表示先后、因果或方法执行顺序；
- P0-E1 不为缺少书内关系的节点自动连线；已有书内关系在节点 Drawer 中显示；
- P0-E2 才把单书节点和显式书内关系升级为 KnowledgeCanvas 图形化结构；
- 多书 Collection 暂无关联时显示状态并保留已有书籍卡，不显示额外的单书内容区块；
- KnowledgeCanvas 的 `full-graph`（UI“知识全景”）预设保留每本书的完整逻辑骨架和全部跨书知识边；
- 知识全景预设的书内边和跨书边始终连接具体知识节点，不连接书籍容器；
- 知识全景、共答聚焦、分层、多视角和局部桥梁由同一个 KnowledgeCanvas 渲染；
- 方法链由独立 MethodChainView 渲染；
- 主题覆盖位于 Collection 概览，不生成独立图视图；
- 所有 Canvas 预设对同一本书使用相同颜色和编号映射；
- 画布节点不重复书名或编号，只显示书籍颜色、标题、provenance 和概要；标题与 provenance
  同行，标题最多一行，概要最多两行；
- 图例、聚焦控件、节点悬停提示和详情 Drawer 显示策展短名称；Parser 原始完整书名只用于
  Collection 概览书籍卡的标题提示；
- 只通过颜色无法识别的场景仍可通过图例、聚焦对话框、accessible name 和详情中的书籍编号与
  短名称区分；
- 未聚焦书籍仍保留在画布并降低视觉权重；
- 书籍、内容来源和关系类型聚焦只改变视觉权重，不移除节点或边；
- 未选择书籍子集时保留预设核心；选择书籍子集时已选书籍构成显式强调边界，任何组合都不产生
  孤儿边；
- `full-graph` 固定为第一个“知识全景”按钮，其余展示按问题探索、跨书主题和方法路径分类，
  V1 Canvas 预设总数不超过 8 个；
- 不同 Canvas 预设使用 Compiler 生成的确定性坐标，切换时执行位置过渡；
- 分层、多视角和局部桥梁中未进入语义分组的节点位于弱化上下文区；
- 共答聚焦中的 AI 综合节点位于各书回答下方的汇聚区；
- 客户端依据 `fitNodeIds` 在初次进入和每次预设切换时调用 `fitView`，运行时数据不保存固定
  viewport；当前预设内只切换聚焦时不重置用户视口；
- 关闭动画偏好时直接切换坐标；
- 用户可以从连接卡进入详细结构；
- 每个图节点显示标题和最多两行概要；
- 点击任意图节点可以查看概要、关系、书籍章节和原文；
- 点击节点能在两步内看到原文；
- `local-sources` 可用且逐书指纹匹配时，可以按章加载、定位并高亮 `anchorIds`；
- `local-sources` 不存在时仍显示限长引用，完整章节入口显示“仅本地可用”并禁用；
- `local-sources` 指纹不匹配时显示明确版本错误，不使用章节 key 或段落序号兜底；
- 本地来源可用性只在运行时探测并缓存在内存，不写入持久化浏览器状态；
- 移动端不依赖缩小的完整图谱；
- E1 页面在编码前具有窄屏线框；Canvas 在窄屏退化为书籍轨道和关系卡；
- 节点详情使用同一个方向可配置 Overlay：桌面为右侧 Drawer，移动端为底部全屏 sheet，共享
  焦点管理、滚动锁定、关闭行为和内容结构；
- 网页默认进入 Collection 列表；
- 全局语言选择器可以在 `zh-CN` 和 `en-US` 间切换；
- 导航、按钮、关系标签、节点类型、空状态、日期和数量随 UI locale 切换；
- 切换 UI locale 不改变书名、章节标题、原文引用和已生成知识内容；
- React 组件中没有硬编码的用户可见中文或英文；
- 缺失 translation key 时测试失败；
- i18n 纪律、语义 HTML、键盘操作和 accessible name 随首个组件实现，不作为 UI 完成后的
  补做任务；
- 节点卡不渲染独立 AI 命名标记，卡片整体 accessible name 仍包含标题来源、类型、provenance、
  书籍短名称和稳定编号；
- UI 不调用 LLM；
- UI 不显示 AI 候选、置信度、评分或 `passed/failed` 状态；
- UI 允许显示不含评分的 `sourceMaintenanceStatus`，诚实说明因来源变化被隔离的内容；
- Collection Skill 页面可以浏览 `SKILL.md`、`knowledge-map.md`、`glossary.md`、`patterns.md`、`cheatsheet.md`、模块和来源；
- “展示知识图谱”只打开 `/collections`，不自动选择 Collection 或知识展示；
- 打开列表后的所有导航由用户在静态 UI 中完成。

### Pipeline

- 相同 source SHA-256 与 parser fingerprint 重复解析时，`chapters.json`、
  `paragraphs.jsonl` 和 `anchors.json` 逐字节一致；
- parser fingerprint 包含代码版本、anchor schema、normalization 配置、解析后端和相关依赖版本；
- Anchor Resolver fingerprint 包含算法版本、归一化版本、候选排序与截断规则版本、
  最大报告候选数和 Unicode 数据版本；
- `anchors.lock.json` 分离 `confirmed` 与 `migration`；`changed / ambiguous / missing` 时
  `confirmed` 保持不变，候选只写入 `migration`；
- `migration.anchorOutcomes[]` 逐 anchor 记录状态、候选与推断依据，`migration.status` 是其中
  最严重的一个；诊断截断不参与交叉校验与提升；
- `anchors.lock.json` 使用同目录临时文件加原子替换写入，中断不会留下损坏的 lock；
- 首次建立 lock 与后续迁移使用同一套 `quoteHint` 交叉校验，错误或空引文不能成为
  `confirmed`；
- 新增的 source label 在迁移时直接建立首个 `confirmed`，不会因为只遍历旧 lock 而丢失；
- `analyze` 确定性输出 `sourceGranularity`、`traceabilityStatus` 和不合格原因；
- V1 拒绝把非 paragraph 粒度或非 ready 的书加入 Collection；
- Parser 完整处理两本样书的全部可用章节和段落，Agent 只策展代表性知识切片；
- Demo 数据满足“解析覆盖完整、知识覆盖有限、切片内 schema 与来源合同完整”；
- P0-A 的最小 synthetic fixture 至少包含 2 个节点、1 条边和 1 个来源，并通过
  `fixture → schema validation → minimal Compiler → dist/local-sources projection`；
- synthetic fixture 位于 `fixtures/ui/`，带 `dataOrigin=synthetic_fixture`，不进入正式
  `curation/` 或 Demo 构建；
- 正式 Demo 构建拒绝 synthetic fixture；
- `build` 接受包含 1–N 本书的目录；
- `analyze` 只生成 Book Package 和解析报告，不产生 Agent 策展成本；
- `update` 可以通过 UUID 或 route key 定位 Collection；
- 新增、修改、重命名、删除和未变化文件分类正确；
- 原书未变但 Parser、配置或 schema 变化时触发重建；
- 删除书籍需要用户确认；
- Parser 输出稳定章节和段落锚点；
- anchorId 由 `documentRef + textHash + occurrenceIndexAmongSameHash` 确定性生成，跨
  `epub`、`text`、`html`、`docx`、`pdf_text` 使用同一公式；
- 重复文本使用同一逻辑文档内的相邻 hash 消歧，split 边界相邻 hash 为 `null`；
- 序号、block 位置和 DOM path 不作为静默迁移兜底，也不进入 anchorId；
- 每本书的 parser descriptor（`sourceFormat` + `parserProfile` + format config）逐书持久化；
  source manifest 不从短 fingerprint 或当前 Parser 运行时反推历史版本和配置；
- 不可信格式的 source bytes、archive/object/page count、单页与总提取字符、Parser
  wall-clock timeout 均进入格式配置与 parser fingerprint，超限产生稳定 blocked reason，
  不先无限消耗资源再判定资格；
- `SourceSpan.display.physicalLocation` 由 Compiler 从已验证 anchors 的 `sourcePosition`
  投影生成（PDF 页码、DOCX/HTML block 范围、text 行范围，EPUB 为 `null`）；绝对路径、DOM
  原文和 mutable source 路径不进入 `dist`；
- `SourceSpan` 不保存 `context`，`display` 只包含来源语言章节标题和段落范围渲染参数；
- Resolver、迁移器和 anchor 查找代码在类型或 lint 层面不能访问 `SourceDisplay`；
- source label 通过 lock 迁移为 `unchanged | moved | changed | ambiguous | missing`；
- `quoteHint` 必须是原文连续摘录，并与迁移后的完整 span 交叉校验；
- Parser、来源锚点和 schema 自动校验通过后才能进入默认数据；
- Agent 不需要生成 UID；
- item、relation 和 source key 使用唯一 kebab-case 语义 slug，Compiler 拒绝纯序号 key；
- `book-map.yaml` 内允许当前书籍短引用；Collection 级引用必须使用
  `<bookKey>/<localKey>` 或 `collection/<localKey>`；
- Compiler 拒绝 Collection YAML 中的无 scope 引用、未知 scope、类型不匹配引用和
  `collection` Book Map group ref；
- KnowledgeNode ID 由 `bookKey + item key` 或 `collectionId + item key` 生成，不依赖来源、
  标题、类型或显示顺序；
- 已发布或 retired 的语义 key 不得复用于其他概念；
- `identity.lock.json` 能检测 Agent 遗漏 `retiredKeys` 时发生的删除和后续 key 复用；
- 最终 nodes、edges、Canvas 预设、方法链和 Skill manifest 不包含候选或置信度字段；
- Compiler 可以检测悬空关系和无效来源；
- Compiler 拒绝节点 provenance `agent_curated` 或 `ai_summary`；
- Compiler 拒绝不符合来源范围连续子串规则的 `author_term`；
- Compiler 拒绝 provenance 不为 `agent_curated` 的跨书边、综合节点边或无书籍端点边；
- Compiler 拒绝把 `no_reliable_connection` 写入 KnowledgeEdge；
- Compiler 拒绝跨书 `followed_by` 或 `branches_to`，结构关系只进入书内骨架；
- 结构关系不出现在跨书关系呈现、语义 badge 或具体语义关系聚焦控件中；
- Compiler 校验 Canvas 分组互斥、引用可解析、节点不重复归组、预设数量和全部节点坐标；
- Compiler 为每个未进入预设语义分组的节点生成确定性的上下文分组和坐标；
- `changed`、`ambiguous` 和 `missing` 会隔离完整依赖闭包，不把断开来源的内容写入 UI 或 Skill；
- 知识全景、所有 required 展示、跨书边和最低可用数量满足门槛后才允许 degraded 发布；
- 发布门槛失败时保留上一份可用产物；
- 相同输入、固定 ELK 版本和配置重复编译得到相同节点坐标；
- 知识 UI 只依赖 `dist/data`，Skill 浏览只依赖 `dist/skills`，来源浏览按需依赖
  `local-sources`；前端不读取 `compiled/` 或 `curation/`；
- `dist/` 整目录可安全部署，不包含 Book Package、全文、完整章节或全文搜索索引；
- `local-sources/` 与 `dist/` 平级，默认被 Git 和部署流程排除；
- `local-sources` 使用按章 JSON，不把整本 `paragraphs.jsonl` 交给浏览器；
- 发布书籍数据与本地书籍索引具有相同的逐书 `localSourceFingerprint`；
- 指纹由 source hash、Parser fingerprint、Book Package schema、章节索引和段落切片 manifest
  确定性生成；
- Agent 从最终选定的 `skillOutputPath` 加载 Collection Skill；
- UI 从 `dist/skills/<collectionSlug>--<shortId>` 浏览同一 Skill 的只读副本；
- Skill 生成前已确定用途、名称、输出目录和是否继续；
- 已存在同名 Skill 时明确选择 `Update / Overwrite / Rename`；
- Skill 主目录与 UI 浏览副本的文件 hash 一致；
- UI 与 Skill 中同一关系引用相同来源；
- UI 和 Skill 对同一 SourceSpan 使用逐字节相同的 canonical portable quote，单条不超过
  150 graphemes，每书去重总量符合 `portableExcerptPolicy`；
- Skill references 只保存逻辑来源引用和逐书指纹，不包含本机路径；Resolver 不可用时明确
  降级而不猜测来源；
- 生成物安全扫描覆盖本项目实际 Skill 目录、UI JSON、symlink、frontmatter 和越权指令形状；
- 可执行指导层出现阻断项时不发布；来源引用中的高风险文本被转义并隔离为不可信内容；
- Gate 1 在正式 UI 开发前完成至少 3 条跨书关联的一次性回源与增量价值验证；
- 计入 Gate 1 的关系必须由两端原文支持具体关系类型，并说明另一端新增的机制、条件、证据、
  行动、尺度或反例；
- Gate 1 至少包含一条 `complementary_combination`、`condition_limits`、`diverges` 或
  `knowledge_to_action`，并形成至少一条跨书可执行组合；
- Gate 1 的 Prompt/策展策略实质调整不超过 3 轮；仍失败时先由用户确认替换样书，再决定是否
  重新审视产品命题；
- P0-C 只生成策展 YAML 和真实 anchor locks，不生成运行时 Canvas preset、坐标或 UI JSON；
- P0-D1 生成 nodes、edges、sources、`dist/data`、`local-sources` 和 identity ledger 候选；
- P0-D2 生成运行时预设、MethodChain 和 ELK 坐标；
- P0-D3 生成 Skill 双出口并执行隔离、安全扫描和可恢复发布；
- `identity.lock.next.json` 只有在 D3 全部检查通过时才提交为权威 `identity.lock.json`；
- 保留 `curation/` 时，删除 `compiled/`、`dist/` 和 `local-sources/` 后可以完整重建；
- 删除 `anchors.lock.json` 属于破坏性操作，需要显式确认并重新核对全部来源声明；
- 删除 `identity.lock.json` 属于破坏性操作，需要显式确认并重新核对全部知识身份。

## 15. 开源归属

EPUB 格式读取、依赖探测、fallback、文本清理和安全检查基础将复制和改造自
`book-to-skill`；结构感知章节层、段落锚点和 anchor lock 由本项目新建：

```text
book-to-skill
Copyright (c) 2025 virgiliojr94
Licensed under the MIT License
```

项目必须：

- 保留原 MIT License 全文；
- 在第三方声明中注明复制和修改的文件；
- 在相关源文件头部保留简短 attribution；
- 在 README 中说明解析器来源；
- 不将 `book-to-skill` 的 Agent skill 生成逻辑误标为本项目原创解析能力。

## 16. 当前产品决策

1. 首版先做两本谈判书，不做通用学科 Demo；
2. 使用文件而不是数据库；
3. Parser 在 Agent 工作流内运行，使用 Parser fingerprint 确定性生成章节、段落和
   anchorId，Anchor Resolver fingerprint 确定性迁移 source label；
4. Agent 输出轻量 YAML/Markdown，不维护 UID，节点、关系和来源使用稳定语义 key；
5. Agent 自动识别每本书的内容类型，只有识别不确定或需要安装解析依赖时才询问；
6. 解析后一次确认书单、Collection/Skill 名称、Skill 路径、用途、成本和是否完整生成；
7. 综合模式和 `DEPTH=study` 是首版默认值；`DEPTH` 支持 `reference | study`，`build`
   强制执行入库资格预检，`analyze` 可以单独运行且不产生 Agent 策展成本；
8. 当前项目默认 Skill root 是 `.agents/skills/`，`dist/skills` 只保存供 UI 浏览的同内容副本；
9. 同名 Skill 支持 `Update / Fold-in`、`Overwrite` 和 `Rename`；
10. 首版支持包含 1–N 本合格 EPUB 的 Collection，每本书都必须达到 paragraph 粒度和
    `traceabilityStatus=ready`；
11. 目录更新通过 source manifest、SHA-256、Parser fingerprint 和 Anchor Resolver
    fingerprint 检测；
12. 首版不建设人工检查和处理进度页面；
13. Agent 在对话中汇报进度，并执行来源回读与语义自检；
14. Compiler 执行来源、锚点迁移、依赖闭包、结构、引用和 schema 校验；
15. 同一策展真源同时编译稳定 UI JSON 和固定结构的 Collection Skill；
16. 一个统一探索页承载 KnowledgeCanvas 与 MethodChainView 两种渲染模式；
17. 网页默认进入 Collection 列表；
18. Collection 使用不可变 UUID，Agent 提议 `name` 和 `skill_name` 并向用户确认，`slug` 直接使用 `skill_name`；
19. URL 使用 `<collectionSlug>--<shortId>`；
20. UI 不调用 LLM；首版自然语言只支持通过 Agent 打开 `/collections`，不直接操作已有视图；
21. Collection Skill 页面只浏览静态 Skill 文件内容，Agent 使用 hash 一致的实际 Skill；
22. 结构性校验失败时中止编译；锚点漂移先隔离依赖闭包，再按发布门槛决定 degraded 发布或
    保留上一份产物；
23. UI 采用淡绿画布、白色卡片、绿色编号的轻盈知识卡风格；
24. 后续再用教材验证 Course Profile，而不是现在预建完整 ontology；
25. 单书 Collection 从列表进入时直接打开单书知识地图，不显示连接导航；
26. 多书 Collection 暂无关联时在概览显示“暂无关联”，保留已有书籍卡与单书地图入口，不
    生成独立可视化预设，也不增加“各书还讲了什么”区块；
27. 候选关系只存在于 Agent 工作目录，最终 UI 和 Skill 不包含候选、评分或验证状态；
28. UI 使用 `i18next/react-i18next`，首版支持 `zh-CN` 和 `en-US`，界面语言与内容语言分离；
29. 每个 KnowledgeNode 必须包含短标题和 1–2 句概要，点击后从节点、关系和来源数据组合详情；
30. 所有 Canvas 预设共享稳定的书籍颜色和编号映射，画布节点只显示颜色，不重复书名或编号；
    图例、聚焦对话框和详情统一使用策展短名称与编号；
31. 多书 Collection 的 `full-graph` 知识全景使用书籍—主题矩阵与 KnowledgeEdge 关系矩阵；共答
    聚焦、分层、多视角和局部桥梁仍为 KnowledgeCanvas 预设，不复制底层 KnowledgeNode；
32. 主题覆盖位于 Collection 概览；方法链保留独立 MethodChainView；
33. Compiler 在 Node.js 中使用固定 ELK 版本为每个 Canvas 预设生成全量确定性坐标，客户端
    只执行位置过渡和 `fitView`；
34. 画布中的书籍、内容来源和关系类型控件统一称为“聚焦”，使用确认后生效的对话框；书籍允许
    选择任意非空子集，V1 只淡化而不移除节点或边；
35. MethodChain 的 phase 分组可在 P0 显示但始终展开，branch 可默认折叠；phase 阶段折叠、
    局部动态展开、阶段摘要和聚合边属于 P1；
36. KnowledgeNode provenance 仅允许 `author_explicit`、`author_implied` 和 `ai_synthesis`，
    KnowledgeEdge provenance 仅允许 `author_explicit` 和 `agent_curated`；
37. 所有节点概要均为 AI 生成的压缩表达；知识判断来源由 provenance 表达，标题来源由
    `titleSource` 表达；
38. AI 综合节点使用中性灰卡片和“AI 综合”provenance 标签；`curated_label` 的 AI 命名说明
    只存在于 accessible name，不增加独立可见标记，也不污染标题、UI 数据、Skill 或后续搜索索引；
39. 实线和虚线只区分书内关系与跨书关系，不表示可信度、候选状态或 provenance；
40. Demo 数据采用“完整解析、代表性策展”：Parser 完整解析两本样书，Agent 只抽取
    当前切片核心语义覆盖所需的可追溯知识切片，不用固定主题数量配额冒充完成度；
41. 正式 Demo 的 UI JSON 和 Collection Skill 必须由同一策展真源经 Compiler 生成，不由
    开发者搜索原书后直接手写运行时数据；
42. synthetic fixture 用于 P0-A 数据合同和 UI 开发，至少包含 2 个节点、1 条边和 1 个来源，
    独立存放并明确标记，不能进入正式 Demo 构建；
43. source label 是 Agent 授予的证据声明身份，anchorId 是由当前解析结果确定性生成的地址；
44. Agent 单向写策展 YAML，Compiler 单向写 `anchors.lock.json` 和 `identity.lock.json`，
    机器不回写 Agent YAML；
45. `compiled/`、`dist/` 和 `local-sources/` 完全可重建，`curation/` 必须保留并进入版本控制；
46. item key、relation key 和 source label 使用 kebab-case 语义 slug，纯序号 key 被拒绝，
    已发布或 retired key 不得复用于其他概念；
47. `quoteHint` 是连续原文摘录，用于迁移后的交叉校验，不是 AI 转述；
48. 来源上下文指纹只用于同一 spine document 内的重复文本消歧，不参与正文变化判定；
49. ~~V1 只建设 EPUB 结构感知解析层，其他格式达到 paragraph 粒度后再开放 Collection 入库~~
    **（已被 Decision 129 取代）**：2026-08-21 多格式来源接入计划把 `epub`、`text`、`html`、
    `docx`、`pdf_text` 一并列为第一批 ready 格式，见 Decision 129–137；
50. UI 禁止候选、置信度和评分，但允许显示不含评分的来源维护状态；
51. Canvas 预设未归组节点由 Compiler 放入确定性上下文区；Book Map 的书内逻辑分组仍要求
    完整且唯一；
52. UI 与 Skill 使用确定性的 `portableExcerptPolicy` 和同一 `SourceSpan.quote`；
    `quoteHint` 不超过 100、单条可携带引文不超过 150 graphemes，每书去重总量不超过正文
    2% 且不超过 20,000 graphemes，完整章节和 `full-text.md` 不进入发布产物；
53. 双出口编译后、启动发布事务前执行分级生成物安全扫描；
54. P0 按 P0-A、P0-B、P0-C、P0-D1、P0-D2、P0-D3、P0-E1、P0-E2 和 P0-F 实施，依次经过
    Gate 0、Gate 1、Gate 2a、Gate 2b、Gate 2c、Gate 3a、Gate 3b 和 Gate 4；
55. 知识搜索 UI 和 `search-index.json` 属于 P1（不含 Collection 列表的本地搜索）；可发布索引只含知识与章节元数据，全文索引只能
    位于 `local-sources/`；
56. `dist/` 是唯一可发布目录且整目录部署安全；完整原文只进入与其平级、默认 gitignore 的
    `local-sources/`；
57. `SourceSpan` 只保存 `anchorIds`、限长 `quote` 和纯渲染 `display`，不保存 `context`；
58. 发布数据和本地来源使用逐书 `localSourceFingerprint` 配对，不匹配时禁止原文定位；
59. 本地来源可用性在浏览器运行时探测，只缓存在内存；
60. P0-C 只生成真实策展 YAML 和 anchor locks；D1 生成基础知识数据与 identity ledger 候选，
    D2 生成运行时预设和坐标，D3 生成 Skill 并通过可恢复事务提交账本与三出口；
61. Gate 1 不只检查回源，还检查具体关系类型和非冗余增量价值，并要求至少一条跨书可执行组合；
62. i18n 与 a11y 从 P0-E1 第一个组件开始执行，`en-US` 文案和窄屏退化方案仍属于 P0；
63. Gate 1 的 Prompt/策展策略调整最多 3 轮，仍失败时必须经用户确认换书，换书后仍失败则
    重新审视产品命题；
64. 跨书 KnowledgeEdge explanation 必须说明新增理解，不只复述端点或声明相关；
65. identity ledger 在 D1 只生成候选，D3 全部检查通过后才通过发布事务提交；
66. 节点详情使用同一个可配置 Overlay，桌面为右侧 Drawer，移动端为底部全屏 sheet；
67. KnowledgeEdge type 分为 14 个语义关系和 `followed_by / branches_to` 两个书内结构关系，
    `no_reliable_connection` 是独立 Collection 状态；
68. 单书 Book Map 内部允许短 key；所有 Collection 级引用强制使用
    `<bookKey>/<localKey>` 或 `collection/<localKey>`，`collection` 是保留 scope。
69. 引文预算、grapheme 计数、Node.js/ICU 版本和去重算法进入 Compiler/publication
    fingerprint，不进入 Parser fingerprint，修改发布引文策略不得改变 Book Package 或
    anchorId；
70. Skill references 不保存 `localPath`；完整来源通过
    `resolve --collection <collectionId> --source <sourceKey>` 在可发现原项目的环境中读取；
71. 远程策展只发送当前任务所需的最少原文并在生成确认中披露，本地模式不产生远程模型请求；
72. `encryption.xml` 不等于正文 DRM；Parser 必须区分标准字体混淆与受保护正文，产品不提供
    任何规避访问控制的能力。
73. P0-E1 的单书知识地图使用主题分组卡片，不依赖 KnowledgeCanvas；主题与 `itemRefs`
    顺序仅用于稳定展示，不推导书内关系，P0-E2 再提供单书图形化知识结构。
74. degraded identity candidate 同时读取当前 build 的原始策展输入、运行时投影和权威账本；
    临时隔离不退休已激活 key，首次出现但未激活的隔离 key 不进入新账本；
75. Direct activation 复用跨语言 POSIX kernel lock：activator 先获取 exclusive workspace
    activation lock，恢复 journal 并发现书单，再按 `bookKey` 排序获取全部逐书锁；Reader 在
    完整多文件读取期间持有 shared activation lock；
76. V1 多根激活通过 durable candidate、route-scoped `current.json`、write-ahead journal、tree hash、
    COMMITTED/CLEANUP_COMPLETE marker、fsync 和 recovery 保证命令完成或恢复后版本一致，不
    宣称 rename 期间对无锁读者瞬时原子可见；
77. quoted 安全策略只适用于 Schema 识别的 `quote` 字段和 Compiler 明确生成的不可信引用块，
    不能把整个 `books/`、`glossary.md` 或 `references/` 目录降级为引用内容；
78. `build`/`update --resume` 必须在切换 `current.json` 前执行完整构建、预算、分区和扫描；
    验证失败不得启动激活事务或推进 identity ledger，未知命令和参数必须失败；
79. Gate 1 同时保存完整策展 fingerprint 与语义 fingerprint；来源漂移只能复用未变化的语义判断，
    关系定义、端点、evidence refs 或 confirmed source 身份变化必须重新评估。
80. V1 只激活到工作区内 allowlisted 项目 Skill roots；个人 Skill roots 推迟到 P1；
81. 每个 Book Package 持久化完整 parser descriptor；SourceManifest 不从短 fingerprint 或当前
    Parser 运行时反推历史版本和配置；
82. 可携带 curation 与候选产物合并进入同一 canonical scan report；`quoteHint` 以外的策展字段不
    享受 quoted 降级；
83. 所有 `OutputFile.path` 在任何写盘前完成 containment 校验；dry-run 在 `finally` 删除含正文的
    完整 candidate，只保留限长且已扫描的 preview。
84. P1-A 不新增第二套推理图真源；`guide` 只解释已策展节点、关系和 MethodChain
    顺序，每个推理步骤都必须有已确认 SourceSpan。
85. 完整章节覆盖与精选图谱是两层数据；`ChapterDigest` 覆盖所有可用章节，但只有
    高价值知识会被提升为 KnowledgeNode，且两者都不宣称穷尽全书每个知识点。
86. 通用 Agent 策展是 P0-F `awaiting_curation` 的外部 Skill 实现，不在 CLI 内嵌入模型
    SDK，不跳过用户确认、candidate root、Compiler 校验或可恢复 direct activation。
87. 策展 Schema、Prompt 或 profile 漂移使用独立 `recuration-required`；原始书籍未变时不得
    为了重做语义策展而伪造 source 变更或无条件重跑 Parser。
88. P1-B：全书逐章知识覆盖使用 `ChapterDigest` 与 `zeroPromotionReason`，章节、主题和分块都不成为图关系端点；
    `digestContractFingerprint`、`generationDecisionHash` 与 `chapterTransferManifest` 绑定每次分析。
89. Parser v3 使用 `unicode-scalar-v1`，段落上限为 `12_000` Unicode scalar、`36_000` UTF-8 bytes，
    私有章节请求上限为 `131_072` bytes；外部 Agent JSON 大小上限、`sourceRefs.max(64)`、
    `promotedNodeRefs.max(32)`、`262_144` 与 `16_777_216` 的文件上限均在解析前执行。
90. `authority loader 不读取 .work`；候选 provenance 只在私有 candidate 中存在，durable authority 只保存
    已验证的 Digest、lock、completion 与 merge commitments。确定性检查和 `agent_semantic` attestation 分开。
91. `minChapterDigestCoverageRatio` 是 Collection release policy 的必填项；正式 P1-B Collection 要求 `1`，
    bootstrap fixture 可显式使用 `0`。`skillOutputPath 必须使用规范化后的 workspace-relative path`。
92. `chapterTransferEstimate`、`estimatedInputTokens`、`estimatedOutputTokens`、`maxOutputTokens`、
    `requiredConfirmation` 与 `ambiguous chapter identity` 属于生成确认的机器合同。
93. 违反段落上限的手写、过期或合同不匹配候选进入终态 `blocked`，`blockedReason.code` 固定为
    `chapter_input_oversize`，不静默从覆盖率中剔除该章节。下一阶段 P1-C：通用 Agent 策展负责把
    本阶段证明过的流程封装为领域无关 Skill。
94. P1-C / Plan B 的项目 Skill 名称固定为 `curate-book-collection`；普通生成只有一份完整基线合同，
    不再暴露 `quick`、`standard`、`deep`。所有可用章节都进入 Book Knowledge，Collection 主题只影响
    后续 synthesis，不影响单书基线。
95. 每个语义单元必须由一个私有 `PromotionAssessment` 恰好记账；`eligiblePromotion`、
    `proposedNodeRef`、`convergenceCandidateRefs` 与 `valueSignals` 是机器合同字段，私有判断不进入
    Web、Collection Skill 或发布数据。
96. ~~语义合同漂移产生 `recuration-required`，工作流状态为 `awaiting_recuration_confirmation`~~；
    **（状态部分已由 Decision 122a 取代：漂移原因与范围并入唯一的 generation presentation，
    不再有第二次确认。）** `curationTransferManifest` 先绑定确认范围、`upstreamOutputCeilings`
    和传输披露，再进入可恢复的 Agent stages。
97. 通用策展 CLI 内不嵌入模型 SDK；Compiler 只负责严格 Schema、候选根、校验、恢复和直接激活边界，
    没有独立发布事务。终态 `completed` 后，Compiler 只发出声明式 `open_collection` action，宿主确认
    运行时路由后才打开页面。
98. “完成后打开页面”默认打开 Collection 的 `full-graph`，且不把打开动作当作新的策展或发布授权。
99. P1-C Gate 7 验证领域无关 EPUB 的真实 Agent 策展；P1-D 才处理大规模图谱与更广格式，不把未来能力
    伪装成当前完成度。Gate 7 的真实非谈判 Agent 策展前置已经满足，见
    [Gate 7 正式验收记录](../acceptance/2026-08-08-gate-7.md)（`docs/acceptance/2026-08-08-gate-7.md`）——
    这是一份真实运行记录，不是靠单元测试存在性推断出的结论；2026-08-21 多格式来源接入计划的
    Task 12 在此前置之上追加同等真实性质的 mixed-format Agent acceptance。
100. Book Map 的“精选”以核心语义覆盖衡量，不是节点数量配额。每个 ChapterDigest 顶层 concept、method、
    mechanism 必须直接提升为节点，或由且仅由一个已选节点通过 `supportingCandidateRefs` 明确吸收；Compiler
    将该节点投影回被覆盖的 Digest 单元。condition 与 limitation 可以只保留在逐章内容中。模板化地将未覆盖
    的核心单元统一标为 `chapter_specific_detail` 不得通过语义重策展质量门。
101. 正式 Book Map 主题必须带 `themes[].summary`：2–3 句话、40–320 grapheme、成员证据闭包、
     不复制原文、不得由标题或节点摘要自动拼接。每个主题都要有私有 `theme-summary-grounding` assessment；
     Web 与 Collection Skill 只渲染同一字段的 lead + disclosure，不因为呈现介质改写；主题 summary
     不生成独立 Canvas，grapheme 计数与切分依赖发布记录的 Node.js/ICU runtime versions。

## P1-C2A Collection Skill information architecture

102. P1-C2A 将 ChapterDigest、Book Map、Collection connections 与 authored views 作为唯一知识真源；
     Skill 只是确定性投影。`SKILL.md` 只包含能力、路由、来源安全规则和固定入口。
     SKILL.md 不随书籍数量线性增长。
103. Template 5 的固定拓扑为 `SKILL.md`、`catalog.md`、`catalog/index.json`、`books/`、`glossary/`、
     `playbooks/`、`modules/` 与 `references/index.json`；`knowledge-map.md`、`cheatsheet.md`、
     `patterns.md`、`glossary.md` 和 `references/README.md` 不再发布兼容别名。
104. `catalog/index.json` 与逐章 catalog leaf 必须覆盖每个 ready ChapterDigest summary、concept、method、
     nested method limitation、mechanism、condition 与 limitation；Book Map 每个节点同时出现在 core catalog
     与 `books/<bookKey>/core.md`，不因未匹配 ChapterDigest 标题而丢失。
105. 单书与多书共用同一目录和 Schema；`mode` 由书数确定，`single_book` 的跨书能力必须为 false。
     P1-C2A 仅声明 portable source quotes；本地来源解析、grounded question answering 和 evidence insufficiency
     只有在 P1-C2B 合同完成后才能开启。
106. 所有生成 Markdown/JSON 文件使用确定性的 UTF-8 byte budget；超限阻止发布并报告 path、actual bytes 和 limit，
     不截断。章节 fragment 由 Compiler 与 Web 共享的 `createMarkdownHeadingIdFactory()` 从完整 heading stream 生成。
107. 该阶段不实现自然语言回答协议、LLM 调用或完整原文 resolver；它只保证 durable ChapterDigest 语义单元可发现、
    可通过稳定路径按需读取，并保留 references 下的限长、不可信 portable quote 边界。

### P1-C2B grounded Collection question answering

108. P1-C2B 为 Collection Skill 固定问题路由：`modules → playbooks/glossary → catalog → chapter → references`；
     Skill 不嵌入模型 SDK，也不建立第二套问答数据库。
109. 回答只使用当前书单的可追溯证据。用户可以选择任意非空书籍子集；必须明确排除的书籍，比较问题必须逐书贡献证据或报告没有相关证据，完整列表问题必须读取完整相关索引与所有 ready 章节。
110. 每个中心结论标注 `source_view` 或 `cross_source_synthesis`、`core`/`chapter`/`ai_synthesis` 与 `sourceKeys`。
     AI synthesis 只能连接已有 grounded claims，不能引入无来源事实；证据不足时返回 `insufficient_evidence`，不得补写常识。
111. P1-C2B 不新增 Web 内问答页面、会话状态或持久化问答记录；交互式 Collection 问答仍属于 P2。
112. `references/index.json` v2 同时保存限长 portable quote、Web source path 和无本机路径的 resolver args。
     完整原文只存在 `local-sources/`，resolver 在 publication shared lock 下验证 collection UUID、逐书指纹和章节 shard hash 后读取。

### P1-C2C Gate 8c：Collection Skill 行为评测与完整性

113. Gate 8c 验证 template 6 Collection Skill 在正式单书、多书、开放问题、穷举、原文定位和证据不足场景中的行为。
     每个 producer 和 reviewer 都必须在独立的 fresh Agent task/conversation 中执行，并由宿主以
     `filesystem allowlist` 限制可读写路径；宿主无法提供该能力时，Gate 8c 必须返回
     `isolation_unavailable`，不得用提示词约束或复用上下文降级为通过。
114. 评测 case 只保存 prompt、选定书籍和可机械验证的 evidence selector，不保存 expected prose。
     producer contract 和 instructions 不得向执行 Agent 泄漏 `expectedOutcome`、intent、证据选择器、允许来源或 rubric。
     稳定性表示重复独立运行保持 outcome、book coverage 和 cited source-key set，不要求逐字相同回答。
     Case 的固定契约为：

     ```ts
     type SkillEvaluationCase = {
       schemaVersion: 1;
       caseId: string;
       target:
         | { kind: "published_collection"; routeKey: string }
         | { kind: "single_book_projection"; sourceRouteKey: string; bookKey: string };
       prompt: string;
       selectedBookKeys: string[];
       expectedOutcome: "answered" | "insufficient_evidence";
       intent: "authored" | "definition" | "method" | "comparison" | "exhaustive" | "open_corpus" | "source_lookup" | "unsupported";
       evidenceExpectation:
         | { kind: "module"; moduleKey: string }
         | { kind: "catalog_entries"; entryKeys: string[] }
         | { kind: "all_entries_of_kind"; bookKey: string; entryKind: "concept" | "method" | "mechanism" | "condition" | "limitation" }
         | { kind: "selected_books"; minimumSourcesPerBook: number }
         | { kind: "none" };
       requiredAnswerSections: string[];
       maxDeclaredFilesRead: number;
       repeatCount: 1 | 2;
     };
     ```

     `expectedOutcome`, `intent`, `evidenceExpectation`, `requiredAnswerSections`, `maxDeclaredFilesRead` 和 `repeatCount`
     是 sealed/private case 字段，只供 validator 和 reviewer 准备阶段使用。Producer request 只映射 `caseId`、`prompt`、
     `selectedBookKeys` 及执行所需的 attempt、Skill hash、contract hash 和路径；其余 sealed 字段不得出现在 request、
     submission contract 或 instructions 中。`target` 只在 prepare 阶段解析为绑定 Skill，不向 Agent 透露额外 selector。
115. Producer 只能读取本次 attempt 的 request、固定 submission contract 和绑定 Skill，只能写固定 submission；
     reviewer 只能读取自己的 request、固定 review contract 和 review input，只能写固定 review。请求中的
     `requiredIsolation.readPaths` 与 `writePaths` 必须分别精确列出允许路径，宿主须在接受结果前写入私有、哈希绑定的 isolation receipt。
     缺少 receipt、request hash 不匹配或 allowlist 不匹配均为 `isolation_unavailable`，不得接受结果。
     Producer 的 `requestPath`、`submissionContractPath`、`skillRoot`、`submissionPath` 以及 reviewer 的
     `requestPath`、`reviewContractPath`、`reviewInputPath`、`reviewPath` 都必须是 executionRoot 内的绝对规范化路径；
     producer 与 reviewer 的 `executionRoot` 自身也必须是 absolute、canonical 且 no symlink；所有 containment 判断都基于
     canonical executionRoot。canonicalization 后拒绝 symlink、executionRoot 外路径和 allowlist 之外的 unexpected paths。
     固定 allowlist 为 producer read `[requestPath, submissionContractPath, skillRoot]`、write `[submissionPath]`，
     reviewer read `[requestPath, reviewContractPath, reviewInputPath]`、write `[reviewPath]`；receipt 的 `phase` 必须与
     执行阶段一一对应（producer/reviewer），不能跨阶段复用。
     Acceptance 必须计算 `hash(canonical producer contract bytes) == submissionContractHash`，计算
     `hash(canonical reviewer contract bytes) == reviewContractHash`；任一 contract hash mismatch 都拒绝结果。
116. 评测运行产物、回答正文、producer/reviewer trace、receipt 和私有输入只存放在 `.work/skill-evaluations/**`，不进入 Git、发布产物或生产知识真源。
     Git 只保存 suite、Schema、确定性 validator 和去除具体回答的 acceptance 汇总。
117. `declaredFilesRead` 是 Agent 声明的证据依赖闭包，不是实际访问日志。Compiler 只机械验证声明路径存在于绑定 Skill manifest、
     路径安全、完整性和意图预算；Gate 8c 不声称证明 Agent 未读取未声明文件，真实访问审计若存在也属于宿主能力边界。
118. 确定性 validator 负责 hash/run binding、manifest 与 allowlist、选书及排除书籍的 source closure、catalog/章节完整性、回答 section、
     source key、引文边界、声明依赖预算和重复稳定性。独立 reviewer 负责 grounded、completeForQuestion、source/synthesis 分离、
     limitations 可见性和无 unsupported extension 等代码无法可靠判断的语义维度；reviewer 不接收 expected answer 或 producer trace。
119. Gate 8c 只有在所有 producer/reviewer isolation receipt 匹配、确定性检查通过、所有 reviewer 布尔项为 true，且重复 case 的
     outcome、book coverage 和 cited source-key set 稳定时通过。任一隔离不可用、机械校验失败、语义 reviewer 失败或私有产物进入 Git，
     Gate 8c 均失败。

120. P1-C3 复用已有的 `GenerationConfirmationShown` / `shownHash` 绑定，只补三处缺失：Compiler 持久化
     presentation、presentation 携带 `candidateBooks` 与 `skillDestinationChoices`、新增
     `awaiting_generation_review` / `present_generation_confirmation` 使「尚未展示」可被机器识别。
     保证等级明确记为 `workflow_order_only`：Compiler 证明绑定的 presentation 先于 decision，
     但不声称能识别宿主的下一条用户消息。项目 Skill 展示后必须结束当前 turn。presentation 必须记录
     `presentationHash` 与递增的 `presentationRevision`。
121. Presentation 展示 `candidateBooks`（章节/段落计数、traceability、Parser 指纹）、Collection 与
     Skill identity、选中的 `skillOutputPath` 以及全部合法 `skillDestinationChoices`、profile、
     purpose/depth、执行与传输披露、expected outputs。初始文件夹请求不是批准。
122. 项目仍处开发期，本计划包含八项破坏性合同切换，分原子 activation commit 完成，且**必须全部
     如实声明**（这是本阶段的 development contract cutover）：(a) workflow-run v4→v5，新增
     `awaiting_generation_review` / `present_generation_confirmation` 并删除 `awaiting_recuration_confirmation`（已删除）/
     `confirm_recuration`；(b) `pairAssessmentSchema` v1→`connectionDispositionReceiptSchema` v2；
     (c) `curationProfileContractSchema` 的 `requirePairAssessment`→`requireConnectionDisposition`，
     `profileContractVersion` 升至 `2.0.0`；(d) `curationTransferManifestSchema` v1→v2，新增
     `collectionBookKeys` 与 theme-document / candidate / disposition 三类 artifact kind，并固定
     `derived-theme-documents.json`、`connection-candidates.json`、`connection-disposition-receipt.json`；
     (e) `connections` contract 版本升至 `2.0.0`；(f) `qualityReviewSchema.schemaVersion` 1→2，严格形状
     仅为 `{schemaVersion, profile, factsHash, notes}`；(g) `QUALITY_REVIEW_CONTRACT_VERSION` 2.0.0→3.0.0；
     (h) multi-book authority 新增 `connection-closure.lock.json`。旧 private runs、生成 Skill 与
     descriptor 不迁移，不引入 legacy/new writable union。少报其中任何一项——尤其是 transfer
     manifest——会让 remote confirmation 持续低报实际读取的 Book Map 范围。开发期不兼容缺少 closure
     lock 的旧 multi-book authority：必须重做 connections recuration；single-book Collection 不受影响。
122a. **Decision 96 就此被取代。** 语义合同漂移仍产生 `recuration-required`（机器原因
     `recuration_required`），但工作流状态**不再是** `awaiting_recuration_confirmation`（已删除）：漂移的原因与范围以
     `recurationContext` 并入唯一的 generation presentation，由 `shownHash` 保护，用户只确认一次。
     `curationTransferManifest` 仍先绑定确认范围、`upstreamOutputCeilings` 与传输披露，再进入可恢复的
     Agent stages——Decision 96 的这一半保持有效，只有状态名与「第二次确认」被删除。不存在独立的
     `recurationDecision`：唯一的 `generationDecision` 就是对该 `recurationContext` 的批准，保留第二个
     决定对象会重新引入两个决定来源。
123. 跨书发现复用现有 Book Map。Compiler 为每个主题确定性派生**恰好一份**全局文档；关系候选只携带
     `scoped_theme_ref`，不在书对之间重复携带主题文档。不新增持久语义画像。
124. 书对闭包永远基于候选 `collection.yaml.bookKeys`，而不是 `affectedBookKeys`。后者只是 Book Map
     的可写子集。局部更新不得因为只影响一本书而判定该 Collection 不能有跨书关系。
125. 候选生成有两种模式，共用同一份 disposition Schema、receipt 与闭包验证器：跨书主题对数量不超过
     `EXHAUSTIVE_THEME_PAIR_LIMIT` 且编码后未超过现有 stage budget 时使用 `exhaustive` 全量枚举；
     超过时改用倒排 `retrieval` 加 Agent supplement。阈值是算法切换点，不是书籍数量上限。超过现有
     `MAX_CURATION_STAGE_INPUT_BYTES` / `MAX_CURATION_TOTAL_INPUT_BYTES` 时以
     `connection_theme_pair_budget_exceeded` 诚实阻断，不静默截断。
126. Book Map 质量先由 Compiler 产生主题分布、重复簇与泛化摘要风险事实；Agent 只复核异常内容。
     单个重复信号只触发 review；`overbroad_theme AND (repeated_node_cluster OR repeated_boilerplate)`
     组合是不可豁免的发布硬门禁。
127. Agent 不生成 connection hash。每个候选 disposition 携带一份通过既有严格 `connectionSchema` 的完整
     `proposedConnection`；Compiler 要求最终 YAML 与 accepted proposed/prior payload 精确相等，
     再重算 hash 并验证闭包。全 Collection 零条 accepted relation 在闭包完整时不因不对称检查失败，但
     最终仍受 profile 的 `minCrossBookEdgeCount`；有关系时的不对称孤立不可 waive。closure lock 由
     Compiler 在 publication write lock 内对完整候选生成；guide-only 内容未变时逐字节继承，multi-book
     authority 缺失 lock 必须 fail-closed。
128. Published launcher 在 publication shared lock 内**全程持锁**纯复制目标 Collection 闭包，建立
     不可变 session snapshot；manifest 对复制后的字节计算 SHA，投影文件额外记录 `sourceSha256`。
     释放锁后再以 `serve-snapshots` 服务；四种 open view 所需 data、必要 assets 和至少一个绑定当前
     run/hash 的 source URL（含 `local-sources`）全部 HTTP-ready 后才返回绝对 URL。自动孤儿清理必须
     具备存活证据，否则改为显式维护命令。

**2026-08-21 多格式来源接入（P1-D，取代 Decision 49）：**

129. 第一批正式支持 `epub`、`text`（`.txt .text .md .markdown .rst .adoc .asciidoc`）、`html`
     （`.html .htm .xhtml`）、`docx` 与 `pdf_text`（带文本层的 PDF）。同一 Collection 可以包含
     不同格式、不同 parser descriptor 的书；Parser fingerprint 是逐书、逐格式事实，Collection
     source manifest 不再要求所有书共享一个 fingerprint。
130. 后端 fallback 不得隐式发生：换 backend 就是换 parser profile，必须得到不同 fingerprint 并
     触发 rebuild；format adapter registry 只根据经过验证的 source format 选择 adapter，禁止根据
     本机安装情况静默换后端。
131. 用户仍只需要说“把这个目录里的书做成 Collection”；代码自动识别格式。只有文件不合格或需要
     高成本 capability 时才需要 Agent 解释并询问，不擅自丢弃文件、不自动安装依赖。
132. 用户确认后的输入清单 fail-closed：任何一本确认书籍解析失败，run 不得静默跳过后继续发布。
133. 现有 EPUB 结果必须在 Book Package schema cutover 后做一次受控 rebuild；旧 Book Map/curation
     通过 anchor migration 处理，不能用脚本覆盖 authority。
134. `curationProfile` 已从普通 Plan B 生成合同移除；`parserProfile` 只指标识确定性解析后端的格式
     配置，例如 `pdf-text-v1`，普通用户无需选择。历史 run 可以保留旧 profile 字段用于只读兼容，
     新的 request、Skill 和 UI 不得再把语义生成档位呈现为用户设置。
135. v3 Book Package 与旧 SourceManifest 只允许由 workflow 的受限 legacy authority reader
     （返回只读 `LegacyBookAuthorityIdentity`）读取，用于形成迁移输入，是一条单向迁移边界。
     Parser candidate、publication candidate 和最终 authority 一律只接受 v4/新版 SourceManifest，
     不能把双版本兼容扩散到正常发布读取路径。
136. 所有格式共享确定性 metadata fallback `metadata-fallback-v1`：title 依次取显式 metadata、
     首个文档标题、文件名 stem；author 缺失时写 `Unknown`；language 缺失或非法时写 BCP 47 的
     `und`。fallback 规则版本进入 parser descriptor，因此规则变化必然改变 fingerprint。
137. PDF 页码、DOCX block、HTML block、text line range 等安全物理位置由 Compiler 从已验证
     anchors 投影进 portable `SourceSpan.display.physicalLocation`；绝对路径、DOM 原文和 mutable
     source 路径不进入 `dist`。不可信格式在读取前后同时受 `parser_timeout_seconds`、
     `max_extracted_characters_total` 等预算约束，均进入格式配置和 parser fingerprint，超限产生
     稳定 blocked reason。
