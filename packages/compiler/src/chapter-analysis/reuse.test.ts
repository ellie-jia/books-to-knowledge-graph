import { describe, expect, it } from "vitest";
import type { AnchorsFile, ChapterDigestsLock } from "@bkg/schema";
import { chapterContentHash } from "../curation/load-chapter-digests.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";
import {
  computeChapterChunkPlanHash,
  computeChapterChunkPlannerFingerprint,
} from "./chunk-plan.js";
import { planChapterReuse } from "./reuse.js";
import type { ChapterChunkPlan } from "./types.js";

const sha = (seed: string) => `sha256:${seed.repeat(64).slice(0, 64)}`;
const anchors: AnchorsFile = {
  bookKey: "alpha",
  anchors: [
    { anchorId: "pa_000001", chapterKey: "ch01", paragraphOrder: 1, textHash: sha("a"), documentRef: "ch01.xhtml", sourcePosition: { kind: "epub", href: "ch01.xhtml", fragment: null }, occurrenceIndexAmongSameHash: 0, previousHash: null, nextHash: null },
    { anchorId: "pa_000002", chapterKey: "ch02", paragraphOrder: 1, textHash: sha("b"), documentRef: "ch02.xhtml", sourcePosition: { kind: "epub", href: "ch02.xhtml", fragment: null }, occurrenceIndexAmongSameHash: 0, previousHash: null, nextHash: null },
  ],
};
const plan: ChapterChunkPlan = {
  plannerVersion: "chapter-chunk-planner-1",
  textUnitContract: "unicode-scalar-v1",
  targetUnicodeScalars: 12_000,
  maxParagraphs: 96,
  maxParagraphUnicodeScalars: 12_000,
  maxParagraphUtf8Bytes: 36_000,
  chunks: [
    { bookKey: "alpha", chapterKey: "ch01", ordinal: 1, chunkKey: "ch01--001", firstAnchorId: "pa_000001", lastAnchorId: "pa_000001", previousAnchorId: null, nextAnchorId: null, paragraphCount: 1, unicodeScalarCount: 10, utf8ByteCount: 30, paragraphAnchorIds: ["pa_000001"], paragraphTextHashes: [sha("a")] },
    { bookKey: "alpha", chapterKey: "ch02", ordinal: 1, chunkKey: "ch02--001", firstAnchorId: "pa_000002", lastAnchorId: "pa_000002", previousAnchorId: null, nextAnchorId: null, paragraphCount: 1, unicodeScalarCount: 10, utf8ByteCount: 30, paragraphAnchorIds: ["pa_000002"], paragraphTextHashes: [sha("b")] },
  ],
  chunkPlanHash: sha("c"),
};

function lockFor(currentPlan = plan): ChapterDigestsLock {
  const plannerFingerprint = computeChapterChunkPlannerFingerprint(currentPlan);
  return {
    schemaVersion: 2,
    bookKey: "alpha",
    entries: currentPlan.chunks.map((chunk) => ({
      chapterKey: chunk.chapterKey,
      chapterContentHash: chapterContentHash({ anchors: anchors.anchors, chapterKey: chunk.chapterKey }),
      plannerFingerprint,
      digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
      chunkPlanHash: computeChapterChunkPlanHash([chunk]),
      chunkCount: 1,
      chunkCompletions: [{ chunkKey: chunk.chunkKey, requestHash: sha("d"), completionHash: sha("e") }],
      mergeReceiptHash: sha("f"),
      digestHash: sha("1"),
      sourceRefs: ["source"],
      promotedNodeRefs: [],
    })),
  };
}

describe("planChapterReuse", () => {
  it("reuses unchanged chapters and selects only a content-changed chapter", () => {
    expect(planChapterReuse(plan, anchors, lockFor())).toEqual({
      affectedChapterKeys: [], reusableChapterKeys: ["ch01", "ch02"], removedChapterKeys: [],
    });
    const changed = { ...plan, chunks: plan.chunks.map((chunk) => chunk.chapterKey === "ch02" ? { ...chunk, paragraphTextHashes: [sha("9")] } : chunk) };
    expect(planChapterReuse(changed, anchors, lockFor()).affectedChapterKeys).toEqual(["ch02"]);
  });

  it("forces fresh work for contract drift and reports removed chapter keys", () => {
    const stale = lockFor();
    stale.entries[0] = { ...stale.entries[0]!, digestContractFingerprint: sha("8") };
    expect(planChapterReuse(plan, anchors, stale).affectedChapterKeys).toEqual(["ch01"]);

    const onlyFirst = { ...plan, chunks: [plan.chunks[0]!] };
    expect(planChapterReuse(onlyFirst, anchors, lockFor()).removedChapterKeys).toEqual(["ch02"]);
  });
});
