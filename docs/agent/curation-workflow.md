# Agent Curation 工作流

> 状态：v5（P1-C3 development contract cutover）
>
> 适用范围：从确认书单到 Gate 7 发布与页面动作的全过程。
>
> 权威关系：本文档描述 Agent 必须遵循的**顺序与自检项**；数据是否合法由 TypeScript Schema
> 与 Compiler 校验决定，语义是否可信由本文档描述的自检决定。两者互不替代。

## 1. 旧版手工 Gate 1 顺序

以下顺序仅用于维护既有 Gate 1 语义策展；新的任意 EPUB 文件夹应使用第 10 节的通用 Skill，
不得复制这套状态机：

1. 确认书单、Collection/Skill 名称、未来 Skill 路径、purpose 与 depth。
2. 用语义 bookKey 逐本分析（`analyze`）显式给出的 EPUB。
3. 展示真实的 analyze 结果、parser fingerprint、当前配置的模型 provider/mode、预估传输量/
   成本/耗时，并等待用户明确的生成确认后才能继续。
4. 先读章节目录（`chapters.json`），再读正文。
5. 为每本书确定正式主题，并补写来源可追溯的主题摘要。
6. 只检视相关章节片段；不得把全文一次性塞进一个 Prompt。
7. 写 Book Map 语义数据，`quoteHint` 必须是真实连续原文。
8. 跑 Zod 校验并生成 canonical source manifest。
9. 从 source manifest 生成 source lock。
10. 把每个 source 都解析回当前本地原文并核对。
11. 比较两本书的精简 Book Map，在本地写候选连接。
12. 在把任何候选连接提升为正式连接之前，重新读两端原文。
13. 被拒绝的候选保留在 `.work` 中；只把站得住的关系写入 `connections.yaml`。
14. 对每条正式连接恰好评估一次，计算 `curationFingerprint`，写入绑定的 Gate 1 assessment。
15. 只有在明确把失败归类为 Prompt/curation 语义失败时才提交尝试记录；`attempt-03` 之后停止。

违反顺序本身不会被程序拒绝，但会导致后续步骤失去意义——例如在完成步骤 8-10（source 已锁定、
已回读）之前写连接，等于在未经核实的地基上做判断。

## 2. Book Map 自检

写每一条 item 之前，逐项确认：

- 每个 item 陈述一个可执行/可理解的具体想法，不是简单复述章节标题；
- `author_explicit` 要求原文直接给出这个判断；
- `author_implied` 必须能从选中的原文片段本身推出，不借用另一本书的内容补全；
- `titleSource: author_term` 要求标题是原文中确实出现的术语（经规范化后为连续子串）；
- summary 是 Agent 的转述，任何时候都不能包装成引用；
- 书内关系（`relations`）可以使用结构或语义类型，但两端必须是同一本书的 item；
- 不使用纯序号 key（如 `A1`、`H1`）；
- `quoteHint` 是真实连续摘录，不超过 100 grapheme；
- 默认每个 item 只声明一个 source，为可携带摘录预算留出余量；只有当第二段原文确实改变了
  这个 item 的含义或边界时才追加。

写每一条正式主题摘要之前，逐项确认：

- 主题摘要必须写入正式 `themes[].summary`，不是临时注释或 UI 文案；
- 主题摘要固定为 2–3 句话，总长度 40–320 grapheme；
- 主题摘要的每个判断都落在该主题成员 item 与 sourceRefs 的证据闭包内；
- 主题摘要不得引用原文，不得由标题或节点摘要自动拼接；
- 主题摘要必须是 Agent 的转述，不能把节点 summary 首尾相接后当成主题结论；
- 必须留下私有 `theme-summary-grounding` 记录，说明每句话由哪些成员证据支撑；
- 没有足够成员证据支撑时，宁可缩小主题或重排成员，也不要写超出闭包的总结。

## 3. 跨书关系自检

对每一个候选连接，在写入 `connections.yaml` 之前逐条回答：

1. 两个端点各自的含义是否与它们所在 Book Map 的表述一致？
2. 两端的原文片段是否真的支持这个具体的关系类型（不是泛泛的"都在谈判"）？
3. B 相对 A 到底补充了哪一类增量——机制、条件、证据、行动、尺度还是反例？
4. explanation 是否明确说出了这个增量，以及只使用其中一侧会有什么后果？
5. 如果这条连接会被用在可执行路径里，它建立的是什么路径特定的依赖关系？

只要唯一站得住的表述是"两本书都在讨论谈判"，这条候选就必须被拒绝。

拒绝或未通过增量检查的候选：把 `incrementalContribution.verified` 记为 `false` 并写明具体
原因；不要因为结果不利就把候选从本地诊断记录里删掉。任何情况下都不能把它提升为正式
`connections.yaml`。

## 4. 版权与隐私边界

- 完整原文只停留在 `compiled/` 与本地终端输出中；两者都不进入 Git。
- 只有 `quoteHint`（≤100 grapheme）与跨书 `explanation` 中必要的复述会进入被追踪的 curation
  文件；不写入更长的原文片段。
- Gate 1 报告、feasibility 记录只包含 source key 与语义结论，不包含复制的原文段落。
- 使用远程模型分析书籍内容之前，必须先完成第 1 节步骤 3 描述的生成确认；用户对 Collection
  名称等元数据的既有共识不能替代这次确认。

## 5. 三次尝试的边界

Gate 1 失败时，先判断这是程序缺陷还是语义失败：

- **程序缺陷**（Parser/Schema/loader/evaluator/CLI 的 bug）：修复后直接重跑 `gate-1`，不消耗
  任何尝试次数，也不调用 `commit-semantic-attempt`。
- **Prompt/curation 语义失败**（关系类型选错、增量不成立、路径依赖不成立等）：显式调用
  `commit-semantic-attempt` 并写明具体原因，只有这一步会真正占用 `attempt-01`/`attempt-02`/
  `attempt-03` 中的一个编号。

`attempt-03` 之后不得再尝试。如果三次语义尝试都未能通过，向用户提出替换其中一本书的建议，
并等待用户决定，不擅自更换输入书籍。任何情况下都不允许为了凑够类型分布而给关系乱贴高价值
标签。

## 6. 知识视图自检

写每一个 Canvas 预设或 MethodChain 之前逐项确认：

- 预设强调的关系必须已经作为 KnowledgeEdge 存在；没有就先回到 `connections.yaml`，不能在
  预设中顺便建立一条关系；
- `layered` 的层级之间必须存在尺度、包含、约束或上下游顺序；只是内容类别相近时不生成；
- `multi-perspective` 的各视角必须解释同一个对象，并且彼此并列、没有隐藏的高低顺序；
- `common-question` 的问题必须由各书真实回答；综合节点只能总结 `supportedBy` 节点已经支持的
  判断，不引入两本书都没有表达的内容；
- MethodChain 每一段先后必须由一条端点和方向一致的 KnowledgeEdge 背书，不能用两端来源并集
  代替顺序依据；
- `full-graph` 由 Compiler 合成，Agent 不编写；
- 没有生成的 preset kind 必须在 Gate 2b 报告中说明不成立的理由，不能为了凑类型而生成。

## 7. 与自然语言唤起的边界

本文档描述的固定顺序（第 1 节）到此结束时，产出的是权威 curation 数据本身，不涉及如何把结果
展示给用户。用户用自然语言表达"展示知识图谱"时，Agent 不在本文档描述的任何步骤中处理这类
请求——它是独立的、唯一受控的 `open_collections` 动作（见 product-spec.md §6.8、§9），通过
`npm run compile -- open-collections` 获取；Agent 只负责打开返回的相对路径，具体展示哪个
Collection、哪个知识视图，全部交给静态 UI 在页面内完成。

## 8. P0-F 可恢复命令交接

`build` 首次调用必须显式提供 `--skill-name <kebab-case>`；不得根据输入目录或书名猜测 Skill。
需要复用既有语义策展时，Agent 可以额外提供绝对路径 `--candidate-seed`，但该 seed 只进入当前
run 的 candidate curation，不能成为 authority 或 Skill owner。

Agent 只读取 CLI `--json` 返回的 `status`、`nextAction`、`runId` 和 `requestPath`。完成当前动作后，
按 product spec §8.1 的固定路径写入一个 strict decision JSON，再调用相同 operation 的
`--resume <runId>`。不得解析人类摘要、修改 workflow-run、提前写后续状态，或把测试 fixture helper
当作正式推进入口。

`edit_curation` 阶段必须编辑 `.work/collections/<runId>/curation/`，并在 run 根写
`curation-complete.json`。Compiler 会重新计算真实 diff、核对修改范围与自检结果；只有验证通过才
推进到 `ready_to_publish`。`publish` 的 resume 会重新构建 Web shell，并在同一可恢复事务中推进
Book Package、curation、locks、source manifest、dist、local-sources、Skill 与 workflow receipt。

## 9. P1-B 章节知识交接

P1-B 将 Parser 的每个可用章节映射为独立的 `ChapterDigest`，但不把完整章节正文复制到
`dist/`、Skill 或策展 YAML。完整正文只留在 `compiled/`、候选 Book Package 和
`local-sources/`；Digest 的 source refs 必须回到同章 anchor。

确认生成后，Compiler 会从确认时绑定的 Book Package 重算 `chapterTransferManifest`，只有 canonical
清单仍然相同才会在当前 run 的私有目录物化有界 `*-request.json`。请求和完成文件只允许位于当前
run 的 `chapter-analysis/` 与 `curation/` 目录：

```fish
node --import tsx packages/compiler/src/chapter-analysis/cli.ts validate-completions \
  --run <RUN_ID> --workspace (pwd)
node --import tsx packages/compiler/src/chapter-analysis/cli.ts finalize \
  --run <RUN_ID> --workspace (pwd) --write-curation-complete
```

`finalize` 只修改当前 run 的候选 curation 与私有证明目录；真正的 authority 写入仍由 P0-F 的
resume/publish 事务完成。章节语义自检由外部 Agent 通过固定的
`chapter-analysis/agent-self-checks.json` 提交，不能由 Compiler 代填。

P1-B 是受控的 formal-book 流程，不提供任意文件夹自动策展。任意文件夹的通用 Agent Skill、
自动发现与批量语义处理属于 P1-C。

## 10. P1-C 通用 Skill 与六阶段协议

用户可以直接要求“把这个文件夹里的 EPUB 做成 standard 知识图谱，完成后打开页面”。Agent 必须
使用项目 Skill `.agents/skills/curate-book-collection/`，并只根据 CLI 返回的结构化状态推进。
`quick`、`standard`、`deep` 都覆盖全部可用章节；差别只在提升到 Book Map、跨书关系和视图的上限，
不得把上限当作必须填满的配额。

进入 `awaiting_curation` 后，先读取当前动作：

```fish
npm run compile -- agent-curation inspect --workspace (pwd) --run-id <RUN_ID>
```

随后严格按返回的 `requiredStages` 执行，不得跳步：`chapter-digests`、`book-maps`、`connections`、
`presentations`、`guides`、`quality-review`。每个阶段都先 prepare，再由宿主 Agent 只写声明的 candidate
输出，最后 validate：

```fish
npm run compile -- agent-curation prepare-stage --workspace (pwd) --run-id <RUN_ID> --stage <STAGE>
npm run compile -- agent-curation validate-stage --workspace (pwd) --run-id <RUN_ID> --stage <STAGE>
```

所有阶段完成后：

```fish
npm run compile -- agent-curation complete --workspace (pwd) --run-id <RUN_ID>
```

Compiler 自己生成 anchors、Digest、curation 与 identity 的 locks；Agent 不得写这些文件。跨书关系必须
逐个无序书对给出 assessment，允许明确判定“没有足够证据”，不得为了数量制造关系。只有章节阶段
可以读取受控正文请求；后续阶段只读取有界的 Digest、来源绑定和策展数据。

`book-maps` 阶段的正式主题没有固定数量 quota。是否保留一个主题，取决于它是否形成稳定成员集合、
是否能写出满足合同的主题摘要，以及是否通过 `theme-summary-grounding` 的私有证据核对。

生成确认同时绑定两个独立清单：`chapterTransferManifest` 描述可接触原文的逐章请求，
`curationTransferManifest` 描述 Book Map 之后各语义阶段允许读取的 artifact 类型、已知字节数和硬
上限。每个 stage request 必须携带后者的 `manifestHash`；实际输入增长到上限之外时必须重新确认，
不能沿用旧 consent。local 模式同样保留这份可审计清单，但 provider/model/consent 保持 `null`。

`quality-review` 必须把 `candidateHash` 绑定到该阶段 request 的 `inputHash`。审核完成后，Gate 7 在
发布前再次计算同一候选快照；任何晚到的编辑都会使授权失败，必须重新准备并审核该阶段。

同源重新策展使用 `update <route> --recurate` 或改变 `--profile`。语义合同漂移的原因与范围进入
`recurationContext`，随唯一的 generation presentation 一起展示并确认；确认前不得 seed candidate。
成功发布后，使用 terminal runId 取得与 workflow receipt、build report 和 dist index 三方一致的页面动作：

```fish
npm run compile -- open-collection --workspace (pwd) --run-id <RUN_ID> --view full_graph
```

## 11. P1-C3 generation presentation 状态流

Operator 只读取 CLI `--json` 返回的结构化字段 `status`、`nextAction`、`runId`、`requestPath`、
`presentationHash` 和 `presentationRevision`，并只按以下状态分支推进：

```text
awaiting_generation_review / present_generation_confirmation
  -> awaiting_confirmation / confirm_generation
      -> awaiting_generation_review / present_generation_confirmation  (revision requested)
          -> awaiting_confirmation / confirm_generation                (revised presentation shown)
      -> awaiting_curation | ready_to_publish         (later-turn approval)
      -> cancelled
```

展示 generation presentation 后必须结束当前 turn。Compiler 只能证明绑定的 presentation 先于
decision，保证等级为 `workflow_order_only`；不得把宿主的下一条用户消息当作可验证的顺序证明。
`recurationContext` 与 `shownHash` 必须属于同一个 generation presentation，不能另建
`recurationDecision` 或第二次确认。

每次推进都使用 fish 命令读取结构化结果并 resume；不得解析人类可读摘要、修改 workflow-run，或
提前写后续状态：

```fish
npm run compile -- agent-curation inspect --workspace (pwd) --run-id <RUN_ID> --json
npm run compile -- agent-curation resume --workspace (pwd) --run-id <RUN_ID> --decision <DECISION_JSON> --json
```

workflow-run v4 的 active run JSON 在切换后不受支持，不得手工改写成新形状；必须重新创建符合
v5 合同的 run，或按 CLI 返回的 `requestPath` 完成当前可恢复动作。
