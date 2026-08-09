import type { ChapterTransferManifest } from "@bkg/schema";
import type { ChapterChunkPlan } from "./types.js";

export type TransferChapterInput = {
  readonly bookKey: string;
  readonly chapterKey: string;
  readonly plan: ChapterChunkPlan;
  readonly sourceTextUtf8Bytes: number;
  readonly transferUtf8Bytes: number;
};

export function buildChapterTransferManifest(
  chapters: readonly TransferChapterInput[],
): ChapterTransferManifest {
  const byBook = new Map<string, TransferChapterInput[]>();
  for (const chapter of chapters) {
    const current = byBook.get(chapter.bookKey) ?? [];
    current.push(chapter);
    byBook.set(chapter.bookKey, current);
  }
  const books = [...byBook.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([bookKey, entries]) => ({
      bookKey,
      chapters: [...entries]
        .sort((left, right) => left.chapterKey.localeCompare(right.chapterKey))
        .map((entry) => {
          const chunkCount = entry.plan.chunks.length;
          const paragraphCount = entry.plan.chunks.reduce((sum, chunk) => sum + chunk.paragraphCount, 0);
          const estimatedInputTokens = Math.ceil(entry.transferUtf8Bytes / 3);
          return {
            chapterKey: entry.chapterKey,
            chunkCount,
            paragraphCount,
            sourceTextUtf8Bytes: entry.sourceTextUtf8Bytes,
            transferUtf8Bytes: entry.transferUtf8Bytes,
            estimatedInputTokens,
            estimatedOutputTokens: chunkCount * 2_048,
            maxOutputTokens: chunkCount * 262_144,
          };
        }),
    }));
  const chapterRecords = books.flatMap((book) => book.chapters);
  return {
    schemaVersion: 2,
    requestLimits: {
      maxRequestUtf8Bytes: 131_072,
      maxParagraphsPerChunk: 96,
      maxParagraphUnicodeScalars: 12_000,
      maxParagraphUtf8Bytes: 36_000,
      maxCompletionUtf8BytesPerChunk: 262_144,
    },
    inputTokenEstimateMethod: "ceil_transfer_utf8_bytes_div_3",
    outputTokenEstimateMethod: "chunks_times_2048_target",
    outputTokenCeilingMethod: "chunks_times_completion_utf8_byte_cap",
    books,
    totals: {
      bookCount: books.length,
      chapterCount: chapterRecords.length,
      chunkCount: chapterRecords.reduce((sum, chapter) => sum + chapter.chunkCount, 0),
      paragraphCount: chapterRecords.reduce((sum, chapter) => sum + chapter.paragraphCount, 0),
      sourceTextUtf8Bytes: chapterRecords.reduce((sum, chapter) => sum + chapter.sourceTextUtf8Bytes, 0),
      transferUtf8Bytes: chapterRecords.reduce((sum, chapter) => sum + chapter.transferUtf8Bytes, 0),
      estimatedInputTokens: chapterRecords.reduce((sum, chapter) => sum + chapter.estimatedInputTokens, 0),
      estimatedOutputTokens: chapterRecords.reduce((sum, chapter) => sum + chapter.estimatedOutputTokens, 0),
      maxOutputTokens: chapterRecords.reduce((sum, chapter) => sum + chapter.maxOutputTokens, 0),
    },
  };
}
