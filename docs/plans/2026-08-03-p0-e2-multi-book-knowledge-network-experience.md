# P0-E2 实施计划：多书知识网络体验

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task finishes with a
> specification-compliance review followed by a code-quality review.

**目标：** 把 E1 已可阅读、可回溯来源的真实 Collection 数据升级为可探索的多书知识网络：用户可以从概览或连接目录进入五类 KnowledgeCanvas 预设或 MethodChain，理解至少三条增量跨书关系、获得一个可执行组合，并从任一知识节点回到两端原文；同时交付只读 Skill 浏览、全局语言切换和 Gate 3b。

**架构：** Web 仍只消费 Compiler 发布到 `dist/data` 与 `dist/skills` 的静态合同。Schema/Compiler 先为连接导航目标和 Skill 文件清单补齐权威运行时数据；route loader 在渲染前完成 Zod 与跨文件引用校验。统一探索页由 `views/index.json` 选择 KnowledgeCanvas 或 MethodChain renderer；桌面 KnowledgeCanvas 使用 React Flow，但只渲染 Compiler 预计算坐标，浏览器不运行 ELK 或任何语义布局。窄屏使用同一数据模型退化为书籍轨道、知识卡与显式关系卡。节点详情、来源回跳、URL history 和书籍视觉身份复用 E1 合同。

**技术栈：** React 19、React Router 7、TypeScript、Zod、i18next/react-i18next、`@xyflow/react`、react-markdown、remark-gfm、Vitest 2、Testing Library、vitest-axe、Playwright、Vite 5、CSS custom properties；客户端不得引入 ELK、状态管理库、LLM 或运行时图布局算法。

---

## 起点状态（2026-08-03）

- 工作分支为 `codex/p0-e1-foundational-reading-and-source-experience`，HEAD `50c46f3`；开始写计划时 worktree clean。
- E1 已交付 Collection 列表、概览、主题卡片单书地图、节点详情、本地来源三态和章节阅读；正式谈判 Collection Gate 3a 除原生 200% 人工项外已记录。
- 当前回归基线：TypeScript/Web **1230 passed**、Parser **312 passed**、typecheck、lint、build、Playwright **8 passed**。
- Compiler 已发布 `knowledge-canvas.json`、`views/index.json`、MethodChain JSON、BookRuntime.canvas 和 Collection Skill；Web 的 graph/connections/explore/skill 路由仍为 Placeholder。
- 正式谈判 Collection 当前有 25 个节点、4 条跨书关系、24 条 portable sources、7 个 Canvas presets 和 1 条 MethodChain；正式数据没有 layered preset，layered renderer 由 views fixture 覆盖，Gate 3b 不伪造正式策展内容。
- Vite 开发服务器已挂载 `/data` 和 `/local-sources`，但尚未挂载 `/skills`。

基线命令：

```fish
npm test
uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
git diff --check
```

## 本阶段边界

### 本阶段交付

- Collection 工作区导航，以及概览页“浏览 Skill / 展示知识图谱 / 查看全部关联”真实入口；
- `/collections/:routeKey/graph` 到完整全景的 replace alias；
- `/collections/:routeKey/explore/:viewKey` 统一探索页；
- full-graph、common-question、layered、multi-perspective、local-bridge 五类 Canvas renderer；
- 单书地图的“主题卡片 / 图形结构”切换，图形模式只渲染显式书内关系；
- 连接目录、关系类型/参与书籍筛选与推荐 presentation 跳转；
- MethodChain 的步骤、转换、分支和阶段交互；
- Collection Skill Markdown/JSON 只读文件树与安全内部链接；
- `zh-CN` / `en-US` 全局语言切换、浏览器语言初值与 localStorage 偏好；
- 桌面 Canvas 与窄屏书籍轨道/关系卡两套呈现、键盘、forced-colors、reduced-motion 和 Gate 3b。

### 明确不做

| 事项 | 归属 |
|---|---|
| 在浏览器重新运行 ELK、力导向或自动布局 | 永不做；布局属于 Compiler |
| 从主题顺序、空间距离、共同来源或相似度推断边 | 永不做 |
| 修改知识、关系、Skill 文件或策展预设 | P1/审核工作台 |
| 搜索节点、原文全文、收藏、学习进度 | P1/P2 |
| `build` / `analyze` / `update` Agent 命令和更新闭环 | P0-F |
| 为正式 Demo 临时手写 layered preset | 不做；由 fixture 验证 renderer |
| 把 local-sources 或完整原文复制进 Web build / `dist/skills` | 永不做 |

## 关键设计决定

### 1. 连接导航目标由 Compiler 发布，Web 不猜 preset 类型

当前 `overview.connections` 还漏发了 curation 已有的 `title`，并且只有 edge、端点和 explanation；`recommendedPresetKey` 留在 curation，Web 无法判断目标是 Canvas preset 还是 MethodChain。E2 将 `title` 原样投影，并增加 nullable `target`：

```ts
type ConnectionPresentationTarget = {
  type: "canvas" | "method-chain";
  viewKey: string;
  presetKey: string | null;
};
```

- Canvas 目标固定为 `{ type: "canvas", viewKey: "knowledge-canvas", presetKey }`；
- MethodChain 目标固定为 `{ type: "method-chain", viewKey: methodChainKey, presetKey: null }`；
- 没有 `recommendedPresetKey` 的旧 fixture 发布 `target: null`，卡片仍可读但不渲染假链接；
- Compiler 必须通过 `views/index.json` 解析类型并验证目标存在，Web 只消费结果；
- 正式有跨书关系的 Collection 继续由 release gate 要求有效推荐目标。

### 2. Skill 文件树只读取发布清单

当前 `skill.json` 只声明 `entryFile` 和 `moduleKeys`，不能安全、完整地发现 books/modules/references 等目录。增加排序且唯一的：

```ts
files: Array<{
  path: string;
  mediaType: "text/markdown" | "application/json";
}>;
```

路径必须是安全 POSIX 相对路径：非空、无 `.`/`..`、无反斜杠、无绝对路径、无 URL scheme；只允许 `.md` 和 `.json`。Compiler 从实际 `SkillBuild.files` 生成并在 `validateOutputs()` 中要求与产物清单完全相等。Web 不请求清单外路径，内部 Markdown 链接必须解析到该清单；不启用 `rehypeRaw`，外部 URL 和越界链接显示为不可点击文本。

### 3. 统一探索路由只选择 renderer，不重新解释语义

统一 loader 并行读取 collection、books、nodes、edges、sources、`knowledge-canvas.json` 和 `views/index.json`，然后按 index entry：

```text
type=canvas       -> /explore/knowledge-canvas?preset=<presetKey>
type=method-chain -> /explore/<viewKey>
```

- Canvas 缺失 preset 时 replace 为 `defaultCanvasPresetKey`；合法 preset 切换使用 push，使 Back 恢复上一预设；
- `/graph` 按产品合同固定 replace 到 `knowledge-canvas?preset=full-graph`，不能借用可能指向其他合法 preset 的 `defaultCanvasPresetKey`；loader 同时验证 runtime 中确有 `key=full-graph, kind=full-graph`；
- MethodChain 路由忽略并 replace 删除 `preset`；
- 打开节点 push `?node=`，关闭按钮/Escape/backdrop replace 删除 `node`，与 E1 相同；
- 无效 view/node/preset 在 loader 或 effect 边界明确 404/replace，不显示部分损坏数据。

### 4. Focus 只改变视觉权重，不删节点或边

焦点状态由纯函数计算：

```ts
type CanvasFocus = {
  bookKey: string | null;
  provenance: KnowledgeNode["provenance"] | null;
  relation: "internal" | "cross-book" | KnowledgeEdge["type"] | null;
};
```

- 多个维度取交集；preset 的 `focusNodeIds`、`highlightEdgeIds` 始终保持核心高亮；
- 不匹配项仍存在于 DOM/React Flow、仍可聚焦和打开，只添加 dimmed visual state 与 accessible name；
- structural `followed_by` / `branches_to` 可在语义类型列表中显示，但不再虚构新的“结构焦点维度”；
- `supportLinks` 只是 common-question 的中性汇聚投影，不进入关系筛选、NodeDetails 或 `edges.json`；
- 预设切换只做坐标/opacity transition；`prefers-reduced-motion: reduce` 直接切换。

### 5. 桌面图与移动退化共享 model，但不共享布局 DOM

`< 48rem` 不挂载 React Flow canvas。移动端固定为：视图说明 → 焦点控制 → 按 `groups.order` 排列的书籍/语义轨道 → 每轨全部知识卡 → `layoutEdgeIds` 显式关系卡 → common-question support cards。非焦点项排在核心项之后并变淡，但不能删除。一个时刻只允许目录层或 NodeDetails 一个 overlay。

桌面端直接使用 `positions`。group 背景边界只允许从已给坐标、固定 node size 与 padding 做几何包围盒；这只是绘制容器，不改变节点坐标、顺序、语义或边。多视角中心 `subject` 是视觉标签，不得构造 KnowledgeNode；layered band 数量完全由 runtime groups 决定；local-bridge 仍渲染全部节点和边。

### 6. 单书图形增强保留 E1 阅读路径

单书页默认继续显示“主题卡片”，新增“图形结构”切换；有 `chapter` 参数时自动保持主题卡片并禁用图形切换，因为章节关联来自 SourceSpan，不属于 Canvas 布局合同。图形模式只读取 `book.canvas`、`book.nodeIds` 与 `book.internalEdgeIds`；零书内边必须完整显示节点和“暂无显式书内关系”，禁止补线。移动图形模式同样退化为主题轨道与书内关系卡。

### 7. NodeDetails 适配跨书与 AI synthesis

把 `buildRelations()` 抽成纯 model，并让统一探索页按 node.bookKey 解析正确书名、displayIndex 与 localSourceFingerprint。跨书 Canvas 中点击关系另一端只更新同页 `?node=`，不跳单书页；单书页仍保持 E1 的跨书跳转行为。`ai_synthesis` 没有书籍和本地来源指纹，NodeDetails 接受 nullable fingerprint，只显示 portable source（若有），不提供完整章节入口。

### 8. i18n 只翻译 UI，不改策展内容

初始 locale 顺序为 localStorage `bkg.locale` → `navigator.languages` 首个支持项 → `zh-CN`；route 不含 locale。切换器立即调用 `changeLanguage` 并持久化。按钮、图例、筛选、空态和 renderer 标签全进两个文案包；书名、节点、关系解释、preset title/reason、Skill 内容保持原语言。数字使用 `Intl.NumberFormat(i18n.language)`，不得字符串拼接英文复数。

### 9. Compiler 与 Web 共用 browser-safe 画布尺寸

Compiler 当前用 260×96px 节点计算 ELK 坐标，但 runtime positions 本身不能让 Web 推回原尺寸。E2 在 `@bkg/schema/src/canvas-layout-metrics.ts` 建立不依赖 Node builtin 的唯一常量：

```ts
export const CANVAS_NODE_SIZE_PX = { width: 260, height: 96 } as const;
export const CANVAS_CENTER_NODE_SIZE_PX = { width: 40, height: 40 } as const;
export const CANVAS_FIT_PADDING_PX = 48 as const;
```

Compiler 的 ELK 输入、layout fingerprint、Web CanvasNode inline size 和 group bounds 全部导入这些常量，不允许复制数字。CanvasNode 固定 260×96px，标题单行省略、summary 两行截断，metadata 保持一行，内容不能撑大节点。runtime 的 `fitPadding` 数值明确表示 CSS px；调用 React Flow 时转换为 `` `${preset.fitPadding}px` ``，不得把 `48` 当作 legacy numeric padding 直接传入。单位依据 React Flow 的 [pixel padding 合同](https://reactflow.dev/whats-new/2025-03-27)。

### 10. 单书 Collection 不建立第二套探索入口

单书 Collection 的图形结构属于 Book Map。工作区不显示“关联”或“探索”；直接访问 `/graph` 或 `/explore/*` 时使用 React Router [`replace()`](https://reactrouter.com/api/utils/replace) 规范化到 `/books/<bookKey>?view=graph`，Back 不返回别名 URL。多书 `/graph` 才 replace 到 `knowledge-canvas?preset=full-graph`。这避免单书同时存在 Book Map graph 和 Collection Canvas 两套入口。

## Task 1：先闭合 E2 产品、移动与 URL 合同

**Files:**

- Modify: `docs/product/product-spec.md`
- Test: documentation self-review and completion-marker scan

- [ ] 在 §5.3/§6.4 补 `<48rem` KnowledgeCanvas 线框与阅读顺序：说明区、view picker、三类焦点、书籍/语义轨道、全部知识卡、显式关系卡、support card、节点 bottom sheet。
- [ ] 明确移动端不初始化桌面画布、不横向拖动画布、不以缩放容纳全图；轨道和关系卡不得横向溢出 320 CSS px。
- [ ] 补 MethodChain 窄屏线框：目标、按 phase 的纵向 steps、transition 文案、默认收起 branch；节点详情打开前关闭文件目录 overlay，phase 本身不是 overlay。
- [ ] 补 Skill 窄屏线框：文件树变为可关闭目录层，正文单列，内部链接切换文件；目录层和 NodeDetails 不共存。
- [ ] 在 §6.2/§6.5 写清 connection `title` 原样来自 curation、`target`、无 target 的非链接状态、推荐卡和目录卡使用同一 Compiler 目标；卡片节点数只按该显式 edge 的两个端点计算，不借推荐 preset 的 focus 集合扩大关系语义。
- [ ] 在 §6.3 写清单书页默认主题卡、无 chapter 时可切图形结构、有 chapter 时固定卡片模式、零内部边空态。
- [ ] 在 §6.4/§6.6 写清 preset、node 的 push/replace 规则和 `/graph` replace alias；Back 必须恢复上一 preset 而不是重开已关闭节点。
- [ ] 复核 §6.4 与 §7.3 已保持唯一的 260×96px browser-safe 节点尺寸合同：runtime `fitPadding` 单位为 CSS px，React Flow 接收字符串 `"48px"`，DOM 固定尺寸和文本截断与 Compiler 布局一致。
- [ ] 复核 MethodChain phase 产品合同保持一致：P0 可显示 `phases` 分组但始终展开，产品示例无 `collapsedByDefault`；branch 默认折叠；阶段折叠完整保留给 P1。Task 2 再删除现有 Schema 字段。
- [ ] 复核 §6.9 继续以 `skill.json.files` 作为唯一浏览白名单，Markdown HTML/外链/越界路径不可执行，JSON 只读；页面无生成日期且不得读取本地 build-report.generatedAt。
- [ ] 复核单书 Collection 的工作区不显示探索入口，`/graph` 与 `/explore/*` 深链均 replace 到 Book Map 的 `?view=graph`。
- [ ] 在 §5.4 写清 locale 决策优先级、storage key、浏览器 fallback 与 Intl 规则。
- [ ] 运行文档扫描，期望没有常见未完成标记：

```fish
rg -n "T[B]D|TO[D]O" docs/product/product-spec.md docs/plans/2026-08-03-p0-e2-multi-book-knowledge-network-experience.md
git diff --check
```

- [ ] Commit：

```fish
git add docs/product/product-spec.md docs/plans/2026-08-03-p0-e2-multi-book-knowledge-network-experience.md
git commit -m "docs(product): define multi-book exploration contracts"
```

## Task 2：扩展连接目标与 Skill 浏览 Schema

**Files:**

- Modify: `packages/schema/src/collection-overview.ts`
- Modify: `packages/schema/src/collection-overview.test.ts`
- Modify: `packages/schema/src/collection-skill-manifest.ts`
- Create: `packages/schema/src/collection-skill-manifest.test.ts`
- Create: `packages/schema/src/canvas-layout-metrics.ts`
- Create: `packages/schema/src/canvas-layout-metrics.test.ts`
- Modify: `packages/schema/src/presentation.ts`
- Modify: `packages/schema/src/presentation.test.ts`
- Modify: `packages/schema/src/method-chain-runtime.ts`
- Modify: `packages/schema/src/method-chain-runtime.test.ts`
- Modify: `packages/schema/src/index.ts`

- [ ] 先给 overview 写失败测试：connection title 必填；Canvas target、MethodChain target 和 null 均可解析；`followed_by/branches_to`、type/viewKey/presetKey 不一致、额外字段、非法 semantic key 必须失败。
- [ ] 增加严格 target schema：

```ts
export const connectionPresentationTargetSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("canvas"),
    viewKey: z.literal("knowledge-canvas"),
    presetKey: semanticKeySchema,
  }).strict(),
  z.object({
    type: z.literal("method-chain"),
    viewKey: semanticKeySchema,
    presetKey: z.null(),
  }).strict(),
]);
```

- [ ] 给每个 overview connection 增加 `title: z.string().min(1)` 与 `target: connectionPresentationTargetSchema.nullable()`，并把 type 从宽泛 `knowledgeEdgeTypeSchema` 收紧为 `semanticRelationTypeSchema`；保持 connection 数组与推荐 key 顺序合同不变。
- [ ] 给 Skill manifest 写失败测试：完整 `.md/.json` 清单通过；未排序、重复、绝对路径、`..`、`.`、反斜杠、URL scheme、空 segment、未知扩展名失败。
- [ ] 实现并导出 `skillBrowseFileSchema`，mediaType 必须与扩展名一致；`files` 至少包含 `SKILL.md`，且 `entryFile` 必须出现在 files。
- [ ] `superRefine` 同时保持 sourceBookKeys/moduleKeys/files 排序唯一，并要求每个 `moduleKeys` 精确映射到 `modules/<key>.md`。
- [ ] 新建不导入 `node:*` 的 `canvas-layout-metrics.ts`，导出 260×96 node、40×40 radial center 和 48px fit padding；测试精确数值、positive integer 和浏览器入口可 import。
- [ ] 从 authored/runtime phase schema 删除 `collapsedByDefault` 并用 strict-schema 失败测试证明旧字段不再被 P0 接受；`phases` 仍为可选分组，branch schema 不变。
- [ ] 运行：

```fish
npm test -- packages/schema/src/collection-overview.test.ts packages/schema/src/collection-skill-manifest.test.ts packages/schema/src/canvas-layout-metrics.test.ts packages/schema/src/presentation.test.ts packages/schema/src/method-chain-runtime.test.ts
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/schema
git commit -m "feat(schema): define exploration navigation manifests"
```

## Task 3：由 Compiler 生成并交叉校验新合同

**Files:**

- Modify: `packages/compiler/src/emit-overview.ts`
- Modify: `packages/compiler/src/emit-overview.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/compiler/src/publication/isolation.test.ts`
- Modify: `packages/compiler/src/publication/isolation.ts`
- Modify: `packages/compiler/src/views/layout-config.ts`
- Modify: `packages/compiler/src/views/layout.ts`
- Modify: `packages/compiler/src/views/layout.test.ts`
- Modify: `packages/compiler/src/views/emit-method-chain.ts`
- Modify: `packages/compiler/src/views/emit-method-chain.test.ts`
- Modify: `packages/compiler/src/cli.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/synthesis-nodes.test.ts`
- Modify: `packages/schema/src/publication.test.ts`

- [ ] 在 `emit-overview.test.ts` 先覆盖 curation title 原样投影、Canvas、MethodChain、无推荐 target 三种投影，以及推荐 key 不存在仍失败。
- [ ] 把 `buildOverview` 的第三参数改为完整 `ViewIndex`，按 entry 构造 target；不得只靠 key 字符串猜类型。
- [ ] 正式 curation 的 connection 有 `recommendedPresetKey` 时必须解析到唯一 index entry；optional isolation 删除失效推荐后发布 `target: null`。
- [ ] `projectCompileInput()` 在推荐 key 属于 `invalidCanvasKeys` **或** `invalidMethodChainKeys` 时删除 `recommendedPresetKey`；分别构造“连接保留但 Canvas 失效”和“连接保留但 MethodChain 失效”测试，断言 projection 可继续生成 ViewIndex/overview 且 target 为 null。
- [ ] `layout-config.ts` 删除本地 NODE_SIZE/CENTER_NODE_SIZE/FIT_PADDING 数字，改从 `@bkg/schema/src/canvas-layout-metrics.js` 导入；`computeLayoutFingerprint()` 同时哈希 node width/height、center width/height 和 fit padding，测试分别 override 五个维度都改变 fingerprint，并断言共享常量变化会同步影响 layout graph 输入与 fingerprint。
- [ ] MethodChain emitter 不再投影 `collapsedByDefault`；现有 phase coverage/ref 校验保持不变。
- [ ] 在 `build-skill.test.ts` 断言 files 与实际输出路径逐一一致、按 path 排序、mediaType 由扩展名确定。
- [ ] 从已经完成 quote-removal 和排序的最终 `files` 构建 manifest：

```ts
files: files.map(({ path }) => ({
  path,
  mediaType: path.endsWith(".md") ? "text/markdown" : "application/json",
})),
```

- [ ] `validateOutputs()` 除现有 moduleKeys 检查外，要求 `collectionSkillManifest.files` 与 `skill.files` 的 path/扩展名精确相等；多一个、少一个、改名均失败。
- [ ] 更新上述显式 runtime fixture 和 `buildOverview()` call sites，不把新字段做 optional/default 来掩盖遗漏；用 `rg -n "buildOverview\\(|collectionSkillManifestSchema" packages` 确认没有漏点。
- [ ] 运行：

```fish
npm test -- packages/compiler/src/emit-overview.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/publication/isolation.test.ts packages/compiler/src/views/layout.test.ts packages/compiler/src/views/emit-method-chain.test.ts
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/compiler packages/schema
git commit -m "feat(compiler): publish navigable exploration manifests"
```

## Task 4：挂载 `/skills` 并实现安全静态 loader

**Files:**

- Modify: `packages/web/vite.config.ts`
- Modify: `packages/web/src/vite-static-roots.test.ts`
- Modify: `packages/web/src/data-paths.ts`
- Modify: `packages/web/src/data/runtime-data.ts`
- Modify: `packages/web/src/data/runtime-data.test.ts`
- Create: `packages/web/src/data/exploration-contracts.ts`
- Create: `packages/web/src/data/exploration-contracts.test.ts`
- Create: `packages/web/src/data/skill-path.ts`
- Create: `packages/web/src/data/skill-path.test.ts`
- Create: `packages/web/src/data/fetch-text.ts`
- Create: `packages/web/src/data/fetch-text.test.ts`

- [ ] 先让 Vite 测试要求三个 terminal mount：`dist/data -> /data`、`dist/skills -> /skills`、`local-sources -> /local-sources`；miss 必须 404，不能落到 HTML fallback。
- [ ] 扩展 `repositoryStaticRoots()` 和 plugin；仍保持 `apply: "serve"`，Vite build 不复制任一仓库静态根。
- [ ] 增加并测试这些 loader：`loadKnowledgePresentation`、`loadViewIndex`、`loadMethodChain`、`loadSkillManifest`、`loadSkillFile`；每段 route/view/path segment 分别 `encodeURIComponent`，不得把含 `/` 的完整路径整体编码。
- [ ] `loadSkillFile` 先以 manifest exact-match 验证路径，再请求文本；404/非 2xx 走 `DataLoadError`，JSON 内容不在这里 parse 为业务对象。
- [ ] `resolveSkillLink(currentPath, href, files)` 使用 POSIX segment stack 解析相对链接；允许当前文件 `#fragment`，拒绝 protocol、`//`、根路径、query、越界和清单外目标。
- [ ] 在 `exploration-contracts.ts` 实现跨文件 validator：collection route、books、node/edge/source、preset group/position/focus/fit/layoutEdge/supportLink、view index 和 MethodChain steps/transitions/branches/phases 必须全部解析；失败信息包含文件与 id。
- [ ] 运行：

```fish
npm test -- packages/web/src/vite-static-roots.test.ts packages/web/src/data/runtime-data.test.ts packages/web/src/data/exploration-contracts.test.ts packages/web/src/data/skill-path.test.ts packages/web/src/data/fetch-text.test.ts
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): load published exploration and skill data"
```

## Task 5：加入 renderer 依赖与纯 Canvas model

**Files:**

- Modify: `packages/web/package.json`
- Modify: `package-lock.json`
- Create: `packages/web/src/explore/canvas-model.ts`
- Create: `packages/web/src/explore/canvas-model.test.ts`
- Create: `packages/web/src/explore/focus-model.ts`
- Create: `packages/web/src/explore/focus-model.test.ts`
- Create: `packages/web/src/components/node-details-model.ts`
- Create: `packages/web/src/components/node-details-model.test.ts`
- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `packages/web/src/components/NodeDetails.tsx`
- Modify: `packages/web/src/components/NodeDetails.test.tsx`

- [ ] 安装依赖：

```fish
npm install @xyflow/react react-markdown remark-gfm --workspace @bkg/web
```

- [ ] 先为 `buildCanvasModel()` 写 full/common/layered/radial/local-bridge table tests：严格复用 positions；按 group.order；group bounds 只由固定 node box/padding 计算；中心 subject/supportLink 不进入 knowledge node/edge 数组。
- [ ] `buildCanvasModel()` 从 `@bkg/schema/src/canvas-layout-metrics.js` 导入尺寸；测试每个 node box 精确为 260×96、嵌套 group bounds 使用同一尺寸，禁止在 Web 复制 magic numbers。
- [ ] 为 `applyCanvasFocus()` 写交集、preset core 不 dim、internal/cross/type relation、零匹配和“所有项仍返回”测试。
- [ ] 把 BookMap 内的 `buildRelations()` 抽到共享纯函数，增加 unified-canvas 与 single-book 两种 link policy；关系只来自 endpoint 命中。
- [ ] `NodeDetails.localSourceFingerprint` 改为 `string | null`；null 时 portable quote 仍显示，但 SourceQuoteItem 不渲染完整章节链接。
- [ ] 回归 E1 单书跨书链接、关闭 history、source quote 行为不变。
- [ ] 运行：

```fish
npm test -- packages/web/src/explore/canvas-model.test.ts packages/web/src/explore/focus-model.test.ts packages/web/src/components/node-details-model.test.ts packages/web/src/components/NodeDetails.test.tsx packages/web/src/pages/BookMapPage.test.tsx
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web package-lock.json
git commit -m "feat(web): establish deterministic canvas view models"
```

## Task 6：实现 locale 偏好与 Collection 工作区导航

**Files:**

- Modify: `packages/web/src/i18n/index.ts`
- Modify: `packages/web/src/i18n/i18n.test.ts`
- Create: `packages/web/src/i18n/locale-preference.ts`
- Create: `packages/web/src/i18n/locale-preference.test.ts`
- Create: `packages/web/src/components/LanguageSwitcher.tsx`
- Create: `packages/web/src/components/LanguageSwitcher.test.tsx`
- Create: `packages/web/src/components/CollectionWorkspaceLayout.tsx`
- Create: `packages/web/src/components/CollectionWorkspaceLayout.test.tsx`
- Modify: `packages/web/src/components/AppShell.tsx`
- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`

- [ ] 先测试 locale 优先级：有效 storage、无效 storage + `en-*` browser、无支持 browser、storage 异常；SSR/test 无 window 时回 `zh-CN`。
- [ ] `i18n.init` 使用 `resolveInitialLocale()`；LanguageSwitcher 是有 label 的 select，切换成功才写 `bkg.locale`，`document.documentElement.lang` 同步更新。
- [ ] 将 `collections/:routeKey` 改为 nested workspace route；layout loader 读取 dist index 中当前 route entry、collection、books、overview、view index，并仅在 `hasSkill=true` 时要求 skill manifest，子页面通过 `<Outlet>` 渲染。404 不能被当成“可选能力不存在”。
- [ ] 工作区导航顺序固定为概览、书籍、关联、探索、Skill、来源；“书籍”是按 Collection 顺序展开的真实单书链接组，不发明不存在的 `/books` index route。单书隐藏关联和探索，index entry 的 `hasSkill=false` 时隐藏 Skill；`hasSkill=true` 时 skill manifest 加载失败必须报损坏而非静默隐藏。多书缺 presentation 不渲染死入口。
- [ ] 导航 current state 使用 `aria-current="page"`；移动端允许换行/横向菜单按钮，但不得造成页面横向 overflow。
- [ ] `missingKeys()`、ESLint hardcoded string 纪律和 E1 routes 回归继续通过。
- [ ] 运行：

```fish
npm test -- packages/web/src/i18n packages/web/src/components/LanguageSwitcher.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/routes.test.tsx
npm run lint
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): add localized collection workspace navigation"
```

## Task 7：打通概览入口与完整连接目标

**Files:**

- Modify: `packages/web/src/pages/CollectionOverviewPage.tsx`
- Modify: `packages/web/src/pages/CollectionOverviewPage.test.tsx`
- Modify: `packages/web/src/components/ConnectionSummaryCard.tsx`
- Create: `packages/web/src/components/ConnectionSummaryCard.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] 先测试多书概览显示三个真实按钮，并保留现有单书 loader replace/redirect 到 Book Map 的测试；不要为不可到达的单书 `CollectionOverviewPage` 组件写入口断言。
- [ ] 单书 Book Map 与 `CollectionWorkspaceLayout` 测试负责断言 Book Map、Skill、来源入口可见，关联和探索入口不存在。
- [ ] “展示知识图谱”链接 `/graph`；“查看全部关联”链接 `/connections`；“浏览 Skill”只在 manifest 可用时显示。
- [ ] 推荐连接最多三张，严格按 `recommendedConnectionKeys` 顺序；未推荐的连接不补位，不按 edge 字典序假装推荐。
- [ ] ConnectionSummaryCard 有 target 时链接统一 explore URL；target null 时仍显示 explanation/书籍/关系类型但没有伪按钮。
- [ ] 卡片 accessible name 包含关系类型、两本完整书名和 explanation，不只依赖颜色/编号。
- [ ] 运行：

```fish
npm test -- packages/web/src/pages/CollectionOverviewPage.test.tsx packages/web/src/components/ConnectionSummaryCard.test.tsx
npm run lint
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): connect overview actions to published views"
```

## Task 8：实现桌面 KnowledgeCanvas renderer

**Files:**

- Create: `packages/web/src/explore/KnowledgeCanvas.tsx`
- Create: `packages/web/src/explore/KnowledgeCanvas.test.tsx`
- Create: `packages/web/src/explore/CanvasNode.tsx`
- Create: `packages/web/src/explore/CanvasNode.test.tsx`
- Create: `packages/web/src/explore/CanvasGroup.tsx`
- Create: `packages/web/src/explore/CanvasControls.tsx`
- Create: `packages/web/src/explore/CanvasLegend.tsx`
- Create: `packages/web/src/explore/AccessibleRelationList.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/knowledge.json`
- Modify: `packages/web/src/i18n/locales/en-US/knowledge.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/relations.json`
- Modify: `packages/web/src/i18n/locales/en-US/relations.json`

- [ ] 用 mocked `ResizeObserver` 写组件失败测试：五种 preset 都渲染所有 positions、全部 `layoutEdgeIds`，并保留 runtime 坐标；support links 使用独立 neutral edge type。
- [ ] 用 React Flow controlled nodes/edges 和 `nodesDraggable={false}`、`nodesConnectable={false}`、`elementsSelectable`；禁止浏览器计算新 position。
- [ ] CanvasNode 通过共享常量设置精确 260×96px inline size；标题单行、summary 两行、metadata 一行截断且 `overflow: hidden`。组件测试比较 DOM style 与共享常量，并用超长内容证明 bounding contract 不被撑大。
- [ ] preset 首次载入以 `fitNodeIds` 和 `` `${fitPadding}px` `` fit view；切 preset 后再 fit，新坐标过渡；测试 mock 收到 `"48px"` 而非 legacy number `48`；reduced motion 时不设置 transition。
- [ ] CanvasNode 复用稳定 book color/displayIndex/provenance/title-source accessible name；AI synthesis 中性灰并显示渲染层 AI 标记。
- [ ] full graph 渲染所有 book/theme container；common question 渲染问题说明、各书列和 convergence；layered 动态 band；multi-perspective 用 `centerPosition` 画非节点 subject，并用共享 `CANVAS_CENTER_NODE_SIZE_PX` 设置精确 40×40px inline size；组件测试比较 center DOM style 与共享常量；local bridge 高亮 core 但保留全图。
- [ ] SVG edge 之外必须有可键盘阅读的关系列表/图例；每种线型和 provenance 同时有文字，不依赖颜色。
- [ ] 焦点 controls 用 fieldset/radio 或 `aria-pressed` buttons；非匹配节点/边仍能键盘聚焦、点击与打开详情。
- [ ] 运行：

```fish
npm test -- packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/explore/CanvasNode.test.tsx packages/web/src/components/a11y.test.tsx
npm run typecheck
npm run lint
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): render deterministic desktop knowledge canvases"
```

## Task 9：实现移动 Canvas 退化与单书图形增强

**Files:**

- Create: `packages/web/src/explore/MobileKnowledgeCanvas.tsx`
- Create: `packages/web/src/explore/MobileKnowledgeCanvas.test.tsx`
- Create: `packages/web/src/explore/BookKnowledgeCanvas.tsx`
- Create: `packages/web/src/explore/BookKnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] 先测试移动 renderer 不挂载 `.react-flow`，按 group.order 显示全部知识卡和显式关系卡；focus 只重排/变淡，不删除。
- [ ] common-question supportLinks 显示独立“支持综合”卡，不调用 relation type；multi-perspective subject 只作 section heading。
- [ ] 单书页增加 `view=cards|graph` URL 参数：默认/非法值 replace 为 cards；chapter 存在时 replace 删除 `view=graph` 并禁用图形按钮；切换使用 push。
- [ ] 桌面 BookKnowledgeCanvas 从 `book.canvas.positions/edgeIds` 建 model；移动按 `book.canvas.groups`/themes 退化。两者都只接收 book.nodeIds/internalEdgeIds。
- [ ] 增加零内部边 regression：所有节点仍显示，关系区显示诚实空态，edge 数为 0。
- [ ] 主题卡 E1 的章节筛选、NodeDetails 与 source 回跳全部保留。
- [ ] 运行：

```fish
npm test -- packages/web/src/explore/MobileKnowledgeCanvas.test.tsx packages/web/src/explore/BookKnowledgeCanvas.test.tsx packages/web/src/pages/BookMapPage.test.tsx
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): add responsive book and collection graph views"
```

## Task 10：接通统一探索页和 `/graph` alias

**Files:**

- Create: `packages/web/src/pages/ExplorePage.tsx`
- Create: `packages/web/src/pages/ExplorePage.test.tsx`
- Create: `packages/web/src/pages/GraphAliasPage.tsx`
- Create: `packages/web/src/pages/GraphAliasPage.test.tsx`
- Create: `packages/web/src/components/ViewPicker.tsx`
- Create: `packages/web/src/components/ViewPicker.test.tsx`
- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`

- [ ] loader 用 Task 4 validator 组合全量 runtime；Canvas entry 取 knowledge presentation preset，MethodChain entry按 viewKey 加载独立 JSON；任何坏引用在组件渲染前失败。
- [ ] GraphAlias loader 读取 collection：单书使用 React Router `replace()` 到 `/books/<bookKey>?view=graph`；多书再读取 knowledge presentation、确认 `key=full-graph, kind=full-graph`，并 `replace()` 到 `knowledge-canvas?preset=full-graph`。不得用 `redirect(..., 302)` 冒充 history replace。
- [ ] Explore loader 对单书任何 `/explore/*` 深链同样 `replace()` 到 Book Map graph；memory router 测试从前一地址进入 alias 后按 Back，断言不会返回 `/graph` 或 `/explore/*`。
- [ ] ViewPicker 按 priority 展示最多 5 个 quick access，再提供全部 view index entries（其中 Canvas presets 最多 8 个，MethodChain 数量由已校验 index 决定）；选择 Canvas 设置 viewKey/preset，选择 chain 更换 path 并移除 preset。
- [ ] ExplorePage 根据 `<48rem` 选择 KnowledgeCanvas/MobileKnowledgeCanvas，根据 index type 选择 Canvas/MethodChain；不得根据 JSON 字段“长得像”来猜。
- [ ] node deep link 支持全部书籍节点和 ai_synthesis；打开 push、同页关系切节点 push、关闭 replace；无效 node replace 删除。
- [ ] 测试 preset back/forward、直接 deep link、invalid replace、关闭后 back 不重开、URL 编码 key。
- [ ] 删除 graph/explore Placeholder，并断言 production lazy chunk 才加载 renderer。
- [ ] 运行：

```fish
npm test -- packages/web/src/pages/ExplorePage.test.tsx packages/web/src/pages/GraphAliasPage.test.tsx packages/web/src/components/ViewPicker.test.tsx packages/web/src/routes.test.tsx
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): route unified knowledge exploration"
```

## Task 11：实现独立 MethodChainView

**Files:**

- Create: `packages/web/src/explore/MethodChainView.tsx`
- Create: `packages/web/src/explore/MethodChainView.test.tsx`
- Create: `packages/web/src/explore/method-chain-model.ts`
- Create: `packages/web/src/explore/method-chain-model.test.ts`
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/knowledge.json`
- Modify: `packages/web/src/i18n/locales/en-US/knowledge.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/relations.json`
- Modify: `packages/web/src/i18n/locales/en-US/relations.json`

- [ ] 为纯 model 写测试：steps 保持声明顺序和 role；transition 必须引用真实 edge；phase 只组织已有 step且始终展开；branch 不并入主链、默认收起。
- [ ] 桌面呈现目标、entry、按 role 的 step flow、transition explanation、phase 和 branch；移动呈现纵向 step list，不缩放桌面 flow。
- [ ] branch disclosure 使用原生 button + `aria-expanded`；phase 只渲染始终展开的 section heading，不提供折叠按钮、`aria-expanded` 或折叠状态。阶段折叠属于 P1。
- [ ] step 是可键盘打开 NodeDetails 的 button；transition/branch edge 的完整 explanation 有可见文本。
- [ ] MethodChain 不读取 Canvas positions，不调用 React Flow，不把顺序推断为未声明 edge。
- [ ] 运行：

```fish
npm test -- packages/web/src/explore/method-chain-model.test.ts packages/web/src/explore/MethodChainView.test.tsx packages/web/src/pages/ExplorePage.test.tsx
npm run lint
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): render curated method chains"
```

## Task 12：实现连接目录与筛选

**Files:**

- Create: `packages/web/src/pages/ConnectionCatalogPage.tsx`
- Create: `packages/web/src/pages/ConnectionCatalogPage.test.tsx`
- Create: `packages/web/src/connections/connection-catalog-model.ts`
- Create: `packages/web/src/connections/connection-catalog-model.test.ts`
- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/relations.json`
- Modify: `packages/web/src/i18n/locales/en-US/relations.json`

- [ ] loader 读取 collection、books、overview、nodes、edges；验证每张卡的 edge/两个 node/两个 book/target；不自行从全 edges 生成目录条目。
- [ ] 筛选 model 支持 relation type 多选和 participating book 多选，维度间 AND、同维度 OR；清空筛选恢复 Compiler 顺序。
- [ ] 每张卡显示 Compiler 发布的 title、完整书名、两端节点、relation label、explanation 和目标按钮；target null 显示“没有已策展探索视图”，不可伪链接。
- [ ] 筛选状态进 URL `type=` / `book=`，重复参数排序唯一；无效值 replace 清除；Back 恢复上次筛选。
- [ ] 单书 Collection loader redirect 到单书地图；多书零 connection 显示空态和书籍导航，不生成关系。
- [ ] 移动为单列卡片和可折叠筛选；触控目标 44×44px，无横向滚动。
- [ ] 运行：

```fish
npm test -- packages/web/src/connections/connection-catalog-model.test.ts packages/web/src/pages/ConnectionCatalogPage.test.tsx packages/web/src/routes.test.tsx
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): add filterable cross-book connection catalogue"
```

## Task 13：实现安全只读 Skill 浏览器

**Files:**

- Create: `packages/web/src/pages/SkillBrowserPage.tsx`
- Create: `packages/web/src/pages/SkillBrowserPage.test.tsx`
- Create: `packages/web/src/skill/skill-tree.ts`
- Create: `packages/web/src/skill/skill-tree.test.ts`
- Create: `packages/web/src/skill/SkillFileTree.tsx`
- Create: `packages/web/src/skill/SkillDocument.tsx`
- Create: `packages/web/src/skill/SkillDocument.test.tsx`
- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] 从 manifest.files 建稳定目录树，directory 在 file 前、同类字典序；初始文件固定 entryFile。
- [ ] 当前文件进 URL `?file=<relative-path>`；合法内部链接和文件树选择 push，invalid/missing replace 为 entryFile，Back 恢复文件。
- [ ] Markdown 使用 react-markdown + remark-gfm，不启用 raw HTML；自定义 link renderer 只接受 Task 4 解析后的清单内 `.md/.json`，fragment 滚动当前 heading。
- [ ] JSON 只做 `JSON.parse` 后格式化到 `<pre><code>`；非法 JSON 显示损坏产物错误，不当 Markdown，也不吞错。
- [ ] `<img>`、外部链接、绝对路径、protocol、清单外链接不发网络请求；显示明确不可用标记。
- [ ] 桌面文件树与正文双栏；移动目录为单一可关闭 overlay，与任何文档内 dialog 不叠层；正文 320px/200% 可读。
- [ ] 测试 HTML 注入被转义、`../` traversal、URL encoding、internal link、JSON、404 和 manifest drift。
- [ ] 运行：

```fish
npm test -- packages/web/src/skill/skill-tree.test.ts packages/web/src/skill/SkillDocument.test.tsx packages/web/src/pages/SkillBrowserPage.test.tsx packages/web/src/routes.test.tsx
npm run lint
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "feat(web): browse published collection skills safely"
```

## Task 14：补齐 E2 无障碍、bundle 和真实浏览器回归

**Files:**

- Create: `packages/web/src/e2-accessibility.test.tsx`
- Create: `packages/web/src/build/bundle-policy.ts`
- Create: `packages/web/src/build/bundle-policy.test.ts`
- Create: `packages/web/src/build/published-dist-server.ts`
- Create: `packages/web/src/build/published-dist-server.test.ts`
- Create: `packages/web/scripts/check-built-bundle.ts`
- Create: `packages/web/scripts/serve-published-dist.ts`
- Create: `packages/web/playwright.published.config.ts`
- Create: `packages/web/e2e/published-shell.spec.ts`
- Modify: `packages/web/package.json`
- Modify: `packages/web/tsconfig.json`
- Modify: `packages/web/src/components/a11y.test.tsx`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Create: `packages/web/e2e/gate-3b-layout.spec.ts`
- Modify: `packages/web/src/styles.css`

- [ ] axe matrix 覆盖五类 Canvas、MethodChain、连接目录、Skill markdown/json、两种 locale 和 NodeDetails open state；零 serious/critical violation。
- [ ] 键盘测试覆盖 skip link、workspace nav、view picker、focus controls、Canvas node、关系列表、branch disclosure、phase headings、filter、Skill tree、Escape/focus restore；phase 不产生折叠 tab stop。
- [ ] `bundle-policy.test.ts` 用合成 manifest/chunk fixture 测规则；`check-built-bundle.ts` 在 `npm run build` 后读取真实 Vite manifest/JS chunks，检查 manifest 输入和 chunk 内容不含 `elkjs` 包标识或其已知 worker/runtime signature、不含 local-source paragraph fixture text，且 Canvas 与 Markdown renderer 不进入 Collection list initial chunk。不要用过宽的裸 `ELK` 字符串匹配正常 UI 文案。增加 `check:bundle` script，避免普通 `npm test` 依赖预先存在的 ignored build 目录。
- [ ] 实现只用于验收的 production server：仓库根 `dist/` 原样服务 index、assets、data、skills，仓库根 `local-sources/` 独立挂到 `/local-sources`；`/assets`、`/data`、`/skills`、`/local-sources` miss 必须 terminal 404，其他无扩展名 GET/HEAD deep route 才 SPA fallback 到根 `dist/index.html`。测试正常文件、四类 miss、deep-route fallback、非 GET、path traversal 和错误 content type。
- [ ] `serve-published-dist.ts` 默认监听 4173，增加 `serve:published` 与 `test:e2e:published` scripts；`playwright.published.config.ts` 只运行 `published-shell.spec.ts`，webServer 使用该命令而不是 Vite dev/preview。
- [ ] `tsconfig.json` 显式包含 `scripts`、`playwright.config.ts` 和 `playwright.published.config.ts`，保证新构建脚本、发布服务器与两套 Playwright 配置都进入 Web typecheck；不得依赖运行时转译掩盖类型错误。
- [ ] production smoke 不拦截 `/assets`、`/data`、`/skills` 请求：直接打开一个 deep route，确认根 `dist/index.html` 启动、lazy chunk 成功加载、正式 collection runtime 可读；再打开 Skill 文件和本地来源，证明 publication transaction 的三个出口与 SPA fallback 都在运行。
- [ ] Playwright fixture 扩为两书、三条跨书关系、五种 Canvas kind、一条包含 phase 分组和 branch 的 MethodChain，以及安全 Skill 文件；phase 数据不含折叠字段，数据全部通过 Schema。
- [ ] 在 320×568、768×1024、1440×900 断言无横向 overflow、移动不挂 `.react-flow`、桌面位置可见、44×44px touch targets、bottom sheet 单层。
- [ ] reduced-motion 断言 preset/viewport transition 小于 1ms；forced-colors 断言 node/edge/focus/selected state 仍有文字或系统色边框。
- [ ] Playwright 不冒充原生 200% 浏览器 zoom；自动化覆盖 200% text-only setting 可实现部分，native zoom 留 Gate 人工项并明确记录。
- [ ] 运行：

```fish
npm test -- packages/web/src/e2-accessibility.test.tsx packages/web/src/build/bundle-policy.test.ts packages/web/src/build/published-dist-server.test.ts
npm run build
npm run check:bundle --workspace @bkg/web
npm run test:e2e --workspace @bkg/web
npm run typecheck
npm run lint
```

- [ ] Commit：

```fish
git add packages/web
git commit -m "test(web): cover responsive exploration journeys"
```

## Task 15：执行正式发布并完成 Gate 3b

**Files:**

- Create: `docs/acceptance/2026-08-03-gate-3b.md`

- [ ] 从 clean worktree 构建 Web shell并正式发布全部 route：

```fish
npm run build
npm run compile -- publish --route negotiation-strategy--a13f2c
npm run test:e2e:published --workspace @bkg/web
npm run serve:published --workspace @bkg/web
```

- [ ] Journey A：从 Collection 概览进入 full graph，确认 25 节点、所有真实 edge、两本书颜色/编号、provenance 与图例，不出现 inferred edge。
- [ ] Journey B：分别用 book/provenance/relation 聚焦，确认非匹配项仍存在可点；切 preset 后 Back 恢复前一 preset。
- [ ] Journey C：用正式数据解释至少三条增量关系：僵局处理×过程、搁置争议×听众效应、信息获取×ICAP/决策结构；逐条记录两书不同贡献。
- [ ] Journey D：进入正式 `stalemate-to-audience` MethodChain，按 3 个 steps 与 2 个显式 transitions 走完主链，形成一条可执行组合；正式数据没有 phase/branch，不把 fixture 能力写成正式观察，也不得把视觉相邻当关系。
- [ ] Journey E：从 Canvas/MethodChain 节点打开详情，查看 portable quote，再进入两端本地章节；关闭后 Back/history 不重开旧 drawer。
- [ ] Journey F：连接目录按关系类型和参与书籍筛选，推荐按钮到正确 Canvas preset/MethodChain；单书无连接入口。
- [ ] Journey G：Skill 页打开 SKILL.md、knowledge-map、一本 books 文件、一个 module 和 references JSON/Markdown；内部链接工作，外链/越界不请求。
- [ ] Journey H：切换 `zh-CN/en-US`，刷新后保持；固定 UI 翻译，书名/节点/解释/Skill 内容不被伪翻译。
- [ ] Journey I：真实浏览器桌面、320 CSS px、原生 200% zoom、键盘、screen-reader landmark、reduced-motion 和 forced-colors 人工验收；环境无法执行的项明确 open，不写“通过”。
- [ ] 在自动化记录中单列 fixture MethodChain：覆盖 phase 始终展开、branch 默认折叠/展开、键盘和移动纵向布局；不得把该结果冒充正式策展数据。
- [ ] 所有 Journey A–I 均以 `serve:published` 的根 `dist/` 为对象；记录实际节点/边/source/preset/chain/file 数、浏览器版本、入口 HTML 与 lazy chunk URL、命令输出摘要、观察与未关闭项；不复制完整原文到验收文档。
- [ ] Commit：

```fish
git add docs/acceptance/2026-08-03-gate-3b.md
git commit -m "docs: record multi-book exploration acceptance"
```

## Task 16：全分支回归、合同审计与提交故事线

**Files:**

- Review all changed files from the merge base
- Modify only files required by review findings

- [ ] 运行完整回归：

```fish
npm test
uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run check:bundle --workspace @bkg/web
npm run test:e2e --workspace @bkg/web
npm run compile -- publish --route negotiation-strategy--a13f2c
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

- [ ] published E2E 必须使用上一条正式 publish 刚生成的根 `dist/`；不得复用 Task 15 遗留产物。最终回归从 clean worktree 执行 `build → publish → test:e2e:published`，保证 clean checkout 与长期工作区验证同一当前提交。

- [ ] 对照 product spec 逐项审计 full/common/layered/multi-perspective/local-bridge、single-book graph、connections、MethodChain、Skill、locale、mobile、source round-trip 和 Gate 3b。
- [ ] `rg` 审计：无 Placeholder 路由、无浏览器 ELK、无 inferred/similarity edge、无 raw HTML、无清单外 Skill fetch、无硬编码可见字符串、无 local-sources 进入 build。
- [ ] specification-compliance review 必须先于 code-quality review；每个 finding 先写回归测试再改实现，再重跑受影响套件和全量套件。
- [ ] 检查提交历史是清晰故事线，不保留 `fix:`/`wip`/“address review”提交。使用交互式 rebase 将修正折叠回对应 feat/test/docs commit；不得制造 merge commit。
- [ ] 最终期望故事线：产品合同 → Schema → Compiler → loader → view model → locale/navigation → overview → desktop Canvas → responsive/single-book Canvas → explore routing → MethodChain → connections → Skill → quality gates → acceptance。
- [ ] 最终确认：

```fish
git status --short
git log --oneline --decorate main..HEAD
```

期望：worktree clean；提交均为 Conventional Commits；没有独立修复提交；Gate 3b 唯一 open 项只能是已明确需要真实外部环境的人工验收。

## 最终验收矩阵

| 合同 | 自动化 | 正式人工验收 |
|---|---|---|
| 所有节点/边保持、预设只改变布局与权重 | Schema + model + renderer tests | A/B |
| 五种 Canvas renderer | views fixture + component tests | 正式数据覆盖已有 kinds；不伪造 layered |
| 三类焦点与稳定书籍视觉身份 | focus tests + axe + forced-colors | B/C |
| MethodChain 独立语义 | fixture 覆盖 phase 常开与 branch 折叠 | D 只验证正式主链 |
| 节点 → portable quote → 两端原文 | loader/page tests | E |
| 连接目录与有效 presentation target | Compiler + page tests | F |
| Skill 清单、路径安全与只读渲染 | Schema/Compiler/security tests | G |
| locale 偏好与原内容不翻译 | i18n/page tests | H |
| 320px、触控、reduced-motion、forced-colors | Playwright | I |
| 原生 200% browser zoom | 不以 CSS zoom 伪造 | I，真实浏览器 |
| 发布安全、无 ELK/原文进 bundle | build/scan/bundle tests | 发布产物抽查 |
| 根 `dist/` HTML、lazy chunks、SPA fallback 与三类数据出口 | published-server unit + production Playwright smoke | A–I 均使用 production server |
