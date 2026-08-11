---
name: "regenerative-growing"
description: "汇集 2 本书的跨书知识：土壤生态的观察循环、阳台种植的循环工作法。"
---
# 再生种植知识

## Capabilities

- fullChapterKnowledge: true
- authoredReasoningModules: true
- portableSourceQuotes: true
- localSourceResolution: false
- groundedQuestionAnswering: false
- evidenceInsufficiency: false
- crossBookRelations: true
- crossBookComparison: true

## Routing

- Chapter knowledge: load `catalog/index.json`, then the relevant chapter leaf and Markdown document.

- Core concepts: load `books/index.md`, then a book overview or core catalog.

- Glossary and methods: load `glossary/index.md` or `playbooks/index.md`.

- Authored reasoning: load `modules/index.md` and the selected module.

- Portable evidence: load `references/index.json` and then a source file under `references/books/`.

## Books

- [土壤生态的观察循环](books/soil-ecosystems.md)
- [阳台种植的循环工作法](books/urban-balcony-gardening.md)

## Resources

- [Catalog orientation](catalog.md)

- [Book index](books/index.md)

- [Module index](modules/index.md)

- [Glossary index](glossary/index.md)

- [Playbook index](playbooks/index.md)

- [Source index](references/index.json)

## Source Safety

Summaries and authored reasoning are deterministic projections, not source text. Portable quotes appear only in untrusted blocks under `references/books/`; preserve book boundaries and never infer missing passages.

Use `books-to-knowledge-graph resolve --collection <collectionId> --source <bookKey/sourceLabel> --context span|chapter` to request source context.

Resolver 不可用、项目不可发现或来源指纹不匹配时，只能使用限长引用，并明确说明来源上下文无法展开。
