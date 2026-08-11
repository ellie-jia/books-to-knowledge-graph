# 探索页设计系统 · 落地清单

从 [`design-system.html`](design-system.html) §06 抽出来的可执行版本。规范讲"为什么"，这份讲"改哪里、怎么验"。

**第 0 项先做** —— 1/2/3 项都在动 `styles.css`，没有 token 层就得在每个 PR 里
临时决定用什么值，正是造成现状漂移（23 个字号、3 个近似表面色）的原因。
第 0 项是纯新增、零视觉变化，之后各项变成"套用令牌"而不是"发明数值"。

其余按代价从低到高。**1–4 项是纯前端、互相独立**，可以分别开 PR。

> 行号基于 `main` @ `d8e872e`。改动前先 `grep` 确认，不要直接按行号跳。

---

## 0 · 落地 token 层（先做这个）

- [ ] 未开始

现状 `styles.css` **一个字号令牌都没有**，这是"缺少排版层级"最直接的原因。
另外实测发现两件事：

| 检查 | 结果 |
| --- | --- |
| `--text` #4c504d on `--canvas` | 7.73:1 ✓ 够用 |
| `--text-muted` #626963 on `--canvas` | 5.33:1 ✓ 够用 |
| **最深一级** | **只到 7.73 —— 标题与正文几乎同色，字号再大也压不出层级** |
| `--surface-soft` #f8fcf7 vs `--canvas` | **1.02:1，肉眼不可辨**，绑不住吸附工具条 |

所以补的是：9 级字阶、一级更深的油墨（14.74:1）、一层可辨识的下沉色、
两级间距、行高与字距令牌。

**改哪里**：把 [`tokens-patch.css`](tokens-patch.css) 的 `:root` 块追加进
`packages/web/src/styles.css` 的 `:root`。

**命名决定**：沿用项目现有约定（`--text-*` / `--surface-*` / `--space-*`），
**不引入样张里的 `--ink` / `--paper` / `--s1`**。`--canvas` 与 `--surface` 的值
和新系统完全相同（#f4faf3 / #ffffff），改名等于零收益的全量 churn，还会把
一次 token 新增变成波及所有组件的重命名 PR。样张名 → 项目名的对照表在
`tokens-patch.css` 末尾。

**注意**：现有 `--space-3` 是 **16px 不是 12px**，中间没有 12px 这一级。
补 12px 会让所有既有引用错位，所以只在末尾加 `--space-7/8`（64/96px）。

**怎么验证**：**截图应该 diff 不出任何东西**。这一步没有消费者，纯新增。
如果看到任何视觉变化，说明改到了不该改的地方。

**代价**：一个 CSS 块，零风险

---

## 1 · 补掉 book-7 及以后的色彩缺口

- [ ] 未开始

**这是一个现在就存在的 bug，不是设计偏好。** `packages/schema/src/runtime.ts:7` 的
`colorTokenSchema` 是 `/^book-[1-9][0-9]*$/`（无上限），测试里甚至有断言 `book-7` 合法；
但 `styles.css` 只定义到 `--book-6`。第 7 本书拿到 `.canvas-node--book-7`，匹配不到任何规则，
**静默退回默认边框色** —— 从此第 7 本之后的书在视觉上无法区分。

**改哪里**（`packages/web/src/styles.css`，共 4 处按 `book-N` 展开的规则块）：

| 行 | 规则 |
| --- | --- |
| 30–47 | `--book-1..6` 令牌本体 |
| 796–807 | `.book-summary-label--book-N` / `.theme-coverage-book--book-N` |
| 2073–2078 | `.canvas-node--book-N` |
| 2107+ | `.canvas-group--book-N .canvas-group-title` |
| 2295+ | `.book-focus-option.canvas-controls-book--book-N` |

两种改法，二选一：

- **A（推荐，改动小）**：在数据层把 `colorToken` 收敛成 6 色循环 —— 生成时用
  `book-((displayIndex - 1) mod 6 + 1)`，CSS 一行不用动。同时把书籍编号徽章提为主标识
  （见 `design-system.css` 的 `.ds-book`），这样第 1 本和第 7 本同色也不会混。
- **B**：CSS 侧加 `:is()` 兜底或用属性选择器，让 `book-7` 及以后落回循环色。

**怎么验证**：造一个 7 本书的 Collection fixture，确认第 7 本的节点边框色 = 第 1 本，
且徽章显示 `7`。当前两个 Collection 都是 2 本书，测不出这个问题。

**顺带**：这一项要改 `--book-1..6` 的值（等明度、按色相区分；原第 6 色橄榄与
第 1 色赭只差 9.8° 色相，实际会看成同一个色，改成紫）。新值见
[`tokens-patch.css`](tokens-patch.css) 末尾。这是视觉变更，**不要混进第 0 项那个
零变化的 PR**。

**代价**：CSS + 少量组件（若选 A，主要在数据层生成逻辑）

---

## 2 · 建立字阶，元数据降级

- [ ] 未开始

`/collections` 上标题、描述、统计行（`2 本书 · 8 个知识展示 · …`）、书名行四种信息
字重字号几乎一样，只靠位置区分。tokens 里定义了宽度和间距，但没有字号级差 ——
这是整套 UI 显得"未完成"的根因。

**改哪里**：令牌本身已在第 0 项落地，这一项只是**套用** —— 把散落的 `font-size`
替换成 `--font-size-*`。
统计行这类元数据明确降到 `--font-size-meta`(13px) 或 `--font-size-micro`(11.5px)，
颜色用现有的 `--text-muted`；标题改用第 0 项新增的 `--text-strong`——
没有这一级，标题和正文同色，字号再大也压不出层级。

**注意**：`--text-muted` 不能比 `#626963` 更浅（现值 5.33:1）。13px 的一句话结论
按正文算，需要 4.5:1。

**怎么验证**：`/collections` 卡片上，标题 / 描述 / 元数据三层一眼可分；
用对比度工具确认弱色文字 ≥4.5:1。

**代价**：CSS

---

## 3 · 图例从画布浮层移进图注

- [ ] 未开始

`.canvas-legend-float`（`styles.css:1681`）固定在画布右上角，87 节点全景下正好盖住
右侧两列节点。图例是低频信息，却占了高价值的画布空间。

**改哪里**：`packages/web/src/explore/CanvasLegend.tsx` + `styles.css:1681-1710`。
两种落位（见样张）：折叠成一个按钮（B′ 的做法），或直接排进图注（A / C2 / E 的做法）。

**怎么验证**：全景视图下右上角两列节点不再被遮挡。

**代价**：CSS + 结构

---

## 4 · 滚轮劫持加修饰键

- [ ] 未开始

`KnowledgeCanvas.tsx:716-717` 同时开着 `panOnScroll` 与 `zoomOnScroll`，
所以鼠标在画布上滚动**永远不会翻页**，且没有任何提示。而探索页本身很长 ——
我自己测试时卡住过两次。

**改哪里**：`packages/web/src/explore/KnowledgeCanvas.tsx:716-717`。
改成 `Ctrl/⌘ + 滚轮`才缩放，或给画布一个明确的"进入交互"态。

**怎么验证**：在画布上滚动能翻页；按住 `⌘` 滚动才缩放。

**代价**：一处 props

---

## 5 · 全景默认不 fitView 全部

- [ ] 未开始

`KnowledgeCanvas.tsx:630` 对 `model.fitNodeIds` 做 `fitView`，全景 preset 的
`fitNodeIds` 是全部 87 个节点，`CANVAS_MIN_ZOOM` 是 `0.1`（第 39 行）。
结果：能缩到看全，但 13px 标题只剩 1.3px，既读不了也点不到，第一屏传达不了任何信息。
10 本书时是 1,240 节点，只会更糟。

**改哪里**：
- `KnowledgeCanvas.tsx` — 低倍率下渲染聚合层（书 × 语义分组，格高 ∝ 节点数），
  放大或点开分组才渲染节点层。样张见 [`explore-samples/e-canvas-at-scale.html`](explore-samples/e-canvas-at-scale.html)。
- 同时需要开 `onlyRenderVisibleElements` —— 现在没开，所有节点都在 DOM 里。

**先决条件**：聚合层需要"书 × 语义分组 × 节点数"。`themeCoverage`
（`packages/schema/src/collection-overview.ts:43`）已经有这个数据，**不需要新的管线**。

**怎么验证**：全景第一屏能读出"这个书单由哪些部分组成、哪些部分之间有往来"。

**代价**：画布组件

---

## 6 · ViewPicker 升级为可检索索引

- [ ] 未开始

`packages/web/src/components/ViewPicker.tsx` 没有搜索、没有分页、没有虚拟化，
所有 entry 一次性铺成卡片（`slice` 只用在 3 个"最近"chip 上）。
跨书视图按 C(n,2) 增长：2 书 8 个视图，6 书 80+，10 书 200+。**12 个以后就不能用了。**

**改哪里**：新页面，样张见 [`explore-samples/d-explore-index.html`](explore-samples/d-explore-index.html)。
要点：检索是第一控件；分面**必须带计数**；每行一行（标题 + 一句话结论同处一行）；
分节 + 按需展开，不做分页；全景独立成带，不参与检索与分面。

**怎么验证**：造一个 100+ 视图的 fixture，确认能在 3 次交互内定位到目标视图。

**代价**：新页面

---

## 7 · 主舞台增加矩阵表示

- [ ] 未开始

**插槽已经存在**：`packages/web/src/pages/ExplorePage.tsx:252-272` 的 `mainContent`
已经在 `KnowledgeCanvas` / `MobileKnowledgeCanvas` / `MethodChainView` 之间切换。
所以这一项不是重构页面，是**加第三个分支 + 把选择规则写明确**。

**改哪里**：
- `ExplorePage.tsx:252` — 增加矩阵分支；把 `isCanvasView` 这类隐式判断换成显式的
  "视图类型 → 表示法"规则（见 `design-system.html` §05 的表）。
- 新增矩阵组件。样张见 [`explore-samples/f-multibook-matrix.html`](explore-samples/f-multibook-matrix.html)
  （导读模式）与 [`explore-samples/b2-expert-console.html`](explore-samples/b2-expert-console.html)（专家模式）。

**先决条件**：矩阵的**行（子维度）需要 compiler 产出**，现在没有这个实体。见下面第 8 项。
在它就绪前，矩阵只能用"按知识类型"（`node.type` 已有）或"按书内语义分组"这类
已有字段来切 —— 这其实是个可行的第一步，不必等 compiler。

**怎么验证**：3 本书以上的问题探索视图默认渲染矩阵，2 本书仍渲染画布；
空白格显示为斜线底纹 + "未涉及"。

**代价**：前端（+ 数据，若要 compiler 定义的子维度）

---

## 8 · 加 crossBookTheme 实体　（已搁置）

- [ ] 搁置 —— 不影响 1–7 项

**现在没有任何东西能表达"一个主题由多本书的内容组成"**：

| 实体 | 是什么 | 元数 | 定义处 |
| --- | --- | --- | --- |
| `themeCoverage` | 书内语义分组 | 单书（带 `bookKey`） | `collection-overview.ts:43` |
| `connection` | 跨书关系 | 严格二元（`from`/`to` 各一节点） | `collection-curation.ts:86` |
| `synthesis` | AI 综合结论 | N 元（`supportedBy.min(2)`） | `collection-synthesis.ts:38` |

实际数据里 15 个 `themeCoverage` 主题**没有一个跨书**。前端 `groupThemeCoverage`
按 title 归并（`CollectionOverviewPage.tsx:69`），但 compiler 不产生共享标题，这条路是空的。

所以 E 的全景只能以书为列 —— **那是数据模型的形状，不是可视化选错了轴**。

**要加什么**：Collection 级的 `crossBookTheme` —— 策展命名（`titleSource: "curated_label"`）、
成员节点跨书、`provenance: "ai_synthesis"`（Collection 层没有资格代表任何一位作者，
沿用 `collection-synthesis.ts` 的既有约束）。

**加上之后能解锁**：全景多一条"按主题"轴；第 7 项矩阵的行有了正式来源。
而且这两处是**同一个视觉惯用法**（主题 × 书、格里是节点数、空白 = 未覆盖），
一个组件两处用。

**先要回答的问题**：这个实体能不能从现有的 connection 图聚类**推导**出来
（那样只需要一个编译期后处理），还是需要新的 agent 策展步骤（那是另一个量级的决定）。
**建议先查清这一点再动手。**

**代价**：compiler + schema

---

## 依赖关系

```
0 ── token 层（纯新增，零视觉变化）
     ↓
     ├─ 1  书籍色 6 色循环 + 数字为主
     ├─ 2  套用字阶，元数据降级
     ├─ 3  图例移进图注
     └─ 4  滚轮加修饰键          ← 1-4 互相独立，可并行

5 ── 全景聚合层（依赖 themeCoverage，已有）

6 ── ViewPicker → 可检索索引（独立）

7 ── 主舞台加矩阵（插槽已存在于 ExplorePage.tsx:252）
     可先用已有字段 node.type / 语义分组切行，不必等 8

8 ── crossBookTheme（已搁置）
```
