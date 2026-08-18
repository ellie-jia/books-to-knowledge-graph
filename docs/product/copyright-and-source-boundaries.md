# 版权与来源使用边界

> 状态：V1 实施约束草案  
> 适用范围：Books to Knowledge Graph 的 Parser、Compiler、Collection Skill、UI 与发布流程  
> 关联文档：[`product-spec.md`](./product-spec.md)

本文记录工程侧的版权风险控制边界，不构成法律意见，也不把任何技术限制描述为法律免责条件。
商业化、公开发布或支持在线上传前，必须由目标市场的专业人士进行法律审查。

## 1. 核心原则

### 1.1 产品原则

> 实质原文不进入可提交、可分享或可部署产物；策展时只向模型发送完成任务所需的最少原文，
> 并在执行前向用户明确披露。

- 本地模式下，实质原文不离开用户设备；
- 远程模型模式下，只发送当前任务需要的章节或段落，不默认发送整本书；
- 用户自行提供文件、本地处理和引文长度限制都不能单独构成法律免责；
- 引文预算是产品风险护栏，不是合理使用或其他版权例外的安全港；
- 产品不提供书籍来源，不提供内容分享，不提供规避访问控制的能力。

### 1.2 法律表述边界

产品文案、日志和错误信息不得声称：

- “用户自行上传，所以产品免责”；
- “原文保留在本地，所以一定不侵权”；
- “引用不超过某个百分比，所以一定属于合理使用”；
- “检测到加密即说明用户实施了 DRM 规避”；
- “所有法域都适用相同的通知、删除或合理使用规则”。

合理使用或公平使用通常需要结合用途、作品性质、使用数量和市场影响判断。固定字数或比例不能
保证结论成立。参考：

- [美国版权局：More Information on Fair Use](https://www.copyright.gov/fair-use/more-info.html)
- [新加坡知识产权局：Copyright Ownership and Commercialisation](https://www.ipos.gov.sg/about-ip/copyright/ownership-and-commercialisation/)

## 2. 数据分区

### 2.1 本地专属

本地专属数据可以包含实质原文，不得进入 Git、Skill、部署目录、发布包或可携带搜索索引。

```text
data/                    原始书籍
.work/                   Agent 与构建临时文件
compiled/                Book Package、段落和解析中间产物
local-sources/           UI 本地来源浏览数据，与 dist/ 平级
```

### 2.2 可携带

可携带数据可能被提交、复制、分享或部署，只能包含策展结果、来源锚点和符合预算的短引文。

```text
curation/                Book Map、关系、source label、lock
dist/data/               UI 数据和限长引用
dist/skills/             Collection Skill 浏览副本
.agents/skills/          Agent 使用的 Collection Skill
```

P1-A 的证据化视图导读和 P1-B 的 `ChapterDigest` 都属于可携带策展结果，不因为
它们由 Agent 生成就可以携带更多原文。它们可以保存摘要、机制解释、方法步骤、适用条件、
限制和逻辑引用，但所有逐字原文仍只能通过已注册 SourceSpan 的限长 `quote` 进入可携带产物。
完整章节、分块正文、为还原作者表达而排列的连续改写以及未受预算约束的 worked example
仍不得进入 `curation/`、`dist/` 或 Skill。

P1-A 的证据化视图导读只保存便携的生成 prose 和对已确认 SourceSpan 的逻辑引用；导读
不是 quote 字段，也不能替代 SourceSpan。所有逐字原文仍只能通过已注册 SourceSpan 的
限长 `quote` 进入可携带产物，UI 与 Skill 必须复用同一 canonical quote。导读文本须经过
不可信生成内容扫描，禁止机器本地路径、提示注入形状、隐藏执行指令和超预算复制文本。

### 2.3 发布结构

保持 `local-sources/` 与 `dist/` 平级，不使用 `dist/local/`：

```text
dist/                                  # 整目录可安全发布
├── data/
└── skills/

local-sources/                         # 仅本地使用
├── index.json
└── books/<bookKey>/
    ├── index.json
    └── chapters/<chapterKey>.json
```

必须满足：

- `deploy dist/` 不需要额外排除规则；
- `dist/` 不包含原始书籍、Book Package、完整章节或全文索引；
- `local-sources/` 不进入 Skill、部署包或生产静态站点；
- UI 缺少 `local-sources/` 时仍能展示知识节点、关系和短引文；
- “查看本章”只在本地来源存在且指纹匹配时启用；节点详情不重复加载局部前后文。

## 3. 引文预算

### 3.1 V1 默认值

```yaml
portableExcerptPolicy:
  quoteHintMaxGraphemes: 100
  sourceSpanQuoteMaxGraphemes: 150
  skillQuoteMaxGraphemesPerSource: 150
  portableQuoteMaxRatioPerBook: 0.02
  portableQuoteMaxGraphemesPerBook: 20000
```

V1 要求 `sourceSpanQuoteMaxGraphemes` 与 `skillQuoteMaxGraphemesPerSource` 相等。
Compiler 不允许 UI 与 Skill 对同一 SourceSpan 使用不同预算或各自截断。

长度统一按 Unicode grapheme cluster 计算，不按 UTF-8 字节、JavaScript code unit 或笼统的
“字符数”计算。

每本书的总预算为：

```text
min(
  normalizedBodyGraphemeCount × portableQuoteMaxRatioPerBook,
  portableQuoteMaxGraphemesPerBook
)
```

这些默认值属于保守的产品策略，可以在法律审查和真实 Demo 数据验证后调整。任何调整都必须
进入版本化 Compiler 配置和发布 manifest。grapheme 计数依赖运行时 Unicode/ICU 数据，
publication fingerprint 还必须记录 Node.js 与 ICU 版本，不能只记录算法名称。

### 3.2 去重计量

每本书的总量按可携带产物中的唯一原文范围计量，而不是简单累加文件大小。UI、Skill index 与逐
source Markdown 对同一 SourceSpan 复用逐字节相同的 quote，不允许 Skill 独立选择或扩写引文。
registry 的 `meteringQuote` 是同一 anchor span 在 `quoteHint`、SourceSpan 和 Skill 实际出口中
出现的最长规范化前缀；较短版本必须是该文本的前缀，否则 V1 阻断，不能用“取最长”近似非前缀
范围。`meteringQuote` 只用于预算核算；UI 与 Skill 实际展示的引文仍逐字节复用
`SourceSpan.quote`。

Compiler 建立 portable excerpt registry：

```json
{
  "schemaVersion": 2,
  "publicationFingerprint": "pub_...",
  "books": [
    {
      "bookKey": "advantage",
      "normalizedBodyGraphemeCount": 198363,
      "maxPortableGraphemes": 3967,
      "totalUniqueGraphemes": 126,
      "entries": [
        {
          "excerptKey": "ex_7f21a9",
          "sourceKeys": ["advantage/deadlock-peripheral-issues"],
          "bookKey": "advantage",
          "anchorIds": ["pa_a81f", "pa_b23c"],
          "meteringQuote": "用于计量的最长规范化前缀",
          "normalizedTextHash": "sha256:...",
          "graphemeCount": 126,
          "usedBy": [
            "dist/data/sources.json",
            "dist/skills/references/index.json",
            "dist/skills/references/books/advantage/deadlock-peripheral-issues.md",
            "agent-skill:<collectionId>/references/index.json",
            "agent-skill:<collectionId>/references/books/advantage/deadlock-peripheral-issues.md"
          ]
        }
      ]
    }
  ]
}
```

计量规则：

- 同一书、同一规范化文本、同一来源范围只计一次；
- 相同文字来自不同来源范围时分别计量；
- 同一 `meteringQuote` 出现在多个可携带出口时只按其完整 grapheme 数计量一次，`usedBy`
  记录全部出口；
- 如果未来允许非前缀的不同文字范围，总量必须升级为按范围并集计算，不能简单取最长或任选
  一个出口；
- `curation/`、`dist/data/`、`dist/skills/` 和本次实际项目 Skill target 都必须扫描；
- 镜像 Skill 可以共享 registry 计量结果，但仍需逐文件检查，防止输出端扩写引文；
- 不能通过拆分文件、重复 source label 或多个 Skill module 绕过每书总预算；
- 即使总量未超限，也不得自动选择作品中具有高度替代性的关键段落。

### 3.3 截断规则

- `quoteHint` 只服务锚点迁移交叉校验，不是原文存档；
- `quoteHint` 必须是原文连续子串，建议使用能够唯一识别 span 的短起始片段；
- `SourceSpan.quote` 服务节点卡和 Drawer 的即时核验；
- Skill 引文服务 Agent 核验当前判断；
- 超限时优先在预算内最近的句子或段落边界截断；预算内没有自然边界时，按 grapheme 上限
  硬截断并显示省略标记，任何情况下都不得超过单条预算；
- 不得把 AI 改写内容伪装成原文引用；
- `SourceSpan` 不包含 `context`；
- 完整上下文只从 `local-sources/` 按需读取。

“是否具有明显内容替代性”不是 Compiler 可以确定性判断的字段。Agent 在策展语义自检中必须
检查：

> 引文是否只保留核验当前判断所需的最小范围？是否不必要地复制了完整定义、完整清单、完整
> 步骤表或具有明显内容替代性的段落？

Compiler 负责数量、去重和路径边界；Agent 负责上述语义检查。两者都不能替代商业发布前的
专业法律审查。

## 4. SourceSpan 与本地来源

### 4.1 可携带 SourceSpan

```json
{
  "key": "advantage/deadlock-peripheral-issues",
  "bookKey": "advantage",
  "chapterKey": "ch07",
  "anchorIds": ["pa_a81f", "pa_b23c", "pa_c99d"],
  "quote": "符合 sourceSpanQuoteMaxGraphemes 的短引用",
  "display": {
    "chapterLabel": "第10节 遇到僵局时怎么办",
    "paragraphStart": 42,
    "paragraphEnd": 44
  }
}
```

- `anchorIds` 是唯一运行时定位依据；
- `display` 只用于 i18n 安全的界面渲染，不参与定位、迁移或 UID 生成；
- 不恢复 `displayRange` 拼接字符串；
- 不暴露可被 Resolver 当作兜底的裸段落序号；
- Resolver API 只接受 `bookKey`、`chapterKey` 和 `anchorIds`。

### 4.2 Collection Skill 引用

Skill 的 `references/` 保存逻辑引用和限长引文，不复制完整章节，也不写本机绝对或相对文件
路径：

```json
{
  "advantage/deadlock-peripheral-issues": {
    "sourceKey": "advantage/deadlock-peripheral-issues",
    "bookKey": "advantage",
    "bookTitle": "优势谈判",
    "chapterKey": "ch07",
    "anchorIds": ["pa_a81f", "pa_b23c", "pa_c99d"],
    "quote": "符合 skillQuoteMaxGraphemesPerSource 的短引用",
    "localSourceFingerprint": "lsrc_7f21a9"
  }
}
```

禁止写入：

```json
{
  "localPath": "compiled/books/advantage/paragraphs.jsonl"
}
```

Agent 需要完整上下文时，通过项目提供的本地 source resolver 按 `sourceKey` 解析。Resolver
不可用或本地指纹不匹配时，只能使用限长引文并明确返回来源不可展开，不能按路径、章节序号或
段落序号静默兜底。

`SKILL.md` 的 `Source and Synthesis Policy` 声明统一解析命令：

```text
books-to-knowledge-graph resolve \
  --collection <collectionId> \
  --source <bookKey/sourceLabel> \
  --context span|chapter
```

Resolver 在当前 workspace 向上查找项目 manifest，校验 `collectionId` 和逐书
`localSourceFingerprint` 后读取 `local-sources/`。V1 不在 Skill 中保存项目路径，也不承诺
从任意目录自动发现其他项目。Skill 被复制到无法发现原项目的环境时，命令返回
`local_source_unavailable`，Agent 只能使用限长引文并明确说明来源无法展开。跨项目本地注册表
属于 P1。

## 5. 模型数据传输

### 5.1 处理模式

```yaml
processingMode: local | remote
```

`local`：

- Parser、策展模型和 Compiler 都在用户设备执行；
- 原文不离开设备；
- 仍需执行可携带产物的引文预算。

`remote`：

- 只发送当前策展任务需要的段落或章节；
- 不默认发送整本 Book Package；
- 发送前展示模型提供方、发送范围和预计数据量；
- 是否保留输入、是否用于训练等描述必须来自实际提供方条款与当前账户配置，不能由产品推测；
- 记录传输 manifest，但 manifest 不保存发送的原文副本。

### 5.2 用户确认

执行远程策展前至少显示：

```text
解析结果：<analyze 实际章节数> 章 · <analyze 实际段落数> 段 · paragraph · ready
Parser fingerprint：<fingerprint>
处理模式：远程模型
模型提供方：<provider>
内容传输：只发送生成当前知识项所需的相关原文
预计输入/输出 tokens：<estimate>
预计生成：知识网络 UI 数据 + Collection Skill（不含完整章节）
```

不得把样书当前统计值硬编码为产品常量。段落数量必须来自正式 Parser 的当次 `analyze`
结果。

## 6. 受保护 EPUB

### 6.1 产品边界

> 产品只处理标准 Parser 可以直接读取的正文，不提供、集成或指导规避访问控制。

不得使用“只接受用户已自行解除保护的文件”作为产品文案，也不得向用户提示解除保护的工具、
步骤或变通方式。

反规避规则及例外因法域而异。工程实现采用严格的不规避策略，但不把该策略描述为所有法域的
完整法律结论。参考：

- [美国版权局：Section 1201](https://www.copyright.gov/1201/2024/)
- [新加坡知识产权局：Copyright Infringement and Enforcement](https://www.ipos.gov.sg/about-ip/copyright/infringement-and-enforcement/)

### 6.2 检测分类

不能仅凭 `META-INF/encryption.xml` 存在就判定整本书受 DRM 保护。EPUB 标准字体混淆也会
使用该文件。参考 [W3C EPUB 3.3](https://www.w3.org/TR/epub-33/)。

Parser 至少区分：

| 检测结果 | 处理 |
|---|---|
| 无加密声明，正文可读 | 正常解析 |
| 仅标准 IDPF/Adobe 字体混淆，正文可读 | 正常解析正文；字体资源按 Parser 安全策略处理 |
| spine 正文被加密 | `traceabilityStatus: unsupported_protected_content`，中止 |
| 未知加密算法或无法分类的受保护资源影响正文 | `traceabilityStatus: unsupported_protected_content`，中止 |
| 元数据异常但正文可读 | 生成诊断报告，不擅自得出 DRM 法律结论 |

错误信息只说明“不支持当前文件的受保护正文”，不提供规避建议。

## 7. Git 与发布安全

### 7.1 `.gitignore`

项目初始化器在首次创建项目时写入受管理区块：

```gitignore
# BEGIN books-to-knowledge-graph local sources
/data/
/.work/
/compiled/
/local-sources/
# END books-to-knowledge-graph local sources
```

规则：

- 初始化器只维护受管理区块，不覆盖用户的其他 `.gitignore` 内容；
- Compiler 不在每次构建时盲目重写 `.gitignore`；
- 实际项目 Skill target 是可携带输出，不应通过 `.gitignore` 规避检查；
- `dist/` 是可携带且完全可重建的生成目录，初始化器默认将其加入 `.gitignore`；项目可以因
  静态部署需要显式调整，但其整个目录始终必须满足发布安全要求；
- 不得单独忽略本次实际项目 Skill target 下的 `references/`，否则会绕过扫描并破坏 Skill 镜像
  完整性；检查路径从 ValidatedTarget 派生，不能硬编码 `.agents/skills/`。

### 7.2 构建前预检

如果项目位于 Git worktree，发布前执行等价检查：

```fish
for path in data/ .work/ compiled/ local-sources/ build-report.json
  git check-ignore --no-index -q -- $path; or exit $status
end
git ls-files -- data .work compiled local-sources build-report.json
```

必须满足：

- `git check-ignore --no-index -q -- <path>` 返回 `0` 表示路径已被忽略；返回 `1` 表示未被忽略；
  大于 `1` 表示命令错误。必须逐路径执行；一次传入多个路径只能证明至少有一个命中，不能证明
  全部目录都被忽略。任一目录返回非 `0` 时阻止发布；
- 所有本地专属目录都被忽略；
- 本地专属目录下没有已被 Git 跟踪的文件；
- 检查失败时阻止发布并给出可执行修复说明；
- 不自动删除已跟踪文件，不自动修改用户历史提交。

### 7.3 可携带产物扫描

发布扫描必须覆盖：

- `curation/`；
- `dist/data/`；
- `dist/skills/`；
- 实际 Skill 输出目录。

至少检查：

- 单条引文预算；
- 每书去重后的总引文预算；
- `SourceSpan.context` 不存在；
- 不存在完整章节、整节或 `full-text.md`；
- 不存在原始书籍和全文搜索索引；
- 不存在指向 `compiled/`、`data/`、`.work/` 或 `local-sources/` 的文件路径；
- 不存在绝对本机路径；
- `dist/` 的文件清单不包含 `local-sources/`；
- Skill 与 `dist/skills/` 镜像的文件清单和 hash 一致。

## 8. 在线上传边界

V1 不支持在线上传。在线上传不是“增加数据库”这么简单，而是产品运行与责任边界的变化。

启用服务器上传前至少完成：

- 对目标发布法域进行版权、隐私和平台责任法律审查；
- 明确用户上传授权声明、隐私通知和模型提供方披露；
- 用户与租户严格隔离；
- 传输中和静态数据加密；
- 原书、段落、embedding、策展产物和 Skill 不跨用户复用；
- 生成物默认私有；
- 定义数据保留期限和删除 SLA；
- 删除传播到缓存、派生产物、备份和模型提供方允许控制的保留范围；
- 建立权利人联系、投诉、滥用处理与重复违规政策；
- 公开分享 Collection 前重新评估引文预算和内容替代风险。

不得承诺无法技术验证的“即时彻底删除所有备份或第三方日志”。应明确删除范围、传播机制和
完成时限。

## 9. Compiler 配置与指纹

引文策略属于发布阶段，不属于 Parser：

```text
Parser fingerprint
  = 解析器版本
  + EPUB 结构识别规则
  + 文本规范化规则
  + anchor 算法

Compiler/publication fingerprint
  = Compiler 版本
  + portableExcerptPolicy
  + grapheme 计数算法版本
  + 去重算法版本
  + Skill 模板版本
  + 安全扫描规则版本
```

修改引文预算只要求重编译可携带产物，不应改变 `paragraphs.jsonl`、`anchors.json` 或
anchorId。

## 10. 降级与失败行为

| 情况 | 行为 |
|---|---|
| `local-sources/` 不存在 | UI 显示短引文；禁用完整上下文入口 |
| 本地来源指纹不匹配 | 显示版本错误；禁止序号兜底 |
| 单条引文超限 | 编译失败并指出文件、字段和 sourceKey |
| 每书总预算超限 | 编译失败并输出贡献最大的唯一 excerpt 列表 |
| 可携带产物发现完整章节 | 阻止发布事务，保留上一份可用产物 |
| 本地专属文件已被 Git 跟踪 | 阻止发布，不自动修改 Git 历史 |
| 正文受保护或加密 | 标记 unsupported 并中止该书处理 |
| 远程模式未取得用户确认 | 不启动策展 |

版权边界失败属于发布阻断项，不能通过 degraded Collection 绕过。

## 11. 实施顺序

### P0-A：数据合同

- 固定本地专属与可携带分区；
- 保持 `local-sources/` 与 `dist/` 平级；
- 定义 `portableExcerptPolicy` schema；
- 定义 portable excerpt registry；
- 定义每个 SourceSpan 的 canonical portable quote，并让 UI 与 Skill 复用；
- 定义不包含 `context` 的 `SourceSpan`；
- 初始化 `.gitignore` 受管理区块；
- 用最小 fixture 验证目录和 Schema。

### P0-B：Parser 边界

- 输出正文 grapheme 总量；
- 区分标准字体混淆与受保护正文；
- 输出 `traceabilityStatus` 和诊断；
- 保证引文策略不影响 Parser 与 anchor 的确定性。

### P0-D1：来源输出

- 生成限长 `sources.json`；
- 生成按章 `local-sources/`；
- 生成逐书 `localSourceFingerprint`；
- 实现本地 source resolver；
- Resolver 使用 `collectionId + sourceKey`，只在能够发现并校验对应项目时展开来源；
- 实现缺失和指纹不匹配时的降级。

### P0-D3：发布安全

- 生成锚点化 Skill references；
- 实现单条与每书总引文预算；
- 实现去重 registry；
- 扫描全部可携带分区；curation 必须从 immutable inventory 扫描，只有 `quoteHint`、通过 Schema
  识别的 `quote` 字段和 Compiler 明确生成的不可信引用块使用 quoted 策略，Skill 和 curation 的
  其它字段一律按生成内容或可执行指导扫描；
- 执行 Git 预检；
- 通过后执行带 journal、backup 和 recovery 的发布事务；内部命令为 `compile publish`，V1 保证
  该命令完成或 recovery 后多根一致，不承诺多个独立根目录对无锁读者具有同一瞬时可见性。
- 发布成功后写入本地 `build-report.json`，记录 `generatedAt`、`publicationFingerprint`、
  输入与输出 hash、引文预算结果、安全扫描结果、degraded/发布状态，以及 Node、ICU 和
  Compiler 版本。该文件不进入 `dist/`，不属于确定性可携带产物，也不参与逐字节一致性比较。

### P0-E：UI 与用户披露

- Drawer 只携带短引文；
- 本地来源不可用时禁用全文入口；
- 远程策展前显示模型提供方和内容传输说明；
- 区分本地与远程处理模式；
- 所有状态文案进入 i18n。

## 12. 验收清单

### 分区

- [ ] `deploy dist/` 不会包含实质原文；
- [ ] `local-sources/` 与 `dist/` 平级；
- [ ] 删除 `local-sources/` 后知识 UI 和短引文仍可使用；
- [ ] `dist/` 中没有原书、Book Package、完整章节或全文索引。

### 引文

- [ ] `quoteHint` 不超过 100 graphemes；
- [ ] `SourceSpan.quote` 不超过 150 graphemes；
- [ ] Skill 每条引文不超过 150 graphemes；
- [ ] UI、Skill index 与逐 source Markdown 对同一 SourceSpan 使用逐字节相同的 quote；
- [ ] registry `meteringQuote` 覆盖 `quoteHint` 和全部实际出口，非前缀变体在 V1 被阻断；
- [ ] registry schema version 2 进入 Compiler/publication fingerprint，不进入 Parser fingerprint；
- [ ] 每书唯一引文总量不超过正文的 2%，且不超过 20,000 graphemes；
- [ ] 所有超限错误可以定位到文件、字段、bookKey 和 sourceKey；
- [ ] 同一输入重复编译得到相同截断和计量结果。

### 来源

- [ ] `SourceSpan` 不包含 `context`；
- [ ] Skill 不包含完整章节和本地文件路径；
- [ ] Agent 通过 `sourceKey` 和 Resolver 读取本地上下文；
- [ ] 本地来源指纹不匹配时不会按章节或段落序号兜底。

### Git 与发布

- [ ] 初始化器写入本地专属目录的 `.gitignore` 受管理区块；
- [ ] 发布前可以发现本地专属目录下已被 Git 跟踪的文件；
- [ ] 扫描失败时上一份 `dist` 和 Skill 保持不变；
- [ ] `.agents/skills/` 和 `dist/skills/` 都通过同一引文与全文泄露扫描。

### 模型与受保护内容

- [ ] 远程策展前显示提供方、发送范围和预计数据量；
- [ ] 未确认时不发送原文；
- [ ] 本地模式不产生远程模型请求；
- [ ] 标准字体混淆不会被误判为正文 DRM；
- [ ] 受保护正文被标记 unsupported，错误信息不提供规避建议。

## 13. 与 `product-spec.md` 的同步状态

以下 P0 实现合同已同步到 `product-spec.md`：

- `portableExcerptPolicy` 使用 `quoteHint=100`、`SourceSpan.quote=150`、Skill quote=150；
- 每书唯一可携带引文总量不超过正文的 2%，且不超过 20,000 graphemes；
- UI、Skill index 与逐 source Markdown 对同一 SourceSpan 复用同一 quote，registry 另以最长前缀
  计量 `quoteHint` 和实际出口；
- Skill references 不含 `localPath`，Resolver 使用 `collectionId + sourceKey`；
- 引文策略进入 Compiler/publication fingerprint，不进入 Parser fingerprint；
- `local-sources/`、结构化 `display` 和无 `context` 的 SourceSpan 保持不变。

本文件负责解释版权与来源边界，`product-spec.md` 负责产品和运行时总合同。后续修改上述字段时
必须在同一次变更中同步两份文档，不再保留“冲突时临时选择其一”的过渡规则。

## P1-C2B 问答与原文边界

Collection Skill 的回答必须区分策展摘要、章节知识、AI synthesis 与原书 source view。portable quote 不是完整章节，
不能因为限长引文看起来连贯就声称它代表全部上下文。回答的每个中心结论都要能回到 `sourceKeys`；没有证据时必须明确写出
支持范围、不能推出的延伸和建议补充的书籍或来源。

本地 resolver 只在可发现的原项目中读取 `local-sources/`，先取得 publication shared lock，再验证 Collection、BookRuntime、
逐书 `localSourceFingerprint`、章节 index 与 shard hash。它不写文件、不复制全文到 `dist/` 或 Skill，也不把本机路径写入
portable reference。来源缺失或指纹不匹配时返回结构化状态，Agent 只能使用限长引用并说明原文上下文无法展开。

## 14. P1-B 章节 Digest 边界

- `ChapterDigest` 只携带由同章 `SourceSpan` 支持的摘要和语义单元；完整章节正文、私有
  `ChapterChunkRequest`、completion 与 merge receipt 永不进入 `dist/data`、Collection Skill
  或 Git 中的策展 YAML。
- 分析请求只在 `.work/collections/<runId>/chapter-analysis/` 下逐 chunk 保存，单个请求最多
  `131_072` UTF-8 bytes；外部 Agent JSON 大小上限为 `262_144` bytes，Digest YAML 与 lock
  文件分别受 `262_144` 和 `16_777_216` bytes 的解析前限制。
- `authority loader 不读取 .work`。候选 provenance 只用于本次运行的校验，durable authority
  只承诺已验证的 hash、SourceSpan identity、Digest 与覆盖 lock，不保存原文或 prompt body。
- Web 与 Skill 使用同一 compiled Digest；章节、主题和分块只是导航与覆盖元数据，章节 Digest
  不会把任何新关系端点写入 Knowledge Graph。

## 15. P1-B 远程章节分析的传输披露与确认

章节分析的私有分块请求（`private chunk request`）只在
`.work/collections/<runId>/chapter-analysis/` 下逐 chunk 生成。无论本地还是远程执行，
披露与实际行为都遵守同一条约束——`一次只发送一个有界 chunk`：不发送整本书、不发送无关
chunk、不发送其它私有 completion、也不发送本机路径。远程展示对象把这条约束固定编码为
`transferDisclosure.mode = "one_private_chunk_at_a_time"`，而不是一句可被改写的人工摘要。

远程模式在创建任何分块请求之前，必须先重新校验并展示这些机器字段：

```text
provider / model
chapterTransferManifest：涉及的书/章节/chunk/段落范围、来源字节数
transferUtf8Bytes：将要发送的序列化请求字节数
estimatedInputTokens / estimatedOutputTokens / maxOutputTokens
```

展示对象由 `shownHash` 对上述全部已展示字段做规范化哈希绑定；写入决定前重新校验请求哈希与
`shownHash`，防止确认后被替换。用户看到完整展示后，必须输入固定确认词才会写入对应的
generation decision：本地执行输入 `LOCAL`，远程发送输入 `SEND`；输入其它任何内容都视为取消，
不写入决定，也不创建分块请求。`remoteContentConsent` 只有在用户显式输入 `SEND` 后才为
`true`；本地决定固定为 `remoteContentConsent=null`，不能因为宿主本身运行在远程基础设施上就
被推断为已同意发送书籍原文。

`ChapterDigest 不携带逐字原文`：Digest schema 没有 quote 字段，逐字原文只能通过已注册
SourceSpan 的限长 `quote` 进入可携带产物。分析过程中的私有中间产物同样不可携带——
`request/completion 不进入发布产物或 Git`：`ChapterChunkRequest`、`ChapterChunkCompletion`
与章节 merge receipt 只存在于 `.work/collections/<runId>/chapter-analysis/`，发布扫描、
Collection Skill 输出与 Git 中的策展 YAML 都不包含它们。

## 16. P1-C 通用 Agent 策展边界

`PromotionAssessment` 是私有审计记录，只保存语义单元的选择、来源引用、布尔 value signals、
最终映射和受限 rationale。它不得携带 raw chapter text、整段 quotation、provider confidence、
score、probability 或 hidden chain-of-thought；“Boolean value signals”也不是模型评分的替代出口。
`PromotionAssessment`、中间候选、connection disposition receipt 和 finalization receipt 不进入 Web、Collection Skill
或任何 portable artifact，发布侧只承诺验证后的 hash 与结构结果。

远程同源 recuration 只发送 `curationTransferManifest` 声明的上游输出边界；opening published page
does not transfer source text or private reasoning。`open_collection` 只绑定已发布 fingerprint、允许的
route/view 与显式 workspace，不产生新的内容披露或策展授权。
