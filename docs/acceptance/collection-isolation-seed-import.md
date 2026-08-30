# Collection 隔离化：Plan A 验收记录

> 状态：通过（2026-08-30）
>
> 范围：三个 legacy Collection 以零 LLM 调用导入不可变 build，自动激活各自的
> `current.json`，并移除运行时对全局 mutable authority / publisher 的依赖。
> 依据：[Plan A](../superpowers/plans/2026-08-28-collection-isolated-direct-build-infrastructure.md)、
> [ADR 0005](../adr/0005-isolation-before-synthesis.md)、
> [ADR 0006](../adr/0006-scope-semantic-identities-to-collections.md)、
> [ADR 0007](../adr/0007-reset-ledgers-at-plan-b-cutover.md)。

## 结论

- 三个 Collection 均已通过正常 build + activation 管线导入，每个 Collection 有独立的不可变 build、
  Collection 本地 authority 与唯一 active pointer。
- 导入后新增的 package 全树绑定已通过一次性迁移闭环：5 份唯一 Book Package 均从 Library 中经哈希
  校验的原始文件重新解析，并与既有 canonical package 做完整 tree byte comparison；三个 Collection
  随后在同一个 activation transaction 中切换到带 `packageTreeHash` 的新 build。迁移重跑返回
  `already_current`，没有再次切换或写入。
- 导入过程没有调用 LLM；再次执行全部返回 `already_imported`，且 build ID 不变。
- 导入前已有的 731 个 Web/Skill 文件逐字节一致。201 个 local-source 文件中的段落、anchor、标题和原文
  语义内容一致；只有 `bookKey: shared-package` 改为真实 Collection bookKey，以及由此派生的 chapter/index
  hash 发生表示层变化。
- 旧 authority 没有删除：tracked curation 已移动到
  `archive/legacy-authority/2026-08-30/curation/`；旧 compiled 快照保存在 ignored workspace
  `.work/legacy-authority-archive/2026-08-30/`。
- 正式页面验收通过：Collection 列表、三个概览、七个单书地图、三个知识全景、三个 Sources 与三个
  Skill 页面均正常加载；浏览器控制台没有 error/warning。

## 可恢复基线与归档指纹

导入前的 tar 快照位于 `/private/tmp/bkg-plan-a-baseline.nr1BWI`：

| 快照 | SHA-256 |
| --- | --- |
| `visible-output-before.tar.gz` | `d748f312c19bda61b811b80862154d79681cc873923ab9838795c2bfba04bd9a` |
| `legacy-authority-before.tar.gz` | `c7f935589770950d4d0ab8d378281998b46819f66736a520b47d2f3948e9431f` |
| `isolated-state-before.tar.gz` | `f6b58b91015521a90e5854c4d84cc2201447afb20283e758b328e760a2ba971e` |

归档前的确定性 tree hash：

| legacy tree | 文件数 | SHA-256 |
| --- | ---: | --- |
| `curation/` | 248 | `68cc69062dbbbe25f71a77798556418495a485cd879737af1a49f0338f75ddd6` |
| `compiled/books/` | 42 | `8540eb6ed144809de482087ae1c8d6f79c65f389669a59ad6e2ff9080d3db2ac` |

## 真实 Collection 导入结果

| Collection | Collection ID | 书籍 | active build ID |
| --- | --- | ---: | --- |
| `negotiation-collection--ae142f` | `01a03e90-4207-764b-96c7-92ddba386121` | 3 | `build_914d263a8c16feacbfbdada5832461942516c8c7bb2b94b3ef1ac6fbcf0698c0` |
| `negotiation-strategy--a13f2c` | `019d02d4-8a10-7a68-bc37-12825b7b3caa` | 2 | `build_cd25f57083a335f63a96e475a82efa89d7b5a4820b8091b87c52a3edd93ac590` |
| `regenerative-growing--477e79` | `019fea68-8479-7c08-880e-4c89bb9f7564` | 2 | `build_80237cd5e71b08b00bc7b969baf3235df548077c1ba20a8334fa10a0b1ca543a` |

`verifyActiveBuild` 对三者均返回：manifest hash 与 build ID 后缀一致、`validation.passed: true`，书目数分别为
3、2、2。逐一重跑以下命令均返回 `outcome: "already_imported"`、相同 build ID 和
`llmInvocationCount: 0`：

```fish
npm run compile -w @bkg/compiler -- import-legacy-seeds --route negotiation-collection--ae142f --json
npm run compile -w @bkg/compiler -- import-legacy-seeds --route negotiation-strategy--a13f2c --json
npm run compile -w @bkg/compiler -- import-legacy-seeds --route regenerative-growing--477e79 --json
```

package 全树绑定迁移使用以下显式、结构化命令：

```fish
npm run compile -- migrate-package-tree-hashes --workspace /Users/yijing/projects/books-to-knowledge-graph --json
```

首次返回 `status: "migrated"`、3 个新 build ID 与 5 个 attested package ID；紧接着的第二次执行
返回 `status: "already_current"`、空 `migratedCollections` 和空 `attestedPackageIds`。

## 自动化验收

测试实现 commit：`71a2571500810320c08a55c7a96ff64f1fddf15b`

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm test` | PASS：317 files；3181 passed，6 skipped |
| `uv run --directory parser pytest -q` | PASS：545 passed, 2 skipped |
| `npm run build` | PASS |

完整 JS suite 在允许 loopback 与真实子进程崩溃注入的环境一次通过；没有使用分拆复跑来掩盖失败。

## 浏览器验收

使用 `npm run serve:published -w @bkg/web` 启动正式构建（`http://127.0.0.1:4173`），逐页检查：

- `/collections`：显示 3 个 Collection、7 本书、29 条跨书关系。
- 每个 Collection 的概览页：名称、书目、主题、知识点和关系正常显示。
- 全部 7 个 `/collections/<route>/books/<bookKey>`：单书地图正常显示。
- 每个 Collection 的 `/explore/knowledge-canvas?preset=full-graph`：知识全景正常显示。
- 每个 Collection 的 `/sources`：章节与原文内容正常显示。
- 每个 Collection 的 `/skill`：Skill 描述、能力与文件列表正常显示。
- 所有检查页面均未出现“数据加载失败”、404 或 Not Found；控制台无 error/warning。

## 自动化覆盖

- `packages/compiler/src/migration/import-legacy-seeds.test.ts` 覆盖零 LLM、幂等重跑、缺失 legacy
  authority 拒绝、已隔离但无导入记录拒绝。
- `packages/compiler/src/workflow/collection-isolation.e2e.test.ts` 覆盖共享 package、Collection 间隔离、
  activation 各目标的崩溃恢复、失败不替换当前页面、无需 publish 的直接完成与 previous build 恢复。
- fixture 测试只读取 `archive/legacy-authority/2026-08-30/curation/` 作为 immutable golden seed；
  运行时生产代码不从 archive 或旧全局 authority 回退。
