# P0-F Implementation Plan：端到端 Build / Update 闭环

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) or
> `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for
> tracking. Each code task finishes with a specification-compliance review followed by a
> code-quality review.

**Goal:** 把已经独立可用的 Parser、策展合同、Compiler、可恢复发布和 Web UI 接成真实的
`analyze → build/update → publish` 闭环；支持 1–N 本 EPUB、来源变更分类、锚点迁移、同名 Skill
策略和失败回滚，并用两本正式样书从原始输入重新生成 Gate 4 产物。

**Architecture:** Python Parser 是输入扫描、EPUB 资格预检和 Book Package 生成的唯一 worker；
TypeScript Compiler 是 workflow 状态的唯一 validator/store，也是 Collection 身份、变更计划、
锚点候选、策展加载、候选构建和事务发布的唯一入口。公共 Python `build/update` 命令只用 argument
array 无损转发到 TypeScript coordinator，不解析、重写或自行推进 workflow JSON；coordinator 按需
调用 Python `analyze` worker。`build/update` 是可恢复的 Agent 工作流，不是假装能独立完成语义策展的一次性黑盒：
首次执行创建 `.work/collections/<runId>/` 运行记录并停在明确的 `nextAction`，Agent 完成用户确认和
受影响策展后用同一 `runId` 恢复；只有最终发布事务成功，权威 Book Package、lock、source manifest、
UI、Skill 和 local-sources 才一起推进。运行记录是临时协调状态，不进入发布产物。

**Tech Stack:** Python 3.12、`uv`、argparse、pytest、Node.js 20、TypeScript、Zod、YAML、Vitest、
现有 publication kernel lock 与 write-ahead transaction、React/Vite/Playwright；不在 CLI 内嵌
LLM SDK，不引入数据库，不增加浏览器端生成或布局。

---

## 起点状态（2026-08-04）

- P0-B 已实现确定性 EPUB Parser、`analyze`、Book Package 和 Anchor Resolver；Python
  `build/update` 仍显式拒绝执行。
- P0-C 至 P0-E2 已实现正式两书策展、Gate 1、运行时数据、Canvas、MethodChain、Skill 双出口、
  可恢复发布和完整 Web 阅读/探索体验；TypeScript `compile build/update` 仍显式拒绝执行。
- D3 发布事务当前覆盖 `dist/`、`local-sources/`、Skill、identity locks、source manifest 和
  `build-report.json`，尚不覆盖本次更新产生的 Book Package 与 `anchors.lock.json`。
- `source-manifest.json` 已记录 source input、路径、hash、mtime、bookKey 和 Parser/Resolver
  fingerprints，但尚无独立、可测试的 added/modified/renamed/removed/unchanged change-set。
- 当前正式 Demo 的 Parser 覆盖两本书全部可用章节和段落；知识图谱是约 20–30 个节点的代表性
  策展切片。P0-F 验证可重建性，不把切片扩张为逐章穷尽式知识抽取。
- E2 实际使用后的 UI 合同记录在
  `docs/acceptance/2026-08-04-e2-ui-refinement.md`；P0-F 不重新设计 UI。

基线命令：

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

## 本阶段边界

### 本阶段交付

- `analyze` 识别目录、文件列表和 glob 中的受支持/不支持格式，并只为合格 EPUB 生成 Book
  Package；
- `build` 创建 1–N 本书的新 Collection 运行，生成真实确认摘要，并在 Agent 完成策展后原子发布；
- `update` 通过 UUID 或 route key 定位 Collection，省略输入时复用权威 `sourceInputs`；
- added、modified、renamed、removed、unchanged、rebuild-required 的确定性分类；
- 受影响 Book Package、anchor lock、依赖隔离、Gate、Skill 和发布事务闭环；
- 同名 Skill 的 Update/Fold-in、Overwrite、Rename 选择和路径/身份约束；
- `open_collections` 自然语言 action contract；
- 两本正式样书从原始 EPUB 到 UI、Skill、local-sources 的 Gate 4 证据。

### 明确不做

| 事项 | 归属 |
|---|---|
| 把两本书的每章、每个观点都抽成知识节点 | P1 内容扩展，不是 P0-F |
| PDF/DOCX/HTML 的 paragraph-level Parser | P1；P0-F 只报告 unsupported |
| 自动候选连接发现、策展差异工作台 | P1 |
| CLI 内嵌任意模型 SDK 或自行虚构 token/耗时 | 不做；Agent 使用实际 provider 配置 |
| 将全文放入 `dist/` 或 Collection Skill | 永不做；全文仅在本地 `local-sources/` |
| 浏览器内上传、删除、在线编辑或后台任务 | P3 |
| 同时运行多个 Collection 更新任务的调度 UI | P3 |

## 固定工作流合同

### 1. `build/update` 是 Agent 可恢复流程，不是伪自动化命令

公共命令保持产品规格中的名字：

```fish
set bkg_workspace (pwd)
uv run --directory parser books-to-knowledge-graph build data/books/优势谈判.epub data/books/哈佛商学院谈判课.epub --workspace $bkg_workspace --json
uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c --workspace $bkg_workspace --json
```

`--workspace` 必须是调用 `uv` 前由 fish 展开的绝对路径；Python adapter 拒绝相对 workspace。
所有相对 input expressions 都以该 workspace 为基准解析，绝不以 `uv --directory parser` 改变后的
进程 cwd 为基准。adapter 调 npm child 时使用项目代码根目录作为 `cwd`，同时把独立的绝对
workspace 作为参数传给 Compiler。

首次 build 调用完成扫描/hash，为新增书生成 bookKey proposals，并创建运行目录：

```json
{
  "runId": "run_01k1...",
  "operation": "build",
  "status": "awaiting_book_keys",
  "nextAction": "assign_book_keys",
  "requestPath": ".work/collections/run_01k1.../book-key-request.json"
}
```

Agent 确认/修正所有新增书的语义 bookKey 后恢复；coordinator 才用逐文件显式 `--book-key` 运行
candidate analyze。生成 generation request 后先检查 Skill ownership：无冲突进入
`awaiting_confirmation`；legacy directory、same owner 或 cross-Collection owner 进入
`awaiting_skill_conflict_choice`，并只提供对应 owner 合同允许的选择。Skill conflict 决定完成后
再进入 generation confirmation。

```fish
uv run --directory parser books-to-knowledge-graph build --resume run_01k1... --workspace $bkg_workspace --json
```

若下一步需要语义策展，命令返回 `awaiting_curation` 和精确的 `affectedBookKeys`、
`affectedConnectionKeys`、`candidateRoot`。Agent 只编辑运行目录中的候选 curation，完成自检后再次
`--resume`。最终恢复调用 TypeScript finalizer，并只在事务成功后返回 `published`。

所有等待 Agent/用户的状态都以退出码 0 和明确 `status/nextAction` 返回；损坏、漂移、门禁失败或
发布失败返回非零。调用者不得通过解析人类文案判断状态。

### 2. CLI argv grammar

Python 公共入口只接受以下四种互斥形态：

```text
build  <INPUT> [<INPUT> ...] --workspace <ABS> [--json]
build  --resume <RUN_ID>     --workspace <ABS> [--json]
update <TARGET> [<INPUT> ...] [--rebuild <BOOK_KEY> ...] --workspace <ABS> [--json]
update --resume <RUN_ID>      --workspace <ABS> [--json]
```

- prepare 必须有 build input 或 update target，且不得带 `--resume`；
- resume 必须带 run id，且不得再带 target/input；
- `--rebuild <BOOK_KEY>` 只允许用于 update prepare，可重复；每个 key 必须属于目标 Collection，
  coordinator 将对应 unchanged source 显式提升为 `rebuild-required`，并把排序后的 key 列表纳入
  request hash。build、resume、未知 key 和重复 key 一律拒绝；
- `--workspace` 必须绝对；input 可为绝对路径或 workspace-relative expression；
- `--json` 只改变 stdout 呈现：开启时 stdout 恰为一个 canonical workflow response，关闭时为人类摘要；
  它不改变状态推进、文件产物或退出码；
- Python argparse 先验证上述 grammar，再把输入规范化为 workspace-relative expressions。

TypeScript 内部入口只接受 flags，不接受位置参数：

```text
compile build  --input <EXPR> [--input <EXPR> ...] --workspace <ABS> [--json]
compile build  --resume <RUN_ID>                    --workspace <ABS> [--json]
compile update --target <UUID_OR_ROUTE> [--input <EXPR> ...] [--rebuild <BOOK_KEY> ...] --workspace <ABS> [--json]
compile update --resume <RUN_ID>                           --workspace <ABS> [--json]
```

Python adapter 用 argument array 完成位置参数到 flags 的映射；npm child `cwd` 固定为代码项目根，
不使用 workspace 或 Parser cwd。两端 strict parser 都拒绝未知 flag、重复 singleton、prepare/resume
混用、相对 workspace 和空参数。

### 3. 权威与候选边界

```text
data/books/**                         原始输入，永不改写
.work/collections/<runId>/**          可恢复运行、候选 Book Package、候选 lock/curation
compiled/books/**                     上一次成功发布的权威 Book Package
curation/**                           上一次成功发布的权威策展与 locks
compiled/collections/**               上一次成功发布的 source manifest
dist + local-sources + Skill           上一次成功发布的消费产物
```

运行恢复前重新校验原始输入 hash、权威 source manifest、curation inventory 和 publication
fingerprint。任何一个发生会改变计划的漂移都令运行 `stale`，要求重新 prepare；不能继续使用旧确认。

### 4. Input expressions 与展开文件快照是两个合同

- `sourceInputs` 保存用户原始输入表达式，例如目录、文件或 quoted glob，用于省略参数的 update；
- `files[]` 保存扫描时展开的工作区相对文件路径、SHA-256、size、mtime 和 bookKey，是变更检测与
  authority inventory 的唯一文件快照；
- Publisher 不再把 `sourceInputs` 直接当作文件读取或与 Book Package 按 basename 一对一配对；
- 每次 prepare 都先以相同的排除和排序规则展开 expressions，再对 `files[]` 做 hash/change-set；
- 恢复时同时重验 expressions、展开后的目录成员集合和文件 hash，防止 glob/目录内容在确认后漂移。

### 5. 变更判定优先级

1. 先以相同 `relativePath` 配对；hash 相同是 unchanged，hash 不同是 modified；
2. 剩余旧/新文件仅在 SHA-256 一对一唯一匹配时判定 renamed；
3. 同一 hash 在任一侧出现多次时不得猜测 rename，分别归为 removed/added，并在报告中标记
   `ambiguousRenameHash`；
4. 未配对新文件是 added，未配对旧文件是 removed；
5. source hash 未变但 Parser descriptor、Book Package schema 或 resolver contract 改变时是
   rebuild-required；
6. mtime/size 只用于避免不必要 hash，不能成为最终语义判定依据。

### 6. 删除与同名 Skill 必须显式确认

- update 出现 removed 时进入 `awaiting_removal_confirmation`；确认文件逐个记录 `remove` 或
  `keep_previous`，没有默认删除；这里的 `remove` 只表示从当前 Collection 移除引用和消费产物，
  不授权删除全局 Book curation、identity history 或 Book Package；
- `keep_previous` 继续把上一 source path 视为权威输入，若文件实际不可读则不得生成伪 local
  source；本轮只能阻断或由用户补回文件；
- build 发现同名 `skill_name`/输出目录时进入 `awaiting_skill_conflict_choice`；
- Update/Fold-in 复用 owner Collection UUID 和 route，但 build run 不得原地改成 update。coordinator
  通过持久 handoff 状态机终止原 build、创建绑定 owner 的新 update run，并使旧确认、候选 UUID、
  bookKey assignment 和 request hash 全部失效；Agent 只恢复新 run；
- Overwrite 只允许覆盖未被 Collection 声明的遗留目录，或当前同一 Collection 自己拥有的
  `skillOutputPath`。若同名路径属于另一个 Collection，禁止跨 Collection Overwrite；用户只能选择
  Update/Fold-in 该 owner（转为其 update workflow）或 Rename。发布后每个 Skill 路径恰有一个
  authority owner；
- Rename 生成新 `skill_name/slug/routeKey`，但重命名现有 Collection 时保留 UUID；旧 Skill
  目录只有在新目录和全部发布目标提交成功后才移除，且移除也必须是事务目标。

### 7. 组合变更使用唯一状态优先级

update prepare 固定按以下顺序推进，任何后续阶段都不得越过尚未完成的前置等待态：

1. locate owner → expand/hash → change-set；
2. 有 removed 时先进入 `awaiting_removal_confirmation`，应用逐项 remove/keep_previous 决定后重算
   effective snapshot；
3. 有 added 且尚未确定身份时进入 `awaiting_book_keys`，assignment 明确为 `new_key`、
   `reuse_active` 或 `reuse_identity_rebuild`；
4. 只 analyze modified、rebuild-required、`new_key` 和 `reuse_identity_rebuild`；
5. 检查 Skill ownership，需要选择时进入 `awaiting_skill_conflict_choice`；
6. 进入 `awaiting_confirmation`，确认 generation request；
7. 需要语义修改时进入 `awaiting_curation`，否则进入 `ready_to_publish`；
8. finalizer 只接受 `ready_to_publish`。

每次状态响应只暴露当前唯一 `nextAction`。added+removed、modified+Skill conflict 等组合必须按上述
顺序逐阶段恢复；早到的 book-key、Skill 或 generation 决定一律拒绝，任何前序决定改变都会使后续
request hash 失效。

---

## Task 1：锁定产品、命令和内容边界

**Files:**

- Modify: `docs/product/product-spec.md`
- Modify: `AGENTS.md`
- Create: `packages/compiler/src/product-contract.test.ts`

- [ ] 在 §8.1 明确 `build/update` 的 prepare/resume 状态机、JSON `nextAction`、候选目录和
  Agent/CLI 职责边界。
- [ ] 把所有用户可执行命令块标为 `fish`，并使用 `uv run --directory parser`；不得要求激活环境。
- [ ] 在 §11 写明变更配对优先级、duplicate-hash rename 歧义、运行漂移和删除确认语义。
- [ ] 在 §11 明确 Collection removal 永不自动删除 Book curation/identity/package；0 引用书籍成为
  active orphan。P0-F 不存在 Book-level retired 状态或 ledger；所有曾发布 Book 身份永久留在 active
  inventory，bookKey 只允许按同 source SHA/manifest identity 显式共享。
- [ ] 在 §8.1 锁定 Skill ownership：禁止跨 Collection Overwrite，同一路径只能有一个 authority
  owner；build 的 Update/Fold-in 通过 parent/child handoff 新建 update run，不原地改变 operation。
- [ ] 在 §8.1 锁定 update-only repeated `--rebuild`、explicit_rebuild change-set reason，以及 receipt
  排除自身的 output/target hash 域。
- [ ] 在 §8.1 写入组合 update 的唯一等待顺序：removal confirmation → book-key assignment → analyze →
  Skill conflict → generation confirmation → curation → publish；每次只允许一个 nextAction。
- [ ] 在 P0-F/Gate 4 明确“完整正文可本地按章阅读”不等于“知识图谱穷尽全书知识”。
- [ ] 在 `AGENTS.md` 增加稳定规则：工作流 JSON 是机器合同，Agent 不解析 CLI 自然语言文案。
- [ ] 增加一个只读合同测试，断言产品规格包含 `awaiting_book_keys`、`awaiting_confirmation`、
  `awaiting_curation`、`stale`、绝对 workspace/相对 input 解析规则和内容边界，防止实现时再次变成
  一次性伪自动命令或依赖 `uv --directory` 改变后的 cwd。所有示例必须先用 fish 的 `(pwd)` 得到
  workspace，不得出现 `--workspace .`。

```ts
it("documents the resumable Agent boundary", async () => {
  const spec = await readFile(PRODUCT_SPEC, "utf8");
  for (const state of ["awaiting_book_keys", "awaiting_confirmation", "awaiting_curation", "handed_off", "stale"]) {
    expect(spec).toContain(state);
  }
  expect(spec).toContain("--workspace 必须是绝对路径");
  expect(spec).not.toContain("--workspace .");
  expect(spec).toContain("explicit_rebuild");
  expect(spec).toContain("active orphan");
  expect(spec).toContain("不等于穷尽两本书的全部知识");
});
```

- [ ] Run: `npx vitest run packages/compiler/src/product-contract.test.ts`
- [ ] Commit: `docs: define resumable build and update workflow`

## Task 2：增加唯一的 TypeScript Workflow Schema 与 Store 合同

**Files:**

- Create: `packages/schema/src/workflow-run.ts`
- Create: `packages/schema/src/workflow-run.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/workflow/run-store.ts`
- Create: `packages/compiler/src/workflow/run-store.test.ts`

- [ ] 先写 failing tests，覆盖 run id、operation、状态 discriminated union、输入快照、候选路径、
  next action、generation decision、removal decision 和 Skill conflict choice。
- [ ] 状态至少包括：`awaiting_book_keys`、`awaiting_confirmation`、`awaiting_skill_conflict_choice`、
  `awaiting_removal_confirmation`、`awaiting_curation`、`handoff_pending`、`awaiting_handoff_activation`、
  `handed_off`、`ready_to_publish`、`published`、`no_changes`、`blocked`、`stale`、`cancelled`。
- [ ] `no_changes` 是 strict 终态：`nextAction=null`，终态 workflow-run revision 本身是唯一持久证据；
  `noChangeResult` 只记录 canonical change-set hash、验证过的 authority snapshot hash 和原 publication
  fingerprint。不得创建 publication receipt、completion receipt 或其他 authority 文件，不得运行 Web
  build，也不得改变 authority/消费产物或 publication fingerprint。
- [ ] Schema/run-store tests 断言 `no_changes` 必须有 `noChangeResult`、不得有 `precommitIntent` 或
  publication receipt 字段；从非终态 CAS 一次后 revision 加 1，canonical bytes 可重读，第二次 resume
  按终态规则拒绝，workspace 中不存在新 receipt 文件。
- [ ] 所有工作区路径使用安全 POSIX 相对路径；Schema 拒绝 absolute、`..`、反斜杠、URL scheme
  和 `.git`。
- [ ] `generationDecision` 必须记录书籍范围、Collection/Skill 名称、用途、depth、skillOutputPath、
  executionMode、实际 provider（远程时必填）和确认的 request hash；不得存整段原文。
- [ ] `workflow-run.json` 使用 canonical JSON；数组排序规则进入 superRefine，恢复时拒绝不规范状态。
- [ ] `run-store.ts` 是唯一读写入口：完成 Zod parse、canonical serialization、revision/previousHash
  CAS、同目录 temp+fsync+rename 和终态检查；Python 不实现这些规则。
- [ ] run id 使用不可猜的固定格式；运行目录以 `0700` 创建，拒绝 symlink、损坏 JSON、未知 schema
  version、并发 CAS 和终态恢复，文件不得向 group/world 开放。
- [ ] 增加 golden fixtures，覆盖中文/emoji、整数、`null`、嵌套对象和排序数组；TypeScript store 写出的
  bytes 由 Python adapter 原样透传，Python 测试只比较 bytes，不重新 canonicalize 或复制状态枚举。
- [ ] `bookKeyAssignment` 覆盖每个 added source hash/path，key 必须是 kebab-case 且在本 run 内唯一。
  coordinator 只查询 active Book inventory；P0-F 没有 retired Book 分支。active key 仅在 source
  SHA-256 与现有 Book Package manifest 的
  `bookKey/sourceSha256` 完全匹配、对应 Book curation/identity 可解析时才可复用身份。若现有
  parser descriptor/fingerprint、Book Package schema 和 resolver contract 都与当前工具链完全兼容，
  mode=`reuse_active`，复用 package/curation 并跳过 analyze；若书籍身份与 SHA 匹配但任一工具合同漂移，
  mode=`reuse_identity_rebuild`，保留 bookKey/curation identity、重新 analyze 并迁移 anchors；新身份使用
  mode=`new_key`。相同 key 但 source SHA、manifest identity 或 curation 不匹配时冲突，不得覆盖。
  assignment mode、authority/toolchain hashes 和 assignment hash 一起进入 generation request/CAS。
- [ ] handoff 字段使用 strict discriminated union：旧 build 的 `handoff_pending/handed_off` 记录 owner
  UUID/route、child update run id、handoff request hash；child 的 `awaiting_handoff_activation` 记录 parent
  run id/hash。`handed_off` 是不可发布终态，只有 parent 已 durable `handed_off` 的 child 才能激活。

```ts
expect(() => workflowRunSchema.parse({
  ...validRun,
  status: "awaiting_curation",
  nextAction: "publish",
})).toThrow();
```

- [ ] Run: `npx vitest run packages/schema/src/workflow-run.test.ts packages/compiler/src/workflow/run-store.test.ts`
- [ ] Run: `npm run typecheck`
- [ ] Commit: `feat: define resumable collection workflow contracts`

## Task 3：扩展输入扫描和 Analyze 汇总报告

**Files:**

- Create: `parser/books_to_kg/input_scanner.py`
- Create: `parser/tests/test_input_scanner.py`
- Create: `fixtures/workflow/source-scan-cases.json`
- Modify: `parser/books_to_kg/report.py`
- Modify: `parser/books_to_kg/cli.py`
- Modify: `parser/tests/test_cli.py`

- [ ] 先写 table-driven pytest，覆盖单文件、多文件、递归目录、quoted glob、重复路径、隐藏目录、
  `compiled/curation/dist/.work`、Skill root 排除和大小写扩展名。
- [ ] 扫描器识别产品列出的格式，但只把 `.epub` 放进 `eligibleCandidates`；其他格式以
  `unsupported_format` 出现在报告，不能静默忽略。
- [ ] `analyze` 为每个发现文件生成稳定记录；同一次调用的汇总报告写到候选/权威 compiled root，
  排序只按规范化相对路径。
- [ ] 增加显式 `--workspace`；将 Book Package 输出位置与锁工作区解耦，使 workflow 可以写入
  `.work/collections/<runId>/compiled/books`，但仍与最终发布使用同一 workspace kernel lock。
- [ ] `analyze --workspace` 同样只接受绝对路径；文件、目录和 glob 均以 workspace 解析。CLI 集成测试
  分别从项目根、`parser/` 和无关临时 cwd 启动同一输入，三者必须得到相同 workspace-relative
  expanded paths，且不得把 Parser cwd 写入报告或产物路径。
- [ ] 保留现有 `--out <workspace>/compiled` 兼容路径；只有同时提供 `--workspace` 才允许安全的
  `.work/collections/<runId>/compiled` 候选根。
- [ ] 不同输入推导相同 bookKey 时在写任何 Book Package 前失败，并报告冲突来源。
- [ ] 共享 golden fixture 记录 expressions、排除目录、展开路径与排序；Python scanner 和 Task 4
  TypeScript snapshot 必须对每个 case 产生相同 expanded paths，防止跨语言扫描规则漂移。

```python
def test_scanner_reports_known_but_unsupported_formats(tmp_path: Path) -> None:
    (tmp_path / "ready.epub").write_bytes(EPUB_FIXTURE)
    (tmp_path / "later.pdf").write_bytes(b"%PDF")
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    assert [item.status for item in report.files] == ["unsupported_format", "eligible_candidate"]
```

- [ ] Run: `env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser pytest -q tests/test_input_scanner.py tests/test_cli.py`
- [ ] Run: `env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser ruff check .`
- [ ] Commit: `feat(parser): scan mixed source inputs for collection workflows`

## Task 4：分离 Input Expressions、展开快照与 Publication SourceManifest

**Files:**

- Create: `packages/compiler/src/publication/source-snapshot.ts`
- Create: `packages/compiler/src/publication/source-snapshot.test.ts`
- Test: `fixtures/workflow/source-scan-cases.json`
- Modify: `packages/schema/src/publication-source-manifest.ts`
- Modify: `packages/schema/src/publication.test.ts`
- Modify: `packages/schema/src/collection-curation.ts`
- Modify: `packages/schema/src/collection-curation.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`
- Modify: `packages/compiler/src/publication/publish.ts`
- Modify: `packages/compiler/src/publication/publish.test.ts`

- [ ] 先写 tests，证明单文件、目录和 quoted glob 都保留原始 `sourceInputs` expression，同时展开为
  相同、按工作区相对路径排序的 `files[]`；隐藏目录和 generated roots 继续排除。
- [ ] `source-snapshot.ts` 只接受工作区内 expression，使用与 Python scanner 相同的扩展名、排除、
  symlink 和排序合同；输出 expression membership、expanded path、size、mtime、SHA-256，不推导
  bookKey。
- [ ] SourceManifest Schema 保留 `sourceInputs` 作为 expressions，`files[]` 作为展开后的权威文件
  快照；每个 ready EPUB file 仍唯一绑定一个 bookKey，Schema 不要求 expression 数量等于 file 数量。
- [ ] `buildPublicationSourceManifest()` 改为接收已绑定 `bookKey` 的 source snapshot，不再用
  `basename(sourceInput)` 将 expression 与 Book Package 一对一配对；重复 basename 必须依赖完整
  relativePath/hash 绑定，无法唯一绑定时阻断。
- [ ] `captureAuthorityInventory()` 对目录/glob 捕获 expression 展开成员集合，并只 stream-hash
  展开的文件；恢复时新增/删除匹配文件会改变 inventory hash。
- [ ] 保留现有单文件 Collection manifest 的向后兼容测试；新增目录、glob、重复 basename、空展开、
  expression 越界、确认后目录成员漂移测试。
- [ ] 读取 Task 3 的 shared golden fixture，逐 case 断言 TypeScript expanded paths 与 Python scanner
  预期相同；fixture 本身不含真实书内容。

- [ ] Run: `npx vitest run packages/compiler/src/publication/source-snapshot.test.ts packages/compiler/src/publication/source-manifest.test.ts packages/compiler/src/publication/authority-inventory.test.ts packages/compiler/src/publication/publish.test.ts packages/schema/src/publication.test.ts`
- [ ] Commit: `feat(compiler): snapshot expanded collection source files`

## Task 5：实现 Collection 定位与来源变更计划

**Files:**

- Create: `packages/compiler/src/workflow/locate-collection.ts`
- Create: `packages/compiler/src/workflow/locate-collection.test.ts`
- Create: `packages/compiler/src/workflow/change-set.ts`
- Create: `packages/compiler/src/workflow/change-set.test.ts`
- Modify: `packages/schema/src/workflow-run.ts`
- Modify: `packages/schema/src/workflow-run.test.ts`

- [ ] 定位器只扫描 `curation/collections/*/collection.yaml` 权威清单；支持完整 UUID 和 route key，
  拒绝纯显示名称和重复 UUID/route。
- [ ] `update` 未提供输入时读取上一 source manifest 的 `sourceInputs`；路径不存在时进入明确阻断，
  不回退到 dist index。
- [ ] 按固定优先级实现 change-set；每项记录 previous/current path、hash、bookKey、reason 和需要动作。
- [ ] change-set 在任何 candidate analyze 前运行。unique rename 从上一 `files[]` 继承原 bookKey，
  `parseRequired=false`；modified 和 rebuild-required 进入 Parser worker。added 在此阶段只记录
  `parseDecision=pending_assignment`，不得预先写死 `parseRequired`；Task 16 完成身份 assignment 后才按
  `new_key`、`reuse_active`、`reuse_identity_rebuild` 决定是否调用 Parser。
- [ ] unchanged、renamed、modified 和 rebuild-required 都必须从 previous `files[]` 继承 bookKey；added
  保持 `bookKey=null` 直到 Task 2 的显式 assignment。任何 previous file 缺少唯一 bookKey 都阻断，
  不能重新按文件名推导。
- [ ] duplicate-hash rename 产生 added+removed 和 `ambiguousRenameHashes`，绝不按排序随意配对。
- [ ] descriptor/schema/resolver 变化只把 source hash 未变项目标为 rebuild-required，不误报 modified。
- [ ] update prepare 的显式 `rebuildBookKeys` 在定位 Collection 后校验、排序并去重；属于该 Collection
  且原本 unchanged 的项改为 `rebuild-required`，reason=`explicit_rebuild`。它不伪造 source hash
  变化；未知、已移除或不属于目标 Collection 的 key 在创建 run 前失败。
- [ ] 对同一输入重复运行生成逐字节一致 change-set，mtime 改变但 bytes 未变仍是 unchanged。

```ts
expect(classifyChanges(previous, currentWithTwoCopiesOfSameHash)).toMatchObject({
  renamed: [],
  added: expect.any(Array),
  removed: expect.any(Array),
  ambiguousRenameHashes: [HASH],
});

expect(classifyChanges(previousNamedA, currentSameBytesNamedB).renamed).toEqual([
  expect.objectContaining({ previousPath: "a.epub", currentPath: "b.epub", bookKey: "book-a", parseRequired: false }),
]);
```

- [ ] Run: `npx vitest run packages/compiler/src/workflow/locate-collection.test.ts packages/compiler/src/workflow/change-set.test.ts`
- [ ] Commit: `feat(compiler): classify collection source changes deterministically`

## Task 6：生成真实确认请求并校验 Agent 决定

**Files:**

- Create: `packages/compiler/src/workflow/generation-request.ts`
- Create: `packages/compiler/src/workflow/generation-request.test.ts`
- Create: `packages/compiler/src/workflow/skill-conflict.ts`
- Create: `packages/compiler/src/workflow/skill-conflict.test.ts`
- Modify: `packages/schema/src/workflow-run.ts`

- [ ] 从候选 Book Package 计算真实书名、章节数、段落数、granularity、traceability、Parser 和
  Resolver fingerprints；不得使用示例数字。
- [ ] request 只包含实际可确定数据。provider、token 和耗时由 Agent 基于当前执行配置补入决定；
  CLI 不知道时必须为 null，不能猜测。
- [ ] 远程模式决定必须包含 provider 和“确认后才发送必要原文”的 consent；本地模式拒绝远程字段。
- [ ] request hash 覆盖候选书籍、input snapshot、默认配置和 Skill 冲突集合；决定引用旧 hash 时拒绝。
- [ ] Skill root 只允许工作区内 allowlist；现有 file/symlink、父目录 symlink、重叠发布目标全部阻断。
- [ ] 同名选择的 Update/Fold-in、Overwrite、Rename 分别测试；Rename 必须重新验证 slug、route 和
  目标不存在，现有 Collection Rename 保留 UUID。
- [ ] 建立 `skillOutputPath → collectionId` 唯一 owner index：同一 Collection 可以 Overwrite 自己，
  未被任何 Collection 声明的遗留目录可以在确认后 Overwrite；另一个 Collection 已拥有该路径时
  Overwrite 必须拒绝，并只返回“Update/Fold-in owner”或“Rename”两个合法选择。
- [ ] 发布全部 route 的测试断言每个 Skill target 只有一个 owner，不产生重复/重叠 transaction target。
- [ ] generation request 生成后才做 ownership 分支：无目录/owner → `awaiting_confirmation`；unowned
  legacy directory、same owner、cross-Collection owner → `awaiting_skill_conflict_choice`。分别断言可选项为
  `Overwrite|Rename`、`Update/Fold-in|Overwrite|Rename`、`Update/Fold-in owner|Rename`；选择完成后重新
  计算 request hash。build 中选择 Overwrite 或 Rename 时当前 run 进入 `awaiting_confirmation`；选择
  任意 `Update/Fold-in owner` 时都不进入当前 run 的 confirmation，而是交给 Task 15 的持久 handoff
  状态机。update run 对自身 owner 的 Update/Fold-in/Overwrite 不改变 operation。

- [ ] Run: `npx vitest run packages/compiler/src/workflow/generation-request.test.ts packages/compiler/src/workflow/skill-conflict.test.ts`
- [ ] Commit: `feat(compiler): prepare generation and skill conflict decisions`

## Task 7：把 Anchor Lock 改为候选计算与事务提升

**Files:**

- Modify: `packages/compiler/src/curation/lock-book.ts`
- Modify: `packages/compiler/src/curation/lock-book.test.ts`
- Modify: `packages/compiler/src/curation/cli.ts`
- Modify: `packages/compiler/src/curation/cli.test.ts`
- Create: `packages/compiler/src/workflow/prepare-anchor-locks.ts`
- Create: `packages/compiler/src/workflow/prepare-anchor-locks.test.ts`

- [ ] 先添加回归：候选迁移成功或失败都不改写权威 `anchors.lock.json`。
- [ ] 将现有 `lockBook` 拆成纯候选计算和显式 authoritative writer；P0-C 手动命令可继续选择写入，
  P0-F workflow 只能写运行候选根。
- [ ] 对 unchanged/renamed 复用 byte-identical Book Package/lock；modified/rebuild-required 读取上一
  lock 并计算 migration；added 创建首版 lock。
- [ ] `changed/ambiguous/missing` 不自动提升 confirmed；生成精确的 affected source/node/edge/view
  依赖清单供 Agent 修复或 degraded isolation。
- [ ] 所有逐书计算仍持有现有 Python/TypeScript 共享 kernel lock；恢复前做上一 lock hash CAS。

- [ ] Run: `npx vitest run packages/compiler/src/curation/lock-book.test.ts packages/compiler/src/curation/cli.test.ts packages/compiler/src/workflow/prepare-anchor-locks.test.ts`
- [ ] Commit: `refactor(compiler): stage anchor lock migrations before publication`

## Task 8：定义 Agent Curation Handoff 与候选策展加载

**Files:**

- Create: `packages/compiler/src/workflow/curation-handoff.ts`
- Create: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/curation/load-curation.ts`
- Modify: `packages/compiler/src/curation/load-curation.test.ts`
- Modify: `docs/product/product-spec.md`

- [ ] `curation-request.json` 明确 operation、候选 Book Packages、changed sources、受影响 keys、上一
  authority inventory、Gate profile、输出候选目录和必须完成的 Agent 自检。
- [ ] build 的候选 curation 完整位于运行目录；update 先复制上一权威 curation，再只允许 Agent
  修改 request 宣告的 Collection/Book 范围。
- [ ] loader 接受显式 curation root，但所有文件仍经过现有 YAML inventory、Schema、source lock、
  Gate 1 和路径安全校验；不得因位于 `.work` 而降级校验。
- [ ] Agent 提交 `curation-complete.json`，记录 request hash、实际 provider/config、修改文件清单和
  自检结果；Compiler 比对实际 candidate diff，漏报或越界修改阻断。
- [ ] Update/Fold-in 是 Agent 的语义合并责任；Compiler 始终从最终候选 curation 完整重建 Skill，
  不对 Markdown 做字符串拼接。

- [ ] Run: `npx vitest run packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/curation/load-curation.test.ts`
- [ ] Commit: `feat(compiler): validate Agent curation handoffs`

## Task 9：增加非重叠的 Workflow Transaction Targets

**Files:**

- Modify: `packages/compiler/src/publication/transaction.ts`
- Modify: `packages/compiler/src/publication/transaction.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/schema/src/publication.ts`
- Modify: `packages/schema/src/publication.test.ts`

- [ ] 新增非重叠的目录 target kind：`compiled-book`、`book-curation`、`collection-curation`。
  workflow 使用 `book-curation` 整目录携带
  `book-map.yaml`、`anchors.lock.json` 和 book identity，不再同时声明其子级 lock target；
  `collection-curation` 同理携带 Collection identity，避免父子目标重叠。
- [ ] build/update 只为实际变化的逐书目标生成 transaction target；unchanged 和 pure renamed 的
  Book Package bytes 不重写。
- [ ] 候选 curation、Book Packages、locks 参与 output manifest hash 和 artifact scan；Book Package
  全文只允许进入 compiled target，扫描器必须阻止其泄漏到 dist/Skill。
- [ ] `computeTransactionTargets()` 对 workflow mode 输出目录 target 时，不再同时输出旧的
  `book-identity`、`collection-identity` 或嵌套 anchor target；`assertNoTargetOverlaps()` 对每种组合
  做显式通过/拒绝测试。
- [ ] 对新增 target kinds 复用 candidate sealing、tree hash、symlink、CAS drift 和 EXDEV 测试；本任务
  只增加可替换目标，不引入删除语义。
- [ ] 发布失败后逐字节比较上一 compiled、curation、locks、dist、local-sources、Skill、source
  manifest 和 build report。

- [ ] Run: `npx vitest run packages/compiler/src/publication/transaction.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/schema/src/publication.test.ts`
- [ ] Commit: `feat(compiler): add workflow publication targets`

## Task 10：实现 Tombstone 删除与 Crash Recovery

**Files:**

- Modify: `packages/compiler/src/publication/transaction.ts`
- Modify: `packages/compiler/src/publication/transaction.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.test.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`
- Modify: `packages/schema/src/publication.ts`
- Modify: `packages/schema/src/publication.test.ts`

- [ ] 新增显式 `obsolete-directory` tombstone kind；删除目标没有 candidate leaf，journal 的
  `newTreeHash=ABSENT_TREE_HASH`，但仍必须经历 backup intent、backup rename、promote intent、commit、
  cleanup 和 recovery。
- [ ] tombstone 路径使用 operation allowlist，只允许已被替代的旧 Collection curation 目录或旧 Skill
  目录；不得成为任意路径删除接口。P0-F 明确禁止为 `compiled/books/<bookKey>` 或
  `curation/books/<bookKey>` 生成 tombstone。
- [ ] confirmed removed book 只从当前 Collection、source manifest 和消费产物移除引用。无论其他
  Collection 引用数是否降为 0，都保留 Book Package、`book-map.yaml`、`anchors.lock.json` 与
  `identity.lock.json`，并在 authority inventory 中作为 active orphan book 继续可发现；本阶段不提供
  全局删除书籍或 retired-book ledger。
- [ ] Rename 产生的旧 Skill 目录也通过 tombstone 删除，不在事务前 `rm`。
- [ ] 在 `build-candidate.test.ts` 构造两个 Collection 共用同一 `bookKey`：shared-reference removal
  和 last-reference removal 都不产生 Book tombstone；后者仍能从 authority inventory 读取完整 orphan
  curation/identity/package，随后新 Collection 可按 Task 15 的 active-key 复用合同重新引用。
- [ ] 在每个 durable fault point 注入进程失败：COMMITTED 前恢复旧目录，COMMITTED 后保持删除并完成
  cleanup；同时覆盖 symlink、路径重叠、CAS drift、EXDEV 和重复 recovery。
- [ ] 发布失败后逐字节比较上一 compiled、curation、locks、dist、local-sources、Skill、source
  manifest 和 build report。

- [ ] Run: `npx vitest run packages/compiler/src/publication/transaction.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/artifact-scan.test.ts packages/schema/src/publication.test.ts`
- [ ] Commit: `feat(compiler): recover deleted publication targets`

## Task 11：增加 Lock-aware Candidate Overlay Publication 入口

**Files:**

- Create: `packages/compiler/src/publication/overlay.ts`
- Create: `packages/compiler/src/publication/overlay.test.ts`
- Modify: `packages/compiler/src/publication/publish.ts`
- Modify: `packages/compiler/src/publication/publish.test.ts`
- Modify: `packages/compiler/src/curation/load-curation.ts`
- Modify: `packages/compiler/src/curation/load-curation.test.ts`

- [ ] **先写 failing tests。** new build candidate route、updated route、renamed route 和 removed route
  分别覆盖：未受影响 routes 从 authority root 加载，candidate route 从显式 candidate curation root
  加载，旧 rename/remove route 不进入最终集合。
- [ ] Run: `npx vitest run packages/compiler/src/publication/overlay.test.ts`
  Expected: FAIL，因为当前 `runPublish()` 只能从 authority root 加载并自行获取锁。
- [ ] 实现 `runPublicationOverlayUnderLock({ workspaceRoot, lockContext, authorityRouteKeys,
  candidateRoutes, replacedRouteKeys, removedRouteKeys })`。它假定调用方已持有 exclusive lock 且已
  recovery，不再次获取锁；最终 routes 固定为
  `authorityRouteKeys − replacedRouteKeys − removedRouteKeys + candidateRoutes.keys()`，排序且唯一。
  update 使用同 route 时把该 route 同时列入 `replacedRouteKeys` 和 `candidateRoutes`；Rename 把旧 route
  列入 `replacedRouteKeys`、新 route 放入 candidate map；纯删除只使用 `removedRouteKeys`。
- [ ] 将现有 `runPublish()` 保留为兼容 wrapper：获取 exclusive lock → recovery → 调用上述入口，
  candidate map 为空。不得复制两套 publish pipeline。
- [ ] 测试 candidate root 越界/symlink、candidate route 与 authority route 重复但未声明 replacement、
  overlay 后 Skill target 重叠，以及两个未受影响 routes 仍完整发布。
- [ ] Run: `npx vitest run packages/compiler/src/publication/overlay.test.ts packages/compiler/src/publication/publish.test.ts packages/compiler/src/curation/load-curation.test.ts`
  Expected: PASS。
- [ ] Commit: `refactor(compiler): add lock-aware publication overlays`

## Task 12：把 Workflow Publication Receipt 纳入同一事务

**Files:**

- Create: `packages/schema/src/workflow-publication-receipt.ts`
- Create: `packages/schema/src/workflow-publication-receipt.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/schema/src/workflow-run.ts`
- Modify: `packages/schema/src/workflow-run.test.ts`
- Modify: `packages/schema/src/publication.ts`
- Modify: `packages/schema/src/publication.test.ts`
- Create: `packages/compiler/src/workflow/publication-receipt.ts`
- Create: `packages/compiler/src/workflow/publication-receipt.test.ts`
- Modify: `packages/compiler/src/workflow/run-store.ts`
- Modify: `packages/compiler/src/workflow/run-store.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/transaction.ts`
- Modify: `packages/compiler/src/publication/transaction.test.ts`

- [ ] **先写 failing crash tests。** 在 COMMITTED 后、backup cleanup 中、transaction directory 删除后、
  run-store CAS 前分别中断；resume 必须识别该 run 已提交，不能重复 publish 或判 stale。
- [ ] Run: `npx vitest run packages/compiler/src/workflow/publication-receipt.test.ts`
  Expected: FAIL，因为当前 transaction cleanup 后没有与 run 绑定的持久证据。
- [ ] 定义 receipt：`runId`、`requestHash`、operation、collectionId/routeKey、publicationFingerprint、
  `nonReceiptTargetHashes`、change summary 和由这些 hashes 推导的 `authorityTargetSetHash`；不得包含全文、
  自身 hash 或 wall-clock-only identity。strict workflow run 的 `precommitIntent` 记录 request hash、排序的
  non-receipt target hashes、`authorityTargetSetHash`、最终 canonical receipt SHA-256，以及持锁后、构建前
  捕获的 `prePublishAuthorityTargetHashes`（包含旧 receipt target 当前 hash/absence）。
- [ ] 明确符合现有 transaction API 的无自引用顺序：持锁捕获全部发布前 authority target hashes →
  以包含 `workflow-receipt` 的完整 target set 调用 `beginPublicationTransaction` → 写入所有非 receipt
  candidate → 计算明确排除 `build-report.json` 与
  `compiled/collections/*/workflow-receipt.json` 的 `outputManifestHash` → 生成 build report/publication
  fingerprint → 计算所有非 receipt candidate target hashes → 生成并 canonicalize receipt → 用 run-store
  CAS 持久化 `precommitIntent` → 写入 receipt candidate → 对完整 candidate/target set 恰好调用一次
  `sealPublicationCandidate` → commit。不得先 seal 局部 target，也不得在 seal/journal 后增加 target 或文件。
  `nonReceiptTargetHashes` 不含 receipt；receipt 自身 hash 只存在于 precommit intent 与最终 journal。
- [ ] 将 `compiled/collections/<collectionId>/workflow-receipt.json` 作为新的
  `workflow-receipt` 单文件 transaction target；receipt 与 source manifest、curation、dist、Skill 同时
  promote。transactionId 不作为 receipt 身份，避免 seal 后再改 bytes。升级 transaction schema version，
  validator/recovery 同时覆盖既有 v1 journal 与包含新 target 的 v2 journal，未知版本仍拒绝。
- [ ] 增加 golden test 固定上述哈希域和顺序：改变 receipt 自身不得改变 output manifest、publication
  fingerprint 或 `nonReceiptTargetHashes`；改变任一非 receipt target 必须改变 receipt 与 precommit
  intent。strict workflow schema 拒绝缺字段、多字段及 receipt hash 不匹配。
- [ ] resume 在同一 exclusive lock 内先 recovery，再按三分支判定：authority receipt 的 canonical hash
  与 `precommitIntent.receiptSha256` 匹配 → 本次已经提交，只补 run-store 终态 CAS；receipt 缺失或属于
  旧 run，但当前全部 authority target hashes 仍逐项等于 `prePublishAuthorityTargetHashes` → 本次尚未
  提交，允许创建新事务原子替换旧 receipt；任一 authority target 已偏离发布前快照且 receipt 又不匹配
  → `stale/blocked`，不得覆盖。旧 receipt 的 requestHash 不同本身不是冲突。
- [ ] crash/golden tests 先发布 run A，再以不同 requestHash 发布 run B，并分别在 intent 后、receipt
  candidate 写入后、final seal 后和 commit 后中断；B 能替换 A 的旧 receipt且最多提交一次。另加外部
  authority drift，证明相同旧 receipt 在 CAS 不匹配时转为 stale。断言 begin 时已固定 receipt target、
  final seal 恰好一次、journal 的完整 target set/old hashes 分别匹配 intent 与最终 candidate；不得存在
  “seal 后追加 receipt”的调用路径。
- [ ] Run: `npx vitest run packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/workflow/run-store.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/transaction.test.ts packages/schema/src/workflow-publication-receipt.test.ts packages/schema/src/workflow-run.test.ts packages/schema/src/publication.test.ts`
  Expected: PASS，且每个 crash point 的 publish count 恰为 1。
- [ ] Commit: `feat(compiler): commit workflow receipts with publications`

## Task 13：实现持锁 Finalizer 与 Exactly-once Resume

**Files:**

- Create: `packages/compiler/src/workflow/finalize-run.ts`
- Create: `packages/compiler/src/workflow/finalize-run.test.ts`
- Modify: `packages/compiler/src/publication/publication-lock.test.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`

- [ ] **先写 failing order/concurrency tests。** 记录 hook 顺序必须为 lock acquired → recovery → receipt
  reconciliation → CAS → overlay build/scan/commit → run terminal CAS；recovery 期间第二 publisher 和
  shared reader 都不得进入。
- [ ] Run: `npx vitest run packages/compiler/src/workflow/finalize-run.test.ts`
  Expected: FAIL，因为 finalizer 尚不存在。
- [ ] finalizer 从获取 exclusive publication lock 到 recovery、commit/rollback、receipt reconciliation
  和 run-store CAS 完成始终持有同一锁；调用 Task 11 lock-aware overlay，禁止调用会再次加锁的
  `runPublish()`。
- [ ] run 尚无 `precommitIntent` 时，在锁内捕获发布前 authority target hashes 后构建候选；run 已有
  intent 时先执行 Task 12 三分支 reconciliation。旧 receipt 与当前 request 不同但 authority 仍等于
  intent snapshot 时继续本次发布；只有 authority drift 才 stale/blocked。
- [ ] blocked/degraded 沿用现有 release gate；`no_changes` 只通过 run-store CAS 写入 Task 2 定义的终态
  workflow-run revision，不创建任何 receipt、不进入 publication transaction、不运行 Web build，也不改变
  authority 或 publication fingerprint。测试逐字节比较全部 authority targets，并断言只增加一次 run
  revision、重复 resume 被终态规则拒绝。
- [ ] SIGINT/throw 在每个 hook 后 resume：无 transaction receipt 时安全重试；receipt 已提交时只补 run
  终态；所有情况发布最多一次。
- [ ] Run: `npx vitest run packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/publication/publication-lock.test.ts packages/compiler/src/compile/cli.test.ts`
  Expected: PASS。
- [ ] Commit: `feat(compiler): finalize workflow runs exactly once`

## Task 14：锁定 Python 与 TypeScript CLI Grammar

**Files:**

- Create: `parser/books_to_kg/workflow_adapter.py`
- Create: `parser/tests/test_workflow_adapter.py`
- Modify: `parser/books_to_kg/cli.py`
- Modify: `parser/tests/test_cli.py`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `docs/product/product-spec.md`

- [ ] **先写 failing argv tables。** 两端覆盖四种合法形态、update prepare 的 repeated `--rebuild`，
  以及 input+resume、target+resume、build/rebuild、resume/rebuild、未知/重复/非目标 Collection bookKey、
  相对 workspace、缺 input/target/run id、未知 flag、重复 singleton、`--json` prepare/resume；每个非法
  case 返回非零且不创建 run。
- [ ] Run: `env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser pytest -q tests/test_workflow_adapter.py tests/test_cli.py`
  Expected: FAIL，因为现有 argparse 无 resume/workspace/json grammar。
- [ ] 实现固定合同：Python 公共 positional grammar 映射为 TypeScript repeated flags；adapter 要求绝对
  workspace，以它解析相对 input，再规范化为 workspace-relative expression。npm child `cwd` 固定为
  代码项目根，不是 Parser cwd 或数据 workspace；全程使用 argument array。
- [ ] 增加进程级集成测试，从项目根、`parser/` 和无关临时 cwd 分别调用 adapter；使用同一绝对
  workspace 时，生成的 TypeScript argv、展开文件和候选路径必须逐项相同。测试必须真实覆盖
  `uv run --directory parser` 的 cwd 行为，不能只 mock path resolver。
- [ ] TypeScript strict parser 实现 `--input` repeated、`--target`、update-only repeated `--rebuild`、
  `--resume`、`--workspace`、`--json`，prepare/resume 互斥；删除未实现的内部 `--run` 别名，统一使用
  `--resume`。Python positional adapter 将每个 rebuild key 映射成独立 flag，不拼接字符串。
- [ ] `--json` 只切换 stdout renderer，不改变状态和退出码。golden test 覆盖中文/emoji/null/number/数组，
  Python stdout bytes 与 TypeScript canonical response 完全相同。
- [ ] Run: `npx vitest run packages/compiler/src/compile/cli.test.ts && env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser pytest -q tests/test_workflow_adapter.py tests/test_cli.py`
  Expected: PASS。
- [ ] Commit: `feat: define collection workflow command grammar`

## Task 15：实现 Build Prepare、BookKey Assignment 与 Skill Conflict 分支

**Files:**

- Create: `packages/compiler/src/workflow/build-coordinator.ts`
- Create: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Create: `packages/compiler/src/workflow/parser-worker.ts`
- Create: `packages/compiler/src/workflow/parser-worker.test.ts`
- Create: `packages/compiler/src/workflow/candidate-seed.ts`
- Create: `packages/compiler/src/workflow/candidate-seed.test.ts`
- Create: `packages/compiler/src/workflow/handoff.ts`
- Create: `packages/compiler/src/workflow/handoff.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request.ts`
- Modify: `packages/compiler/src/workflow/generation-request.test.ts`
- Modify: `packages/compiler/src/workflow/skill-conflict.ts`
- Modify: `packages/compiler/src/workflow/skill-conflict.test.ts`

- [ ] **先写 failing state table。** 新书先进入 `awaiting_book_keys`；assignment 后逐文件 analyze；然后
  no conflict → awaiting_confirmation，legacy/same-owner/cross-owner → awaiting_skill_conflict_choice，
  Overwrite/Rename choice → 当前 build awaiting_confirmation，Update/Fold-in owner → parent/child
  handoff，当前 build 不得进入 confirmation。
- [ ] Run: `npx vitest run packages/compiler/src/workflow/build-coordinator.test.ts`
  Expected: FAIL，因为 build coordinator 尚不存在。
- [ ] added source 的 proposals 只用于 Agent 输入，不直接成为 authority；assignment 校验 kebab-case、
  active Book inventory 和 run 内冲突；不存在 retired Book 分支。新 key 每个文件分别调用 Python analyze
  `--book-key <assignedKey>`，输出只进入 `.work/collections/<runId>/compiled`；任一本失败不改 authority。
  选择 active key 时必须满足 Task 2 的 SHA/manifest/curation identity 精确匹配：工具链合同兼容的
  `reuse_active` 直接复用 authority package/curation且不运行 Parser；工具链漂移的
  `reuse_identity_rebuild` 保留 bookKey 并运行 candidate analyze/anchor migration；active key 内容不匹配
  一律失败，要求分配新的 bookKey。
- [ ] candidate seed 只能复制到 run candidate root，不能进入 workspace authority/owner scan；importer
  只接受 semantic YAML（book maps、connections、synthesis、views），拒绝/丢弃原 Collection UUID、route、
  identity locks、source manifest、workflow receipt、dist 和 Skill。新 build 始终生成新 UUID/route identity。
  seed 中 source SHA → bookKey 映射可作为 proposal，但仍需 assignment hash 后才能 analyze。
- [ ] 四条 Skill 分支精确测试：无冲突、unowned legacy、same owner、cross owner；跨 Collection
  Overwrite 始终拒绝，所有选择后重新计算 generation request hash。
- [ ] 对 build 中的 `Update/Fold-in owner` 实现幂等持久 handoff，不原地修改 operation：先把 parent CAS
  为 `handoff_pending` 并预分配 child id/hash → 创建 operation=`update`、绑定 owner UUID/route 且状态为
  `awaiting_handoff_activation` 的 child → parent CAS 为终态 `handed_off` → child 验证 parent 后进入正常
  update prepare。child 不继承候选 UUID、bookKey assignment、generation/removal decision、request hash
  或 candidate curation。Fold-in child 的 input expressions 固定为 owner 当前 source manifest 的
  `sourceInputs`（保持原有规范顺序）后追加 parent build 的 workspace-relative normalized expressions；
  按规范化 expression 精确去重，expanded files 再按 relative path 去重/排序，同一路径 hash 不一致则
  阻断。change-set 相对 owner manifest 计算，因此 parent 未提供的 owner 原有书籍不会成为 removed。
  任一步崩溃后恢复都重算并校验同一 union hash、补完同一个 child，不创建第二个 run；parent 永远不能
  publish，child 激活前也不能 publish。
- [ ] handoff fault-injection tests 覆盖四个 CAS 边界，断言旧 confirmation/hash 全部失效、parent/child
  最多一个可发布、重复 resume 返回同一 child run id，owner UUID/route 只出现在 child；owner 有 A/B、
  parent 提供 B/C 的 Fold-in fixture 最终输入必须为 A/B/C，不能产生 A removal，重复 B 只出现一次。
- [ ] Run: `npx vitest run packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/parser-worker.test.ts packages/compiler/src/workflow/candidate-seed.test.ts packages/compiler/src/workflow/handoff.test.ts packages/compiler/src/workflow/generation-request.test.ts packages/compiler/src/workflow/skill-conflict.test.ts`
  Expected: PASS。
- [ ] Commit: `feat(compiler): prepare new collection builds`

## Task 16：实现 Update Prepare、Rename Reuse 与 Conditional Analyze

**Files:**

- Create: `packages/compiler/src/workflow/update-coordinator.ts`
- Create: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/change-set.ts`
- Modify: `packages/compiler/src/workflow/change-set.test.ts`
- Modify: `packages/compiler/src/workflow/parser-worker.ts`
- Modify: `packages/compiler/src/workflow/parser-worker.test.ts`

- [ ] **先写 failing execution-order/state-priority tests。** hooks 必须是 locate → expand/hash → change-set
  → removal confirmation → book-key assignment → conditional analyze → Skill conflict → generation
  confirmation → curation → ready_to_publish；rename-only case 不得触发 Parser worker，任何越序 action
  都被 Schema/coordinator 拒绝。
- [ ] Run: `npx vitest run packages/compiler/src/workflow/update-coordinator.test.ts`
  Expected: FAIL，因为 update coordinator 尚不存在。
- [ ] unchanged/renamed/modified/rebuild-required 从 previous snapshot 继承 bookKey；added 进入
  `awaiting_book_keys` assignment 并逐项区分 `new_key`、`reuse_active`、
  `reuse_identity_rebuild`。只对 modified、rebuild-required、added+new_key 和
  added+reuse_identity_rebuild 逐文件调用明确 `--book-key` 的 candidate analyze；added+reuse_active
  复用权威 package/curation 并跳过 Parser。
- [ ] 把合法、排序后的 `--rebuild` key 在 change-set 阶段提升为 reason=`explicit_rebuild` 的
  rebuild-required；即使 source SHA/descriptor 均未变化也必须重新 analyze。rebuild key 列表进入 run
  snapshot、generation request hash 和确认摘要，resume 不得增删。
- [ ] 真实 rename E2E：`a.epub → b.epub`、SHA 相同，保留 previous bookKey，Book Package/anchor lock
  hashes 不变，只更新 source snapshot path；duplicate-hash rename 仍归 added+removed。
- [ ] removal confirmation、Skill owner choice、generation confirmation 和 curation handoff 各自只能从
  Schema 允许的前态进入；SIGINT 后 resume 不跳阶段。
- [ ] 增加 added+removed+modified+Skill-conflict 混合 fixture：必须依次停在 removal → book keys →
  Skill choice → generation confirmation → curation；每次 decision 改变后，所有下游 request hash 重新
  计算，最终 effective snapshot 不误删 keep_previous 或 Fold-in owner 的既有书籍。
- [ ] Run: `npx vitest run packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/change-set.test.ts packages/compiler/src/workflow/parser-worker.test.ts`
  Expected: PASS。
- [ ] Commit: `feat(compiler): prepare incremental collection updates`

## Task 17：实现自然语言 Action Contract

**Files:**

- Create: `packages/schema/src/agent-action.ts`
- Create: `packages/schema/src/agent-action.test.ts`
- Create: `packages/compiler/src/actions/open-collections.ts`
- Create: `packages/compiler/src/actions/open-collections.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `docs/product/product-spec.md`
- Modify: `docs/agent/curation-workflow.md`
- Modify: `docs/running-the-app.md`

- [ ] 定义唯一 action：`{"action":"open_collections","path":"/collections"}`，Schema/测试拒绝
  Collection 猜测、preset、node 或 query 参数；不虚构当前 host 并不识别的 `.agents/actions`
  registry。
- [ ] `npm run compile -- open-collections` 只向 stdout 输出该 canonical JSON，不启动 Web 服务、
  不猜端口、不直接调用 GUI；Agent 读取 action 后使用当前会话已有的浏览器能力打开相对路径。
- [ ] 文档说明 Agent 收到“展示知识图谱”时只打开 Web `/collections`；静态 UI 负责后续选择。
- [ ] 当前 host 没有 action registry 时仍使用同一命令合同；不得因此增加 Web API 或仓库私有
  伪 registry。
- [ ] 测试输出 canonical、路径为站内绝对路径且路由真实存在。

- [ ] Run: `npx vitest run packages/schema/src/agent-action.test.ts packages/compiler/src/actions/open-collections.test.ts packages/compiler/src/compile/cli.test.ts`
- [ ] Commit: `feat: add the open collections Agent action`

## Task 18：构建 Gate 4 变更矩阵与故障注入 E2E

**Files:**

- Create: `packages/compiler/src/workflow/gate-4.test.ts`
- Create: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Create: `packages/compiler/src/workflow/fixtures/README.md`
- Modify: `packages/compiler/src/publication/transaction.test.ts`
- Modify: `vitest.workspace.ts`

- [x] 使用最小合法 EPUB/Book Package fixture 覆盖 added、modified、unique rename、ambiguous
  rename、removed-confirm/cancel、unchanged、rebuild-required。
- [x] 断言 modified → anchor moved 可以正常发布；changed/ambiguous/missing 走隔离，required floor
  不足时阻断并保留上一版本。
- [x] 断言 1 本、2 本和 4 本 Collection 的 build/update 计划，不把实现写死为谈判 Demo 两本。
- [x] 在无 authority owner 的隔离 workspace 验证 fresh build 生成新 UUID/route；在包含既有 owner 的
  workspace 验证同一输入进入 conflict/update 分支而不是伪装成 fresh build。根正式 workspace 只走
  update/rebuild，测试不得通过删除其 curation 或 Skill 来制造无冲突环境。
- [x] 断言两个 Collection 共用一本书时，shared-reference removal 与 last-reference removal 都保留
  Book Package/Book curation/identity；后者成为 active orphan，Collection source manifest、Skill 和
  dist 不再引用它，但后续 build 可用同 SHA/manifest 安全复用 active bookKey。
- [x] 覆盖 Update/Fold-in、Overwrite、Rename；Rename 保留 UUID 并更新 route/Skill 浏览路径。
- [x] 增加真实文件级 rename workflow：相同 SHA 从 `a.epub` 改到 `b.epub`，断言继承 previous bookKey、
  Parser 未运行、Book Package/anchor lock hashes 不变，source manifest 只更新展开路径。
- [x] 增加 Skill ownership matrix：same-owner Overwrite 成功、unowned legacy directory Overwrite 成功、
  cross-Collection Overwrite 阻断；发布后每个 `skillOutputPath` 只有一个 owner。
- [x] 增加 build→owner update handoff crash matrix，验证 parent 终态、child 唯一、旧 hash/candidate
  不继承且最多发布一次；增加 explicit rebuild case，证明 unchanged source 仍运行 Parser 并事务推进。
- [x] 增加 active identity 工具链矩阵：完全兼容 → `reuse_active` 且 Parser 0 次；Parser descriptor、
  Book Package schema 或 resolver 任一漂移 → `reuse_identity_rebuild` 且 Parser 1 次、bookKey 不变。
- [x] 增加 added+removed+modified+Skill-conflict 组合 E2E，逐次断言唯一 nextAction 顺序为 removal →
  book keys → Skill choice → generation confirmation → curation，并拒绝提前提交后续决定。
- [x] 在 Web build、artifact scan、candidate seal、每类 target promote 和 cleanup 注入失败，逐字节
  验证上一版本保留；下一次启动 recovery 后目标属于同一版本。
- [x] 测试 fixture 只能进入允许 synthetic 的测试路径，正式命令必须继续拒绝。

- [x] Run: `npx vitest run packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/publication/transaction.test.ts`
- [x] Commit: `test(compiler): verify Gate 4 update and recovery matrix`

## Task 19：用正式两本书重建并执行 Published Web 验收

**Files:**

- Create: `docs/acceptance/2026-08-05-gate-4.md`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/scripts/serve-published-dist.ts`
- Modify: `docs/running-the-app.md`
- Modify: `docs/product/product-spec.md`

- [x] Gate 4 分成两个独立 journey。Journey A 在没有 `curation/`、compiled、Skill owner 的临时
  workspace 执行 fresh build；Journey B 在根 workspace 对现有正式 Collection 执行 update/rebuild。
- [x] Journey A 复制两本真实 EPUB 到临时 workspace。Agent 可通过 Task 15 importer 使用现有正式
  semantic YAML 作为 candidate seed，但 seed 始终位于 run candidate root，不能带入旧 UUID、identity
  locks、source manifest、workflow receipt 或 owner；fresh build 必须生成新 Collection UUID/route。
- [x] Journey B 使用根 workspace 的 `negotiation-strategy--a13f2c` owner，执行 update 而不是 build；
  首次调用显式传入 `--rebuild advantage --rebuild harvard`，断言两项被分类为
  reason=`explicit_rebuild` 并实际运行 candidate analyze，同时保留正式 UUID/route/Skill owner。
- [x] 两个 journey 的内部 analyze 都只能写 `.work/collections/<runId>/compiled` candidate，确认摘要
  必须记录实际章节、段落、fingerprints、执行模式和最终 Skill 路径。
- [x] finalizer 必须重新运行 `npm run build` 并发布全部 route。published server/config 增加绝对
  `BKG_PUBLISHED_WORKSPACE`，分别服务临时 workspace 与根 workspace 的 `dist/local-sources`；不得默认
  偷读根 workspace 产物。
- [x] Published smoke 至少验证：Collection 列表 → 概览 → 两本单书地图 → 两本书各打开一个完整章节
  → 知识全景 → 一条跨书关系 → 两端来源 → Skill 文件。
- [x] 执行一次 unchanged update，证明全部权威 target hashes 不变；执行一次临时 rename/update 后
  恢复正式输入，证明 rename 与恢复路径。
- [x] Gate 记录解析正文边界：两本书完整章节可通过本地来源阅读；知识全景仍是当前代表性策展切片。

验收命令：

```fish
set bkg_project_root (pwd)
set gate4_analyze_workspace (mktemp -d /private/tmp/bkg-gate4-analyze.XXXXXX)
mkdir -p $gate4_analyze_workspace/data/books
cp data/books/优势谈判.epub data/books/哈佛商学院谈判课.epub $gate4_analyze_workspace/data/books/
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser books-to-knowledge-graph analyze $gate4_analyze_workspace/data/books/优势谈判.epub $gate4_analyze_workspace/data/books/哈佛商学院谈判课.epub --workspace $gate4_analyze_workspace --out $gate4_analyze_workspace/compiled
set gate4_fresh_workspace (mktemp -d /private/tmp/bkg-gate4-fresh.XXXXXX)
mkdir -p $gate4_fresh_workspace/data/books
cp data/books/优势谈判.epub data/books/哈佛商学院谈判课.epub $gate4_fresh_workspace/data/books/
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser books-to-knowledge-graph build data/books/优势谈判.epub data/books/哈佛商学院谈判课.epub --skill-name negotiation-strategy-gate4 --candidate-seed $bkg_project_root/curation --workspace $gate4_fresh_workspace --json
env BKG_PUBLISHED_WORKSPACE=$gate4_fresh_workspace npm run test:e2e:published --workspace @bkg/web
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser books-to-knowledge-graph update negotiation-strategy--a13f2c --rebuild advantage --rebuild harvard --workspace $bkg_project_root --json
env BKG_PUBLISHED_WORKSPACE=$bkg_project_root npm run test:e2e:published --workspace @bkg/web
```

第一条 `analyze` 只写临时 workspace，用于独立资格预检；正式 workspace 的 `compiled/` 只能由第二条
fresh build 或带显式 rebuild 的根 workspace update 最终事务推进。动态 run id 后续的
assignment/confirmation/curation resume 命令及观察必须逐步记录在 Gate 4 验收文件中，不能跳过等待态。

- [x] Commit: `test(web): verify the formal collection workflow`

## Task 20：全仓库回归、文档校准和最终审查

**Files:**

- Create: `README.md`
- Modify: `docs/running-the-app.md`
- Modify: `docs/product/product-spec.md`

- [x] 从文档删除 P0-F “尚未实现”的说明；保留 D1/D2/D3 历史计划的起点记录，不改写历史。
- [x] `docs/running-the-app.md` 分开写：开发预览、正式 publish、首次 build、update、resume、取消、
  recovery 和本地全文边界；所有命令可直接在 fish 执行。
- [x] 扫描实现中的 `TODO`、`NotImplementedInPhase`、placeholder、fixture bypass、硬编码正式 route、
  绝对本机路径和重复状态枚举。
- [x] 自审类型一致性：Python JSON ↔ Zod、run status ↔ nextAction、change-set ↔ source manifest、
  transaction kinds ↔ journal validator、build report ↔ acceptance evidence。
- [x] 先运行定向测试，再运行完整回归：

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser pytest -q
env UV_CACHE_DIR=/private/tmp/bkg-p0f-uv-cache uv run --directory parser ruff check .
npm test
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

- [x] 做 specification-compliance review：逐条映射 §8.1、§11、P0-F 和 Gate 4，没有未解释的
  placeholder 或延后项。
- [x] 做 security review：路径、symlink、命令参数、原文分区、远程发送确认、candidate 权限、
  journal 恢复和删除目标。
- [x] 做 final code-quality review，修正后重跑受影响测试和完整回归。
- [x] Commit: `docs: finalize the end-to-end collection workflow`

---

## Gate 4 完成定义

只有同时满足以下条件才可以宣布 P0-F 完成：

1. Python `analyze/build/update` 不再包含 P0-F placeholder，机器状态可恢复且 Schema 验证；
2. 1–N 本 EPUB 的 build 与 UUID/route update 都通过；
3. added、modified、renamed、removed、unchanged、rebuild-required 有自动化证据；
4. changed/ambiguous/missing 依赖隔离与 degraded/blocked release gate 保持 D3 合同；
5. Book Package、curation、anchor/identity locks、source manifest、dist、local-sources 和 Skill 在
   同一可恢复事务中推进，失败保留上一版本；
6. 同名 Skill 三种策略均有测试，Rename 保留现有 Collection UUID；
7. 两本正式样书由原始 EPUB 重新生成，published Web 能阅读两本书全部解析章节并浏览当前策展
   知识网络与 Skill；
8. 验收文件明确：Gate 4 证明“完整解析正文可阅读 + 代表性知识切片可重建”，不宣称知识图谱已经
   覆盖两本书的全部内容。
