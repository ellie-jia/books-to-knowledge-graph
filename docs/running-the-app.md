# 本地启动与测试指南

本文说明如何在本地准备数据、启动 Web 页面，以及运行常用检查。所有命令都从仓库根目录执行。

## 1. 环境要求

- Node.js 20 或更高版本；
- npm；
- Python 3.12 与 `uv`；Parser、build/update、lock broker 和正式 publish 都会使用它们。

确认当前目录和 Node.js 版本：

```fish
cd /Users/yijing/projects/books-to-knowledge-graph
node --version
```

首次使用或依赖发生变化后，按 lockfile 安装依赖：

```fish
npm ci
```

## 2. 推荐方式：启动正式发布产物

这种方式服务仓库根目录的 `dist/`，与正式验收和发布后的页面结构一致。它同时提供：

- Web shell 与 lazy chunks；
- `/data` 下的知识网络运行时数据；
- `/skills` 下的 Collection Skill；
- `/local-sources` 下仅供本地阅读的章节正文。

### 2.1 构建 Web 页面

```fish
npm run build
```

构建结果先写入 `packages/web/dist/`。这还不是最终可服务的发布目录。

### 2.2 发布 Collection

正式 publish 会执行 Git preflight。先确认被追踪文件没有尚未提交的修改：

```fish
git status --short
```

命令应没有输出；如有输出，先确认并提交当前工作，再进行正式发布。

```fish
npm run compile -- publish --route negotiation-strategy--a13f2c
```

发布成功后，终端应显示 `status=published`。Compiler 会原子组装仓库根目录的 `dist/`、
`local-sources/` 及相关 Skill 输出。

通用 Agent 流程的候选必须通过 terminal run 授权，不应回退到旧 Gate 1。通常直接 resume
`ready_to_publish` run；只在验收/重建所有 route 时显式传入：

```fish
npm run compile -- publish \
  --route negotiation-strategy--a13f2c \
  --route regenerative-growing--477e79 \
  --agent-run run_ead1fc5e068ef84eaf3685be136d9751
```

### 2.3 启动服务器

```fish
npm run serve:published --workspace @bkg/web
```

默认地址为：

```text
http://localhost:4173
```

推荐直接打开完整跨书知识网络：

```text
http://localhost:4173/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=full-graph
```

服务器会持续占用当前终端。按 `Ctrl+C` 停止。

如需使用其他端口：

```fish
env PORT=4180 npm run serve:published --workspace @bkg/web
```

此时把下面各页面地址中的 `4173` 换成 `4180`。

## 3. 开发模式

开发模式使用 Vite 和热更新，适合修改 React、CSS 或前端交互：

```fish
npm run dev --workspace @bkg/web
```

默认地址为：

```text
http://localhost:5173
```

开发服务器只负责 Web 源码的热更新；运行时数据仍从仓库根目录的以下位置读取：

- `dist/data/`
- `dist/skills/`
- `local-sources/`

因此，首次启动开发模式前仍应至少执行一次：

```fish
npm run build
npm run compile -- publish --route negotiation-strategy--a13f2c
```

修改策展数据、Schema 或 Compiler 后，也需要重新 build/publish 才能让页面读取到新的正式产物。

### 2.4 启动不可变 Collection 快照

验收需要把一个已经发布的 run/view 固定成只读快照时，使用根目录的 launcher：

```fish
npm run serve:snapshots -- \
  --workspace /Users/yijing/projects/books-to-knowledge-graph \
  --run <RUN_ID> \
  --view full_graph
```

`--view` 只接受 `overview`、`full_graph`、`sources`、`skill`。launcher 会在 publication shared
lock 内发现并复制目标 route、`collectionBookKeys`、Web hashed assets、Skill 与
`local-sources` 闭包；两个根 index 会投影为当前 Collection 的精确子集。只有 shell marker、runtime
Schema、真实 view loader/data/source URL 和所有 JS/CSS HTTP 资源都 ready 后，stdout 才输出一行 JSON：

```json
{"status":"ready","runId":"<RUN_ID>","routeKey":"<ROUTE_KEY>","publicationFingerprint":"<PUB>","origin":"http://127.0.0.1:<PORT>","url":"http://127.0.0.1:<PORT>/collections/<ROUTE_KEY>/explore/knowledge-canvas?preset=full-graph","snapshotId":"<SNAPSHOT_ID>"}
```

只把 JSON 中的 `url` 交给浏览器打开；不要改写 origin、端口或路径。按 `Ctrl+C` 停止时，launcher
会先关闭 HTTP server，再安全删除自己的 final snapshot；其他 session 或无法证明 owner/dead-process
的 partial 不会被自动删除。

## 4. 常用页面

下表以正式产物服务器 `http://localhost:4173` 为例。

| 页面 | 地址 |
|---|---|
| Collection 概览 | `/collections/negotiation-strategy--a13f2c` |
| 默认知识图入口 | `/collections/negotiation-strategy--a13f2c/graph` |
| 完整跨书知识网络 | `/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=full-graph` |
| “如何让停滞的谈判重新推进”导读 | `/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=restart-stalled-negotiation` |
| 正式 MethodChain | `/collections/negotiation-strategy--a13f2c/explore/stalemate-to-audience` |
| 书间关联目录 | `/collections/negotiation-strategy--a13f2c/connections` |
| Collection Skill | `/collections/negotiation-strategy--a13f2c/skill` |
| 来源阅读器 | `/collections/negotiation-strategy--a13f2c/sources` |
| Gate 7 再生种植知识全景 | `/collections/regenerative-growing--477e79/explore/knowledge-canvas?preset=full-graph` |
| Gate 7 再生种植来源 | `/collections/regenerative-growing--477e79/sources` |

### 4.1 Agent 自然语言入口

用户对 Agent 表达"展示知识图谱"一类意图时，Agent 不猜测具体 Collection 或知识视图，只执行：

```fish
npm run compile -- open-collections
```

stdout 是唯一一段固定的 canonical JSON：

```json
{"action":"open_collections","path":"/collections"}
```

这条命令不启动 Web 服务、不猜端口，也不直接调用 GUI；Agent 读取 `path` 后用当前会话已有的
浏览器能力打开这个站内相对路径，具体选择哪个 Collection 由用户在页面里完成。

## 5. 首次 build 与增量 update

`build`/`update` 是可恢复的 Agent 工作流。每次命令只推进一个等待态；调用方必须读取 `--json`
输出的 `status`、`nextAction` 和 `requestPath`，完成对应固定文件后再 `--resume`。不要解析摘要文字。

首次创建 Collection：

```fish
set bkg_workspace (pwd)
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser books-to-knowledge-graph build \
  data/books/优势谈判.epub data/books/哈佛商学院谈判课.epub \
  --skill-name negotiation-strategy \
  --workspace $bkg_workspace \
  --json
```

如果已有一套经过确认的 semantic YAML 可作为起点，可以额外传入绝对路径
`--candidate-seed <ABS>`。它只导入语义内容，旧 UUID、route、locks、source manifest、receipt、
发布产物和 Skill owner 都不会被继承。

更新现有 Collection；省略输入时复用已发布的 `sourceInputs`：

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser books-to-knowledge-graph update \
  negotiation-strategy--a13f2c \
  --workspace $bkg_workspace \
  --json
```

强制从未变化的原始 EPUB 重建指定书：

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser books-to-knowledge-graph update \
  negotiation-strategy--a13f2c \
  --rebuild advantage \
  --rebuild harvard \
  --workspace $bkg_workspace \
  --json
```

## 6. 用通用 Skill 处理任意 EPUB 文件夹

在 Codex 中可以直接说：

> 把 `/绝对路径/书籍目录` 中的 EPUB 做成 standard 知识图谱，发布后打开页面。

项目 Skill `curate-book-collection` 会发现目录中的 EPUB，并驱动 build/update/recurate 的结构化状态。
必须由用户确认的名称、Skill 冲突、删除和远程内容传输不会被自动猜测。命令行入口也可直接使用：

```fish
set bkg_workspace (pwd)
env UV_CACHE_DIR=/private/tmp/bkg-agent-cache uv run --directory parser books-to-knowledge-graph build \
  /绝对路径/书籍目录 \
  --skill-name my-book-collection \
  --profile standard \
  --workspace $bkg_workspace \
  --json
```

每次只依据 JSON 的 `status`、`nextAction`、`runId` 和 `requestPath` 继续。进入 Agent 策展阶段后，
使用上一节文档所列的 `agent-curation inspect/prepare-stage/validate-stage/complete`；不要手工编辑
workflow-run 或任何 `*.lock.json`。发布成功后，用 terminal runId 取得页面动作：

```fish
npm run compile -- open-collection --workspace (pwd) --run-id <RUN_ID> --view full_graph
```

返回的 JSON 只包含经过 receipt、build report 和已发布 index 共同验证的站内相对路径；服务启动并且
`/data/index.json` 可访问后再打开该路径。

本地模式不会调用外部 LLM API；宿主 Agent在当前任务内完成语义策展，decision 中的
provider/model/remote consent 都必须为 `null`。选择 remote 时，必须先展示 generation request 中
真实的章节与后续策展传输清单、provider/model 估算，并由用户明确确认。不要把示例里的 consent
复制到新 run。

若只想验证当前发布产物，运行：

```fish
npm run test:e2e:published --workspace @bkg/web
```

该命令会先构建 Web shell、重新发布所有正式 route（对通用 route 自动绑定最新 terminal Agent
run），再启动根 `dist` 服务器；不会测试开发服务器留下的旧产物。

恢复命令必须与原 operation 一致：

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser books-to-knowledge-graph update \
  --resume <RUN_ID> \
  --workspace $bkg_workspace \
  --json
```

Agent 根据当前 request 只写一个对应决定：

- `decisions/removal-decision.json`
- `decisions/book-key-assignment.json`
- `decisions/skill-conflict-choice.json`
- `decisions/generation-decision.json`
- `curation-complete.json`

`ready_to_publish` 再 resume 时会先重建 Web shell，然后在同一可恢复事务中推进 compiled、curation、
locks、source manifest、dist、local-sources 和 Skill。`no_changes` 不启动发布事务，也不改权威产物。
进程中断后继续执行同一 `--resume`；不要删除 `.work/releases/ACTIVE.json`、journal 或 backup。

### 5.2 章节 Digest 的验证与发布

source-change run 在 `awaiting_curation/edit_curation` 时，章节请求、完成回执和 merge receipt
都必须留在该 run 的私有目录。先验证精确 chunk 覆盖，再生成候选 Digest lock 与完成提交：

```fish
node --import tsx packages/compiler/src/chapter-analysis/cli.ts validate-completions \
  --run <RUN_ID> --workspace (pwd)
node --import tsx packages/compiler/src/chapter-analysis/cli.ts finalize \
  --run <RUN_ID> --workspace (pwd) --write-curation-complete
env UV_CACHE_DIR=/private/tmp/bkg-p1b-uv-cache uv run --directory parser books-to-knowledge-graph update \
  --resume <RUN_ID> --workspace (pwd) --json
```

远程章节分析必须先通过 `verify-confirmation`，再用 `show-confirmation --execution-mode remote`
展示实际 provider/model、章节范围、chunk/paragraph 数量、传输字节和 host-specific token 估算；
用户明确输入 `SEND` 后才能写入 remote decision。没有 `chapterTransferManifest` 的 run 只能走
local 分支，不能把 null 描述成“零传输”。完整章节仍只通过 local source 路由访问。

发布门槛读取每本书的 coverage report。正式 Collection 的
`minChapterDigestCoverageRatio: 1` 要求所有可用章节都有 ready Digest；缺失的 Digest 会让发布
进入 blocked/degraded 评估，不会被当作空章节静默跳过。这个流程验证的是“每章都经过结构化处理”，
不是“穷尽全书所有知识点”。

取消一个等待中的 run 目前由 Agent 停止恢复并保留 run 记录完成；P0-F 没有删除历史 run 的命令。
本地全文只写入 `local-sources/`，不会进入 portable `dist/` 或 Skill。

### 5.1 只更新正式视图导读

已经发布的 Collection 可以只重新策展问题、跨书主题和方法路径的导读，不重新运行 Parser，也不
改写任何 Book Package 或 Book curation。必须使用受约束的 guide-only workflow，不能直接编辑
authority 后调用 `publish`：

```fish
set bkg_workspace (pwd)
set p1a_response_file (mktemp -t bkg-p1a-response)
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser books-to-knowledge-graph update \
  negotiation-strategy--a13f2c \
  --recurate-guides \
  --workspace $bkg_workspace \
  --json > $p1a_response_file
set p1a_run_id (node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1], "utf8")); if (value.status !== "awaiting_curation" || value.nextAction !== "edit_curation" || typeof value.runId !== "string") throw new Error("run is not awaiting guide curation"); process.stdout.write(value.runId);' $p1a_response_file)
set p1a_run_file ".work/collections/$p1a_run_id/workflow-run.json"
set p1a_curation_root (node --input-type=module -e 'import fs from "node:fs"; const value=JSON.parse(fs.readFileSync(process.argv[1], "utf8")); if (value.status !== "awaiting_curation" || value.curationScope !== "view_guides" || typeof value.curationRoot !== "string") throw new Error("run is not awaiting guide curation"); process.stdout.write(value.curationRoot);' $p1a_run_file)
```

Agent 只能修改
`$p1a_curation_root/collections/negotiation-strategy--a13f2c/views/` 中已有文件的 `guide`
字段；文件集合和所有其他策展字段必须保持不变。Agent 按 `curation-request.json` 完成 Schema、引用、
证据闭包和 portable 内容自检，写入匹配的 `curation-complete.json` 后，用同一个 run 恢复并发布：

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p1a-uv-cache uv run --directory parser books-to-knowledge-graph update \
  --resume $p1a_run_id \
  --workspace $bkg_workspace \
  --json
```

prepare、完成策展和取得发布写锁后三个时点都会重验 authority snapshot。并发 run 若发现另一项发布
已经改变 Collection、Skill、compiled 数据或 source manifest，会进入 `stale`，不会覆盖较新的导读。

## 7. 修改代码后的推荐验证流程

### 7.1 快速检查

```fish
npm run typecheck
npm run lint
npm test
```

### 7.2 Web 生产构建与安全扫描

```fish
npm run build
npm run check:bundle --workspace @bkg/web
```

Bundle 检查会确认生产包中没有浏览器端 ELK、完整原文或不应进入构建的本地来源。

### 7.3 浏览器自动化

运行以 Vite 开发服务器为对象的布局与交互测试：

```fish
npm run test:e2e --workspace @bkg/web
```

验证刚生成的正式根 `dist/`：

```fish
npm run test:e2e:published --workspace @bkg/web
```

`test:e2e:published` 会先构建 Web、发现全部正式 Collection route、一次性 publish，再启动正式静态
服务器。它不会复用旧服务器或旧的根 `dist/`；其中 Gate 5 journey 不做网络 mock，会同时核对导读、
图节点和 Collection Skill。

### 7.4 Parser 测试

首次准备 Parser 环境：

```fish
uv sync --directory parser
```

运行 Parser 测试：

```fish
uv run --directory parser pytest -q
```

### 7.5 解析可验证的本地来源

Resolver 接受 Collection 的不可变 UUID 和 Skill reference 中的 `sourceKey`，只输出结构化 JSON；不要解析人类可读的 CLI 摘要：

```fish
npm run compile -- resolve --collection 019d02d4-8a10-7a68-bc37-12825b7b3caa --source advantage/chapter-ch01 --context span --json
npm run compile -- resolve --collection 019d02d4-8a10-7a68-bc37-12825b7b3caa --source advantage/chapter-ch01 --context chapter --json
```

成功结果的 `status` 为 `ready`，包含按章节顺序排列的 `paragraphs`。本地来源根或逐书 index 不存在时，命令仍以退出码 0
返回 `status: "unavailable"`；运行时与本地指纹不一致时返回 `status: "mismatch"`。未知 Collection/source、损坏 JSON、
不安全路径和 shard hash 不一致属于错误，退出码为 1。显式传入 `--workspace` 时必须使用绝对路径；该路径只用于本地测试，
不会写入 Skill reference。

## 8. 常见问题

### 启动时报 `distRoot 不存在`

正式服务器只读取仓库根 `dist/`。重新执行：

```fish
npm run build
npm run compile -- publish --route negotiation-strategy--a13f2c
```

然后再次启动 `serve:published`。

### 页面能打开，但 Collection、Skill 或来源数据是 404

通常表示根 `dist/data`、`dist/skills` 或 `local-sources` 尚未生成，或者仍是旧版本。重新 build、
publish，并刷新页面。

### 页面仍显示旧代码

`serve:published` 不提供热更新。修改前端后需要：

1. 停止当前服务器；
2. 重新运行 `npm run build`；
3. 重新 publish；
4. 再次启动服务器并刷新浏览器。

频繁修改前端时，改用第 3 节的 Vite 开发模式。

### 端口 4173 已被占用

先检查是否已有项目服务器正在运行；可以继续使用已有页面，或按第 2.3 节通过 `PORT` 改用其他
端口。

### publish 被 Gate 阻止

不要绕过 Gate。根据终端报告修复策展引用、来源锁、正式视图或安全扫描问题，再重新发布。

如果报告来自 Git preflight，先运行 `git status --short`，确认被追踪修改已经按预期提交，而且发布
输出目录没有被 Git 错误追踪。

## 9. 最短启动命令

已经安装依赖且只想快速启动当前正式数据时：

```fish
cd /Users/yijing/projects/books-to-knowledge-graph
npm run build
npm run compile -- publish --route negotiation-strategy--a13f2c
npm run serve:published --workspace @bkg/web
```

打开：

```text
http://localhost:4173/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=full-graph
```
