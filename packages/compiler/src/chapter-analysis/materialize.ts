import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import type { ChapterTransferManifest, GenerationDecision, BookManifest } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { buildChapterChunkPlan } from "./chunk-plan.js";
import { computeChapterChunkPlanHash } from "./chunk-plan.js";
import { buildChapterTransferManifest } from "./transfer-manifest.js";
import { createChapterChunkRequest, type ChapterChunkRequest } from "./request.js";
import type { ChapterChunkPlan } from "./types.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";

export type ChapterAnalysisBook = {
  readonly bookKey: string;
  readonly packageDir: string;
  /** Omitted for a fresh/rebuild book; otherwise only these chapters receive requests. */
  readonly affectedChapterKeys?: readonly string[];
};

type PreparedBook = {
  readonly manifest: BookManifest;
  readonly packageDir: string;
  readonly plan: ChapterChunkPlan;
  readonly paragraphs: readonly { readonly anchorId: string; readonly chapterKey: string; readonly text: string }[];
};

const PLACEHOLDER_HASH = `sha256:${"a".repeat(64)}`;

function paragraphsForChunk(
  prepared: PreparedBook,
  chunk: ChapterChunkPlan["chunks"][number],
): Array<{ anchorId: string; text: string }> {
  const byAnchor = new Map(prepared.paragraphs.map((paragraph) => [paragraph.anchorId, paragraph.text]));
  return chunk.paragraphAnchorIds.map((anchorId) => {
    const text = byAnchor.get(anchorId);
    if (text === undefined) throw new Error(`chunk plan 引用了不存在的 paragraph anchor：${anchorId}`);
    return { anchorId, text };
  });
}

function placeholderRequest(prepared: PreparedBook, chunk: ChapterChunkPlan["chunks"][number], runId: string): ChapterChunkRequest {
  return createChapterChunkRequest({
    schemaVersion: 1,
    runId,
    bookKey: prepared.manifest.bookKey,
    chapterKey: chunk.chapterKey,
    chunkKey: chunk.chunkKey,
    digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
    generationDecisionHash: PLACEHOLDER_HASH,
    previousAnchorId: chunk.previousAnchorId,
    nextAnchorId: chunk.nextAnchorId,
    paragraphs: paragraphsForChunk(prepared, chunk),
  });
}

async function prepareBooks(analysisRoot: string, books: readonly ChapterAnalysisBook[]): Promise<PreparedBook[]> {
  const prepared: PreparedBook[] = [];
  for (const book of [...books].sort((left, right) => left.bookKey.localeCompare(right.bookKey))) {
    const files = await readBookPackageFiles(book.packageDir);
    if (files.manifest.bookKey !== book.bookKey) throw new Error(`Book Package key mismatch: ${book.bookKey}`);
    const fullPlan = buildChapterChunkPlan({
      manifest: files.manifest,
      chapters: files.chapters,
      paragraphs: files.paragraphs,
      anchors: files.anchors,
    });
    const affected = book.affectedChapterKeys ? new Set(book.affectedChapterKeys) : null;
    const chunks = affected ? fullPlan.chunks.filter((chunk) => affected.has(chunk.chapterKey)) : fullPlan.chunks;
    const plan = { ...fullPlan, chunks, chunkPlanHash: computeChapterChunkPlanHash(chunks) };
    const bookAnalysisRoot = join(analysisRoot, book.bookKey);
    await mkdir(bookAnalysisRoot, { recursive: true });
    await writeFile(join(bookAnalysisRoot, "chunk-plan.json"), canonicalJsonFile(plan), "utf8");
    prepared.push({ manifest: files.manifest, packageDir: book.packageDir, plan, paragraphs: files.paragraphs });
  }
  return prepared;
}

export async function prepareChapterAnalysis(
  workspaceRoot: string,
  runId: string,
  books: readonly ChapterAnalysisBook[],
): Promise<{ readonly analysisRoot: string; readonly affectedChapters: readonly { readonly bookKey: string; readonly chapterKeys: readonly string[] }[]; readonly manifest: ChapterTransferManifest }> {
  const root = resolve(workspaceRoot);
  const analysisRoot = join(root, ".work/collections", runId, "chapter-analysis");
  const prepared = await prepareBooks(analysisRoot, books);
  const manifest = buildChapterTransferManifest(prepared.flatMap((book) => {
    const chapters = new Map<string, ChapterChunkPlan["chunks"][number][]>();
    for (const chunk of book.plan.chunks) {
      const current = chapters.get(chunk.chapterKey) ?? [];
      current.push(chunk);
      chapters.set(chunk.chapterKey, current);
    }
    return Array.from(chapters.entries()).map(([chapterKey, chunks]) => {
      const plan = { ...book.plan, chunks };
      const sourceTextUtf8Bytes = book.paragraphs
        .filter((paragraph) => paragraph.chapterKey === chapterKey)
        .reduce((sum, paragraph) => sum + Buffer.byteLength(paragraph.text, "utf8"), 0);
      const transferUtf8Bytes = chunks.reduce((sum, chunk) => sum + Buffer.byteLength(canonicalJsonFile(placeholderRequest(book, chunk, runId)), "utf8"), 0);
      return { bookKey: book.manifest.bookKey, chapterKey, plan, sourceTextUtf8Bytes, transferUtf8Bytes };
    });
  }));
  return {
    analysisRoot,
    affectedChapters: prepared.map((book) => ({
      bookKey: book.manifest.bookKey,
      chapterKeys: [...new Set(book.plan.chunks.map((chunk) => chunk.chapterKey))].sort(),
    })),
    manifest,
  };
}

export async function materializeChapterChunkRequests(
  workspaceRoot: string,
  runId: string,
  analysisRoot: string,
  books: readonly ChapterAnalysisBook[],
  decision: GenerationDecision,
  options: {
    /** Stable fault-injection boundary used by Task 15 crash/resume tests. */
    readonly onStep?: (label: string) => void | Promise<void>;
  } = {},
): Promise<void> {
  const stagingRoot = join(analysisRoot, `.requests-${randomUUID()}`);
  try {
    for (const book of [...books].sort((left, right) => left.bookKey.localeCompare(right.bookKey))) {
      const files = await readBookPackageFiles(book.packageDir);
      const plan = JSON.parse(await readFile(join(analysisRoot, book.bookKey, "chunk-plan.json"), "utf8")) as ChapterChunkPlan;
      const byAnchor = new Map(files.paragraphs.map((paragraph) => [paragraph.anchorId, paragraph.text]));
      const stagingChunks = join(stagingRoot, book.bookKey, "chunks");
      await mkdir(stagingChunks, { recursive: true });
      for (const chunk of plan.chunks) {
        const request = createChapterChunkRequest({
          schemaVersion: 1,
          runId,
          bookKey: book.bookKey,
          chapterKey: chunk.chapterKey,
          chunkKey: chunk.chunkKey,
          digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
          generationDecisionHash: hashCanonical(decision),
          previousAnchorId: chunk.previousAnchorId,
          nextAnchorId: chunk.nextAnchorId,
          paragraphs: chunk.paragraphAnchorIds.map((anchorId) => {
            const text = byAnchor.get(anchorId);
            if (text === undefined) throw new Error(`chunk plan 引用了不存在的 paragraph anchor：${anchorId}`);
            return { anchorId, text };
          }),
        });
        await writeFile(join(stagingChunks, `${chunk.chunkKey}-request.json`), canonicalJsonFile(request), "utf8");
        await options.onStep?.(`request:${book.bookKey}:${chunk.chunkKey}:written`);
      }
    }
    await options.onStep?.("requests_staged");
    for (const book of [...books].sort((left, right) => left.bookKey.localeCompare(right.bookKey))) {
      const finalChunks = join(analysisRoot, book.bookKey, "chunks");
      await rm(finalChunks, { recursive: true, force: true });
      await rename(join(stagingRoot, book.bookKey, "chunks"), finalChunks);
      await options.onStep?.(`request-book:${book.bookKey}:promoted`);
    }
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}
