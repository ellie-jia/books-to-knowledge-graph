# Collection 隔离化：legacy seed 导入验收清单

> 状态：未执行
>
> 范围：`migration/import-legacy-seeds.ts` 把三个真实的、隔离化之前的 Collection
> （`negotiation-collection--ae142f`、`negotiation-strategy--a13f2c`、`regenerative-growing--477e79`）
> 机械地迁移到新的 `current.json` / buildId 隔离构建体系下，且不改变任何对外可见行为。
> 见 `docs/superpowers/plans/2026-08-28-collection-isolated-direct-build-infrastructure.md` Task 7、
> [ADR 0005](../adr/0005-isolation-before-synthesis.md)、
> [ADR 0006](../adr/0006-scope-semantic-identities-to-collections.md)、
> [ADR 0007](../adr/0007-reset-ledgers-at-plan-b-cutover.md)。

导入本身是单向、非语义的：不比较 legacy 字段与新字段，不引入第二个迁移状态机。它只是把已经权威的
`curation/collections/<routeKey>` 与 `curation/books/<bookKey>` 内容，原样经过 Task 4–6 已有的
build + activation 管线跑一遍，从而第一次获得真正的 `current.json`、buildId 与 activation 事务记录。
零 LLM 调用——语义内容（主题、节点、关系、identity ledger）在导入之前就已经由此前独立的策展流程写好。

## 前置条件

- [ ] `npm test -- packages/compiler/src/migration/import-legacy-seeds.test.ts` 全绿（合成 fixture，
      每次 CI 都跑，参见下方「自动化覆盖」）。
- [ ] 在导入任何一个真实 Collection 之前，先 `git status` 确认工作区干净，并对
      `dist/`、`local-sources/`、`.agents/skills/`、`curation/`、`compiled/` 做一次快照（例如
      `tar` 或临时分支），以便导入结果对不上时可以回退，而不是重新构造 legacy 数据。

## 单次导入命令

对三个真实 route 逐一执行（不要批量并行跑，避免共享的 `dist/`、`local-sources/` 快照合并互相干扰）：

```bash
npm run compile -w @bkg/compiler -- import-legacy-seeds --route negotiation-collection--ae142f --json
```

```bash
npm run compile -w @bkg/compiler -- import-legacy-seeds --route negotiation-strategy--a13f2c --json
```

```bash
npm run compile -w @bkg/compiler -- import-legacy-seeds --route regenerative-growing--477e79 --json
```

每条命令预期输出 `{"outcome":"imported",...}`（首次）或 `{"outcome":"already_imported",...}`（重跑）。
非零退出码或抛出的 `LegacySeedImportError` 说明该 Collection 尚不能安全导入——不要绕过错误重试，
先定位根因（通常是 `collection.yaml`/`source-manifest.json` 缺字段，或该 route 已经有
`current.json` 但没有对应的导入记录）。

## 逐 Collection 验收对照

对每个 route，导入前先记录旧管线产出的基线，导入后逐项比对：

- [ ] **名称与描述**：`dist/data/collections/<routeKey>/collection.json` 的 `name`/`description`
      导入前后一致。
- [ ] **route 与书目**：`bookKeys`（即 `dist/data/collections/<routeKey>/collection.json.books[].bookKey`）
      与导入前完全一致，顺序可以不同但集合必须相同。
- [ ] **运行时 node/edge/source hash**：对 `dist/data/collections/<routeKey>/nodes.json`、
      `edges.json`、`sources.json` 逐条目比较内容（不是逐字节比较整份文件——`current.json`、
      buildId 等 activation 相关字段是新引入的，允许不同）。可以用
      `jq -S . nodes.json | sha256sum` 之类的方式对「排序后的语义内容」取指纹再比较。
- [ ] **view keys**：`dist/data/collections/<routeKey>/views/index.json` 列出的 view key 集合一致。
- [ ] **local-source 引文 hash**：`local-sources/books/<bookKey>/**` 下每个 chapter/quote 文件的
      内容 hash 一致；同时确认导入 A 收藏后，其余未涉及的 Collection（B、C）在
      `local-sources/books/` 下的文件完全没有被触碰（`materializeActivationCandidate` 的
      snapshot-and-merge 合并策略要保证这一点）。
- [ ] **Skill 文件 hash**：`.agents/skills/<skillName>/**` 每个文件内容 hash 一致。
- [ ] **`current.json`**：`collections/<routeKey>/current.json` 存在，`buildId` 与
      `import-legacy-seeds --json` 输出的 `buildId` 一致。
- [ ] **identity ledger 连续性**：`curation/collections/<routeKey>/identity.lock.json`、每本书的
      `curation/books/<bookKey>/identity.lock.json` 导入后仍然存在，且已发布过的语义 key
      （`publishedKeys` 里 `status: "active"` 的条目）在导入后的 ledger 里保持 `active`——
      导入不能把任何已经发布的语义 key 意外标记为 retired 或丢弃。
- [ ] **导入记录**：`.work/legacy-seed-imports/<routeKey>.json` 写入，`schemaVersion: 1`，
      `books[]` 覆盖该 Collection 的全部 bookKey，`packageId` 均匹配 `pkg_[0-9a-f]{64}`。

## 幂等性与拒绝路径

- [ ] 对同一个已导入的 route 重跑一次 `import-legacy-seeds`，确认返回
      `{"outcome":"already_imported",...}`，且 `buildId` 与首次导入相同（不重新编译、不重新写
      `dist/`/`local-sources`/Skill）。
- [ ] 确认对一个已经是隔离 Collection（存在 `current.json`）、但没有对应
      `.work/legacy-seed-imports/<routeKey>.json` 记录的 route 调用会被拒绝——这类 route 不是
      legacy seed，是后续正常 build/update 产生的，`import-legacy-seeds` 不是通用覆盖工具。

## 保留 legacy 树

在三个 Collection 全部通过以上对照之前，不要删除或改写旧管线遗留在
`curation/books/`、`curation/collections/`、`compiled/books/`、`compiled/collections/` 下的原始内容
——它们既是这次导入的输入，也是唯一可信的比对基线。三者全部通过后，Task 8 才能安全地移除
旧的全局 authority/publisher 代码路径。

## 自动化覆盖

- [ ] `packages/compiler/src/migration/import-legacy-seeds.test.ts`：合成 fixture 覆盖零 LLM 调用、
      幂等重跑、缺失 `collection.yaml` 时拒绝、已隔离但无导入记录时拒绝。这是 CI 常规跑的部分；
      本文档其余章节针对的是仓库里三个真实 Collection，需要人工在真实工作区执行一次，不适合
      也不应该进入自动化测试（会直接改写仓库真实数据）。
