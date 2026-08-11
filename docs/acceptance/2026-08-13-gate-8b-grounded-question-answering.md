# Gate 8b — Grounded Collection Question Answering

日期：2026-08-13

## 范围

P1-C2B 为 Collection Skill 增加固定问题路由、证据不足降级、reference index v2、只读本地 source resolver、Codex `agents/openai.yaml` 元数据和真实 published source journey。没有新增 Web 问答页面、会话状态或持久化问答记录。

## 验收记录

- 两套正式 route 已重新发布：`negotiation-strategy--a13f2c`、`regenerative-growing--477e79`。
- 发布成功，template version 为 6，manifest schema 为 3，reference index schema 为 2；publication/security scan：0 findings、0 blocking findings。
- `resolve --context span --json` 对 `advantage/chapter-ch01` 返回 `status: "ready"`，按章节段落顺序返回 8 个 evidence paragraphs；解析使用 Collection UUID、runtime/local fingerprint 和章节 shard hash。
- 将 `dist/data` 复制到临时 workspace、移除 `local-sources/` 后，同一 resolver 返回 `status: "unavailable"`、`reasonCode: "local_sources_missing"`，退出码为 0。
- authored-module 路由：Skill 的 `modules/index.md` → `modules/impasse-empathy-bridge.md` 等真实模块；open-corpus 路由：`catalog/index.json` → `catalog/books/<book>/<chapter>.json` → 章节 Markdown。
- evidence boundary：Skill 固定要求 `source_view`、`cross_source_synthesis`、`core`、`chapter`、`ai_synthesis` 与 `sourceKeys`；证据不足时输出固定 `当前书单没有足够证据回答…` 四行协议；portable quote 明确不是完整章节。
- Web published journey 从真实 `references/index.json` 读取 `webPath`，打开具体 source leaf 并验证与 reference anchor 数量一致的高亮；`agents/openai.yaml` 以 inert preformatted text 展示；随后从仓库根单独执行真实 resolver。
- published E2E 在授权端口上 `15 passed`，包含真实 book overview、chapter leaf、source leaf、YAML metadata 和 resolver journey。

## 验证命令

```fish
npm run typecheck
npm run build
npm run test:e2e:published --workspace @bkg/web
env UV_CACHE_DIR=/private/tmp/bkg-p1c2b-uv-cache uv run --directory parser pytest -q
npm run lint
npm test
git diff --check
```

实际结果：`typecheck`、`lint`、生产 `build`、Parser `370 passed`、published E2E `15 passed`、`git diff --check` 均通过。全量 `npm test` 的 2 个失败均为沙箱禁止测试监听本地端口（`listen EPERM`，其中一个因此触发 hook timeout）；其余 `239` 个 suite 中 `237` 个通过，新增 C2B 测试全部通过。

## 结论

Gate 8b 通过：Collection Skill 现在能从 bounded grounded answer protocol 进入真实 catalog/chapter/reference 证据闭包；本地全文只通过 verified resolver 展开，缺失或 mismatch 时可结构化降级。
