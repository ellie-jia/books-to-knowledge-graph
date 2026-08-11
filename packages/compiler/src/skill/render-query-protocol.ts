import { countGraphemes, type SkillCapabilities } from "@bkg/schema";
import type { SkillBuildInput } from "./build-skill.js";
import { markdownHeading, renderMarkdown } from "./markdown.js";

function bookScope(input: SkillBuildInput, overrideTitles?: readonly string[]): { readonly multi: boolean; readonly label: string; readonly count: number } {
  const titles = overrideTitles
    ? [...overrideTitles]
    : input.books.filter((book) => input.input.collection.bookKeys.includes(book.key)).map((book) => book.title);
  const multi = titles.length > 1;
  if (titles.length <= 4) return { multi, label: titles.join("、"), count: titles.length };
  return { multi, label: `共 ${titles.length} 本书，重点书目：${titles.slice(0, 3).join("、")}`, count: titles.length };
}

export function renderSkillDescription(input: SkillBuildInput, overrideTitles?: readonly string[]): string {
  const { multi, label } = bookScope(input, overrideTitles);
  const locale = input.input.collection.contentLocale;
  const description = locale === "zh-CN"
    ? multi
      ? `这是一个基于多本书的有来源边界跨书知识 Skill（${label}），用于回答领域问题、解释概念、选择方法、比较书单内观点、列出章节知识、定位证据与原文；只依据当前书单证据，不承诺超出书单的答案。`
      : `这是一个基于单本书的单书知识 Skill（${label}），用于回答领域问题、解释概念、选择方法、列出章节知识、定位证据与原文；只依据当前书单证据，不承诺超出书单的答案。`
    : multi
    ? `A multi-book grounded cross-book knowledge Skill for ${label}: answer domain questions, explain concepts, choose methods, compare included books, list chapter knowledge, and locate evidence or original passages. It uses only the included corpus and does not promise answers beyond it.`
    : `A single-book grounded knowledge Skill for ${label}: answer domain questions, explain concepts, choose methods, list chapter knowledge, and locate evidence or original passages. It uses only the included corpus and does not promise answers beyond it.`;
  if (countGraphemes(description) > 800) throw new Error("SKILL description exceeds 800 graphemes");
  return description;
}

export function renderGroundedQueryProtocol(input: SkillBuildInput, capabilities: SkillCapabilities): string {
  const { multi } = bookScope(input);
  const zh = input.input.collection.contentLocale === "zh-CN";
  const blocks = [
    markdownHeading(2, zh ? "Grounded Question Protocol" : "Grounded Question Protocol"),
    zh
      ? "先把问题归类为 authored reasoning、definition、method/action、comparison、overview/exhaustive listing、open corpus question、source lookup 或 unsupported。回答只使用当前书单可追溯证据。"
      : "Classify each request as authored reasoning, definition, method/action, comparison, overview/exhaustive listing, open corpus question, source lookup, or unsupported. Use only traceable evidence from this Collection.",
    markdownHeading(3, zh ? "固定读取顺序" : "Fixed routing order"),
      "1. Determine selected books; default to every Collection book.\n2. Check authored module titles and declared purposes.\n3. For action questions, search playbooks; for definitions, search glossaries.\n4. Search core-node catalogs and chapter catalog leaves across every selected book.\n5. Load only matching chapter Markdown; expand until each central claim has evidence.\n6. Resolve source metadata and limited quotes from references/index.json only after drafting the claim outline.",
    zh
      ? "用户可以选择任意非空书籍子集；明确写出排除的书籍，不得使用其证据。比较问题必须让每本选中书籍贡献证据，或明确报告没有相关证据。要求“全部/每个/完整列表”时，读取相关书籍索引及所有已就绪章节，不因首个匹配项而停止。"
      : "The user may select any non-empty subset of books; name excluded books and do not use their evidence. A comparison requires evidence from every selected book or an explicit no-relevant-evidence note. For all/every/complete-list requests, read the complete relevant index and every linked ready chapter.",
    zh
      ? `当前能力：${capabilities.authoredReasoningModules ? "优先使用 authored modules；" : "没有 authored modules；"}${capabilities.fullChapterKnowledge ? "章节知识完整；" : "章节知识可能不完整；"}本地来源解析和证据不足降级均属于回答协议。`
      : `Capabilities: ${capabilities.authoredReasoningModules ? "prefer authored modules; " : "no authored modules; "}${capabilities.fullChapterKnowledge ? "chapter coverage is complete; " : "chapter coverage may be incomplete; "}local source resolution and evidence insufficiency are explicit parts of the protocol.`,
    markdownHeading(3, zh ? "回答结构" : "Answer sections"),
    "直接结论\n为什么\n怎么做\n适用条件与限制\n" + (multi ? "书籍视角\n" : "") + "证据与原文\n证据边界",
    zh
      ? "每个中心结论都标注 claimKind（source_view 或 cross_source_synthesis）、knowledgeLevel（core、chapter 或 ai_synthesis）和 sourceKeys。authored modules 是优先解释，不是不可质疑的结论；AI synthesis 只能连接已有 grounded claims，不能引入无来源事实。"
      : "Every central claim records claimKind (source_view or cross_source_synthesis), knowledgeLevel (core, chapter, or ai_synthesis), and sourceKeys. Authored modules are preferred explanations, not unquestionable answers; AI synthesis may connect grounded claims but cannot add an unsupported premise.",
    "```ts\ntype GroundedClaim = { text: string; claimKind: \"source_view\" | \"cross_source_synthesis\"; knowledgeLevel: \"core\" | \"chapter\" | \"ai_synthesis\"; sourceKeys: string[] };\n```",
    markdownHeading(3, zh ? "证据不足" : "Insufficient evidence"),
    zh
      ? "当前书单没有足够证据回答：<unsupported part>。\n现有证据可以支持：<bounded statement>。\n现有证据不能推出：<forbidden extension>。\n建议补充：<needed book/topic/source>。"
      : "The current Collection does not contain enough evidence to answer: <unsupported part>.\nThe available evidence supports: <bounded statement>.\nThe available evidence does not establish: <forbidden extension>.\nSuggested addition: <needed book/topic/source>.",
    zh
      ? "portable quote 不是完整章节。若本地 resolver 不可用或指纹不匹配，只能使用限长引用，并明确说明原文上下文无法展开。"
      : "A portable quote is not a complete chapter. If the local resolver is unavailable or the fingerprint mismatches, use only the bounded quote and state that the original context cannot be expanded.",
  ];
  return renderMarkdown(blocks);
}

export function assertQueryProtocolBudget(contents: string): void {
  if (countGraphemes(contents) === 0 || Buffer.byteLength(contents, "utf8") > 24_576) {
    throw new Error("grounded query protocol is empty or exceeds the entry budget");
  }
}
