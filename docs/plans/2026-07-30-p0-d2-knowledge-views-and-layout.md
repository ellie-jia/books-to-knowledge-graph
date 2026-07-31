# P0-D2 实施计划：知识视图与确定性布局

> **给执行者：** 用 `subagent-driven-development` 逐 Task 实施。步骤用 `- [ ]` 追踪。

**目标：** 把 Agent 编写的 `views/*.yaml` 语义草稿编译为 Canvas runtime presets、MethodChain
runtime data 和编译期 ELK 坐标，并通过 Gate 2b。

**架构：** TypeScript 拥有视图编译与全部运行时 Schema；ELK 只在 Compiler 里运行，不进浏览器
bundle。D2 仍然只写 staging——原子替换与权威账本推进属于 P0-D3。

**技术栈：** Node.js 20+、TypeScript、Zod、Vitest 2、`elkjs@0.12.0`（EPL-2.0）。

---

## 起点状态（已验证）

```text
npm test                        53 files · 549 passed
uv run --directory parser pytest 299 passed
```

`curation/` 中的正式策展数据（Gate 1 / Gate 2a 已通过）：

| | advantage《优势谈判》 | harvard《哈佛商学院谈判课》 | 合计 |
|---|---|---|---|
| `items` | 13 | 11 | **24** |
| `themes` | 5 | 3 | 8 |
| 书内 `relations` | 0 | 1（`followed_by`） | **1** |

`connections.yaml`：**4** 条跨书关系。
Collection：`negotiation-strategy--a13f2c` / `019d02d4-8a10-7a68-bc37-12825b7b3caa`。

已经可用、D2 直接复用而不重写的部件：

| 部件 | 现状 |
|---|---|
| `canvasSemanticPresetSchema` | P0-A 已定义 grouping discriminated union、kind、layout、subject 约束 |
| `methodChainSchema` | P0-A 已定义 steps / transitions / branches / phases 与环检测 |
| `identityLockSchema.publishedKeys.presentations` | Schema 已有，D1 恒为空 |
| `scopedNodeRefSchema` / `scopedEdgeRefSchema` / `scopedGroupRefSchema` | 语法层已分开导出，类型区分待 Compiler 强制 |
| `connectionSchema.recommendedPresetKey` | 字段已存在，**今天没有任何代码检查它** |
| `CompileInput` + 两个 adapter | D1 已统一，加字段时 shape-parity 测试会强制两侧同步 |
| `writeAll` / `assertPartitions` / `validateOutputs` | 加新产物只需接线 |

**D2 输入的真实缺口：`curation/` 下没有任何 `views/*.yaml`。** P0-C 的规格措辞是"**可以**生成
`views/*.yaml` 或 `method-chain.yaml` 语义草稿"，实际没有生成。因此 D2 不是纯编译阶段，它包含一段
策展编写工作（Task 12）。

---

## 本阶段不做的事

| 事项 | 归属 |
|---|---|
| Collection Skill 生成、`dist/skills` 真实内容、生成物安全扫描 | P0-D3 |
| 锚点漂移依赖闭包隔离、degraded 发布门槛 | P0-D3 |
| 权威 `identity.lock.json` 推进、原子替换、`build-report.json` | P0-D3 |
| KnowledgeCanvas / MethodChainView / 连接目录的任何渲染 | P0-E2 |
| 阶段折叠、局部邻域展开、阶段摘要节点、聚合边 | P1 |
| `build` / `update` 命令 | P0-F |
| 浏览器端布局计算 | 规格 §6.4 明文永不做 |

`build` 与 `update` 必须继续大声失败。`sourceMaintenanceStatus` 在 D2 仍恒为 `null`，
`isolatedSourceRefs` 非空时仍抛 `DependencyIsolationRequiredError`。

---

## 关键设计决定

### 决定一：新建 D2 fixture，不把 `fixtures/ui/minimal` 养肥

与 D1 决定一同一个理由：样书受版权保护、不在版本控制内，fixture 是 CI 唯一能跑的那条路径，
所以编译器必须先在 fixture 上 TDD 出来，再去编译正式策展。

但**不能**在 `minimal` 上加数据。`minimal` 是规格 §14 要求的"最小数据合同"底线（≥2 节点、
≥1 边、≥1 来源），D1 有一批断言按它的精确数量写死（`internal` 边恰好 1 条、24/4/8 这类计数）。
D2 需要的形状——两本书各有多条书内边、≥2 条跨书边、一个综合节点、五种预设、带分支与阶段的
方法链——已经不是"最小"，塞进去会让那批断言同时失去意义并需要逐条改写。

新建 `fixtures/ui/views/`，`minimal` 一个字节都不动。成本可控：fixture 的哈希是占位值
（`a1a1a1…` 形态），`loadFixture` **不**调用 `verifyAnchorIdentityReproducible`（那只在
`loadBookForCuration` 的正式路径调用），所以不需要计算真实 sha256。仍然生效的是
`validateBookPackageConsistency`：全书 `paragraphOrder` 必须从 1 连续且唯一、三个文件的
`chapterKey` 必须一致、章节 `anchorIds` 必须存在。

### 决定二：Collection 综合节点需要新的策展入口，放独立的 `synthesis.yaml`

今天**没有任何策展文件能声明一个 `ai_synthesis` 节点**：

- `bookMapNodeProvenanceSchema` 只有 `author_explicit | author_implied`；
- `connectionSchema` 明确拒绝 `collection/` 端点（"端点必须是书籍节点，不能是 collection 综合节点"）；
- `identity-ledger.ts` 的 Collection 级 `items` 注释写着"D1 没有 Collection 级综合 item，恒为空"。

而规格 §6.6.1 的共答聚焦**结构上**必须有综合节点（"综合建议是 `ai_synthesis` 节点"）。D2 要
规范化这一种预设，就必须先有节点。

放独立文件而不是内联进预设文件：综合节点是**知识**——它有自己的语义 key、要进 Collection 账本的
`items` 作用域、可以被多个预设引用；预设是**呈现**。内联会把一个节点的身份绑到某一个展示上，
删掉那个预设就等于让节点消失，而账本会把它记成 retired。

```text
curation/collections/<routeKey>/
├── collection.yaml
├── connections.yaml
├── synthesis.yaml          ← 新增：Collection 级 ai_synthesis items
└── views/                  ← 新增：语义视图草稿
    ├── overview.yaml
    ├── local-bridges.yaml
    └── <其他预设或方法链>.yaml
```

### 决定三：综合节点的汇聚用 `supportedBy`，不新造"综合边"

§6.6.1 就是用 `supportedBy` 表述汇聚的（"通过 `supportedBy` 连接至少两本书的书内节点"）。
§7.2 确实允许 `collection/<edgeKey>` 指向"连接综合节点的 Collection 边"，但 V1 **不启用**：
启用等于给同一件事造第二条声明路径，而 `connections.yaml` 已明文禁止 `collection/` 端点。

因此：

- 综合节点 `sourceKeys: []`（`knowledgeNodeSchema` 的 superRefine 只对非综合节点要求 ≥1 条来源），
  来源由 `supportedBy` 指向的书内节点传递，Drawer 负责展开；
- `highlightEdgeKeys` 不得指向"综合链接"——那不是 KnowledgeEdge，必须显式报错而不是静默接受。
- Compiler 为 Canvas 额外生成 `supportLinks` 投影，形状为
  `{fromNodeId, toSynthesisNodeId}`。它只服务 `common-question` 的汇聚布局与连线渲染，
  **不是** KnowledgeEdge，不进入 `edges.json`、关系聚焦、关系计数或 identity ledger；
- ELK 在 `common-question` 中使用这些投影边把各书答案汇聚到综合节点。E2 只渲染编译结果，
  不再从 `supportedBy` 临时推导布局或连线。

Schema 只检查 `supportedBy.length >= 2`，**Compiler 必须补上它检查不到的三条**：每一项都解析到
真实节点、不指向另一个综合节点、并且横跨 **≥2 本不同书**。三个 ref 全来自同一本书能过 Schema，
但那不是跨来源综合。

### 决定四：`full-graph` 由 Compiler 合成，Agent 不得编写

它是机械的：分组 = 全部 Book Map 主题（按 `collection.bookKeys` 声明顺序、再按各书 `themes`
数组顺序），节点集 = 全部节点，没有固定聚焦。让 Agent 抄一遍主题清单只会和 Book Map 漂移——
而 `bookMapSchema` 已经保证每个活跃 item 恰好属于一个主题，抄一遍不增加任何信息。

- `priority: 0` 保留给 `full-graph`；作者写 `kind: full-graph` 或 `priority: 0` 一律编译失败；
- `full-graph` 固定排第一个快捷入口（§6.4）；
- `collection.yaml` 的 `defaultCanvasPresetKey`（当前 `full-graph`）必须解析到已编译预设。

### 决定五：坐标只属于 Canvas 预设，MethodChain 不带 ELK 坐标

`methodChainSchema` 没有 `layout` 字段，§6.4 的编译期 ELK 明确是"为每个**预设**运行"。方法链的
`steps` 顺序、`role`、`phases` 和 `branches` 已经完全决定了它的渲染布局，再存一份坐标不增加信息，
只会给 Gate 2b 多一份必须逐字节稳定的产物。

E2 之后若确实需要坐标，是追加字段，不是返工。

### 决定六：布局身份用独立的 `layoutFingerprint`，不塞进 `publicationFingerprint`

`publicationFingerprint` 会流进逐书 identity ledger 的 manifest hash
（`computeBookManifestHash` 把它当输入）。一次布局配置微调与某本书的来源、摘录身份毫无关系，
让它 churn 全部逐书 manifest hash 是错误耦合。

`layoutFingerprint` 写进 `knowledge-canvas.json`——它governs 的就是那份产物，改了就在那份产物的
diff 里可见。覆盖：ELK 版本、四套 layout 配置对象、固定节点尺寸常量、取整规则。

但 `COMPILER_PUBLICATION_VERSION` 要从 `1.0.0` 升到 `1.1.0`：D2 确实改变了既有产物形状
（book runtime 增 `canvas`、`index.json` 的 `presentationCount` 不再恒为 0、overview 增推荐字段、
账本增 `presentations` 与 `items`）。Gate 2a 报告里记录的 `publicationFingerprint` 由此成为历史值，
**不回改那份报告**，新值记进 Gate 2b 报告。

### 决定七：方法链的每一段顺序都必须有已编译的边背书，分支也不例外

这是 D1 决定七在链路层的同一条原则。`transitions` 与 `branches[].edgeKeys` 都是 `.default([])`，
Schema 允许"有 steps 没 transitions"——那样渲染出来的先后顺序就是编译器按数组位置编的，正是
D1 拒绝过的"编译器凭结构猜语义"。

Compiler 必须要求：

| 检查 | 为什么不能省 |
|---|---|
| 每条 transition 的 `edgeKey` 解析到真实边 | 悬空引用 |
| **该边的两个端点与 transition 的 `from`/`to` 一致** | 只检查存在性，会让一条完全无关的边为一段顺序背书 |
| 主链每个非入口步骤都能从某个 `entryNodeKeys` 经 transitions 到达 | §6.6.2「无法证明前后依赖的节点不进入该链路」 |
| 分支从 `fromNodeKey` 起每一对相邻节点都有边覆盖 | 分支顺序同样是语义主张 |
| 有 `phases` 时每个**步骤**节点恰好属于一个阶段 | 漏掉的步骤会在 UI 里凭空消失；分支节点不强制入阶段 |

### 决定八：每个运行时节点在每个预设里都必须有一个分组和一个坐标

V1 预设保留完整节点集（§6.4「聚焦只改变视觉权重，不删除节点或边」），所以 `positions` 的条目数
必须**等于** `nodes.length`，不是"≥聚焦节点数"。写成 `>=` 的断言会让漏算静默通过。

未进语义分组的节点由 Compiler 归入系统上下文分组，默认 placement 按预设 kind：

| kind | 默认 `ungrouped.placement` | ai_synthesis 覆盖 |
|---|---|---|
| `full-graph` | `context-periphery` | `below-convergence` |
| `common-question` | `side-column` | `below-convergence` |
| `layered` | `trailing-band` | — |
| `multi-perspective` | `context-periphery` | — |
| `local-bridge` | `context-periphery` | — |

运行时分组必须使用 Collection 内全局唯一的 `id`，不能只保留书内局部 `key`。Book Map 主题
运行时 ID 由 scoped ref 确定性派生，例如 `advantage/preparation`；系统分组使用保留前缀，
例如 `system/context/local-bridge`。运行时结构为
`{id, key, bookKey, parentGroupId, title, summary?, order, nodeIds, kind, placement}`：

- `key` 只用于显示和诊断，不能作为 React Flow group id；
- `bookKey` 在书籍容器与 Book Map 主题组中存在，系统组为 `null`；
- `parentGroupId` 表达书籍容器 → Book Map 主题的父子关系；
- `full-graph` 输出每本书一个 `kind=book` 容器，并把该书主题组放在容器内，不能把不同书的
  同名主题扁平化；
- `kind=book` 是纯结构容器，`nodeIds: []`；知识节点只放在叶子主题组或系统组中，因此
  “每个节点恰好归入一组”统计时不重复计算父容器；
- 前端不再从 `groupRefs` 反查 Book Map（§7.2「前端不解析 Agent scoped ref」）。

`kind` 取 `semantic | book | context | convergence`。

### 决定九：`dimNonFocus`、`fitNodeIds`、`fitPadding` 由确定性规则派生

- `dimNonFocus = focusNodeIds.length > 0`——完整全景没有固定核心，取 false，与 §6.4「完整全景没有
  固定核心时，用户聚焦可以独立决定强调集合」一致；
- `fitNodeIds = focusNodeIds` 非空时取它，否则取全部节点；
- `fitPadding` 是常量 `48`；
- 运行时**不**保存 `defaultViewport`（§6.4 明文），客户端按 `fitNodeIds` 自己 `fitView`。

Agent 写这三个字段一律编译失败：它们是 Compiler 输出（§6.4「`positions`、`fitNodeIds` 和
`fitPadding` 只存在于 Compiler 输出，不由 Agent 编写」）。

### 决定十：预设集合的确定性约束

- Canvas 预设总数 ≤ **8**（§6.4）；方法链不占这个额度；
- 恰好一个 `full-graph`；
- authored Canvas preset 的 `key` 跨文件唯一；
- **展示 key 在一个 Collection 内全局唯一**：Compiler 必须把合成的 `full-graph`、全部 authored
  Canvas presets 与全部 MethodChains 放进同一个命名空间检查，防止 view index、路由和
  `publishedKeys.presentations` 覆盖；
- `priority` 允许相同；确定顺序固定为 `(priority ASC, key ASC)`，不能把 Agent 不需要表达的
  唯一性变成额外负担；
- `quickAccess` 由 Compiler 按上述稳定顺序取前 5 并强制 `full-graph` 第一，E2 不再自己算；
- 方法链 key 不得是 `overview` 或 `index`——它们会拼进
  `dist/data/collections/<routeKey>/views/<key>.json`，与 D1 已有的 `views/overview.json` 和
  Task 9 的 `views/index.json` 撞路径。

### 决定十一：`views/overview.yaml` 接入语义推荐排序，兑现 D1 决定三的欠账

D1 决定三写得很明确：`views/overview.json` 的 `connections` 按 `connectionKey` 字典序，
"语义排序在 D2 编译 `views/overview.yaml` 时接入"，并且"E1 也**不能**把前 N 条叫「推荐关联」"。

D2 的做法：`connections` 数组**保持字典序**（字节稳定、可解释），另加一个 Agent 排序的
`recommendedConnectionKeys`。有跨书连接的正式 Collection 必须提供 `views/overview.yaml`；没有
连接时该数组为 `[]`，与既有的 `connections: []`「暂无关联」状态一致。

同时补上 §6.5 要求但今天没人检查的那条：`connections.yaml` 里可选的 `recommendedPresetKey`
必须解析到已编译的预设 key 或方法链 key。

### 决定十二：单书 Canvas 只用显式书内关系；advantage 现在是零边，那就是零边

`bookRuntimeSchema` 增可选 `canvas` 块（`layout`、`positions`、`fitNodeIds`、`fitPadding`），
分组沿用 Book Map 主题。`advantage` 目前没有任何书内关系，它的单书画布就是按主题分组的节点
排布、没有连线——**不**按主题顺序或 `itemRefs` 顺序补线（§14 与 §6.3 都是明文；Gate 2a 报告
已经把这条记成已知边界）。

### 决定十三：`elkjs` 只进 Compiler，并且必须补 EPL-2.0 归属

`elkjs@0.12.0`，license `EPL-2.0 OR GPL-3.0-or-later`，选 EPL-2.0。

- 装进 `packages/compiler/package.json`，**不**装进 `packages/web`（§6.4「V1 浏览器 bundle
  不包含 ELK」）。加一条测试读 `packages/web/package.json` 断言它不在任何依赖里；
- 用 `elkjs/lib/elk.bundled.js`，不起 Web Worker；
- `THIRD-PARTY-NOTICES.md` 增一条 EPL-2.0 归属（仓库已有 `licenses/` 目录的先例）。

确定性护栏：固定节点尺寸常量（**不做文本测量**，测量结果依赖字体与平台）、按 id 排序喂给 ELK、
坐标 `Math.round` 取整（并断言结果是整数、不出现 `-0`）、每种 layout 一个固定配置对象。

### 决定十四：把 `compile e1` 改名为 `compile staging`

D2 之后这条命令同时产出 E1 与 E2 的数据，`e1` 这个名字会误导下一个执行者以为还有一条 `e2`。
改名代价是三处调用点（`compile/cli.test.ts`、`compile/determinism.test.ts`、
`parser/tests/test_rebuild_determinism.py`）加文档。**不留 alias**——这是一条刚出现的内部命令，
P0-F 的 `build` 会替换它，留一个别名只是给两条路径都留下维护义务。

Gate 2a 报告里写的 `.work/staging/e1` 是历史记录，不回改。

### 决定十五：不新增语义门禁，但视图策展要有自检清单与"没做什么"的书面结论

Gate 2b 的三条判据都是机械的（逐字节坐标、跨预设身份一致、无悬空引用），规格没有要求第二个
Gate 1，不要发明一个。

但预设与方法链的编写是语义行为。因此：

- `docs/agent/curation-workflow.md` 加一节视图自检；
- 正式 Demo 必须**书面记录哪几种预设没有生成、为什么**。§2.3「不强迫建立共同问题」和 §6.6.3
  「Agent 无法证明层级顺序时，只在 Collection 概览保留主题覆盖」要求这个结论被写下来，而不是
  靠 Agent 凑够五种。凑齐五种预设和"为了达到类型分布要求而错误标注关系"是同一种失败。

对当前 24 个节点、1 条书内边、4 条跨书边的真实数据，先验判断是：

| kind | 可行性 |
|---|---|
| `full-graph` | 必然可行（Compiler 合成） |
| `local-bridge` | 可行，4 条跨书边各自是一座桥；advantage 侧没有书内边，上下文只能是空——这是诚实结果，不许补造 |
| `method-chain` | 可行且零新增策展：Gate 1 记录的可执行路径正好 3 节点 2 转移，两段都有已编译的边 |
| `common-question` | 需要一次真实回源判断 + 一个综合节点 |
| `multi-perspective` | 需要一次真实回源判断（两书是否在用并列框架解释同一对象） |
| `layered` | 先验判断**很可能不成立**——两书之间没有尺度、包含或约束顺序 |

Task 12 的验收不是"生成了 N 个预设"，而是"每一种没生成的 kind 都写下了不成立的理由"。

---

## Task 列表

| # | Task | 规格依据 |
|---|---|---|
| 1 | D2 fixture：覆盖五种预设与方法链的合成数据 | §14 fixture 规则 |
| 2 | Collection 综合节点策展合同 | §6.6.1、§7.2、§7.4 |
| 3 | 视图策展加载与 scoped ref 类型解析 | §7.2 Collection scoped ref |
| 4 | Canvas 预设分组规范化与系统分组落位 | §6.4 分组数据合同 |
| 5 | 编译期 ELK 布局与确定性坐标 | §6.4 编译期布局 |
| 6 | `full-graph` 合成与预设集合约束 | §6.4 画布预设 |
| 7 | MethodChain 运行时编译 | §6.6.2 |
| 8 | 单书 Canvas 预设 | §6.3、P0-D2 bullet 2 |
| 9 | `views/index.json`、`presentationCount` 与账本 presentations | §6.5、§6.6、§7.2 |
| 10 | `views/overview.yaml` 语义推荐排序 | §6.2、§6.5 |
| 11 | 输出接线、分区复核与命令改名 | §8.7、§10.1 |
| 12 | 正式视图策展与工作流自检 | §2.3、§6.6.3、§6.6.4 |
| 13 | 布局与视图确定性测试 | Gate 2b |
| 14 | Gate 2b 端到端验收 | Gate 2b |

Task 1–11 全部在 fixture 上完成，不碰 `curation/`。Task 12 才写正式策展。

---

## Task 1：D2 fixture

**Files:**
- Create: `fixtures/ui/views/fixture.json`
- Create: `fixtures/ui/views/compiled/books/views-alpha/{manifest,chapters,anchors}.json` + `paragraphs.jsonl`
- Create: `fixtures/ui/views/compiled/books/views-beta/{manifest,chapters,anchors}.json` + `paragraphs.jsonl`
- Create: `fixtures/ui/views/curation/books/views-alpha/{book-map.yaml,anchors.lock.json}`
- Create: `fixtures/ui/views/curation/books/views-beta/{book-map.yaml,anchors.lock.json}`
- Create: `fixtures/ui/views/curation/collections/views-collection--f00002/{collection.yaml,connections.yaml}`
- Create: `packages/compiler/src/load-fixture.views.test.ts`

目标形状（后续每个 Task 都靠它写失败测试）：

```text
views-alpha  6 items / 2 themes / 2 书内 relations（followed_by 链）
views-beta   6 items / 2 themes / 2 书内 relations（followed_by 链）
connections  3 条跨书关系
             authority-to-decision-chain      knowledge_to_action
             power-vs-standards               different_levels
             asymmetry-supports-interests     supports
合计         12 个书内节点 + 4 条书内边 + 3 条跨书边
```

- [ ] **Step 1: 写 fixture 形状测试**

`packages/compiler/src/load-fixture.views.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { loadFixture } from "./load-fixture.js";

const FIXTURE = "fixtures/ui/views";

describe("D2 views fixture", () => {
  it("carries two books that each have their own internal relations", async () => {
    /** local-bridge 的上下文与单书 Canvas 都需要真实书内边；minimal 只有一本书有边。 */
    const fixture = await loadFixture(FIXTURE);
    for (const book of fixture.books) {
      expect(book.bookMap.relations.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("carries at least two cross-book connections so a bridge can hold more than one core edge", async () => {
    const fixture = await loadFixture(FIXTURE);
    expect(fixture.connections.connections.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps every item in exactly one theme so book-structure grouping covers all nodes", async () => {
    const fixture = await loadFixture(FIXTURE);
    for (const book of fixture.books) {
      const themed = book.bookMap.themes.flatMap((theme) => theme.itemRefs);
      expect(themed.slice().sort()).toEqual(book.bookMap.items.map((item) => item.key).sort());
    }
  });

  it("leaves the minimal fixture untouched", async () => {
    /** minimal 是 §14 的最小数据合同底线，D1 有一批断言按它的精确数量写死。 */
    const minimal = await loadFixture("fixtures/ui/minimal");
    expect(minimal.books.flatMap((book) => book.bookMap.items)).toHaveLength(4);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -w @bkg/compiler -- load-fixture.views`
Expected: FAIL，`fixtures/ui/views/fixture.json` 不存在。

- [ ] **Step 3: 写 fixture 数据**

按 `fixtures/ui/minimal` 的写法照抄结构，哈希用占位值（`b1b1b1…` / `c1c1c1…` 形态）。
`loadFixture` 不做锚点身份重算，但 `validateBookPackageConsistency` 仍要求：

- 全书 `paragraphOrder` 从 1 连续且唯一（跨章节也不能重复）；
- `chapters.json` / `anchors.json` / `paragraphs.jsonl` 三个文件的 `chapterKey` 一致；
- 章节 `anchorIds` 引用的锚点都存在且都有对应段落。

每本书 2 章、约 8 段、6 个 source label（每个 item 一个来源，为摘录预算留余量——见
`curation-workflow.md` §2）。`quoteHint` 必须是对应段落文本的连续子串，`buildSourceSpans` 会检查。

`anchors.lock.json` 每条 entry 的 `migration.status` 取 `unchanged`，`anchorOutcomes` 逐 anchor
对齐 `confirmed.anchors`（`anchorLockEntrySchema` 会校验条数与顺序）。

节点/主题/关系建议取值：

```yaml
# views-alpha
themes: alpha-diagnosis[detect-stall, verify-authority, preserve-room]
        alpha-power[perceived-power, information-asymmetry, concession-tactics]
relations: detect-before-verify   (followed_by  detect-stall → verify-authority)
           verify-before-preserve (followed_by  verify-authority → preserve-room)

# views-beta
themes: beta-interests[distinguish-position, identify-interests, create-options]
        beta-structure[objective-standards, decision-chain, trust-and-conflict]
relations: position-before-interests (followed_by distinguish-position → identify-interests)
           interests-enable-options  (followed_by identify-interests → create-options)
```

`nodeTypeSchema` 里**没有** `judgment`；判断类节点用 `claim` 或 `condition`。

- [ ] **Step 4: 运行确认通过**

Run: `npm test`
Expected: 全部通过，新增 4 tests；`minimal` 相关的既有断言一条都没变。

- [ ] **Step 5: 提交**

```bash
git add fixtures/ui/views packages/compiler/src/load-fixture.views.test.ts
git commit -m "test(compiler): add a synthetic fixture that can exercise canvas presets and method chains"
```

---

## Task 2：Collection 综合节点策展合同

**Files:**
- Create: `packages/schema/src/collection-synthesis.ts`
- Create: `packages/schema/src/collection-synthesis.test.ts`
- Create: `packages/compiler/src/synthesis-nodes.ts`
- Create: `packages/compiler/src/synthesis-nodes.test.ts`
- Create: `fixtures/ui/views/curation/collections/views-collection--f00002/synthesis.yaml`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/compiler/src/compile-input.ts`
- Modify: `packages/compiler/src/load-fixture.ts`
- Modify: `packages/compiler/src/curation/load-curation.ts`
- Modify: `packages/compiler/src/curation/fingerprint.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-overview.test.ts`
- Modify: `packages/compiler/src/identity-ledger.ts`

- [ ] **Step 1: 写 Schema 失败测试**

```ts
const synthesis = {
  items: [
    {
      key: "combined-authority-playbook",
      type: "method",
      title: "先核验权限再进入真实决策链",
      summary: "两本书的做法组合后覆盖了从识别权限缺口到接触真正决策者的完整动作。",
      titleSource: "curated_label",
      supportedBy: ["views-alpha/verify-authority", "views-beta/decision-chain"],
    },
  ],
};

describe("collectionSynthesisSchema", () => {
  it("accepts a collection-level synthesis item", () => {
    expect(collectionSynthesisSchema.parse(synthesis)).toBeTruthy();
  });

  it("has no provenance field — collection synthesis is always ai_synthesis", () => {
    /** 让 Agent 写 provenance 就等于允许它写 author_explicit，而它没有资格代表作者。 */
    const bad = { items: [{ ...synthesis.items[0]!, provenance: "author_explicit" }] };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("has no sourceRefs field — a synthesis node's evidence is its supporting nodes", () => {
    const bad = { items: [{ ...synthesis.items[0]!, sourceRefs: ["views-alpha/x"] }] };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("requires at least two supporting nodes", () => {
    const bad = { items: [{ ...synthesis.items[0]!, supportedBy: ["views-alpha/verify-authority"] }] };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a supporting ref in the reserved collection scope", () => {
    /** 综合节点不能由另一个综合节点支持——那不是跨来源综合，是自证。 */
    const bad = {
      items: [{ ...synthesis.items[0]!, supportedBy: ["collection/other", "views-beta/decision-chain"] }],
    };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("defaults to an empty item list so a collection without synthesis needs no file", () => {
    expect(collectionSynthesisSchema.parse({}).items).toEqual([]);
  });
});
```

Compiler 侧（`synthesis-nodes.test.ts`）：

```ts
  it("derives synthesis node ids from the collection id, not from a book", async () => {
    const nodes = buildSynthesisNodes(input);
    expect(nodes[0]!.id).toBe(deriveNodeId(input.collection.id, "combined-authority-playbook"));
    expect(nodes[0]!.bookKey).toBeNull();
    expect(nodes[0]!.provenance).toBe("ai_synthesis");
    expect(nodes[0]!.sourceKeys).toEqual([]);
  });

  it("rejects support that does not span two different books", () => {
    /** Schema 只数长度：两个 ref 全来自同一本书能过 Schema，但那不是跨来源综合。 */
    expect(() => buildSynthesisNodes(inputWithSingleBookSupport())).toThrow(/两本不同书/);
  });

  it("rejects support pointing at a node that does not exist", () => {
    expect(() => buildSynthesisNodes(inputWithDanglingSupport())).toThrow(/supportedBy/);
  });

  it("keeps theme coverage limited to book-owned nodes", async () => {
    /** 综合节点不属于任何 Book Map 主题；D1 的 "covered === data.nodes.length" 断言必须改写，
        否则加一个综合节点就会让它失败，而失败原因看起来像 overview 漏算。 */
    const overview = buildOverview(input, data);
    const covered = overview.themeCoverage.reduce((total, theme) => total + theme.nodeCount, 0);
    expect(covered).toBe(data.nodes.filter((node) => node.bookKey !== null).length);
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现 Schema**

```ts
/**
 * Collection 级综合 item。provenance 恒为 ai_synthesis，不由 Agent 声明——
 * 让它可写就等于允许它写 author_explicit，而 Collection 层没有资格代表任何一位作者。
 * 也没有 sourceRefs：综合判断的依据是 supportedBy 指向的书内节点及其来源（决定三）。
 */
const synthesisItemSchema = z
  .object({
    key: semanticKeySchema,
    type: nodeTypeSchema,
    title: z.string().min(1),
    summary: summarySchema,
    /** Collection 综合节点不是任何作者的原术语，标题只能是策展命名。 */
    titleSource: z.literal("curated_label"),
    supportedBy: z.array(bookScopedNodeRefSchema).min(2, "综合节点必须由至少两个书内节点支持"),
  })
  .strict();

export const collectionSynthesisSchema = z
  .object({ items: z.array(synthesisItemSchema).default([]) })
  .strict()
  .superRefine((file, ctx) => { /* key 唯一 */ });
```

`bookScopedNodeRefSchema` 复用 `refs.ts` 已有的 `scopedGroupRefSchema` 正则思路：显式排除
`collection/` 前缀。加进 `refs.ts` 并导出，不在本文件重写正则。

- [ ] **Step 4: 实现 Compiler 侧并接线**

`buildSynthesisNodes(input)` 返回 `KnowledgeNode[]`；`buildDistData` 在书内节点之后 push 它们，
然后照旧走 `assertNodeSourceKeysResolve` 和 `assertNoIdCollisions`（综合节点也要进碰撞检查）。

`supportedBy` 存运行时 nodeId，不存 scoped ref（§7.2「运行时 JSON 的对应字段统一使用 `*Ids`」）。
同时由 Compiler 生成 `supportLinks` 布局/渲染投影；投影只进入
`knowledge-canvas.json`，不进入 `edges.json` 或任何边身份账本。增加负例测试：
`titleSource: author_term` 必须被 Schema 拒绝。

其余接线：

| 文件 | 改动 |
|---|---|
| `compile-input.ts` | `CompileInput` 增 `synthesis: CollectionSynthesis`；两个 adapter 各自填。shape-parity 测试会强制同步 |
| `load-fixture.ts` / `load-curation.ts` | 读 `synthesis.yaml`；文件不存在 → `{ items: [] }`（不是错误） |
| `curation/fingerprint.ts` | `computeCurationFingerprint` 纳入 `synthesis`，否则改综合节点不改指纹 |
| `identity-ledger.ts` | Collection 级 `items` 改为 `buildScope("collection 的综合 items", …)`；删掉"恒为空"注释 |

- [ ] **Step 5: 运行确认通过**

Run: `npm test`
Expected: 全部通过。Schema 侧新增 6 tests、Compiler 侧新增 4 tests，`emit-overview.test.ts` 改 1 条。

- [ ] **Step 6: 提交**

```bash
git add packages/schema/src packages/compiler/src fixtures/ui/views
git commit -m "feat(compiler): compile collection-level synthesis nodes from curated support links"
```

---

## Task 3：视图策展加载与 scoped ref 类型解析

**Files:**
- Create: `packages/schema/src/view-curation.ts`
- Create: `packages/schema/src/view-curation.test.ts`
- Create: `packages/compiler/src/views/load-views.ts`
- Create: `packages/compiler/src/views/load-views.test.ts`
- Create: `packages/compiler/src/views/resolve-refs.ts`
- Create: `packages/compiler/src/views/resolve-refs.test.ts`
- Create: `fixtures/ui/views/curation/collections/views-collection--f00002/views/*.yaml`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/compiler/src/compile-input.ts`
- Modify: `packages/compiler/src/load-fixture.ts`
- Modify: `packages/compiler/src/curation/load-curation.ts`
- Modify: `packages/compiler/src/curation/fingerprint.ts`

`views/*.yaml` 用 `type` 做 discriminated union，四种取值直接对应规格的四段示例：

| `type` | 产出 | 规格 |
|---|---|---|
| `canvas-preset` | 1 个 Canvas 预设 | §6.6.3、§6.6.4 |
| `local-bridges` | N 个 `kind=local-bridge` 预设 | §6.6.5 |
| `method-chain` | 1 条方法链 | §6.6.2 |
| `overview` | 概览推荐排序（Task 10） | §6.2 |

- [ ] **Step 1: 写失败测试**

```ts
describe("viewCurationFileSchema", () => {
  it("accepts each of the four view file types", () => { /* 四种各 parse 一次 */ });

  it("rejects an author-written full-graph preset", () => {
    /** 决定四：full-graph 由 Compiler 合成；抄一份主题清单只会和 Book Map 漂移。 */
    const bad = { type: "canvas-preset", ...preset, kind: "full-graph" };
    expect(viewCurationFileSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects compiler-owned layout fields written by the agent", () => {
    /** §6.4：positions / fitNodeIds / fitPadding 只存在于 Compiler 输出。 */
    for (const field of ["positions", "fitNodeIds", "fitPadding", "dimNonFocus"]) {
      expect(viewCurationFileSchema.safeParse({ ...file, [field]: {} }).success).toBe(false);
    }
  });

  it("rejects priority 0, which is reserved for the synthesized full-graph preset", () => {
    expect(viewCurationFileSchema.safeParse({ ...file, priority: 0 }).success).toBe(false);
  });
});
```

`load-views.test.ts`：

```ts
  it("reads view files in filename order so the artifact is byte-stable", async () => {
    const views = await loadViews(FIXTURE, ROUTE);
    expect(views.sourceFiles).toEqual(views.sourceFiles.slice().sort());
  });

  it("treats a missing views directory as no views, not as an error", async () => {
    /** fixtures/ui/minimal 没有 views/；D1 的全部断言必须继续通过。 */
    const views = await loadViews("fixtures/ui/minimal", "fixture-collection--f00001");
    expect(views.presets).toEqual([]);
    expect(views.methodChains).toEqual([]);
  });

  it("rejects the same preset key declared in two files", async () => {
    await expect(loadViews(...duplicateKeyWorkspace)).rejects.toThrow(/预设 key 重复/);
  });

  it("rejects a method chain key that would collide with a reserved runtime file", async () => {
    /** views/<key>.json 会和 views/overview.json、views/index.json 撞路径。 */
    for (const key of ["overview", "index"]) {
      await expect(loadViews(...workspaceWithChainKey(key))).rejects.toThrow(/保留/);
    }
  });
```

`resolve-refs.test.ts`：

```ts
  it("names the field and the view when a node ref cannot be resolved", () => {
    expect(() => resolveNodeRefs(...)).toThrow(
      /预设 layered 的 grouping.groups\[institution\].nodeKeys 引用的节点不存在/,
    );
  });

  it("rejects a syntactically valid edge ref placed in a node field", () => {
    /** §7.2：引用对象类型与字段必须匹配。四个 ref schema 语法相同，只有解析器能区分。 */
    expect(() => resolveNodeRefs(...withEdgeRefInNodeField)).toThrow(/不是节点/);
  });

  it("rejects an unknown scope even when the local key exists in some book", () => {
    expect(() => resolveNodeRefs(...withUnknownScope)).toThrow(/scope/);
  });

  it("rejects a group ref in the reserved collection scope", () => {
    expect(() => resolveGroupRefs(...withCollectionGroupRef)).toThrow(/书籍 scope/);
  });

  it("rejects a highlight edge ref pointing at a synthesis support link", () => {
    /** 决定三：supportedBy 不是 KnowledgeEdge；静默接受会让 E2 去找一条不存在的边。 */
    expect(() => resolveEdgeRefs(...withSynthesisSupportRef)).toThrow(/KnowledgeEdge/);
  });
```

- [ ] **Step 2: 运行确认失败** → Run: `npm test`

- [ ] **Step 3: 实现**

`resolve-refs.ts` 是本阶段所有引用解析的唯一入口，签名统一带上下文串：

```ts
export type RefIndex = {
  readonly nodeIdByRef: ReadonlyMap<string, string>;
  readonly edgeIdByRef: ReadonlyMap<string, string>;
  readonly groupByRef: ReadonlyMap<string, { bookKey: string; theme: BookMapTheme }>;
};

/** 不用非空断言：断言错了会静默产出 undefined，然后被写盘前的 Schema 拦下，
 *  但错误信息会指向 Schema 而不是指向那条引用错的视图字段。 */
export function resolveNodeRef(index: RefIndex, ref: string, context: string): string;
```

`edgeIdByRef` 的 key：书内边用 `<bookKey>/<relationKey>`，跨书边用 `collection/<connectionKey>`
（§7.2 的示例就是这两种形态）。

- [ ] **Step 4: 运行确认通过 / 提交**

```bash
git add packages/schema/src packages/compiler/src fixtures/ui/views
git commit -m "feat(compiler): load view curation files and resolve scoped refs by object type"
```

---

## Task 4：Canvas 预设分组规范化与系统分组落位

**Files:**
- Create: `packages/schema/src/canvas-runtime.ts`
- Create: `packages/schema/src/canvas-runtime.test.ts`
- Create: `packages/compiler/src/views/grouping.ts`
- Create: `packages/compiler/src/views/grouping.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: 写失败测试**

```ts
describe("canvas runtime grouping", () => {
  it("puts every runtime node in exactly one group", () => {
    /** 决定八 + §6.4：Compiler 必须保证每个节点最终有一个语义分组或系统上下文分组。 */
    const groups = normalizeGrouping(preset, data);
    const placed = groups.flatMap((group) => group.nodeIds);
    expect(placed.slice().sort()).toEqual(data.nodes.map((node) => node.id).sort());
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("takes book-structure group titles from the book map, never from the preset", () => {
    /** §6.4：book-structure 不能在预设中复制或覆盖标题、概要和节点列表。 */
    const groups = normalizeGrouping(bookStructurePreset, data);
    expect(groups[0]!.title).toBe(bookMapTheme.title);
    expect(groups[0]!.kind).toBe("semantic");
  });

  it("keeps same-named themes from different books distinct and nested under book containers", () => {
    const groups = normalizeGrouping(fullGraphWithDuplicateThemeKeys, data);
    const themes = groups.filter((group) => group.key === "preparation");
    expect(themes.map((group) => group.id).sort()).toEqual(
      ["advantage/preparation", "harvard/preparation"],
    );
    expect(themes.every((group) => group.parentGroupId !== null)).toBe(true);
    expect(new Set(groups.map((group) => group.id)).size).toBe(groups.length);
  });

  it("sends ungrouped nodes to the placement that matches the preset kind", () => {
    expect(contextGroupOf(normalizeGrouping(layeredPreset, data)).placement).toBe("trailing-band");
    expect(contextGroupOf(normalizeGrouping(radialPreset, data)).placement).toBe("context-periphery");
  });

  it("sends ai_synthesis nodes to the convergence area under the book answers", () => {
    /** §6.4：common-question 中 bookKey=null 的综合节点固定进入 below-convergence。 */
    const groups = normalizeGrouping(commonQuestionPreset, dataWithSynthesis);
    const convergence = groups.find((group) => group.kind === "convergence")!;
    expect(convergence.nodeIds).toEqual([synthesisNodeId]);
    expect(convergence.placement).toBe("below-convergence");
  });

  it("rejects a node listed in two custom groups", () => {
    expect(() => normalizeGrouping(presetWithDuplicateNode, data)).toThrow(/重复归组/);
  });

  it("rejects book-columns naming a book that is not in the collection", () => {
    expect(() => normalizeGrouping(presetWithForeignBook, data)).toThrow(/bookKeys/);
  });
});
```

- [ ] **Step 2: 运行确认失败** → Run: `npm test -w @bkg/schema && npm test -w @bkg/compiler`

- [ ] **Step 3: 实现**

`canvasRuntimeGroupSchema`：

```ts
const canvasRuntimeGroupSchema = z
  .object({
    /** Collection 内全局唯一；React Flow 与 ELK 使用它，不使用书内局部 key。 */
    id: z.string().min(1),
    key: semanticKeySchema,
    bookKey: bookKeySchema.nullable(),
    parentGroupId: z.string().min(1).nullable(),
    title: z.string().min(1),
    summary: z.string().min(1).optional(),
    order: z.number().int().positive(),
    kind: z.enum(["semantic", "book", "context", "convergence"]),
    /** 系统生成的分组才有 placement；语义分组为 null。 */
    placement: ungroupedPlacementSchema.nullable(),
    /** book 容器为空；semantic/context/convergence 叶子组至少一个节点。 */
    nodeIds: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine((group, ctx) => {
    if (group.kind === "book" && group.nodeIds.length !== 0) {
      ctx.addIssue({ code: "custom", message: "书籍容器不能直接持有知识节点" });
    }
    if (group.kind !== "book" && group.nodeIds.length === 0) {
      ctx.addIssue({ code: "custom", message: "叶子分组至少包含一个知识节点" });
    }
  });
```

`normalizeGrouping` 的三条分支加系统分组，`order` 连续从 1 开始，系统分组永远排在语义分组之后
（上下文区在外围，不与语义分组争位置）。空的系统分组不输出；只有 `kind=book` 的结构容器允许
`nodeIds: []`。
`full-graph` 先生成书籍容器，再把主题组挂到对应书籍容器；其他 preset kind 是否使用书籍容器
由 grouping 类型决定。Compiler 必须校验 group `id` 全局唯一、`parentGroupId` 可解析且无环。

- [ ] **Step 4: 运行确认通过 / 提交**

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): normalize canvas preset grouping and place ungrouped nodes deterministically"
```

---

## Task 5：编译期 ELK 布局与确定性坐标

**Files:**
- Create: `packages/compiler/src/views/layout-config.ts`
- Create: `packages/compiler/src/views/layout.ts`
- Create: `packages/compiler/src/views/layout.test.ts`
- Modify: `packages/compiler/package.json`（`elkjs@0.12.0`）
- Modify: `package-lock.json`
- Modify: `eslint.config.js`（Web 禁止导入 `elkjs`）
- Modify: `THIRD-PARTY-NOTICES.md`
- Create: `licenses/elkjs-LICENSE.md`

- [ ] **Step 1: 先做一次 ELK 探针，再写模块**

这一步不是可选的。`org.eclipse.elk.radial` 要求输入是树；多视角预设的分组之间**没有**
KnowledgeEdge（§6.6.4「中心主题和普通辐射线只负责组织视图，不表示 KnowledgeEdge」），
所以 group 层是一张无边图，radial 很可能直接拒绝或退化。先验证再实现，不要写完才发现。

```bash
npm i -w @bkg/compiler elkjs@0.12.0
```

写一个临时探针（放 scratchpad，不提交），对四套配置各跑两次并 diff：

```ts
import ELK from "elkjs/lib/elk.bundled.js";   // 不起 Web Worker
const elk = new ELK();
// 层级图：root(kind 算法) → group 容器(layered) → 固定尺寸节点
```

需要确认三件事，并把结论写进 `layout-config.ts` 的注释：

1. 四套算法都接受本项目的输入形状；
2. 同一输入两次 `layout()` 的坐标逐字段相同；
3. 子节点坐标是**相对父容器**的，需要累加父偏移换算成绝对坐标。

如果 radial 不接受无边的 group 层：加一个合成中心节点，给每个 group 连一条边，让它成为星形树。
中心节点**不**进 `positions`、不进 `nodes.json`、不能作为任何边的端点；它的坐标作为
`centerPosition` 输出给多视角渲染器（中心主题是布局元数据，不是 KnowledgeNode）。
若仍不可用，退到 `elk.algorithm: "stress"` + `elk.randomSeed: "1"`，并把这个选择记进
`layoutFingerprint`。

- [ ] **Step 2: 写失败测试**

```ts
  it("gives every node in every preset an integer coordinate", async () => {
    const laid = await layoutPreset(preset, groups, data);
    expect(Object.keys(laid.positions)).toHaveLength(data.nodes.length);
    for (const point of Object.values(laid.positions)) {
      expect(Number.isInteger(point.x)).toBe(true);
      expect(Number.isInteger(point.y)).toBe(true);
      // -0 会在 canonical JSON 里序列化成 "-0"，两台机器上可能不一致
      expect(Object.is(point.x, -0)).toBe(false);
    }
  });

  it("returns identical coordinates for a repeated layout of the same input", async () => {
    const [a, b] = await Promise.all([layoutPreset(...args), layoutPreset(...args)]);
    expect(a.positions).toEqual(b.positions);
  });

  it("does not measure text, so a longer title cannot move a node", async () => {
    /** 文本测量结果依赖字体与平台，会毁掉逐字节确定性。 */
    const long = await layoutPreset(preset, groups, dataWithVeryLongTitles);
    const short = await layoutPreset(preset, groups, data);
    expect(long.positions).toEqual(short.positions);
  });

  it("changes the layout fingerprint when a layout option changes", async () => {
    expect(computeLayoutFingerprint()).not.toBe(computeLayoutFingerprint({ nodeWidth: 300 }));
  });

  it("keeps elkjs out of the browser bundle", async () => {
    /** §6.4：V1 浏览器 bundle 不包含 ELK，也不在客户端重新计算知识布局。 */
    const web = JSON.parse(await readFile("packages/web/package.json", "utf8"));
    const deps = { ...web.dependencies, ...web.devDependencies };
    expect(Object.keys(deps)).not.toContain("elkjs");
  });

  it("forbids web source files from importing elkjs even when npm hoists it", async () => {
    /** 只查 package.json 不够：workspace hoisting 仍可能让 Web 源码解析到未声明依赖。 */
    expect(await findRestrictedWebImports("elkjs")).toEqual([]);
  });

  it("uses a preset-specific layout graph instead of feeding every edge with equal weight", async () => {
    const graph = buildLayoutGraph(localBridgePreset, groups, data);
    expect(graph.primaryEdgeIds).toEqual(localBridgePreset.highlightEdgeIds);
    expect(graph.contextEdgeIds.every((id) => !graph.primaryEdgeIds.includes(id))).toBe(true);
  });
```

- [ ] **Step 3: 实现 `layout-config.ts`**

```ts
/** 固定节点尺寸：编译期不做文本测量（见测试）。卡片显示标题 + 最多两行概要（§6.3）。 */
export const NODE_SIZE = { width: 260, height: 96 } as const;
export const FIT_PADDING = 48;
export const ELK_VERSION = "0.12.0";

/** 每种 layout 一个固定配置对象。改这里必须改 layoutFingerprint（决定六）。 */
export const ROOT_LAYOUT_OPTIONS = { /* containers / columns / vertical-bands / radial */ } as const;
export const GROUP_LAYOUT_OPTIONS = { /* 组内统一 layered */ } as const;
```

`layout.ts`：喂给 ELK 前按 id 排序节点与边；坐标 `Math.round` 并用 `x + 0` 消掉 `-0`；
`computeLayoutFingerprint()` 用 `hashCanonical` 覆盖 `ELK_VERSION`、两组配置、`NODE_SIZE`、
`FIT_PADDING`、取整规则标识和 radial 的实际策略，前缀 `lay_`。

布局输入不能对所有 preset 无差别使用全局边集。新增 `buildLayoutGraph`，按 kind 生成确定性主布局边：

| kind | 主布局关系 | 其余节点与边 |
|---|---|---|
| `full-graph` | 全部书内边与跨书边 | 无降级 |
| `common-question` | 问题答案内部关系 + `supportLinks` 汇聚投影 | 非聚焦边作为弱约束 |
| `layered` | `highlightEdgeIds` + layer order 约束 | 非聚焦边作为弱约束 |
| `multi-perspective` | Compiler 合成中心到 group 的布局线 | KnowledgeEdge 只作弱约束，合成线不进入运行时 edges |
| `local-bridge` | `highlightEdgeIds` 为主布局边 | 上下文关系为次级约束，其他边不决定核心端点距离 |

“主/次级”必须落实为不同 ELK priority/weight 或分阶段布局，不能只成为注释。增加测试检查生成的
ELK graph，而不是对容易随 ELK 版本变化的像素距离做脆弱断言。

在 `packages/web` 的 ESLint 配置增加 `no-restricted-imports: ["elkjs", "elkjs/*"]`，并保留
package.json 守卫；两条共同兑现“浏览器 bundle 不包含 ELK”。

- [ ] **Step 4: 补归属**

`THIRD-PARTY-NOTICES.md` 增一条：`elkjs` 0.12.0，EPL-2.0（双许可中选 EPL-2.0），仅编译期依赖、
不进浏览器产物；许可证正文放 `licenses/elkjs-LICENSE.md`。

- [ ] **Step 5: 运行确认通过 / 提交**

```bash
git add package-lock.json packages/compiler eslint.config.js THIRD-PARTY-NOTICES.md licenses/elkjs-LICENSE.md
git commit -m "feat(compiler): compute canvas node coordinates with a pinned deterministic layout engine"
```

---

## Task 6：`full-graph` 合成与预设集合约束

**Files:**
- Create: `packages/compiler/src/views/emit-canvas.ts`
- Create: `packages/compiler/src/views/emit-canvas.test.ts`
- Modify: `packages/schema/src/canvas-runtime.ts`

- [ ] **Step 1: 写失败测试**

```ts
  it("synthesizes a full-graph preset from the book maps", async () => {
    const canvas = await buildCanvas(input, data);
    const full = canvas.presets[0]!;
    expect(full.kind).toBe("full-graph");
    expect(full.priority).toBe(0);
    expect(full.dimNonFocus).toBe(false);          // 决定九：没有固定核心
    expect(full.fitNodeIds).toHaveLength(data.nodes.length);
  });

  it("keeps every book-internal and cross-book edge in the full panorama", async () => {
    /** §14：完整全景保留每本书的完整逻辑骨架和全部跨书知识边。 */
    const canvas = await buildCanvas(input, data);
    const full = canvas.presets[0]!;
    expect(full.groups.flatMap((g) => g.nodeIds)).toHaveLength(data.nodes.length);
    expect(full.layoutEdgeIds.slice().sort()).toEqual(data.edges.map((edge) => edge.id).sort());
  });

  it("puts full-graph first and marks at most five quick-access presets", async () => {
    const canvas = await buildCanvas(inputWithSevenAuthoredPresets, data);
    expect(canvas.presets.filter((preset) => preset.quickAccess)).toHaveLength(5);
    expect(canvas.presets[0]!.kind).toBe("full-graph");
    expect(canvas.presets[0]!.quickAccess).toBe(true);
  });

  it("rejects more than eight canvas presets", async () => {
    await expect(buildCanvas(inputWithEightAuthoredPresets, data)).rejects.toThrow(/最多 8/);
  });

  it("breaks equal-priority ties by key", async () => {
    const canvas = await buildCanvas(inputWithDuplicatePriority, data);
    const tied = canvas.presets.filter((preset) => preset.priority === 20);
    expect(tied.map((preset) => preset.key)).toEqual(
      tied.map((preset) => preset.key).slice().sort(),
    );
  });

  it("rejects a defaultCanvasPresetKey that no compiled preset answers to", async () => {
    await expect(buildCanvas(inputWithUnknownDefaultPreset, data)).rejects.toThrow(
      /defaultCanvasPresetKey/,
    );
  });

  it("orders presets by priority and key so the artifact is byte-stable", async () => {
    const canvas = await buildCanvas(input, data);
    expect(canvas.presets).toEqual(
      canvas.presets.slice().sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key)),
    );
  });
```

- [ ] **Step 2–4: 实现、运行、提交**

`knowledge-canvas.json` 形状：

```ts
export const knowledgePresentationSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    key: z.literal("knowledge-canvas"),
    type: z.literal("canvas"),
    routeKey: routeKeySchema,
    layoutFingerprint: z.string().regex(/^lay_[a-z0-9]+$/),
    presets: z.array(canvasRuntimePresetSchema).min(1).max(8),
  })
  .strict();
```

`canvasRuntimePresetSchema` 含 `key / kind / title / reason / priority / requiredForRelease /
subject? / groups / focusNodeIds / highlightEdgeIds / layoutEdgeIds / supportLinks / positions /
fitNodeIds / fitPadding / dimNonFocus / quickAccess / centerPosition?`，并用 superRefine 断言
`Object.keys(positions).length === 归组节点总数`。

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): synthesize the full panorama preset and enforce preset set limits"
```

---

## Task 7：MethodChain 运行时编译

**Files:**
- Create: `packages/schema/src/method-chain-runtime.ts`
- Create: `packages/schema/src/method-chain-runtime.test.ts`
- Create: `packages/compiler/src/views/emit-method-chain.ts`
- Create: `packages/compiler/src/views/emit-method-chain.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] **Step 1: 写失败测试**（决定七的五条逐一成测）

```ts
  it("resolves steps, transitions, branches and phases to runtime ids", async () => {
    const chain = buildMethodChain(chainCuration, input, data);
    expect(chain.steps.map((step) => step.nodeId)).toEqual(expectedNodeIds);
    expect(chain.transitions[0]!.edgeId).toBe(deriveEdgeId("views-alpha", "detect-before-verify"));
  });

  it("rejects a transition whose edge connects two other nodes", async () => {
    /** 只检查边存在，会让一条完全无关的边为一段顺序背书。 */
    expect(() => buildMethodChain(chainWithMismatchedEdge, input, data)).toThrow(/端点/);
  });

  it("rejects a step that no transition can reach from an entry node", async () => {
    /** §6.6.2：无法证明前后依赖的节点不进入该链路。 */
    expect(() => buildMethodChain(chainWithOrphanStep, input, data)).toThrow(/无法从入口节点到达/);
  });

  it("requires each adjacent pair in steps to have a matching directed transition", async () => {
    /** steps 是 UI 主序列；仅证明全图可达不能排除 [A,C,B] 与 A→B→C 的矛盾。 */
    expect(() => buildMethodChain(chainWithStepsOutOfTransitionOrder, input, data))
      .toThrow(/主链顺序/);
  });

  it("rejects duplicate steps, duplicate phase keys and main-branch node overlap", async () => {
    expect(() => buildMethodChain(chainWithDuplicateStep, input, data)).toThrow(/重复步骤/);
    expect(() => buildMethodChain(chainWithDuplicatePhaseKey, input, data)).toThrow(/阶段 key/);
    expect(() => buildMethodChain(chainWithMainBranchOverlap, input, data)).toThrow(/主链.*分支/);
  });

  it("requires an edge for every adjacent pair inside a branch", async () => {
    expect(() => buildMethodChain(chainWithUnbackedBranch, input, data)).toThrow(/分支/);
  });

  it("requires phases to cover every step exactly once, and lets branch nodes stay outside", async () => {
    expect(() => buildMethodChain(chainWithStepMissingFromPhases, input, data)).toThrow(/阶段/);
    expect(buildMethodChain(chainWithBranchNodesOutsidePhases, input, data)).toBeTruthy();
  });

  it("carries no coordinates — order, role and phase fully determine the rendering", () => {
    /** 决定五。多一份必须逐字节稳定的坐标不增加信息。 */
    const chain = buildMethodChain(chainCuration, input, data);
    expect(chain).not.toHaveProperty("positions");
  });
```

- [ ] **Step 2–4: 实现、运行、提交**

写入 `dist/data/collections/<routeKey>/views/<methodChainKey>.json`。

除决定七已有校验外，Compiler 还必须：

- 拒绝重复 `steps[].nodeKey`、重复 `entryNodeKeys`、重复 phase key；
- 拒绝同一节点同时作为主链步骤和分支节点；
- 要求 `steps` 每一对相邻节点都有方向一致的 transition；不允许只凭全图可达性决定 UI 顺序；
- 要求每条主链 transition 恰好服务一对相邻步骤，不接受额外的跳跃 transition；
- 分支 `edgeKeys` 与相邻节点对一一对应，不允许缺少、多余或重复背书边。

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): compile method chains with edge-backed ordering and branches"
```

---

## Task 8：单书 Canvas 预设

**Files:**
- Create: `packages/compiler/src/emit-book-canvas.ts`
- Create: `packages/compiler/src/emit-book-canvas.test.ts`
- Modify: `packages/schema/src/book-runtime.ts`
- Modify: `packages/schema/src/book-runtime.test.ts`
- Modify: `packages/compiler/src/emit-book-runtime.ts`

- [ ] **Step 1: 写失败测试**

```ts
  it("lays out a book's own nodes grouped by its book map themes", async () => {
    const [runtime] = await buildBookRuntimes(input, data);
    expect(Object.keys(runtime.canvas!.positions).sort()).toEqual(runtime.nodeIds.slice().sort());
  });

  it("still lays out a book that has no internal relations at all", async () => {
    /** 决定十二：advantage 现在是零边。零边的书必须能完整显示，不许补造顺序。 */
    const runtime = (await buildBookRuntimes(input, data)).find((book) => book.key === "views-beta")!;
    expect(runtime.internalEdgeIds).toEqual([]);
    expect(Object.keys(runtime.canvas!.positions)).toHaveLength(runtime.nodeIds.length);
  });

  it("never lays out a cross-book edge on a single-book canvas", async () => {
    const runtimes = await buildBookRuntimes(input, data);
    const crossBook = new Set(data.edges.filter((edge) => edge.crossBook).map((edge) => edge.id));
    for (const runtime of runtimes) {
      for (const edgeId of runtime.internalEdgeIds) expect(crossBook.has(edgeId)).toBe(false);
    }
  });

  it("excludes synthesis nodes from every single-book canvas", async () => {
    const runtimes = await buildBookRuntimes(input, data);
    const synthesis = data.nodes.filter((node) => node.bookKey === null).map((node) => node.id);
    for (const runtime of runtimes) {
      for (const id of synthesis) expect(runtime.canvas!.positions[id]).toBeUndefined();
    }
  });
```

- [ ] **Step 2–4: 实现、运行、提交**

`bookRuntimeSchema` 增 `canvas: bookCanvasSchema.optional()`（`layout` 固定 `containers`）。
`.strict()` 已在，加字段即可。

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): lay out single-book canvases from explicit internal relations only"
```

---

## Task 9：`views/index.json`、`presentationCount` 与账本 presentations

**Files:**
- Create: `packages/schema/src/view-index.ts`
- Create: `packages/compiler/src/views/emit-view-index.ts`
- Create: `packages/compiler/src/views/emit-view-index.test.ts`
- Modify: `packages/compiler/src/emit-dist-index.ts`
- Modify: `packages/compiler/src/emit-dist-index.test.ts`
- Modify: `packages/compiler/src/identity-ledger.ts`
- Modify: `packages/compiler/src/identity-ledger.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
  it("counts canvas presets and method chains as presentations", async () => {
    /** D1 有一条 "reports zero presentations in D1 because presets are compiled in D2"，
        它的注释就写着 "D2 接手时把它改成非零，而不是怀疑 D1 漏算"。现在改它。 */
    const index = buildDistIndex([{ input, data, canvas, methodChains }]);
    expect(index.collections[0]!.presentationCount).toBe(canvas.presets.length + methodChains.length);
  });

  it("still reports hasSkill=false until D3 generates the skill", async () => { /* 不变 */ });

  it("records preset and method chain keys in the collection identity ledger", async () => {
    const candidates = buildIdentityCandidates(input, data, canvas, methodChains, {});
    expect(Object.keys(candidates.collection.publishedKeys.presentations).sort()).toEqual(
      [...canvas.presets.map((p) => p.key), ...methodChains.map((c) => c.key)].sort(),
    );
  });

  it("rejects a method chain that shares a key with any canvas preset", async () => {
    expect(() => buildViewIndex(input, canvas, methodChainsWithPresetKeyCollision))
      .toThrow(/展示 key.*重复/);
  });

  it("retires a preset key that disappeared from the view curation", async () => {
    /** 决定四之外的账本规则不变：消失即退休，即使 Agent 没写 retiredKeys（D1 决定四）。 */
    const candidates = buildIdentityCandidates(input, data, canvas, [], withPublishedChainKey);
    expect(candidates.collection.publishedKeys.presentations["gone-chain"]!.status).toBe("retired");
  });

  it("fails when a retired presentation key comes back", async () => {
    expect(() => buildIdentityCandidates(input, data, canvas, methodChains, withRetiredPresetKey))
      .toThrow(/已退休/);
  });

  it("marks quick access only on canvas entries", async () => {
    const viewIndex = buildViewIndex(input, canvas, methodChains);
    for (const entry of viewIndex.entries.filter((e) => e.type === "method-chain")) {
      expect(entry.quickAccess).toBe(false);
    }
  });
```

- [ ] **Step 2–4: 实现、运行、提交**

`views/index.json`：

```ts
entries: [{ viewKey, presetKey: string | null, type: "canvas" | "method-chain",
            kind: canvasPresetKindSchema.nullable(), title, priority,
            requiredForRelease, quickAccess }]
```

Canvas 条目 `viewKey: "knowledge-canvas"` + `presetKey`；方法链条目 `viewKey: <chainKey>`、
`presetKey: null`。删掉 `identity-ledger.ts` 里三处"D2 编译后才会有内容"的注释。
在生成任何路径或账本对象前，先对 `full-graph + authored presets + method chains` 做一次全局
展示 key 唯一性检查；不能依赖对象赋值后的 key 数量发现覆盖。

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): emit the view index and record presentation keys in the identity ledger"
```

---

## Task 10：`views/overview.yaml` 语义推荐排序

**Files:**
- Modify: `packages/schema/src/collection-overview.ts`
- Modify: `packages/schema/src/collection-overview.test.ts`
- Modify: `packages/compiler/src/emit-overview.ts`
- Modify: `packages/compiler/src/emit-overview.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
  it("keeps the connection list in key order and puts the agent's ordering in its own field", async () => {
    /** D1 决定三：字典序不是推荐。语义排序单独一个字段，E1 的"最多 3 条"渲染它。 */
    const overview = buildOverview(input, data, views);
    expect(overview.connections.map((c) => c.connectionKey)).toEqual(
      overview.connections.map((c) => c.connectionKey).slice().sort(),
    );
    expect(overview.recommendedConnectionKeys).toEqual(views.overview!.recommendedConnectionKeys);
  });

  it("requires an overview file once a collection has cross-book connections", async () => {
    await expect(buildOverviewFromFormal(inputWithConnectionsButNoOverviewFile)).rejects.toThrow(
      /views\/overview\.yaml/,
    );
  });

  it("recommends only real connection keys, without duplicates", async () => {
    expect(() => buildOverview(input, data, viewsWithUnknownRecommendation)).toThrow(/不存在/);
    expect(() => buildOverview(input, data, viewsWithDuplicateRecommendation)).toThrow(/重复/);
  });

  it("reports an empty recommendation list when there are no connections at all", async () => {
    const overview = buildOverview(inputWithoutConnections, dataWithoutCrossBookEdges, noViews);
    expect(overview.connections).toEqual([]);
    expect(overview.recommendedConnectionKeys).toEqual([]);
  });

  it("checks the recommendedPresetKey that connections.yaml has been carrying unchecked", async () => {
    /** §6.5：连接的推荐预设或方法链来自 connections.yaml。这个字段从 P0-A 就存在，
        今天没有任何代码检查它解析到什么。 */
    expect(() => buildOverview(inputWithUnknownRecommendedPreset, data, views)).toThrow(
      /recommendedPresetKey/,
    );
  });
```

- [ ] **Step 2–4: 实现、运行、提交**

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): compile curated connection ordering into the collection overview"
```

---

## Task 11：输出接线、分区复核与命令改名

**Files:**
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/compile/determinism.test.ts`
- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`（`COMPILER_PUBLICATION_VERSION` → `1.1.0`）
- Modify: `parser/tests/test_rebuild_determinism.py`
- Modify: `docs/agent/curation-workflow.md`（命令名）

- [ ] **Step 1: 写失败测试**

```ts
  it("writes the canvas, the view index and one file per method chain", async () => {
    await main(["staging", "--route", ROUTE, "--staging", out, "--allow-fixture"], deps);
    for (const path of ["knowledge-canvas.json", "views/index.json", "views/overview.json",
                        "views/authority-chain.json"]) {
      expect(await pathExists(join(out, DIST_DATA_DIR, "collections", ROUTE, path))).toBe(true);
    }
  });

  it("keeps chapter body text out of every new artifact", async () => {
    /** 预设与方法链只引用 id；一旦有人往里塞 summary 之外的正文，这条会亮。 */
    const text = await readAllText(join(out, DIST_DIR));
    expect(text).not.toContain(someChapterParagraphText);
  });

  it("refuses a required view that cannot be resolved", async () => {
    await expect(main(["staging", ...withBrokenRequiredView], deps)).rejects.toThrow(/requiredForRelease/);
  });

  it("no longer answers to the old e1 subcommand", async () => {
    /** 决定十四：不留 alias。留一个别名只是给两条路径都留下维护义务。 */
    expect(await main(["e1", "--route", ROUTE, "--staging", out], deps)).toBe(1);
  });
```

- [ ] **Step 2–4: 实现、运行、提交**

`validateOutputs` 加 `knowledgePresentationSchema`、`methodChainRuntimeSchema`、`viewIndexSchema`
三条 parse。`assertPartitions` 不需要改逻辑，但要确认新路径都落在 `dist/` 之内。

```bash
git add packages/compiler/src parser/tests docs/agent/curation-workflow.md
git commit -m "refactor(compiler): rename the staging compile command and wire the view artifacts"
```

---

## Task 12：正式视图策展与工作流自检

**Files:**
- Create: `curation/collections/negotiation-strategy--a13f2c/views/overview.yaml`
- Create: `curation/collections/negotiation-strategy--a13f2c/views/local-bridges.yaml`
- Create: `curation/collections/negotiation-strategy--a13f2c/views/*.yaml`（按实际成立的预设）
- Modify: `docs/agent/curation-workflow.md`
- Modify: `docs/product/gate-1-negotiation-demo.md`（`curationFingerprint`）

**这是本阶段唯一的语义工作，先读原文再写文件。**

- [ ] **Step 1: 给 `curation-workflow.md` 加视图自检节**

写每一个预设或方法链之前逐项确认：

- 这个预设强调的关系，是否已经作为 KnowledgeEdge 存在？没有就先回到 `connections.yaml`，
  不在预设里"顺便"建立一条关系；
- `layered` 的层级之间是否真有尺度、包含、约束或上下游顺序？只是内容类别相近 → 不生成
  （§6.6.3），主题覆盖留在 Collection 概览；
- `multi-perspective` 的各视角是否在解释**同一个对象**、且彼此并列无高低？做不到 → 不生成；
- `common-question` 的问题是不是两本书都真的在回答？综合节点的判断是否**只**由
  `supportedBy` 的节点支持，没有引入两书都没说的内容？
- 方法链的每一段先后，是否有一条真正谈到顺序的原文支撑的边？没有 → 删掉这一段，不用两端
  节点的来源并集兜底（D1 决定七）；
- 没有生成的 kind，是否已经写下不成立的理由？

- [ ] **Step 2: 写方法链（零新增策展依据即可成立）**

Gate 1 已记录的可执行路径正好是一条完整链路：

```yaml
type: method-chain
key: stalemate-to-audience
title: 从困境诊断到双方体面收场
goal: 让停滞的谈判恢复推进，并让双方都能向各自的幕后听众交差
requiredForRelease: true
entryNodeKeys: [advantage/stalemate-rebuild-momentum-item]
steps:
  - { nodeKey: advantage/stalemate-rebuild-momentum-item, role: judgment }
  - { nodeKey: harvard/control-the-process-item,          role: method }
  - { nodeKey: harvard/audience-behind-the-table-item,    role: action }
transitions:
  - from: advantage/stalemate-rebuild-momentum-item
    to: harvard/control-the-process-item
    edgeKey: collection/stalemate-momentum-and-process-control
  - from: harvard/control-the-process-item
    to: harvard/audience-behind-the-table-item
    edgeKey: harvard/control-process-then-manage-audience
```

两段转移都有已编译的边背书，无需新增任何关系。

- [ ] **Step 3: 写局部桥梁**

4 条跨书边各自是一座桥。`advantage` 侧没有任何书内关系，所以那一侧的
`defaultContext.nodeKeys` **只能**是桥梁核心节点本身——不要用同主题的兄弟节点冒充上下游，
那不是 `upstreamDepth/downstreamDepth` 的语义。`harvard` 侧可以用那条 `followed_by`
提供一格真实下游。

- [ ] **Step 4: 逐一判定其余三种 kind**

对 `common-question`、`multi-perspective`、`layered` 各做一次回源判断。成立就写，不成立就
在 Gate 2b 报告里写下理由。先验判断见决定十五的表——`layered` 很可能不成立，不要为了凑齐
五种而硬写。

- [ ] **Step 5: 刷新 Gate 1 指纹**

新增 `views/*.yaml`（若同时新增 `synthesis.yaml`）会改变 `curationFingerprint`。重跑：

```bash
npm run curate -w @bkg/compiler -- gate-1 \
  --workspace ../.. \
  --route-key negotiation-strategy--a13f2c \
  --assessment .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-assessment.yaml \
  --out .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-report.json
```

Expected: 仍然 `passed: true`，4 条跨书关系不变；只有 `curationFingerprint` 变化。
运行前必须先通过 formal loader 取得新的 `curationFingerprint`，更新 assessment 中的同名字段；
不得复用绑定旧快照的 assessment。命令中的 `.work/collections/<collectionId>/` 使用
`collection.yaml` 的完整不可变 UUID 对应目录；上面的值来自当前正式 Collection，若 Collection
身份发生显式迁移，必须重新读取 `collection.yaml`，不能从 routeKey 截取或推导 UUID。
按 P0-C 规则，新增视图草稿不改动任何跨书关系的语义结论，不消耗 Gate 1 的策展轮次——在
`gate-1-negotiation-demo.md` 里像 D1 那样补一段说明。

- [ ] **Step 6: 提交**

```bash
git add curation docs/agent/curation-workflow.md docs/product/gate-1-negotiation-demo.md
git commit -m "feat(curation): add negotiation canvas presets and the executable method chain"
```

---

## Task 13：布局与视图确定性测试

**Files:**
- Modify: `packages/compiler/src/compile/determinism.test.ts`
- Modify: `parser/tests/test_rebuild_determinism.py`

- [ ] **Step 1: 写测试**

```ts
  it("produces byte-identical coordinates on a second compile", async () => {
    await main(["staging", "--route", ROUTE, "--staging", first, "--allow-fixture"], deps);
    await main(["staging", "--route", ROUTE, "--staging", second, "--allow-fixture"], deps);
    expect(await snapshotTree(first)).toEqual(await snapshotTree(second));
  });

  it("keeps one node identity across every preset it appears in", async () => {
    /** Gate 2b：每个运行时节点和边在所有预设中保持相同身份。 */
    const canvas = await buildCanvas(input, data);
    const known = new Set(data.nodes.map((node) => node.id));
    for (const preset of canvas.presets) {
      for (const id of Object.keys(preset.positions)) expect(known.has(id)).toBe(true);
    }
  });

  it("has no dangling reference in any required view", async () => {
    /** Gate 2b 第三条。 */
  });

  it("writes no timestamp into the new artifacts either", async () => { /* 同 D1 */ });
```

pytest 侧：`test_rebuild_determinism.py` 把 `e1` 换成 `staging`，并在断言里加上
`knowledge-canvas.json` 与 `views/*.json` 参与逐字节比较（`_tree_digest` 已经递归覆盖，
只需确认 glob 与命令名）。

- [ ] **Step 2–3: 运行、提交**

```bash
npm test
uv run --directory parser pytest tests/test_rebuild_determinism.py -v -s
```

```bash
git add packages/compiler/src parser/tests
git commit -m "test: verify canvas layout and view compile determinism"
```

---

## Task 14：Gate 2b 端到端验收

**Files:**
- Create: `docs/product/gate-2b-knowledge-views.md`

- [ ] **Step 1: 用正式策展跑完整链路**

```bash
uv run --directory parser books-to-knowledge-graph analyze "../data/books/优势谈判.epub" --book-key advantage --out ../compiled
```

```bash
uv run --directory parser books-to-knowledge-graph analyze "../data/books/哈佛商学院谈判课.epub" --book-key harvard --out ../compiled
```

```bash
npm run compile -w @bkg/compiler -- staging --route negotiation-strategy--a13f2c --staging .work/staging/e2
```

Expected 新增产物：

```text
.work/staging/e2/dist/data/
├── books/{advantage,harvard}.json          各含 canvas 块
└── collections/negotiation-strategy--a13f2c/
    ├── knowledge-canvas.json               full-graph + 实际成立的预设
    └── views/
        ├── index.json
        ├── overview.json                   新增 recommendedConnectionKeys
        └── stalemate-to-audience.json
```

- [ ] **Step 2: 逐条核对 Gate 2b**

| Gate 2b 判据 | 由谁保证 |
|---|---|
| 相同输入、固定 ELK 版本与配置重复编译得到逐字节一致的预设数据与坐标 | Task 5 + Task 13 |
| 每个运行时节点和边在所有预设中保持相同身份 | Task 6 + Task 13 |
| 所有 required Canvas 预设和 MethodChain 可解析、无悬空引用 | Task 3 + 6 + 7 + 11 |

- [ ] **Step 3: 写 `docs/product/gate-2b-knowledge-views.md`**

按 `gate-2a-runtime-data.md` 的体例记录：新的 `curationFingerprint`、新的
`publicationFingerprint`（`1.1.0`）、`layoutFingerprint`、预设与方法链清单及其
`requiredForRelease`、每个未生成的 preset kind 及其不成立的理由（决定十五）、遗留风险。

**不要**把原文摘录写进这份报告——它进版本控制。

- [ ] **Step 4: 提交**

```bash
git add docs/product/gate-2b-knowledge-views.md
git commit -m "docs(product): record gate 2b knowledge view result"
```

---

## 阶段验收

```bash
npm test
```

Expected: 全部通过。新增约 90 tests（Schema ~28 + Compiler ~62）。

```bash
uv run --directory parser pytest -v
```

Expected: 全部通过；无样书时 `test_gate0.py`、`test_rebuild_determinism.py` 跳过。

```bash
git status --short
```

Expected: 无 `compiled/`、`dist/`、`local-sources/`、`identity-next/`、`.work/`、`data/` 条目。

---

## 完成条件

P0-D2 完成的判据是：`compile staging` 用正式策展数据退出码 0 并产出
`knowledge-canvas.json`、`views/index.json` 与至少一条 MethodChain；重复编译与完全重建的坐标
逐字节一致；`docs/product/gate-2b-knowledge-views.md` 已提交且写明了未生成的 preset kind 及理由；
**权威 `identity.lock.json` 仍不存在**——它由 P0-D3 在全部检查通过后首次写入。

Gate 2b 通过后，P0-E2 的 Canvas、连接目录与 MethodChain 部分可以开始；依赖 Skill 的 E2 部分
仍需等 Gate 2c。
