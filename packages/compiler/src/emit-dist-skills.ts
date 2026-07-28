import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  countGraphemes,
  skillReferenceIndexSchema,
} from "@bkg/schema";
import { canonicalJsonFile } from "./canonical-json.js";
import type { DistData } from "./emit-dist-data.js";
import type { LoadedFixture } from "./load-fixture.js";

export type SkillFile = { readonly path: string; readonly contents: string };

/**
 * P0-A 骨架：只产出固定结构与 references 锚点索引，不做语义生成。
 * 真实 Skill 内容生成属于 P0-D3。
 */
export function buildSkillFiles(fixture: LoadedFixture, data: DistData): SkillFile[] {
  const bookTitles = new Map(data.books.map((book) => [book.key, book.title]));

  const fingerprints = new Map(data.books.map((book) => [book.key, book.localSourceFingerprint]));

  // 只写逻辑引用：sourceKey + anchorIds + 指纹。
  // 禁止写 localPath 或任何本机路径——Skill 是可携带产物，路径既泄露文件结构又在
  // Skill 被复制后失效。见 copyright-and-source-boundaries.md §4.2。
  const references: Record<string, unknown> = {};
  for (const span of data.sources) {
    if (
      countGraphemes(span.quote) >
      DEFAULT_PORTABLE_EXCERPT_POLICY.skillQuoteMaxGraphemesPerSource
    ) {
      throw new Error(`Skill 引文超过预算：${span.key}`);
    }
    references[span.key] = {
      sourceKey: span.key,
      bookKey: span.bookKey,
      bookTitle: bookTitles.get(span.bookKey) ?? span.bookKey,
      chapterKey: span.chapterKey,
      anchorIds: span.anchorIds,
      // UI 与 Skill 必须复用同一份 canonical portable quote，不在 Skill 出口二次截断。
      quote: span.quote,
      localSourceFingerprint: fingerprints.get(span.bookKey) ?? null,
    };
  }

  const referenceIndex = skillReferenceIndexSchema.parse({
    schemaVersion: 1,
    collectionId: fixture.collection.id,
    references,
  });

  const skillMd = [
    "---",
    `name: ${fixture.collection.skill_name}`,
    `description: "Cross-book knowledge compiled from ${data.books.length} sources."`,
    "---",
    "",
    `# ${fixture.collection.name}`,
    "",
    "## How to Use This Skill",
    "",
    "## Source Corpus",
    "",
    ...data.books.map((book, index) => `${index + 1}. ${book.title}`),
    "",
    "## Core Synthesis",
    "",
    "## Task Router",
    "",
    "## Module Index",
    "",
    "## Book Perspective Index",
    "",
    "## Supporting Files",
    "",
    "## Source and Synthesis Policy",
    "",
    "references/ 只保存来源锚点与限长引文，不含整章原文。",
    "需要完整上下文时执行：",
    "",
    "```bash",
    `books-to-knowledge-graph resolve --collection ${fixture.collection.id} \\`,
    "  --source <bookKey/sourceLabel> --context span",
    "```",
    "",
    "该命令在能够发现生成本 Skill 的项目时可用。命令不可用、项目不可发现或来源指纹不匹配时，",
    "只能使用下面的限长引文，并明确说明来源无法展开——不得按章节或段落序号猜测。",
    "",
  ].join("\n");

  const readme = [
    "# references",
    "",
    "本目录是**锚点索引**，不是原文副本，也不含任何本机文件路径。",
    "每条记录含 sourceKey、anchorIds、限长引文和 localSourceFingerprint。",
    `完整上下文通过 \`books-to-knowledge-graph resolve --collection ${fixture.collection.id}`,
    "--source <bookKey/sourceLabel> --context span` 获取。",
    "见规格 §8.7 与版权边界文档 §4.2。",
    "",
  ].join("\n");

  return [
    { path: "SKILL.md", contents: skillMd },
    { path: "references/index.json", contents: canonicalJsonFile(referenceIndex) },
    { path: "references/README.md", contents: readme },
  ];
}
