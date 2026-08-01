# P0-E1 实施计划：基础阅读与来源体验

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task finishes with a
> specification-compliance review followed by a code-quality review.

**目标：** 在不依赖 KnowledgeCanvas 的前提下，交付 Collection 列表、Collection 概览、单书主题卡片地图、节点与来源详情，以及按需加载的本地章节阅读体验，并通过 Gate 3a。

**架构：** React Router route loaders 只读取 Compiler 已发布的静态合同；所有 JSON 在页面渲染前由 `@bkg/schema` 校验。Vite 开发服务器分别挂载仓库根 `dist/data` 与 `local-sources`；生产 Web shell 先构建到 `packages/web/dist`，再由 D3 publication candidate 复制、扫描并与 data/skills 一起原子提交到唯一可部署的根 `dist/`。本地完整原文按“根索引 → 逐书索引 → 当前章节”三级按需探测。页面共享同一套响应式 App Shell、节点详情内容和方向可配置 Overlay；URL 保存章节、来源与节点详情状态，来源可用性只保存在当前页面进程内存。

**技术栈：** React 19、React Router 7、TypeScript、Zod、i18next/react-i18next、Vitest 2、Testing Library、vitest-axe、Playwright、Vite 5、CSS custom properties；不引入图渲染器、状态管理库或客户端布局引擎。

---

## 起点状态（2026-08-01）

- `main` 已 fast-forward 到 P0-D3 的 `69f3bc2`，没有 merge commit。
- P0-D3 已通过：TypeScript/Web 1015 tests、Parser 312 tests，以及 typecheck、lint、build。
- `packages/web/src/routes.tsx` 已声明全部产品路由，但页面仍是 `Placeholder`。
- `KnowledgeNodeCard` 已具备 provenance、书籍编号、AI 命名标记和完整 accessible name。
- `Overlay` 已统一 `side | bottom-sheet` 两种 placement 和 dialog 语义，但尚未实现关闭、焦点陷阱、焦点恢复、Escape 与滚动锁定。
- Vite 开发服务器已把仓库根 `local-sources/` 独立挂载到 `/local-sources`；生产构建不会复制它。
- Compiler 已发布 E1 所需的 `index.json`、collection/nodes/edges/sources/overview、逐书 runtime，以及 local source 根索引、逐书索引和章节 shard。

基线命令：

```fish
npm test
uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
```

## 本阶段边界

### 本阶段交付

- `/collections` Collection 列表；
- `/collections/:routeKey` 多书 Collection 概览与单书 Collection 自动重定向；
- `/collections/:routeKey/books/:bookKey` 主题分组卡片版单书知识地图；
- 节点、限长引用和真实显式关系详情；
- 本地来源 `ready | unavailable | mismatch` 运行时探测；
- `/collections/:routeKey/sources` 逐章阅读、source/anchor 定位与高亮；
- 桌面 Drawer、移动全屏 bottom sheet、键盘与窄屏验收；
- Gate 3a 的 fixture 自动化与正式谈判 Collection 人工验收记录。

### 明确不做

| 事项 | 归属 |
|---|---|
| KnowledgeCanvas、React Flow、Canvas presets、客户端图布局 | P0-E2 |
| 连接目录完整页、MethodChainView、统一探索页真实实现 | P0-E2 |
| Collection Skill 文件浏览页 | P0-E2 |
| 全局语言切换和 locale 偏好持久化 | P0-E2 |
| `build` / `analyze` / `update` 用户命令 | P0-F |
| 原文全文搜索、节点搜索、收藏与学习状态 | P1/P2 |
| 根据主题顺序、章节顺序或相似度推断任何 KnowledgeEdge | 永不做 |

E2 路由继续保留可识别的占位页；E1 不渲染尚未可用的假入口。当前默认语言继续为 `zh-CN`，但所有新增可见文案同时补齐 `zh-CN` 与 `en-US` key。

## 关键设计决定

### 1. 页面只消费发布合同，不重建语义

| 页面/能力 | 读取路径 |
|---|---|
| Collection 列表 | `/data/index.json` |
| Collection 概览 | `/data/collections/<routeKey>/{collection,nodes,edges}.json`、`views/overview.json`、`/data/books/<bookKey>.json` |
| 单书地图 | `/data/books/<bookKey>.json`、collection `nodes.json`、`edges.json`、`sources.json` |
| Drawer 限长证据 | collection `nodes.json`、`edges.json`、`sources.json` |
| 本地来源探测 | `/local-sources/index.json`、`books/<bookKey>/index.json` |
| 当前章节 | `/local-sources/books/<bookKey>/chapters/<chapterKey>.json` |

前端不得读取 `compiled/`、`curation/`、原始书文件或 `.work/`，不得调用 LLM，也不得从节点或来源重新总结内容。

### 2. 路由 loader 负责边界校验，组件只接收可渲染模型

所有静态 JSON 通过统一的 `fetchJson(path, schema, signal)` 加载；HTTP 非 2xx、JSON 解析失败和 Schema 失败均转换为含 `path` 的 `DataLoadError`。route loader 组合数据并检查交叉引用：routeKey、bookKey、nodeId、edgeId、sourceKey 必须全部解析。组件不接收 `unknown`，也不在渲染期间发起隐式请求。

数组文件使用显式 Schema：

```ts
const knowledgeNodesSchema = z.array(knowledgeNodeSchema);
const knowledgeEdgesSchema = z.array(knowledgeEdgeSchema);
const sourceSpansSchema = z.array(sourceSpanSchema);
```

### 3. 主题和关系都只使用 Compiler 的显式结果

- 主题顺序使用 `bookRuntime.themes` 顺序；主题内节点顺序使用 `theme.nodeIds` 顺序；
- 章节过滤条件是节点任一 `sourceKey` 对应的 `SourceSpan.chapterKey` 等于 URL 的 `chapter`；
- 过滤后保留原主题顺序，空主题不显示；没有匹配节点时显示诚实空状态；
- Drawer 关系只来自 `edges.json` 中 `from === node.id || to === node.id` 的条目；
- 无书内关系的书仍渲染所有主题与节点，不生成线、步骤或“相关”推断。

### 4. 限长引用始终可看，完整原文必须通过逐书指纹门槛

来源能力使用如下 discriminated union：

```ts
type LocalSourceAvailability =
  | { state: "ready"; index: LocalSourceBookIndex }
  | { state: "unavailable" }
  | { state: "mismatch" };
```

首次需要来源能力时请求根索引；具体书籍首次需要时请求逐书索引并比较：

```ts
localIndex.localSourceFingerprint === book.localSourceFingerprint
```

只有 `ready` 可请求章节 shard。“根索引存在”不能代表所有书 ready；404、网络失败或根索引没有该书均为 `unavailable`；指纹不同只为 `mismatch`，不得降级为 unavailable，也不得按章节名或段落序号兜底。非法 JSON、Schema 违规或索引 path 与 book/chapter key 不一致属于损坏数据，抛 `DataLoadError` 并显示独立错误，不塞进三态 union。结果只放模块级 `Map`，不写 `localStorage`；章节请求接受 AbortSignal，切换章节时必须中止旧请求。

### 5. URL 是章节、来源与节点详情的可分享状态

单书地图使用 `?chapter=<chapterKey>`。来源页使用：

```text
/collections/<routeKey>/sources?book=<bookKey>&chapter=<chapterKey>&source=<encodedSourceKey>
```

`source` 解析到 portable `SourceSpan` 后，其 `anchorIds` 决定高亮段落；URL 不重复携带可被篡改的 anchor 列表。无效参数使用 `replace` 规范化到该 Collection 第一本 ready 书的第一章；若无 ready 书则保留来源不可用状态，不尝试加载章节。

节点详情使用 `?node=<nodeId>`：卡片打开时 push 一条 history entry；关闭按钮、Escape 和 backdrop 使用 replace 删除 `node`，因此关闭后再后退不会重开节点；用户在节点打开时直接按浏览器 Back，则自然回到无 `node` 的上一条 entry。直接访问含 `?node=` 的深链时，关闭仍使用 replace，不调用 `navigate(-1)` 跳离当前书页。

### 6. 同一个 Overlay 承担桌面与移动详情

CSS media query 决定 `side` 或 `bottom-sheet`，但 JSX 内容只有一份。Overlay 合同增加 `onClose`、`initialFocusRef` 和背景层；打开时锁 body 滚动并把焦点移入，Tab/Shift+Tab 留在 dialog 内，Escape 和背景点击关闭，关闭后恢复触发卡焦点。Overlay 只发出关闭意图，BookMap 页面按上一节的 push/replace 合同管理 URL history。

## Task 1：先补齐 E1 窄屏线框与交互合同

**Files:**

- Modify: `docs/product/product-spec.md`
- Test: documentation self-review and completion-marker scan

- [ ] 在 §6.1 Collection 列表补窄屏线框：单列 Collection 卡、搜索框全宽、统计换行、整卡打开，最小触控目标 44×44px。
- [ ] 在 §6.2 Collection 概览补窄屏线框：标题与操作纵向排列，书籍卡单列，主题覆盖改为逐主题书籍条，推荐连接卡单列；单书 Collection 不经过此页。
- [ ] 在 §6.7 补移动 bottom sheet 线框：固定标题/关闭区、可滚动内容区、来源与关系顺序、底部安全区；禁止把桌面 Drawer 等比压窄。
- [ ] 在 §6.10 补窄屏来源页线框：章节树改为可关闭目录层，正文单列，当前 source 高亮，返回节点按钮不遮挡正文。
- [ ] 把断点行为写成合同而非具体设备名称：`< 48rem` 使用移动结构，`>= 48rem` 使用桌面结构；支持 320 CSS px 宽度和 200% 文本缩放。
- [ ] 明确移动端目录层与节点详情不能同时打开；打开后者时先关闭前者。
- [ ] 修正 §6.1 的数据合同歧义：列表卡所需的 description 与书名摘要由 Compiler 聚合进 `index.json`；确定性 portable index 不写“生成时间”。
- [ ] 修正 §6.3 章节模式：删除没有运行时数据来源的“本章摘要”，固定为“本章标题、主题分组知识点、查看完整章节”；E1 不允许前端拼接节点 summary 冒充章节摘要。若未来需要章节摘要，必须另立策展字段和 Compiler 合同。
- [ ] 修正 §6.7 Drawer 跳转：URL 携带 `book=<bookKey>&chapter=<chapterKey>&source=<sourceKey>`，不再携带 `anchorIds`；来源页只从已校验的 SourceSpan 解析 anchorIds。
- [ ] 自检产品文档没有把 Canvas、连接目录或 Skill 页误纳入 E1。
- [ ] Commit：

```fish
git add docs/product/product-spec.md
git commit -m "docs(product): define mobile contracts for foundational reading"
```

## Task 2：补齐 E1 列表与概览所需的发布数据合同

**Files:**

- Modify: `packages/schema/src/collection-curation.ts`
- Modify: `packages/schema/src/collection-curation.test.ts`
- Modify: `packages/schema/src/runtime.ts`
- Modify: `packages/schema/src/runtime.test.ts`
- Modify: `packages/schema/src/source.ts`
- Modify: `packages/schema/src/source.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-index.ts`
- Modify: `packages/compiler/src/emit-dist-index.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/compiler/src/compile-input.test.ts`
- Modify: `packages/compiler/src/curation/formal-workspace.test-support.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.test.ts`
- Modify: `packages/compiler/src/curation/gate-1-cli.test.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`
- Modify: `curation/collections/negotiation-strategy--a13f2c/collection.yaml`
- Modify: `fixtures/ui/minimal/curation/collections/fixture-collection--f00001/collection.yaml`
- Modify: `fixtures/ui/views/curation/collections/views-collection--f00002/collection.yaml`
- Modify: `fixtures/ui/publication/curation/collections/publication-fixture--f00003/collection.yaml`
- Modify: `docs/product/product-spec.md`

当前 `distIndexSchema` 只有数量，无法按 §6.1 直接读取 index 后显示书名；`collectionSchema` 也没有 §6.2 所需的 description；`SourceSpan` 没有 §6.10“查看引用它的节点”所需的反向引用。先在 Compiler 边界解决，不允许 Web fan-out 请求所有 Collection 或在章节加载后猜反向引用来弥补发布合同。

- [ ] 先写 Schema/Compiler 失败测试，要求 collection curation/runtime 有非空 `description`，index entry 有同一 description 和稳定排序的书籍摘要。
- [ ] 将 index 中书籍摘要固定为最小 portable 结构：

```ts
books: z.array(z.object({
  bookKey: z.string().min(1),
  title: z.string().min(1),
}).strict()).min(1)
```

- [ ] `buildDistData()` 将 `input.collection.description` 原样投影到 `collection.json`；`buildDistIndex()` 从 `data.collection.description` 和 `data.books` 聚合，不重复读取 YAML。
- [ ] `bookCount === books.length` 由 `distIndexSchema.superRefine()` 强制；书籍数组保持 Collection `bookKeys`/displayIndex 顺序，不按标题排序。
- [ ] 给 `sourceSpanSchema` 增加必填但允许为空的 `referencedByNodeIds: z.array(z.string().regex(/^n_[a-z0-9_]+$/))`；Compiler 在所有节点生成后按 `node.sourceKeys` 建立去重、按 node id 排序的反向索引。禁止把 theme sourceRefs 或 edge evidence 混入“知识项引用数”。
- [ ] 在 `emit-dist-data.test.ts` 增加仅被 `relation.evidenceSourceRefs` 使用的 source，断言它仍发布且 `referencedByNodeIds` 精确等于 `[]`；另测多个节点共享 source 时 ID 去重并排序。
- [ ] 更新产品规格 §7.3 SourceSpan 示例与 §6.10 说明，明确反向索引由 Compiler 写入 `sources.json`，Web 只消费，不重新计算；`referencedByNodeIds` 不参与来源身份、锚点迁移或摘录预算。
- [ ] 给正式 Collection 写产品描述：“比较两本谈判经典在策略节奏、利益分析、信息获取与决策结构上的互补方法。”；三个 synthetic fixture 写明确的 fixture 描述。
- [ ] 更新 formal workspace builder、`compile-input.test.ts` 与 `source-manifest.test.ts` 的显式 `CollectionCuration`、fingerprint/Gate 1/authority inventory 测试中的对象或内联 YAML，以及四份 collection YAML；不放宽为 optional/default。
- [ ] 不向 index 加 `generatedAt`：D3 的确定性 portable data 不允许当前时间；诊断时间仍只属于本地 build report。
- [ ] 运行：

```fish
npm test -- packages/schema/src/source.test.ts packages/schema/src/runtime.test.ts packages/schema/src/collection-curation.test.ts packages/compiler/src/emit-dist-index.test.ts packages/compiler/src/emit-dist-data.test.ts
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/schema packages/compiler curation/collections fixtures/ui docs/product/product-spec.md
git commit -m "feat(compiler): publish collection catalogue metadata"
```

## Task 3：打通开发静态根与可部署 `dist/` 原子组装

**Files:**

- Modify: `packages/web/vite.config.ts`
- Create: `packages/web/src/vite-static-roots.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Create: `packages/compiler/src/publication/web-assets.ts`
- Create: `packages/compiler/src/publication/web-assets.test.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.test.ts`
- Modify: `packages/compiler/src/publication/publish.ts`
- Modify: `packages/compiler/src/publication/publish.test.ts`
- Modify: `packages/compiler/src/publication/gate-2c.test.ts`

Vite 继续把纯 Web build 写入被忽略的 `packages/web/dist/`，绝不能直接写仓库根 `dist/`：根 `dist/` 是 D3 publication transaction 的单一原子 target。正式顺序固定为“Vite build Web shell → Compiler 将 shell 纳入 candidate → 扫描 → 与 data/skills 一起提交”。

- [ ] 先写失败测试，证明开发服务器静态根必须同时包含：仓库根 `dist/data` → `/data`、仓库根 `local-sources` → `/local-sources`；`vite build` 不复制 local-sources 或根 dist/data。
- [ ] 将 Vite plugin 泛化为两个只在 `serve` 生效的明确 mount，并导出可测路径解析函数：

```ts
export function repositoryStaticRoots() {
  return {
    data: fileURLToPath(new URL("../../dist/data/", import.meta.url)),
    localSources: fileURLToPath(new URL("../../local-sources/", import.meta.url)),
  };
}
```

- [ ] 保持 Vite `build.outDir` 为 `packages/web/dist`，开启 `build.manifest=true`、关闭 sourcemap；每次 build 清理的只能是该目录，不能清理仓库根 `dist/`。
- [ ] 新建 `captureWebAssetInventory(<workspace>/packages/web/dist)`：只读取 UTF-8 的 `index.html`、`.vite/manifest.json` 和 manifest 引用的 `assets/*.{js,css}`，按相对路径排序并保存 bytes/sha256 与整体 `inventoryHash`；拒绝 symlink、路径穿越、source map、未知扩展、未被 manifest 引用的 stale asset，以及与 `dist/data`、`dist/skills` 冲突的相对路径。
- [ ] 给 `BuildCandidateOptions` 增加必填 `webAssets: WebAssetInventory`；candidate 只从 inventory 的不可变 bytes 写入 `candidate/dist/`，构建过程中不重新读取 `packages/web/dist`。缺少 index、manifest 或被引用 asset 时，在 transaction commit 前以 `BuildCandidateError` 阻断。
- [ ] `finishPublish()` 在拿到 publication lock 后、创建 candidate 前捕获 inventory；commit 前重新捕获一次并比较 `inventoryHash`，Web shell 在发布期间变化时阻断并保留上一版，与 authority inventory CAS 语义一致。
- [ ] 给 artifact scanner 增加 `web-static` tier：允许 Vite 生成的外链 `<script type="module" src="/assets/...">`，拒绝 inline script、inline event handler、`javascript:`、iframe、本机绝对路径和指向 compiled/curation/.work 的引用；Web bundle 可以包含公开 endpoint 常量 `/data` 与 `/local-sources`，但不得嵌入任何 chapter paragraph；JS/CSS 必须是合法 UTF-8 且无 NUL。
- [ ] `web-assets.test.ts` 覆盖缺文件、stale asset、symlink、manifest 穿越、内容变化和确定性 hash；`build-candidate.test.ts` 使用捕获后的最小 Web inventory，断言 candidate 同时包含 `dist/index.html`、`dist/assets/*.js`、`dist/data/index.json`、`dist/skills/...`，且 output manifest hash 覆盖 Web assets。
- [ ] `publish.test.ts` 与 Gate 2c fixture 在调用 publish 前建立合法 Web shell，断言发布后的根 `dist/` 是可直接部署的完整树；旧版 dist 在 Web shell 缺失或扫描失败时保持不变。
- [ ] 开发与正式执行顺序写入 Gate 3a：

```fish
npm run build --workspace @bkg/web
npm run compile -- publish --route negotiation-strategy--a13f2c
npm run dev --workspace @bkg/web
```

- [ ] 运行：

```fish
npm test -- packages/web/src/vite-static-roots.test.ts packages/compiler/src/publication/web-assets.test.ts packages/compiler/src/publication/artifact-scan.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/publish.test.ts packages/compiler/src/publication/gate-2c.test.ts
npm run typecheck
npm run build
```

- [ ] Commit：

```fish
git add packages/web/vite.config.ts packages/web/src/vite-static-roots.test.ts packages/compiler/src/publication
git commit -m "feat(publication): assemble web shell into deployable dist"
```

## Task 4：建立 Web 测试支撑、设计 tokens 与数据加载边界

**Files:**

- Modify: `packages/web/package.json`
- Modify: `package-lock.json`
- Create: `packages/web/src/styles.css`
- Create: `packages/web/src/data/fetch-json.ts`
- Create: `packages/web/src/data/runtime-data.ts`
- Create: `packages/web/src/data/runtime-data.test.ts`
- Modify: `packages/web/src/main.tsx`

- [ ] 先安装交互测试依赖：

```fish
npm add --workspace @bkg/web --save-dev @testing-library/user-event
```

- [ ] 写失败测试，覆盖成功解析、HTTP 404、非法 JSON、Schema 不匹配，以及错误消息包含请求路径。
- [ ] 实现 `DataLoadError` 与泛型加载器：

```ts
type DataLoadErrorKind = "http" | "invalid-json" | "schema";

export class DataLoadError extends Error {
  constructor(
    readonly path: string,
    readonly kind: DataLoadErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(`${path}: ${message}`);
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export async function fetchJson<T>(path: string, schema: ZodType<T>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new DataLoadError(path, "http", `HTTP ${response.status}`, response.status);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new DataLoadError(path, "invalid-json", "invalid JSON");
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new DataLoadError(path, "schema", parsed.error.message);
  return parsed.data;
}
```

- [ ] 在 `runtime-data.ts` 导出 typed path/loaders：`loadDistIndex`、`loadCollection`、`loadBook`、`loadNodes`、`loadEdges`、`loadSources`、`loadOverview`；所有 routeKey/bookKey 先 `encodeURIComponent`。
- [ ] 测试 AbortSignal 原样传给 fetch，并保证 `AbortError` 不被错误包装成 `DataLoadError`；后续来源探测可以据 `kind/status` 区分不可用与损坏数据。
- [ ] 建立全局 tokens：中性背景、文字层级、边框、固定 `book-1..book-N` 色条、focus ring、间距、最大阅读宽度、`prefers-reduced-motion`；颜色不承担唯一语义。
- [ ] 在 `main.tsx` 引入 `styles.css`，不在组件内散落 style object。
- [ ] 运行：

```fish
npm test -- packages/web/src/data/runtime-data.test.ts
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web/package.json package-lock.json packages/web/src/main.tsx packages/web/src/styles.css packages/web/src/data
git commit -m "feat(web): add validated runtime data loading"
```

## Task 5：建立响应式页面外壳、错误边界与真实 E1 路由

**Files:**

- Create: `packages/web/src/components/AppShell.tsx`
- Create: `packages/web/src/components/PageStatus.tsx`
- Create: `packages/web/src/pages/RouteErrorPage.tsx`
- Create: `packages/web/src/pages/CollectionListPage.tsx`
- Create: `packages/web/src/pages/CollectionOverviewPage.tsx`
- Create: `packages/web/src/pages/BookMapPage.tsx`
- Create: `packages/web/src/pages/SourceBrowserPage.tsx`
- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`

- [ ] 先把 route tests 改成真实 loader 测试，mock `/data/index.json`，断言 `/` 仍 replace 到 `/collections`。
- [ ] 为 E1 四条路由接上 lazy-independent 页面和 loaders；E2 路由继续 Placeholder，避免本阶段 bundle/行为扩张。
- [ ] `RouteErrorPage` 区分 404/无效 route key 与一般数据加载失败，提供返回 Collections 的真实链接；不暴露 Zod 堆栈或本机路径。
- [ ] `AppShell` 使用 `header/nav/main`，跳过导航链接是页面第一个可聚焦元素，所有标题层级从单一 `h1` 开始。
- [ ] Loading 由 Router pending navigation 提供 `aria-live="polite"` 状态，空状态和错误状态使用共享 `PageStatus`。
- [ ] E1 页面组件先只渲染标题与 loader 数据探针，为后续任务留清晰边界。
- [ ] 新增文案只通过 `t()`；同步补齐双 locale 后运行 `missingKeys()` 测试。
- [ ] 运行：

```fish
npm test -- packages/web/src/routes.test.tsx packages/web/src/i18n
npm run typecheck
npm run lint
```

- [ ] Commit：

```fish
git add packages/web/src
git commit -m "feat(web): connect foundational reading routes"
```

## Task 6：实现 Collection 列表及单书直接进入规则

**Files:**

- Modify: `packages/web/src/pages/CollectionListPage.tsx`
- Create: `packages/web/src/pages/CollectionListPage.test.tsx`
- Create: `packages/web/src/components/CollectionCard.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`

- [ ] 用 fixture 写失败测试，覆盖 Collection 名称、书数、知识展示数、跨书关联数、Skill 状态与空列表。
- [ ] 卡片使用语义列表和真实链接；accessible name 包含 Collection 名称与“打开”，统计信息不只靠图标。
- [ ] 卡片显示 index 中已发布的 description 和书名；不得为列表 fan-out 请求 collection/book runtime。
- [ ] 点击多书 Collection 链接到 `/collections/<routeKey>`。
- [ ] 点击单书 Collection 使用 index 中唯一 `books[0].bookKey`，直接链接到 `/collections/<routeKey>/books/<bookKey>`；overview loader 仍保留单书 redirect，承接手写/旧书签 URL。
- [ ] 不实现规格线框中的搜索与状态筛选假控件：当前运行时 index 没有完整搜索/状态合同；在 Task 1 文档中把它们标为后续增强，E1 卡片列表本身完整可用。
- [ ] 320px 下单列、统计自动换行、无横向滚动；桌面最大内容宽度稳定。
- [ ] 测试键盘 Enter 打开链接，axe 无违规。
- [ ] 运行：

```fish
npm test -- packages/web/src/pages/CollectionListPage.test.tsx packages/web/src/routes.test.tsx
```

- [ ] Commit：

```fish
git add packages/web/src
git commit -m "feat(web): render collection catalogue"
```

## Task 7：实现 Collection 概览、degraded 告知与诚实的关联状态

**Files:**

- Modify: `packages/web/src/data/runtime-data.ts`
- Modify: `packages/web/src/pages/CollectionOverviewPage.tsx`
- Create: `packages/web/src/pages/CollectionOverviewPage.test.tsx`
- Create: `packages/web/src/components/BookSummaryCard.tsx`
- Create: `packages/web/src/components/ThemeCoverage.tsx`
- Create: `packages/web/src/components/ConnectionSummaryCard.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/relations.json`
- Modify: `packages/web/src/i18n/locales/en-US/relations.json`

- [ ] loader 并行加载 collection、overview、nodes、edges 和 collection.bookKeys 对应的逐书 runtime；校验所有 `themeCoverage.nodeIds`、`connections.edgeId/nodeIds/bookKeys` 都可解析。
- [ ] 单书 Collection 在 loader 中 `redirect()` 到唯一 bookKey；页面组件只处理多书 Collection。
- [ ] 写失败测试覆盖：书籍卡 focus summary/节点数、主题覆盖、最多 3 个 `recommendedConnectionKeys`、无可靠关联、degraded banner。
- [ ] 推荐卡顺序严格来自 `recommendedConnectionKeys`；key 为空时不把 `connections` 的字典序伪装成推荐。若有连接但无推荐，显示总数和“P0-E2 提供连接目录”，不渲染不可用详情按钮。
- [ ] `sourceMaintenanceStatus` 只显示本地化 `messageKey` 对应的维护事实，不显示隔离节点标题、候选、评分或 passed/failed。
- [ ] 主题覆盖用数字/条宽同时表达，进度条有 accessible name 与数值；不把主题顺序解释为方法顺序。
- [ ] E2 入口暂不可用时不渲染“展示知识图谱”“查看全部关联”“浏览 Skill”的假按钮。
- [ ] 运行：

```fish
npm test -- packages/web/src/pages/CollectionOverviewPage.test.tsx
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web/src
git commit -m "feat(web): render collection overview"
```

## Task 8：完成 Overlay 的可访问交互合同

**Files:**

- Modify: `packages/web/src/components/Overlay.tsx`
- Create: `packages/web/src/components/Overlay.test.tsx`
- Modify: `packages/web/src/components/a11y.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] 先写 user-event 测试：打开时聚焦关闭按钮；Tab/Shift+Tab 循环；Escape、背景点击、关闭按钮调用 `onClose`；关闭后恢复触发器；body scroll lock 在 unmount 后清理。
- [ ] Overlay API 固定为：

```ts
type OverlayProps = {
  open: boolean;
  placement: "side" | "bottom-sheet";
  labelledBy: string;
  onClose(): void;
  restoreFocusTo?: HTMLElement | null;
  children: ReactNode;
};
```

- [ ] 使用 `createPortal(dialog, document.body)`，dialog 前有 backdrop；只把 dialog 内可见且可用元素纳入 focus trap。
- [ ] 给关闭按钮本地化 accessible name；禁止 AI mark 或装饰图标形成额外 tab stop。
- [ ] `useEffect` cleanup 恢复原 body overflow，StrictMode 双执行下也正确；多个 Overlay 不允许同时打开。
- [ ] CSS：桌面从右侧覆盖、最大宽度 30rem；移动端全屏 bottom sheet，考虑 `env(safe-area-inset-bottom)`；reduced motion 无位移动画。
- [ ] 运行：

```fish
npm test -- packages/web/src/components/Overlay.test.tsx packages/web/src/components/a11y.test.tsx
```

- [ ] Commit：

```fish
git add packages/web/src/components packages/web/src/styles.css packages/web/src/i18n
git commit -m "feat(web): make responsive overlay keyboard accessible"
```

## Task 9：实现主题分组单书地图与章节聚焦

**Files:**

- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Create: `packages/web/src/pages/BookMapPage.test.tsx`
- Create: `packages/web/src/components/BookOutline.tsx`
- Create: `packages/web/src/components/ThemeNodeGrid.tsx`
- Modify: `packages/web/src/components/KnowledgeNodeCard.tsx`
- Modify: `packages/web/src/components/a11y.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/knowledge.json`
- Modify: `packages/web/src/i18n/locales/en-US/knowledge.json`

- [ ] loader 并行加载 book runtime 与 collection nodes/edges/sources；拒绝 book 不在 `collection.bookKeys`、nodeIds 悬空或 sourceKeys 悬空。
- [ ] 给 `KnowledgeNodeCard` 增加 `onOpen`，button 点击仅打开详情；保留现有 accessible name、AI mark `aria-hidden` 和书籍编号。
- [ ] 写测试断言整书页按 `themes[].nodeIds` 原序完整渲染，每个 `book.nodeIds` 恰好出现一次；不要读取 `book.canvas` 或 knowledge-canvas runtime。
- [ ] 桌面显示 outline + 主题卡片；移动端 outline 使用单独可关闭目录层，知识卡保持单列。
- [ ] 点击章节以 `setSearchParams({ chapter })` 更新 URL；过滤规则只看 SourceSpan 的 chapterKey，关系和主题顺序不参与过滤。
- [ ] 章节模式只显示有合同来源的章节标题、匹配知识卡和“查看完整章节”；不显示或客户端生成“本章摘要”。无匹配卡显示“本章暂无已策展知识点”，仍允许查看章节。
- [ ] `chapter` 不存在于 book outline 时 replace 清除参数并显示一次非阻断状态，不请求 local sources。
- [ ] 没有 `internalEdgeIds` 的书仍完整显示；有边也不在卡片间画线。
- [ ] 运行：

```fish
npm test -- packages/web/src/pages/BookMapPage.test.tsx packages/web/src/components/a11y.test.tsx
```

- [ ] Commit：

```fish
git add packages/web/src
git commit -m "feat(web): render theme-grouped book maps"
```

## Task 10：实现内存级本地来源探测与指纹门槛

**Files:**

- Modify: `packages/schema/src/local-source.ts`
- Modify: `packages/schema/src/local-source.test.ts`
- Create: `packages/web/src/data/local-source-availability.ts`
- Create: `packages/web/src/data/local-source-availability.test.ts`
- Modify: `packages/web/src/data/fetch-json.ts`
- Modify: `packages/web/src/data/runtime-data.ts`

- [ ] 先在 Schema 测试中证明 `{bookKey:"a", path:"books/b/index.json"}` 和 `{chapterKey:"ch01", path:"chapters/ch02.json"}` 被拒绝；实现 cross-field refine，分别要求 path 精确等于 `books/${bookKey}/index.json` 与 `chapters/${chapterKey}.json`，并拒绝重复 bookKey/chapterKey。
- [ ] 写 Web 失败测试覆盖状态矩阵：根 404、根网络错误、根无此书、逐书 404、指纹 mismatch、ready；另测根/逐书非法 JSON 或 Schema 不进入三态 union，而是向页面抛出 `DataLoadError(kind="invalid-json"|"schema")`，显示“本地来源数据损坏”。
- [ ] 根/逐书结果分别用模块级 Promise cache，避免 StrictMode 和多个 Drawer 重复请求；失败也只缓存于当前内存。
- [ ] 导出测试专用 `resetLocalSourceCache()`，生产组件不调用。
- [ ] 只使用根索引声明且已通过 cross-field refine 的 path，不自行扫描目录；404 与普通网络失败映射为 `unavailable`，AbortError 和数据损坏错误原样抛出。
- [ ] mismatch 结果不携带可加载 index，防止调用方绕过状态直接请求章节。
- [ ] `loadLocalChapter(ready, chapterKey, signal?: AbortSignal)` 只接受 ready 状态，按逐书 index 中的受控 path 加载，将 signal 原样传给 `fetchJson`，并再次校验 shard 的 `bookKey/chapterKey` 与请求一致。
- [ ] 测试章节 A 请求未完成时切换到章节 B 会 abort A；A 的 AbortError 不写错误 UI、不进入 Promise cache，B 成为唯一可见章节。
- [ ] 测试确认没有读写 `localStorage`、sessionStorage 或 IndexedDB。
- [ ] 运行：

```fish
npm test -- packages/schema/src/local-source.test.ts packages/web/src/data/local-source-availability.test.ts
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/schema/src/local-source.ts packages/schema/src/local-source.test.ts packages/web/src/data
git commit -m "feat(web): gate local sources by runtime fingerprint"
```

## Task 11：实现节点、关系与来源详情

**Files:**

- Create: `packages/web/src/components/NodeDetails.tsx`
- Create: `packages/web/src/components/NodeDetails.test.tsx`
- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/knowledge.json`
- Modify: `packages/web/src/i18n/locales/en-US/knowledge.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/relations.json`
- Modify: `packages/web/src/i18n/locales/en-US/relations.json`

- [ ] 用 `?node=<nodeId>` 控制选中节点：卡片打开以 `{ replace: false }` push；关闭按钮、Escape、backdrop 和无效 node 规范化以 `{ replace: true }` 删除；用户直接按浏览器 Back 时由 Router 恢复上一 URL，不额外 navigate。
- [ ] 同一 `NodeDetails` 内容同时用于 side/bottom-sheet；placement 由 `matchMedia('(min-width: 48rem)')` hook 决定，hook 测试提供稳定 mock。
- [ ] 展示节点类型、标题、summary、完整 provenance、titleSource 说明和书籍；明确“概要为 AI 生成，不是原文引用”。
- [ ] 按 `node.sourceKeys` 原顺序展示 portable quote、章节标题与段落范围；打开卡片后一步即可看到限长引用，满足“两步内”要求。
- [ ] 关系只筛选真实 edge endpoints，显示方向、关系类型、另一端节点和 explanation；`followed_by/branches_to` 使用结构关系文案，不当成跨书 badge。
- [ ] 每个 source 首次需要完整上下文时调用 availability probe：
  - `ready`：启用“展开前后文”和“查看本章”；
  - `unavailable`：显示“完整原文仅在本地可用”，禁用两入口；
  - `mismatch`：显示“本地原文版本不匹配，请重新生成”，禁用两入口。
- [ ] probe 抛出 invalid-json/schema `DataLoadError` 时显示“本地来源数据损坏，请重新生成”，禁用完整原文入口；不得把损坏状态误报为 unavailable。
- [ ] “展开前后文”只加载 source 所在当前章节，显示 anchor span 前后各最多 2 个段落；不得把完整章节写进 component state cache 之外的持久化存储。
- [ ] “查看本章”链接到来源页并携带 book/chapter/source 参数；关闭 Overlay 恢复原节点卡焦点。
- [ ] axe 与键盘测试覆盖三种来源状态、零关系、多来源，以及三条 history journey：普通打开→Escape→再后退不重开；打开后浏览器 Back 自然关闭；直接深链 `?node=`→关闭后仍停在当前书页。
- [ ] 运行：

```fish
npm test -- packages/web/src/components/NodeDetails.test.tsx packages/web/src/pages/BookMapPage.test.tsx
```

- [ ] Commit：

```fish
git add packages/web/src
git commit -m "feat(web): add traceable node and source details"
```

## Task 12：实现按章来源浏览与 anchor 高亮

**Files:**

- Modify: `packages/web/src/pages/SourceBrowserPage.tsx`
- Create: `packages/web/src/pages/SourceBrowserPage.test.tsx`
- Create: `packages/web/src/components/SourceOutline.tsx`
- Create: `packages/web/src/components/ChapterReader.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/knowledge.json`
- Modify: `packages/web/src/i18n/locales/en-US/knowledge.json`

- [ ] loader 只加载 portable collection、book runtimes 和 sources，不预取任何章节正文。
- [ ] 页面加载后对 URL 指定书探测 availability；没有 URL 时按 `collection.bookKeys` 顺序寻找第一本 ready 书，但每次只读取逐书 index，不加载章节 shard。
- [ ] 只有选定 book/chapter 后调用 `loadLocalChapter(ready, chapterKey, controller.signal)` 加载一份当前 chapter JSON；effect cleanup abort 上一请求，测试断言不会预取其它章节且 AbortError 不显示为失败。
- [ ] `SourceOutline` 桌面为左栏；移动为可关闭目录层。书与章节标题来自 local index，不从 portable outline 猜正文可用性。
- [ ] `ChapterReader` 用 `<article>`、单一章节 `h1/h2`、段落列表渲染；anchorId 作为 DOM id，source 的 anchorIds 使用 `<mark>` 或高亮 class，同时保留足够颜色对比。
- [ ] source 定位成功后在 reduced-motion 偏好下直接 `scrollIntoView({ block: 'center' })`，其它情况下允许 smooth；焦点移到章节标题而不是强制移到正文段落。
- [ ] 使用 portable `SourceSpan.referencedByNodeIds` 显示“被 N 个核心知识点引用”；多个 source span 命中同一段落时，对 node id 做集合去重，前端不得把 edge evidence 计入知识项数量。
- [ ] 提供“查看引用它的知识点”返回单书页并带 `?node=<nodeId>`；多个节点时打开语义列表，不自行选择一个。
- [ ] unavailable/mismatch 页面不加载 chapter；invalid-json/schema 显示与 Drawer 一致的数据损坏错误；三种情况下都可返回 Collection/单书地图。
- [ ] 测试 URL 规范化、source 高亮、无效 source、章节切换 abort、移动目录和 axe。
- [ ] 运行：

```fish
npm test -- packages/web/src/pages/SourceBrowserPage.test.tsx
npm run typecheck
```

- [ ] Commit：

```fish
git add packages/web/src
git commit -m "feat(web): add on-demand chapter source browsing"
```

## Task 13：收紧 i18n、无障碍、响应式与构建回归

**Files:**

- Modify: `packages/web/package.json`
- Modify: `package-lock.json`
- Modify: `.gitignore`
- Modify: `packages/web/src/i18n/i18n.test.ts`
- Modify: `packages/web/src/components/a11y.test.tsx`
- Create: `packages/web/src/e1-accessibility.test.tsx`
- Create: `packages/web/playwright.config.ts`
- Create: `packages/web/e2e/runtime-fixtures.ts`
- Create: `packages/web/e2e/gate-3a-layout.spec.ts`
- Modify: `packages/web/src/styles.css`

- [ ] 安装真实浏览器测试依赖并加入 workspace script `"test:e2e": "playwright test"`：

```fish
npm add --workspace @bkg/web --save-dev @playwright/test
npm exec --workspace @bkg/web -- playwright install chromium
```

- [ ] 在 `.gitignore` 明确加入 `/packages/web/test-results/` 与 `/packages/web/playwright-report/`；浏览器二进制由 Playwright 用户缓存管理，不进入仓库。

- [ ] 增加静态 lint/测试，扫描 `packages/web/src/**/*.{ts,tsx}` 的 JSX text，拒绝新增硬编码可见字符串；测试 fixture 文本与 `data-testid` 豁免必须显式且最小。
- [ ] `missingKeys()` 继续为 `[]`，双 locale 对象 key 完全一致；关系类型包括全部 semantic 与 structural 类型。
- [ ] 对四个 E1 页面在正常、空、degraded/unavailable 状态运行 axe。
- [ ] 键盘 journey：跳过导航 → Collection → 书 → 节点 → quote → 查看本章 → 返回节点；全程不需要鼠标。
- [ ] Playwright config 启动 Vite dev server；E2E 用 `page.route()` 返回 `runtime-fixtures.ts` 中通过 Schema 的 portable/local JSON，不依赖开发机已发布正式书数据。
- [ ] 在 Chromium 的 320×568、768×1024、1440×900 三个 viewport 运行真实 layout smoke，断言 `scrollWidth <= clientWidth`，并用 bounding box 验证关闭、目录、章节和卡片操作至少 44×44 CSS px。
- [ ] Playwright 分别启用 `reducedMotion: "reduce"` 与 `forcedColors: "active"`，验证动画退化、focus-visible 和高对比模式下仍有可见边界。jsdom 只保留语义/axe/交互单测，不对 scrollWidth、缩放或触控尺寸作伪布局断言。
- [ ] 浏览器原生 200% zoom 不由 jsdom 或 CSS `zoom` 模拟，明确留到 Task 14 的人工 Gate 3a；验收记录必须写浏览器、缩放值与结果。
- [ ] 确认生产 bundle 不包含 `local-sources` 文件、ELK、React Flow 或任何原文章节字节。
- [ ] 完整回归：

```fish
npm test
uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
```

- [ ] Commit：

```fish
git add package-lock.json .gitignore packages/web/package.json packages/web/playwright.config.ts packages/web/e2e packages/web/src
git commit -m "test(web): enforce gate 3a accessibility contracts"
```

## Task 14：使用正式发布数据执行 Gate 3a

**Files:**

- Create: `docs/acceptance/2026-08-01-gate-3a.md`
- Modify: `docs/product/product-spec.md` only if acceptance reveals a contract ambiguity

- [ ] 从干净工作区先构建 Web shell，再以 CLI 实际支持的 `--route` 发布正式谈判 Collection；当前仓库只有一个正式 route：

```fish
npm run build --workspace @bkg/web
npm run compile -- publish --route negotiation-strategy--a13f2c
```

- [ ] 若执行时 `curation/collections/` 已新增正式 Collection，在同一命令为每个目录重复一次 `--route <routeKey>`；正式 publish 必须一次覆盖全部声明 route，不能只发布谈判 Collection。
- [ ] 验证根 `dist/` 同时包含 `index.html`、manifest 引用的 assets、`data/index.json` 和 `skills/negotiation-strategy--a13f2c/`；不得从 `packages/web/dist` 在 publish 后手工复制文件。

- [ ] 启动本地 UI：

```fish
npm run dev --workspace @bkg/web
```

- [ ] 正式验收记录必须填写真实 routeKey、两本书、节点/边/source 数和 publication fingerprint；截图或观察结果不能留空。
- [ ] Gate 3a journey A：从 `/collections` 进入谈判 Collection，不看 Canvas 即能说出两本书的 focus 与主题贡献。
- [ ] Journey B：打开两本书各至少 3 张不同 provenance/titleSource 的卡；第一次点击看到节点详情，第二个操作前已看到 portable quote。
- [ ] Journey C：ready 状态从任一卡来源进入正确章节，source anchor 高亮与 quote 命中；切换章节只请求当前 shard。
- [ ] Journey D：临时让 `/local-sources` 不可访问，验证 portable quote 保留、完整章节入口禁用、页面不崩溃。
- [ ] Journey E：使用受控 fixture 制造逐书 fingerprint mismatch，验证专用提示、零章节请求、无章节/段落序号兜底。
- [ ] Journey F：使用无书内关系 fixture，验证全部主题和知识项完整显示且没有装饰性关系。
- [ ] Journey G：320px 窄屏完成列表 → 单书 → Drawer → 来源 → 返回；无横向滚动、焦点丢失或双层 overlay。
- [ ] Journey H：在 Chromium 或 Safari 使用浏览器原生 200% zoom 重走单书 → Drawer → 来源；记录浏览器版本，确认标题、正文与操作不重叠，所有操作仍可见可用。
- [ ] 运行最终回归并把精确通过数写入 acceptance 文档：

```fish
npm test
uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
git diff --check
```

- [ ] 确认 `git status --short` 不包含 `dist/`、`local-sources/`、`.work/` 或 build report。
- [ ] Commit：

```fish
git add docs/acceptance/2026-08-01-gate-3a.md docs/product/product-spec.md
git commit -m "docs: record gate 3a reading experience acceptance"
```

## 完成定义

以下条件必须同时满足，不能以“页面大致可用”代替：

- 四个 E1 页面均由真实 route loader 和 Schema 校验数据驱动，不再使用 Placeholder；
- Vite dev 可从 `/data` 读取已发布 Compiler 数据；正式 `dist/` 由 publication transaction 一次提交 Web shell、assets、data 和 Skill，不需要部署后复制；
- 单书 Collection 从列表流直接进入单书地图，多书 Collection 进入概览；
- 不依赖 Canvas，所有书的全部主题/节点完整可读，章节过滤只基于 SourceSpan；
- 任一节点打开即能看到限长 quote，至完整章节总交互不超过两步；
- 真实 edge 才出现在 Drawer，无关系不补线、不补顺序；
- ready/unavailable/mismatch 三态符合 §8.7，mismatch 不读取章节；
- 完整正文只从 `/local-sources` 当前章节 shard 按需读取，不进入 dist、bundle、持久化缓存；
- Desktop Drawer 与 Mobile bottom sheet 共用内容和 Overlay 实现；
- 页面在 320px、键盘、屏幕阅读器语义、200% 文本和 reduced motion 下可用；
- 所有新增 UI 文案有双 locale key，missing-key 与 axe 测试通过；
- 正式谈判 Collection Gate 3a 验收记录完整，全部测试、typecheck、lint、build 通过。

## 计划自检清单

- [ ] `rg -n 'TO''DO|TB''D|待''定|待''补|place''holder|后续''决定' docs/plans/2026-08-01-p0-e1-foundational-reading-and-source-experience.md` 无输出，不存在实施占位。
- [ ] 所有文件路径与当前 monorepo 一致；命令符合根 `package.json`、npm workspaces、Python 3.12/uv 和 fish 约束。
- [ ] 所有类型名均来自当前 `@bkg/schema`，新增 union/API 在计划中给出完整形状。
- [ ] 每个产品要求都映射到至少一个 Task 和一条验证；每个 Task 都先测试、再实现、再提交。
- [ ] Commit 均使用 Conventional Commits，故事线为：移动合同 → 发布元数据 → Web/Compiler 原子组装 → Web 数据边界 → 路由外壳 → 列表 → 概览 → Overlay → 单书地图 → 来源门槛 → 详情 → 章节阅读 → 横切门禁 → Gate 3a。
- [ ] 计划没有提前实现 P0-E2/P0-F，也没有通过隐藏入口或假按钮掩盖阶段边界。
