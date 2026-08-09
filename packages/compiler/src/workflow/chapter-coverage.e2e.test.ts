import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AnchorsFile, ChapterDigestsLock } from "@bkg/schema";
import { afterEach, describe, expect, it } from "vitest";
import { DIGEST_CONTRACT_FINGERPRINT } from "../chapter-analysis/contract.js";
import {
  computeChapterChunkPlanHash,
  computeChapterChunkPlannerFingerprint,
} from "../chapter-analysis/chunk-plan.js";
import { planChapterReuse } from "../chapter-analysis/reuse.js";
import type { ChapterChunkPlan } from "../chapter-analysis/types.js";
import { chapterContentHash } from "../curation/load-chapter-digests.js";
import { pruneRemovedChapterDigests } from "./update-coordinator.js";

const sha = (seed: string) => `sha256:${createHash("sha256").update(seed).digest("hex")}`;
let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

const anchors: AnchorsFile = {
  bookKey: "alpha",
  anchors: ["ch01", "ch02", "ch03"].map((chapterKey, index) => ({
    anchorId: `pa_00000${index + 1}`,
    chapterKey,
    paragraphOrder: 1,
    textHash: sha(String(index + 1)),
    spineHref: `${chapterKey}.xhtml`,
    fragment: null,
    occurrenceIndexAmongSameHash: 0,
    previousHash: null,
    nextHash: null,
  })),
};

function plan(chapterKeys: readonly string[]): ChapterChunkPlan {
  const chunks = chapterKeys.map((chapterKey, index) => ({
    bookKey: "alpha",
    chapterKey,
    ordinal: 1,
    chunkKey: `${chapterKey}--001`,
    firstAnchorId: anchors.anchors[index]!.anchorId,
    lastAnchorId: anchors.anchors[index]!.anchorId,
    previousAnchorId: null,
    nextAnchorId: null,
    paragraphCount: 1,
    unicodeScalarCount: 8,
    utf8ByteCount: 24,
    paragraphAnchorIds: [anchors.anchors[index]!.anchorId],
    paragraphTextHashes: [anchors.anchors[index]!.textHash],
  }));
  return {
    plannerVersion: "chapter-chunk-planner-1",
    textUnitContract: "unicode-scalar-v1",
    targetUnicodeScalars: 12_000,
    maxParagraphs: 96,
    maxParagraphUnicodeScalars: 12_000,
    maxParagraphUtf8Bytes: 36_000,
    chunks,
    chunkPlanHash: sha("p"),
  };
}

function lockFor(currentPlan: ChapterChunkPlan): ChapterDigestsLock {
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
      chunkCompletions: [{
        chunkKey: chunk.chunkKey,
        requestHash: sha("r"),
        completionHash: sha("c"),
      }],
      mergeReceiptHash: sha("m"),
      digestHash: sha(chunk.chapterKey),
      sourceRefs: [`source-${chunk.chapterKey}`],
      promotedNodeRefs: [],
    })),
  };
}

describe("incremental chapter coverage workflow", () => {
  it("requests only a changed chapter and keeps unrelated Digest bytes reusable", async () => {
    const original = plan(["ch01", "ch02", "ch03"]);
    const lock = lockFor(original);
    const changed = {
      ...original,
      chunks: original.chunks.map((chunk) =>
        chunk.chapterKey === "ch02" ? { ...chunk, paragraphTextHashes: [sha("changed")] } : chunk,
      ),
    };

    expect(planChapterReuse(changed, anchors, lock)).toEqual({
      affectedChapterKeys: ["ch02"],
      reusableChapterKeys: ["ch01", "ch03"],
      removedChapterKeys: [],
    });
  });

  it("removes retired chapter artifacts without rewriting surviving Digests", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-chapter-coverage-e2e-"));
    const digestRoot = join(root, "books/alpha/chapter-digests");
    await mkdir(digestRoot, { recursive: true });
    const digestBytes = new Map([
      ["ch01", "bookKey: alpha\nchapterKey: ch01\n"],
      ["ch02", "bookKey: alpha\nchapterKey: ch02\n"],
      ["ch03", "bookKey: alpha\nchapterKey: ch03\n"],
    ]);
    await Promise.all(
      [...digestBytes].map(([chapterKey, bytes]) => writeFile(join(digestRoot, `${chapterKey}.yaml`), bytes, "utf8")),
    );
    await writeFile(
      join(root, "books/alpha/chapter-digests.lock.json"),
      `${JSON.stringify(lockFor(plan(["ch01", "ch02", "ch03"])))}\n`,
      "utf8",
    );

    await pruneRemovedChapterDigests(root, new Map([["alpha", ["ch03"]]]));

    expect(await readFile(join(digestRoot, "ch01.yaml"), "utf8")).toBe(digestBytes.get("ch01"));
    expect(await readFile(join(digestRoot, "ch02.yaml"), "utf8")).toBe(digestBytes.get("ch02"));
    await expect(readFile(join(digestRoot, "ch03.yaml"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    const persisted = JSON.parse(await readFile(join(root, "books/alpha/chapter-digests.lock.json"), "utf8")) as ChapterDigestsLock;
    expect(persisted.entries.map((entry) => entry.chapterKey)).toEqual(["ch01", "ch02"]);
  });

  it("invalidates every affected chapter when the Digest contract drifts", () => {
    const current = plan(["ch01", "ch02", "ch03"]);
    const currentLock = lockFor(current);
    const stale: ChapterDigestsLock = {
      ...currentLock,
      entries: currentLock.entries.map((entry) => ({ ...entry, digestContractFingerprint: sha("old") })),
    };

    expect(planChapterReuse(current, anchors, stale)).toEqual({
      affectedChapterKeys: ["ch01", "ch02", "ch03"],
      reusableChapterKeys: [],
      removedChapterKeys: [],
    });
  });
});
