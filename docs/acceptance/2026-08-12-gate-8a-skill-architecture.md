# Gate 8a — Collection Skill information architecture

日期：2026-08-11

P1-C2A template 5 已通过 Compiler 发布事务发布两条正式 Collection：

| Collection | mode | files | 最大 catalog/index.json | 最大章节 leaf | 最大 authored module |
|---|---|---:|---:|---:|---:|
| negotiation-strategy--a13f2c | multi_book | 310 | 27,287 B | 6,504 B | 9,453 B |
| regenerative-growing--477e79 | multi_book | 43 | 3,661 B | 1,547 B | 2,587 B |

两条路由均满足：

- `SKILL.md`、固定 indexes、catalog core/chapter leaves、逐书 overview/core/glossary/playbook 和 modules 均在清单中；
- `knowledge-map.md`、`cheatsheet.md`、`patterns.md`、`glossary.md`、`references/README.md` 均移除；
- Agent Skill 与 `dist/skills/<routeKey>` 逐文件、逐字节一致；
- 发布安全扫描为 0 findings、0 blocking findings；
- 所有 generated prose/catalog 文件均未超过 UTF-8 byte budget；references 保留既有 excerpt budget。
- published E2E 全部通过：14/14，覆盖正式 shell、章节 Digest、Gate 7、主题摘要以及 C2A Skill index/leaf/fragment journey。

SKILL.md mirror hashes：

```text
negotiation-strategy: 88a53d6d40bea90cd559c904d02147f9a06c80b3d129c743f81195123283da44
regenerative-growing: 3c24eece0eaf1f25a7bbabaeb292e4f930209fdecbfa039bd14e746f6a4d2c19
```

P1-C2A 能力边界：`portableSourceQuotes=true`；`localSourceResolution=false`、
`groundedQuestionAnswering=false`、`evidenceInsufficiency=false`。C2B 负责后续回答协议和
来源解析能力。
