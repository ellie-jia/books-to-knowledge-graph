# E2 使用反馈 UI 定版记录

日期：2026-08-04

本记录补充 Gate 3b 后的实际使用调整。它不改写
[`2026-08-03-gate-3b.md`](./2026-08-03-gate-3b.md) 当时的验收观察；以下合同取代其中已经过时的
“快捷视图 / 更多视图”、页面内第二排导航和 radio 式 Canvas 聚焦 UI。

## 已定版行为

### Collection 导航与概览

- `Collections`、概览、书间关联、探索、Collection Skill 和来源位于同一条顶部主导航；
- `/graph` 和全部 `/explore/*` 深链都让顶部“探索”保持当前项高亮；
- 探索页保留视觉隐藏的 `h1`，不在内容区重复显示“探索”标题；
- Collection 概览不再重复“浏览 Skill / 展示知识图谱 / 查看全部关联”页级操作；
- 概览书籍卡显示策展短名称和 `book1`、`book2` 等稳定编号，整卡进入单书地图；完整书名只在
  悬停、键盘聚焦和辅助技术描述中提供；
- 主题覆盖只显示主题名及各书知识点数量，不显示进度条。

### 探索入口

- `full-graph` 的可见名称统一为“知识全景”；
- `common-question` 和 `multi-perspective` 进入“问题探索”选择器；
- `local-bridge` 和 `layered` 进入“跨书主题”选择器；
- `method-chain` 进入“方法路径”选择器；
- 切换任一分类会替换当前探索意图，不叠加上一个视图的筛选状态；
- 首次进入和每次切换 Canvas 预设都会根据该预设的 `fitNodeIds` 自动适配视口。

### Canvas 聚焦

- 聚焦书籍、聚焦内容和聚焦关系是同一行、同一规格的三个摘要按钮；
- 三者都先在对话框中编辑草稿，只有“确认”才应用；取消、关闭、Escape 和背景点击不改变画布；
- 书籍允许选择 1–N 本中的任意非空子集；“全选”选择全部，“取消全选”回到第一本书；
- 选择全部书籍显示“已选 N 本”，只选择一本时显示该书短名称，超长名称省略；
- 内容和关系分别使用单选项；三个维度共同决定强调集合，但只淡化，不移除节点或边；
- Canvas 下方关系列表按当前视图变化，不随聚焦条件删除条目。

### Canvas 图形与节点

- 同级主题 group 不重叠；父子 group 的包含仍是有意的层级结构；
- 书内关系使用书色实线，跨书关系使用中性虚线和可见关系标签；静态 handle 几何避免 React
  Flow 初始化时序导致边间歇性缺失；
- CanvasNode 保持 `260×96` CSS px：第一行标题在左、provenance 在右，标题最多一行并省略，
  provenance 不收缩；概要最多两行；
- 节点不显示“第 N 本”或独立 AI 命名标记；书籍身份由颜色、图例、聚焦对话框、详情和完整
  accessible name 共同表达；
- `titleSource=curated_label` 仍进入 accessible name，不污染可见标题或 Skill 内容。

## 自动化覆盖

- `ViewPicker.test.tsx`：意图分类、排序、激活状态和路由回调；
- `CanvasControls.test.tsx`：4 本书中选择 3 本、确认/取消草稿、焦点恢复和三个维度独立应用；
- `focus-model.test.ts`：多书子集边界、端点一致性和不移除数据；
- `KnowledgeCanvas.test.tsx`：每种 preset 自动 fit、关系聚焦、关系层级和可访问关系列表；
- `CanvasNode.test.tsx`：固定尺寸、标题与 provenance 同行、无可见书籍编号、accessible name；
- `CollectionWorkspaceLayout.test.tsx`、`CollectionOverviewPage.test.tsx`、`ExplorePage.test.tsx`：
  顶部导航、概览去重、探索深链高亮与新选择器；
- `MobileKnowledgeCanvas.test.tsx`、`e2-accessibility.test.tsx`：窄屏退化与键盘操作。

## 内容边界

“知识全景”只完整呈现**当前已策展并编译的知识切片**，不等于穷尽两本书的全部知识。当前
Parser 与本地来源投影可以按章阅读两本书的完整解析正文；可发布 `dist/` 和 Collection Skill
仍只包含限长引用，不包含全文。P0-F 负责把这条流水线变成可重复执行的 `build/update` 闭环，
不会自动把代表性策展扩展为逐章、逐知识点的全书覆盖。
