import type { ChapterKey } from "@bkg/schema";

export type ChapterChunk = {
  readonly bookKey: string;
  readonly chapterKey: ChapterKey;
  readonly ordinal: number;
  readonly chunkKey: string;
  readonly firstAnchorId: string;
  readonly lastAnchorId: string;
  readonly previousAnchorId: string | null;
  readonly nextAnchorId: string | null;
  readonly paragraphCount: number;
  readonly unicodeScalarCount: number;
  readonly utf8ByteCount: number;
  readonly paragraphAnchorIds: readonly string[];
  readonly paragraphTextHashes: readonly string[];
};

export type ChapterChunkPlan = {
  readonly plannerVersion: string;
  readonly textUnitContract: "unicode-scalar-v1";
  readonly targetUnicodeScalars: number;
  readonly maxParagraphs: number;
  readonly maxParagraphUnicodeScalars: number;
  readonly maxParagraphUtf8Bytes: number;
  readonly chunks: readonly ChapterChunk[];
  readonly chunkPlanHash: string;
};

export class ChapterInputOversizeError extends Error {
  readonly code = "chapter_input_oversize" as const;

  constructor(
    readonly bookKey: string,
    readonly chapterKey: string,
    readonly anchorId: string,
    readonly measured: number,
    readonly limit: number,
    readonly unit: "unicode_scalars" | "utf8_bytes",
  ) {
    super(`Chapter input exceeds bounded analysis contract: ${bookKey}/${chapterKey}/${anchorId} (${measured} > ${limit})`);
    this.name = "ChapterInputOversizeError";
  }
}
