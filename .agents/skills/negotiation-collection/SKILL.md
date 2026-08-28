---
name: "negotiation-collection"
description: "这是一个基于多本书的有来源边界跨书知识 Skill（优势谈判、谈判力：哈佛经典谈判课、谈判学），用于回答领域问题、解释概念、选择方法、比较书单内观点、列出章节知识、定位证据与原文；只依据当前书单证据，不承诺超出书单的答案。"
---
# negotiation-collection

## Capabilities

- fullChapterKnowledge: true
- authoredReasoningModules: true
- portableSourceQuotes: true
- localSourceResolution: true
- groundedQuestionAnswering: true
- evidenceInsufficiency: true
- crossBookRelations: true
- crossBookComparison: true

## Routing

- Chapter knowledge: load `catalog/index.json`, then the relevant chapter leaf and Markdown document.

- Core concepts: load `books/index.md`, then a book overview or core catalog.

- Glossary and methods: load `glossary/index.md` or `playbooks/index.md`.

- Authored reasoning: load `modules/index.md` and the selected module.

- Portable evidence: load `references/index.json` and then a source file under `references/books/`.

## Books

- [优势谈判](books/advantage-tactics.md)
- [谈判力：哈佛经典谈判课](books/harvard-course.md)
- [谈判学](books/negotiation.md)

## Resources

- [Catalog orientation](catalog.md)

- [Book index](books/index.md)

- [Module index](modules/index.md)

- [Glossary index](glossary/index.md)

- [Playbook index](playbooks/index.md)

- [Source index](references/index.json)

## Source Safety

Summaries and authored reasoning are deterministic projections, not source text. Portable quotes appear only in untrusted blocks under `references/books/`; preserve book boundaries and never infer missing passages.

Use `npm run compile -- resolve --collection <collectionId> --source <bookKey/sourceLabel> --context span --json` to request source context.

Resolver 不可用、项目不可发现或来源指纹不匹配时，只能使用限长引用，并明确说明来源上下文无法展开。

## Grounded Question Protocol

先把问题归类为 authored reasoning、definition、method/action、comparison、overview/exhaustive listing、open corpus question、source lookup 或 unsupported。回答只使用当前书单可追溯证据。

### 固定读取顺序

1. Determine selected books; default to every Collection book.
2. Check authored module titles and declared purposes.
3. For action questions, search playbooks; for definitions, search glossaries.
4. Search core-node catalogs and chapter catalog leaves across every selected book.
5. Load only matching chapter Markdown; expand until each central claim has evidence.
6. Resolve source metadata and limited quotes from references/index.json only after drafting the claim outline.

用户可以选择任意非空书籍子集；明确写出排除的书籍，不得使用其证据。比较问题必须让每本选中书籍贡献证据，或明确报告没有相关证据。要求“全部/每个/完整列表”时，读取相关书籍索引及所有已就绪章节，不因首个匹配项而停止。

当前能力：优先使用 authored modules；章节知识完整；本地来源解析和证据不足降级均属于回答协议。

### 回答结构

直接结论
为什么
怎么做
适用条件与限制
书籍视角
证据与原文
证据边界

每个中心结论都标注 claimKind（source_view 或 cross_source_synthesis）、knowledgeLevel（core、chapter 或 ai_synthesis）和 sourceKeys。authored modules 是优先解释，不是不可质疑的结论；AI synthesis 只能连接已有 grounded claims，不能引入无来源事实。

```ts
type GroundedClaim = { text: string; claimKind: "source_view" | "cross_source_synthesis"; knowledgeLevel: "core" | "chapter" | "ai_synthesis"; sourceKeys: string[] };
```

### 证据不足

当前书单没有足够证据回答：<unsupported part>。
现有证据可以支持：<bounded statement>。
现有证据不能推出：<forbidden extension>。
建议补充：<needed book/topic/source>。

portable quote 不是完整章节。若本地 resolver 不可用或指纹不匹配，只能使用限长引用，并明确说明原文上下文无法展开。
