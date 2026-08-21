import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AnchorsFile, ChapterDigestsLock, GenerationDecision } from "@bkg/schema";
import { afterEach, describe, expect, it } from "vitest";
import { DIGEST_CONTRACT_FINGERPRINT } from "../chapter-analysis/contract.js";
import { buildChapterChangeSet, type ChapterSnapshot } from "../chapter-analysis/change-set.js";
import {
  computeChapterChunkPlanHash,
  computeChapterChunkPlannerFingerprint,
} from "../chapter-analysis/chunk-plan.js";
import { planChapterReuse } from "../chapter-analysis/reuse.js";
import {
  materializeChapterChunkRequests,
  prepareChapterAnalysis,
} from "../chapter-analysis/materialize.js";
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
    documentRef: `${chapterKey}.xhtml`,
    sourcePosition: { kind: "epub" as const, href: `${chapterKey}.xhtml`, fragment: null },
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

function lockFor(currentPlan: ChapterChunkPlan, currentAnchors: AnchorsFile = anchors): ChapterDigestsLock {
  const plannerFingerprint = computeChapterChunkPlannerFingerprint(currentPlan);
  return {
    schemaVersion: 2,
    bookKey: "alpha",
    entries: currentPlan.chunks.map((chunk) => ({
      chapterKey: chunk.chapterKey,
      chapterContentHash: chapterContentHash({ anchors: currentAnchors.anchors, chapterKey: chunk.chapterKey }),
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

function oneChapterPlan(chapterKey: string, anchorId: string, textHash: string): ChapterChunkPlan {
  return {
    ...plan([]),
    chunks: [{
      bookKey: "alpha",
      chapterKey,
      ordinal: 1,
      chunkKey: `${chapterKey}--001`,
      firstAnchorId: anchorId,
      lastAnchorId: anchorId,
      previousAnchorId: null,
      nextAnchorId: null,
      paragraphCount: 1,
      unicodeScalarCount: 8,
      utf8ByteCount: 24,
      paragraphAnchorIds: [anchorId],
      paragraphTextHashes: [textHash],
    }],
  };
}

function snapshot(
  chapterKey: string,
  contentHash: string,
  proofSeed = chapterKey,
): ChapterSnapshot {
  return {
    chapterKey,
    contentHash,
    plannerFingerprint: "planner",
    chunkPlanHash: sha(`plan:${proofSeed}`),
    digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
    chunkCompletions: [{
      chunkKey: `${chapterKey}--001`,
      requestHash: sha(`request:${proofSeed}`),
      completionHash: sha(`completion:${proofSeed}`),
    }],
    mergeReceiptHash: sha(`merge:${proofSeed}`),
    digestHash: sha(`digest:${proofSeed}`),
    sourceIdentityHash: sha(`source:${proofSeed}`),
  };
}

const localDecision = (requestHash: string): GenerationDecision => ({
  bookKeys: ["contract-book"],
  collectionName: "Chapter coverage crash test",
  skillName: "chapter-coverage-crash-test",
  skillOutputPath: ".agents/skills/chapter-coverage-crash-test",
  purpose: "synthesis",
  depth: "study",
  executionMode: "local",
  provider: null,
  remoteContentConsent: null,
  chapterTransferEstimate: null, curationTransferEstimate: null,
  requestHash,
  presentationHash: requestHash,
  presentationRevision: 0,
});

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
    const identityBytes = '{"bookKey":"alpha","items":{}}\n';
    const unrelatedCollectionBytes = "id: unrelated\nbookKeys:\n  - beta\n";
    await writeFile(join(root, "books/alpha/identity.lock.json"), identityBytes, "utf8");
    await mkdir(join(root, "collections/unrelated"), { recursive: true });
    await writeFile(join(root, "collections/unrelated/collection.yaml"), unrelatedCollectionBytes, "utf8");

    await pruneRemovedChapterDigests(root, new Map([["alpha", ["ch03"]]]));

    expect(await readFile(join(digestRoot, "ch01.yaml"), "utf8")).toBe(digestBytes.get("ch01"));
    expect(await readFile(join(digestRoot, "ch02.yaml"), "utf8")).toBe(digestBytes.get("ch02"));
    await expect(readFile(join(digestRoot, "ch03.yaml"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    const persisted = JSON.parse(await readFile(join(root, "books/alpha/chapter-digests.lock.json"), "utf8")) as ChapterDigestsLock;
    expect(persisted.entries.map((entry) => entry.chapterKey)).toEqual(["ch01", "ch02"]);
    expect(await readFile(join(root, "books/alpha/identity.lock.json"), "utf8")).toBe(identityBytes);
    expect(await readFile(join(root, "collections/unrelated/collection.yaml"), "utf8")).toBe(unrelatedCollectionBytes);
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

  it("rebuilds a unique chapter-key rename under the new key without reusing old private proof hashes", () => {
    const previous = [snapshot("old-key", sha("same-content"), "old-proof")];
    const current = [snapshot("new-key", sha("same-content"), "new-proof")];

    const result = buildChapterChangeSet(previous, current);

    expect(result.changes).toEqual([{
      chapterKey: "new-key",
      previousChapterKey: "old-key",
      kind: "renamed",
      rebuildRequired: true,
      reuseDigest: false,
    }]);
    expect(result.affectedChapterKeys).toEqual(["new-key"]);
    expect(result.reusableChapterKeys).toEqual([]);
    expect(current[0]!.chunkCompletions).not.toEqual(previous[0]!.chunkCompletions);
    expect(current[0]!.mergeReceiptHash).not.toBe(previous[0]!.mergeReceiptHash);

    const anchorId = "pa_rename000001";
    const textHash = sha("same paragraph");
    const oldAnchors: AnchorsFile = {
      bookKey: "alpha",
      anchors: [{
        anchorId,
        chapterKey: "old-key",
        paragraphOrder: 1,
        textHash,
        documentRef: "old.xhtml",
        sourcePosition: { kind: "epub" as const, href: "old.xhtml", fragment: null },
        occurrenceIndexAmongSameHash: 0,
        previousHash: null,
        nextHash: null,
      }],
    };
    const newAnchors: AnchorsFile = {
      ...oldAnchors,
      anchors: oldAnchors.anchors.map((anchor) => ({
        ...anchor,
        chapterKey: "new-key",
        documentRef: "new.xhtml",
        sourcePosition: { kind: "epub" as const, href: "new.xhtml", fragment: null },
      })),
    };
    const renameReusePlan = planChapterReuse(
      oneChapterPlan("new-key", anchorId, textHash),
      newAnchors,
      lockFor(oneChapterPlan("old-key", anchorId, textHash), oldAnchors),
    );
    expect(renameReusePlan).toEqual({
      affectedChapterKeys: ["new-key"],
      reusableChapterKeys: [],
      removedChapterKeys: ["old-key"],
    });
  });

  it("treats ambiguous chapter identities as sorted remove+add work and keeps stable-key reorders reusable", () => {
    const sameContent = sha("same-content");
    const ambiguous = buildChapterChangeSet(
      [snapshot("old", sameContent)],
      [snapshot("new-b", sameContent), snapshot("new-a", sameContent)],
    );
    expect(ambiguous.changes.map((change) => [change.chapterKey, change.kind])).toEqual([
      ["new-a", "added"],
      ["new-b", "added"],
      ["old", "removed"],
    ]);
    expect(ambiguous.affectedChapterKeys).toEqual(["new-a", "new-b"]);

    const reorderedWithAddition = buildChapterChangeSet(
      [snapshot("ch01", sha("one")), snapshot("ch02", sha("two"))],
      [snapshot("ch02", sha("two")), snapshot("ch03", sha("three")), snapshot("ch01", sha("one"))],
    );
    expect(reorderedWithAddition.changes.map((change) => [change.chapterKey, change.kind])).toEqual([
      ["ch01", "unchanged"],
      ["ch02", "unchanged"],
      ["ch03", "added"],
    ]);
    expect(reorderedWithAddition.reusableChapterKeys).toEqual(["ch01", "ch02"]);
    expect(reorderedWithAddition.affectedChapterKeys).toEqual(["ch03"]);
  });

  it("keeps the previous complete request set after a staging crash and replaces it deterministically on resume", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-chapter-request-crash-"));
    const packageDir = join(root, "compiled/books/contract-book");
    await mkdir(join(root, "compiled/books"), { recursive: true });
    await cp(join(process.cwd(), "fixtures/book-package/contract"), packageDir, { recursive: true });
    const runId = `run_${"9".repeat(32)}`;
    const books = [{ bookKey: "contract-book", packageDir }] as const;
    const prepared = await prepareChapterAnalysis(root, runId, books);
    const firstDecision = localDecision(sha("first-decision"));
    await materializeChapterChunkRequests(root, runId, prepared.analysisRoot, books, firstDecision);

    const chunksRoot = join(prepared.analysisRoot, "contract-book/chunks");
    const beforeNames = (await readdir(chunksRoot)).sort();
    const before = await Promise.all(beforeNames.map((name) => readFile(join(chunksRoot, name), "utf8")));
    const secondDecision = localDecision(sha("second-decision"));
    await expect(materializeChapterChunkRequests(
      root,
      runId,
      prepared.analysisRoot,
      books,
      secondDecision,
      {
        onStep(label) {
          if (label.includes(":written")) throw new Error("injected request staging crash");
        },
      },
    )).rejects.toThrow("injected request staging crash");

    expect((await readdir(chunksRoot)).sort()).toEqual(beforeNames);
    expect(await Promise.all(beforeNames.map((name) => readFile(join(chunksRoot, name), "utf8")))).toEqual(before);
    expect((await readdir(prepared.analysisRoot)).filter((name) => name.startsWith(".requests-"))).toEqual([]);

    await materializeChapterChunkRequests(root, runId, prepared.analysisRoot, books, secondDecision);
    const after = await Promise.all(beforeNames.map((name) => readFile(join(chunksRoot, name), "utf8")));
    expect(after).not.toEqual(before);
    expect((await readdir(prepared.analysisRoot)).filter((name) => name.startsWith(".requests-"))).toEqual([]);
  });
});
