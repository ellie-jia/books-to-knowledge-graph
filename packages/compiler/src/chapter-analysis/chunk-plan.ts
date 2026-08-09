import {
  countUnicodeScalarsV1,
  utf8ByteLengthV1,
  type ChaptersFile,
  type ParagraphRecord,
  type AnchorRecord,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { ChapterInputOversizeError, type ChapterChunk, type ChapterChunkPlan } from "./types.js";

const DEFAULTS = {
  targetUnicodeScalars: 12_000,
  maxParagraphs: 96,
  maxParagraphUnicodeScalars: 12_000,
  maxParagraphUtf8Bytes: 36_000,
  textUnitContract: "unicode-scalar-v1" as const,
  plannerVersion: "chapter-chunk-planner-1",
};

export function computeChapterChunkPlanHash(chunks: readonly ChapterChunk[]): string {
  return hashCanonical(chunks.map(({ paragraphAnchorIds, paragraphTextHashes, ...chunk }) => ({
    ...chunk,
    anchorTextHashes: paragraphAnchorIds.map((anchorId, index) => ({
      anchorId,
      textHash: paragraphTextHashes[index],
    })),
  })));
}

export function computeChapterChunkPlannerFingerprint(
  plan: Pick<ChapterChunkPlan, "plannerVersion" | "textUnitContract" | "targetUnicodeScalars" | "maxParagraphs" | "maxParagraphUnicodeScalars" | "maxParagraphUtf8Bytes">,
): string {
  return hashCanonical({
    plannerVersion: plan.plannerVersion,
    textUnitContract: plan.textUnitContract,
    targetUnicodeScalars: plan.targetUnicodeScalars,
    maxParagraphs: plan.maxParagraphs,
    maxParagraphUnicodeScalars: plan.maxParagraphUnicodeScalars,
    maxParagraphUtf8Bytes: plan.maxParagraphUtf8Bytes,
  });
}

export type ChunkPlanBook = {
  readonly manifest: { readonly bookKey: string };
  readonly chapters: ChaptersFile;
  readonly paragraphs: readonly ParagraphRecord[];
  readonly anchors: { readonly anchors: readonly AnchorRecord[] };
};

export function buildChapterChunkPlan(
  bookPackage: ChunkPlanBook,
  options: Partial<typeof DEFAULTS> = {},
): ChapterChunkPlan {
  const config = { ...DEFAULTS, ...options };
  const anchorById = new Map(bookPackage.anchors.anchors.map((anchor) => [anchor.anchorId, anchor]));
  const paragraphsByChapter = new Map<string, ParagraphRecord[]>();
  for (const paragraph of bookPackage.paragraphs) {
    const list = paragraphsByChapter.get(paragraph.chapterKey) ?? [];
    list.push(paragraph);
    paragraphsByChapter.set(paragraph.chapterKey, list);
  }

  const chunks: ChapterChunk[] = [];
  for (const chapter of [...bookPackage.chapters.chapters].sort((a, b) => a.order - b.order)) {
    const paragraphs = (paragraphsByChapter.get(chapter.chapterKey) ?? []).sort((a, b) => a.order - b.order);
    let current: ParagraphRecord[] = [];
    let currentScalars = 0;
    let currentBytes = 0;
    const flush = () => {
      if (current.length === 0) return;
      const ordinal = chunks.filter((chunk) => chunk.chapterKey === chapter.chapterKey).length + 1;
      const first = current[0]!;
      const last = current[current.length - 1]!;
      chunks.push({
        bookKey: bookPackage.manifest.bookKey,
        chapterKey: chapter.chapterKey,
        ordinal,
        chunkKey: `${chapter.chapterKey}--${String(ordinal).padStart(3, "0")}`,
        firstAnchorId: first.anchorId,
        lastAnchorId: last.anchorId,
        previousAnchorId: findPreviousAnchor(first, paragraphs),
        nextAnchorId: findNextAnchor(last, paragraphs),
        paragraphCount: current.length,
        unicodeScalarCount: currentScalars,
        utf8ByteCount: currentBytes,
        paragraphAnchorIds: current.map((item) => item.anchorId),
        paragraphTextHashes: current.map((item) => anchorById.get(item.anchorId)?.textHash ?? ""),
      });
      current = [];
      currentScalars = 0;
      currentBytes = 0;
    };

    for (const paragraph of paragraphs) {
      const scalarCount = countUnicodeScalarsV1(paragraph.text);
      const byteCount = utf8ByteLengthV1(paragraph.text);
      if (scalarCount > config.maxParagraphUnicodeScalars) {
        throw new ChapterInputOversizeError(
          bookPackage.manifest.bookKey,
          chapter.chapterKey,
          paragraph.anchorId,
          scalarCount,
          config.maxParagraphUnicodeScalars,
          "unicode_scalars",
        );
      }
      if (byteCount > config.maxParagraphUtf8Bytes) {
        throw new ChapterInputOversizeError(
          bookPackage.manifest.bookKey,
          chapter.chapterKey,
          paragraph.anchorId,
          byteCount,
          config.maxParagraphUtf8Bytes,
          "utf8_bytes",
        );
      }
      const wouldOverflow =
        current.length >= config.maxParagraphs ||
        (current.length > 0 && currentScalars + scalarCount > config.targetUnicodeScalars);
      if (wouldOverflow) flush();
      current.push(paragraph);
      currentScalars += scalarCount;
      currentBytes += byteCount;
    }
    flush();
  }

  return {
    plannerVersion: config.plannerVersion,
    textUnitContract: config.textUnitContract,
    targetUnicodeScalars: config.targetUnicodeScalars,
    maxParagraphs: config.maxParagraphs,
    maxParagraphUnicodeScalars: config.maxParagraphUnicodeScalars,
    maxParagraphUtf8Bytes: config.maxParagraphUtf8Bytes,
    chunks,
    chunkPlanHash: computeChapterChunkPlanHash(chunks),
  };
}

function findPreviousAnchor(paragraph: ParagraphRecord, paragraphs: readonly ParagraphRecord[]): string | null {
  const index = paragraphs.findIndex((candidate) => candidate.anchorId === paragraph.anchorId);
  return index > 0 ? paragraphs[index - 1]!.anchorId : null;
}

function findNextAnchor(paragraph: ParagraphRecord, paragraphs: readonly ParagraphRecord[]): string | null {
  const index = paragraphs.findIndex((candidate) => candidate.anchorId === paragraph.anchorId);
  return index >= 0 && index + 1 < paragraphs.length ? paragraphs[index + 1]!.anchorId : null;
}
