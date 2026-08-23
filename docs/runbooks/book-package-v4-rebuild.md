# Runbook：把现有 EPUB authority 从 Book Package v3 迁移到 v4

面向对象：在 main 上执行 Task 12（真实 Agent 验收）之前，需要把仓库里已发布的 Collection 从旧
的、EPUB-only 的 Book Package v3 / 单一 parser 字段 SourceManifest，迁移到多格式 Book Package v4
（`sourceFormat` + `parserProfile` + `parserDescriptor`，见 [Task 9](../superpowers/plans/2026-08-21-multi-format-source-ingestion.md#task-9-允许-mixed-parser-descriptors-进入发布与来源回读)）的操作者。

本 runbook 只覆盖“让现有 authority 追上新 schema”这一件事。它不解释 adapter/parser 本身的实现，
那部分由 [packages/compiler/src/workflow/legacy-v3-authority.test-support.ts](../../packages/compiler/src/workflow/legacy-v3-authority.test-support.ts)
和 [gate-4.test.ts](../../packages/compiler/src/workflow/gate-4.test.ts) 里“legacy v3 authority →
v4 migration”“closure-lock durability under parser drift”两组回归覆盖。

所有 shell 示例假定 fish，且都从仓库根目录执行。

## 1. Legacy reader 的只读边界

`legacy-book-package-v3.ts`（`readLegacyBookAuthorityIdentity`）和 `legacy-source-manifest.ts`
（`readAuthoritySourceInventoryForUpdate`）是这次迁移唯一被允许读取旧 v3 Book Package / 旧
SourceManifest 的地方。它们：

- 只读——不存在对应的 writer，两个模块都不导出任何写路径。
- 是单向的——一旦某个 bookKey 真正发布为 v4，这两个 reader 对它的调用必须重新失败（`gate-4.test.ts`
  的迁移测试里最后一步就是 `await expect(readLegacyBookAuthorityIdentity(...)).rejects.toThrow()`），
  证明系统里不存在“v3/v4 双读”的永久兼容层。
- 只在 `prepareUpdate()`/`recomputeAndVerifyChangeSet()` 内部被调用，用来把旧 authority 投影成
  `computeDescriptorDriftBookKeys` 能理解的 `(sourceFormat, parserProfile, parserFingerprint)`
  身份——迁移过程中不需要、也不应该手工调用它们。

**结论**：迁移永远通过正常的 `update` workflow 完成。任何“直接读一遍 v3 文件、自己拼一个 v4
manifest”的脚本都绕开了这两个 reader 本该提供的单向边界，禁止使用。

## 2. 执行前 inventory

在对任何真实 Collection 发起 `update` 之前，先在原始 authority workspace（不是任何 worktree 或
`.work/` 临时目录）里确认三件事：clean tracked state、当前 Parser 的能力报告、以及每个 Collection
的 schema 现状。

```fish
git status --short
```

工作区必须是 clean 的（或者你确认剩下的改动与本次迁移无关）；发布事务本身会拒绝在脏 authority
之上开始一次 `update`，但在动手之前先人工确认能避免把无关改动一起提交。

```fish
uv run --directory parser books-to-knowledge-graph parser-capabilities --json
```

这是 `getCurrentParserFingerprint` 在生产环境里实际查询的同一个命令（TypeScript 侧对应
`runParserCapabilities()`，每个进程只查一次并缓存）。记录下它对 `epub` 的
`(parserProfile, parserFingerprint)`——迁移完成后应该只剩这一个 profile，不应该再出现
`epub-v3-legacy`。

```fish
ls curation/collections
```

列出当前所有已声明的 route（每个子目录就是一个 routeKey），逐一确认对应 `collection.yaml` 的
`bookKeys`；这是本次迁移要覆盖的 Collection 清单。

```fish
for route in curation/collections/*/
    set route_key (basename $route)
    test -f "$route/connection-closure.lock.json"; and echo "$route_key: 已有 durable closure lock"; or echo "$route_key: 无 closure lock（预期第一次 update 会 first-seal）"
end
```

记录哪些 Collection 已经有 `connection-closure.lock.json`（此前发布时 seal 过），哪些没有——没有
的那些不是异常，是本次迁移之前系统的正常状态（closure lock 是后来才引入的），第 4 节会说明它们
对应 first-seal 结果，而不是可以跳过 connections 阶段。

对 `compiled/books/<bookKey>/manifest.json` 做一次快速扫描，确认哪些书仍是 v3 形状（没有顶层
`sourceFormat`/`parserProfile`，`bookPackageSchemaVersion` 是 3）：

```fish
for f in compiled/books/*/manifest.json
    jq -r '"\(.bookPackageSchemaVersion // "v3(no field)") \(.parserDescriptor.parserProfile // "-")"' "$f" | read -l version profile
    echo (dirname $f)": schemaVersion=$version profile=$profile"
end
```

把这份 inventory（clean 状态、parser-capabilities 输出、Collection 清单、closure-lock 现状、v3
书籍列表）另存一份到 `.work/` 或本地笔记里，作为“执行前基线”。**计划编写时的基线不能当作执行时的
事实**——每次真正执行前都要重新跑一遍这四条命令。

## 3. 逐 Collection 执行 update

迁移一次只对一个 Collection 发起一次 `update`，不要尝试一次性处理所有 Collection——`update` 本身
就是逐 Collection 的操作单元，`compiled/`/`curation/` 的事务提交也是按目标 route 锁定的。

正常入口是 `curate-book-collection` Skill（Agent 驱动，见
`.agents/skills/curate-book-collection/SKILL.md`）；它内部调用的正是下面这条 CLI：

```fish
npm run compile -- update --workspace (pwd) --target <collectionId-或-routeKey> --json
```

- `--target` 可以是 Collection UUID，也可以是 routeKey；两者都能唯一定位到一个已发布 Collection。
- 不传 `--input`：省略时复用该 Collection 上一次 authoritative 的 `sourceInputs`（product-spec
  §8.1「更新 Collection」），这正是迁移场景要的——不改变来源范围，只是让 Parser 重新跑一遍。
- 不需要显式 `--rebuild`：迁移之所以能触发重建，是因为每本旧书的 `parserProfile` 是
  `epub-v3-legacy`，而当前 Parser 永远不会报告这个值——`computeDescriptorDriftBookKeys` 会把它
  自动分类进 `rebuildRequired`（reason 为 `descriptor_drift`）。手工传 `--rebuild` 反而会绕开这条
  身份检查本身要验证的东西。

命令返回的 JSON 里会有 `status`/`runId`/`nextAction`；根据 `nextAction` 走到下一个确认点（第 4
节），每一步都用同一个 `runId` 通过 `--resume` 继续：

```fish
npm run compile -- update --workspace (pwd) --resume <runId> --json
```

## 4. 每一步的确认点

一次 `update` run 会经过下面这些等待态（并不是每个 Collection 都会经过全部——没有被移除/新增的
来源就不会停在 `awaiting_removal_confirmation`/`awaiting_book_keys`）：

| 状态 | 需要确认的内容 |
| --- | --- |
| `awaiting_removal_confirmation` | 是否真的要把某个消失的来源标记为 removed（迁移场景下几乎不会出现——来源文件本身没有变化） |
| `awaiting_book_keys` | 新出现的来源如何分配 bookKey（同上，迁移场景下几乎不会出现） |
| `awaiting_skill_conflict_choice` | `update` 永远会自我冲突到自己已声明的 Skill——正常选择是 `update_fold_in`，绝不是 `rename`/`overwrite`，除非你在做的是另一件事 |
| `awaiting_generation_review` / `awaiting_confirmation` | 确认即将生成的 Book Package 集合、目标 Collection 名称/Skill 路径与预期一致 |
| `awaiting_curation` | 只有在有 bookKey 真正受影响时才会进入（迁移场景下，因为 descriptor drift，受影响的就是这个 Collection 的全部 bookKey）。这一步必须真正走完 connections 阶段——不能因为“anchor 内容没变”就假设可以直接跳过，见第 5 节 |
| `ready_to_publish` | 候选内容已经通过全部质量门槛，下一步就是真正的发布事务 |

发布真正落地是 `finalizeReadyRun` 促成的原子事务；到这一步之前，authority（`compiled/`/
`curation/`）不会有任何字节被改动——这是迁移测试里显式验证过的不变量（Step 1 的迁移回归会在
`prepareUpdate()` 之后立刻重新读取 authority manifest/SourceManifest，断言与迁移前逐字节相同）。

## 5. Closure lock 的三种结果

一个多书 Collection 的 `connection-closure.lock.json` 在这次迁移里只可能落到三种结果之一，
`preparePublicationConnectionClosureFromInputs`（`agent-curation/connection-validation.ts`）会
自动判断走哪一条：

1. **Inherit（继承/replay）**——如果候选的 Book Map 与 connections 字节与 authority 完全一致
   （descriptor drift 只重建了 Book Package v4，Book Map 内容本身没有任何改动），候选自己携带的
   closure lock 会原样通过 `replayConnectionClosureLock()` 重放，`lockHash`/`bookMapSha256`
   与发布前逐字段相等。这是绝大多数迁移场景应该落到的结果——drift-only 重建不应该让已经审校过的
   跨书关系失效。（对应 `gate-4.test.ts` 里“a drift-only rebuild with byte-identical candidate
   Book Maps inherits the exact same closure lock”。）
2. **First-seal（首次封存）**——如果这个 Collection 在迁移前根本没有 `connection-closure.lock.json`
   （第 2 节 inventory 里记录的、本来就没有 lock 的那些 Collection——多数现存 Collection 都是这种
   情况，因为 closure lock 是比它们的发布时间更晚才引入的机制），那么这次 update 必须真正走完
   connections 阶段、产生一份当前 run 的 disposition receipt，让系统第一次为这个 Collection 封存
   一份 lock。**不能把“authority 没有 lock”解释成“可以继承”或“可以跳过 connections 阶段”**——
   没有 lock 就没有可以继承的东西。
3. **Regenerate（基于当前 run receipt 重新生成）**——如果候选 Book Map 或 connections 字节与
   authority 不同（无论是因为迁移过程中顺带做了语义修订，还是任何其他原因），候选自带的 lock 就不
   再对绑当前输入，closure 校验会要求一份绑定到*这次 run*、且真正经过 connections 阶段产生的
   disposition receipt（`.work/collections/<runId>/agent-curation/candidates/
   connection-disposition-receipt.json`），并生成一把新 lock，其 `sourceRunId` 精确等于这次
   runId、`bookMapSha256` 精确等于最终候选 Book Map 的 sha256。（对应 `gate-4.test.ts` 里
   “a candidate Book Map change under drift forces a fresh, receipt-bound closure lock”。）

发布完成后，用 `connectionClosureLockSchema` 解析新 lock，并调用
`replayConnectionClosureLock({ root: workspaceRoot, routeKey, lock })` 完整重放一次，确认它对当前
authority 状态仍然成立——这是比单看字段更强的校验，`connection-validation.test.ts` 里的
“replaying an old lock fails closed as soon as any Book Map byte changes underneath it”覆盖的
正是它的反面：一把没有跟着内容更新的旧 lock 必须 fail-closed，绝不能被静默重放。

## 6. Stale / isolation：必须停下来处理，不能批量确认

以下情况都表示某个前提假设已经不成立，run 必须停在原地等待人工介入，**不能**跳过、重试到成功为
止、或者假装没看到：

- **`stale`**——`recomputeAndVerifyChangeSet()` 重新计算出的 change-set 哈希与这个 run 保存的
  `changeSetHash` 不一致，说明 authority 在 `prepareUpdate()` 之后、`resume` 之前被别的进程改动
  过（另一个人手工发布了、另一个 run 抢先提交了……）。正确做法是重新 `prepareUpdate`，而不是想办法
  让旧 run 通过。
- **Closure lock 缺失（`ConnectionClosureLockMissingError`）**——如果第 5 节的 inventory 判断
  错了，实际发布时才发现某个 Collection 没有 lock 却被当成“应该能 inherit”，系统会直接拒绝而不是
  静默 first-seal；把它当作触发重新检查 inventory 的信号。
- **Prior 新鲜度不一致**——`replayConnectionClosureLock`/`preparePublicationConnectionClosureFromInputs`
  发现外部 Collection 引用的跨库关系（prior connections）在这次 replay 期间发生了变化，会拒绝而不
  是静默采用旧值；说明另一个共享同一本书的 Collection 也在被并发修改，两边需要协调顺序。
  
- **Symlink 祖先目录**——如果 authority workspace 路径链路中出现符号链接，`connection-validation.ts`
  会在读到任何 run receipt 之前直接拒绝（防止通过符号链接逃逸出 workspace 边界读取任意文件）。
  这通常意味着执行环境本身有问题，不是内容问题。
- **Anchor migration isolation**——如果重新解析后某本书的锚点无法从旧内容干净地迁移（改变、歧义、
  缺失），迁移必须把该锚点分类为 isolated，而不是悄悄当作“未变化”；如果这个孤立锚点恰好是某个跨书
  connection 依赖的证据，发布会被直接阻塞，authority 保持逐字节不变。

任何一条触发时，先解决根因、重新走一遍第 2 节的 inventory，再决定是否重新发起这个 Collection 的
`update`——不要在同一个已经 stale/blocked 的 run 上反复重试。

## 7. Receipt 驱动的文件核对

发布成功后不要只看命令的退出码，按下面的顺序核对留下的痕迹：

```fish
jq '.status, .publicationFingerprint' build-report.json
cat compiled/collections/<collectionId>/workflow-receipt.json | jq '.'
```

`workflow-receipt.json` 是这次发布事务真正提交时写下的唯一权威凭证——它的存在和内容比“命令看起来
成功了”更值得信任。

对每本受影响的书，确认新 manifest 已经是严格 v4 形状：

```fish
jq '.sourceFormat, .parserProfile, .bookPackageSchemaVersion' compiled/books/<bookKey>/manifest.json
```

期望 `sourceFormat` 是具体格式（如 `"epub"`）、`parserProfile` 不是 `"epub-v3-legacy"`、
`bookPackageSchemaVersion` 是 `4`。

对新 SourceManifest：

```fish
jq '.files[] | {bookKey, sourceFormat, parserProfile}' compiled/collections/<collectionId>/source-manifest.json
```

确认里面不再有任何 `epub-v3-legacy` 条目。

对 closure lock（如果这个 Collection 是多书）：

```fish
jq '.sourceRunId, .bookMapSha256, .lockHash' curation/collections/<routeKey>/connection-closure.lock.json
```

- Inherit 结果：`bookMapSha256`/`lockHash` 应该与发布前记录的值完全相同；`sourceRunId` 保持迁移前
  那次封存时的 runId（继承不会把它换成本次 runId）。
- First-seal / regenerate 结果：`sourceRunId` 应该精确等于这次 `update` 的 runId；重新对
  `curation/books/<bookKey>/book-map.yaml` 逐个算一遍 sha256，应该与 `bookMapSha256` 里记录的值
  逐条相等。

最后，确认旧 v3/v1 读法确实已经不再适用（证明这是一次真正的 cutover，而不是又加了一层兼容）：

```fish
npm run compile -- update --workspace (pwd) --target <collectionId> --json
```

如果这个 Collection 已经完全迁移完，再次对它发起 `update`（没有任何来源变化）应该被判定为
`no_changes`，而不是重新触发一轮 descriptor drift。

## 8. 绝不允许的操作

- **不得直接编辑 `compiled/` 或 `curation/` 下的任何文件**。这两棵目录只应该由
  `finalizeReadyRun`/`runPublish` 的原子事务写入；手工改一个字段（哪怕看起来是把 v3 manifest“修
  成”v4 形状）会让 `parserFingerprint`/`bookMapSha256`/`lockHash`/`workflow-receipt.json` 之间的
  绑定失去意义，后续任何 replay 或 drift 检测都会基于被污染的前提运行。
- **不得为了让 closure lock “看起来一致”而手工伪造 `bookMapSha256`/`lockHash`**——
  `connection-validation.test.ts` 里专门有一条测试验证这种伪造仍然会被更深层的语义校验拦下来。
- **不得把某个 Collection 缺少 closure lock 解释为“可以继承旧状态”**——见第 5 节，这种情况的正确
  结果是 first-seal，而不是静默放行。
- **不得跳过或批量确认 `awaiting_curation`/connections 阶段**——即使这次迁移的动机只是
  descriptor drift、而不是任何语义修订，connections 阶段仍然必须真实运行一遍（哪怕最终结果是
  inherit），因为“是否可以 inherit”正是这一阶段要计算出来的结论，不是可以预先假设的前提。
- **不得把用户的真实书籍、生成的 authority 内容，或 `.work/` 下的运行时产物当作实现 commit 的一
  部分提交**——这次迁移的代码改动（legacy reader、drift 检测、closure lock 测试、这份 runbook）
  和真正对生产 authority 执行的 `update`，是两次完全独立的提交；前者进 git 历史，后者只改变本地
  workspace 状态。
