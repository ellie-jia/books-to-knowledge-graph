import { BOOK_RUNTIME_SCHEMA_VERSION, type BookRuntime } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import type { DistData } from "./emit-dist-data.js";
import { deriveEdgeId, deriveNodeId } from "./ids.js";
import { buildBookCanvas } from "./emit-book-canvas.js";

/**
 * 单书页运行时数据：§6.3 要求左侧显示原始目录（来自 Parser 的 chapters.json），
 * 由 Book Map 的策展内容与 Parser 目录拼在一起，UI 不重新抽取或总结。
 *
 * 复用 buildDistData 已经算好的 books/nodes（displayIndex、colorToken、
 * localSourceFingerprint 三者的配对已经在那里做过一次，这里不重算）。
 */
export async function buildBookRuntimes(input: CompileInput, data: DistData): Promise<BookRuntime[]> {
  const cardByKey = new Map(data.books.map((book) => [book.key, book]));

  return Promise.all(input.books.map(async (book) => {
    const bookKey = book.manifest.bookKey;
    const card = cardByKey.get(bookKey);
    if (!card) throw new Error(`${bookKey}：buildDistData 没有产出对应的 book card`);

    const nodeIds = data.nodes
      .filter((node) => node.bookKey === bookKey)
      .map((node) => node.id);

    return {
      schemaVersion: BOOK_RUNTIME_SCHEMA_VERSION,
      key: bookKey,
      displayIndex: card.displayIndex,
      title: card.title,
      fullTitle: book.manifest.title,
      author: card.author,
      language: card.language,
      focusSummary: book.bookMap.focus_summary,
      colorToken: card.colorToken,
      localSourceFingerprint: card.localSourceFingerprint,
      outline: book.chapters.chapters
        .slice()
        .sort((left, right) => left.order - right.order)
        .map((chapter) => {
          const coverage = book.chapterDigests?.report.chapters.find(
            (candidate) => candidate.chapterKey === chapter.chapterKey,
          );
          return {
            chapterKey: chapter.chapterKey,
            title: chapter.title,
            order: chapter.order,
            digestPath: coverage?.digestPath ?? null,
            digestState: coverage?.state ?? "unavailable",
          };
        }),
      themes: book.bookMap.themes.map((theme) => ({
        key: theme.key,
        title: theme.title,
        summary: theme.summary,
        nodeIds: theme.itemRefs.map((itemKey) => deriveNodeId(bookKey, itemKey)),
      })),
      nodeIds,
      internalEdgeIds: book.bookMap.relations.map((relation) => deriveEdgeId(bookKey, relation.key)),
      canvas: await buildBookCanvas(input, data, bookKey),
    } satisfies BookRuntime;
  }));
}
