import { describe, expect, it } from "vitest";
import { buildChapterChangeSet, type ChapterSnapshot } from "./change-set.js";

function chapter(chapterKey: string, contentHash = chapterKey, overrides: Partial<ChapterSnapshot> = {}): ChapterSnapshot {
  return {
    chapterKey,
    contentHash,
    plannerFingerprint: "planner",
    chunkPlanHash: "plan",
    digestContractFingerprint: "contract",
    chunkCompletions: [{ chunkKey: `${chapterKey}/chunk-1`, requestHash: "request", completionHash: "completion" }],
    mergeReceiptHash: "merge",
    digestHash: "digest",
    sourceIdentityHash: "source",
    ...overrides,
  };
}

describe("buildChapterChangeSet", () => {
  it("reuses only an exact proof-compatible unchanged chapter", () => {
    const result = buildChapterChangeSet([chapter("ch01")], [chapter("ch01")]);
    expect(result.changes).toEqual([
      { chapterKey: "ch01", previousChapterKey: "ch01", kind: "unchanged", rebuildRequired: false, reuseDigest: true },
    ]);
  });

  it("rebuilds when planner, completion or source identity changes", () => {
    const result = buildChapterChangeSet(
      [chapter("ch01")],
      [chapter("ch01", "ch01", { plannerFingerprint: "new-planner" })],
    );
    expect(result.affectedChapterKeys).toEqual(["ch01"]);
    expect(result.reusableChapterKeys).toEqual([]);
    expect(result.changes[0]!.kind).toBe("modified");
  });

  it("pairs a unique content-identical key change as a rebuild-required rename", () => {
    const result = buildChapterChangeSet([chapter("old-key", "same")], [chapter("new-key", "same")]);
    expect(result.changes).toEqual([
      { chapterKey: "new-key", previousChapterKey: "old-key", kind: "renamed", rebuildRequired: true, reuseDigest: false },
    ]);
  });

  it("falls back to independent add/remove for ambiguous content identity", () => {
    const result = buildChapterChangeSet(
      [chapter("old-a", "same"), chapter("old-b", "same")],
      [chapter("new", "same")],
    );
    expect(result.changes.map((change) => [change.chapterKey, change.kind])).toEqual([
      ["new", "added"],
      ["old-a", "removed"],
      ["old-b", "removed"],
    ]);
  });

  it("never pairs one previous chapter to multiple current chapters with identical content", () => {
    const result = buildChapterChangeSet(
      [chapter("old", "same")],
      [chapter("new-a", "same"), chapter("new-b", "same")],
    );
    expect(result.changes.map((change) => [change.chapterKey, change.previousChapterKey, change.kind])).toEqual([
      ["new-a", null, "added"],
      ["new-b", null, "added"],
      ["old", "old", "removed"],
    ]);
    expect(result.affectedChapterKeys).toEqual(["new-a", "new-b"]);
    expect(result.reusableChapterKeys).toEqual([]);
  });

  it("marks a wholly new chapter as added with no previous pairing at all", () => {
    const result = buildChapterChangeSet([chapter("ch01")], [chapter("ch01"), chapter("ch02")]);
    expect(result.changes).toEqual([
      { chapterKey: "ch01", previousChapterKey: "ch01", kind: "unchanged", rebuildRequired: false, reuseDigest: true },
      { chapterKey: "ch02", previousChapterKey: null, kind: "added", rebuildRequired: true, reuseDigest: false },
    ]);
    expect(result.affectedChapterKeys).toEqual(["ch02"]);
  });

  it("marks a dropped chapter as removed without inventing a rename", () => {
    const result = buildChapterChangeSet([chapter("ch01"), chapter("ch02")], [chapter("ch01")]);
    expect(result.changes).toEqual([
      { chapterKey: "ch01", previousChapterKey: "ch01", kind: "unchanged", rebuildRequired: false, reuseDigest: true },
      { chapterKey: "ch02", previousChapterKey: "ch02", kind: "removed", rebuildRequired: false, reuseDigest: false },
    ]);
  });

  it("produces the same sorted result regardless of input array order (order-independent)", () => {
    const forward = buildChapterChangeSet(
      [chapter("ch01"), chapter("ch02"), chapter("ch03")],
      [chapter("ch01"), chapter("ch02"), chapter("ch03")],
    );
    const shuffled = buildChapterChangeSet(
      [chapter("ch03"), chapter("ch01"), chapter("ch02")],
      [chapter("ch02"), chapter("ch03"), chapter("ch01")],
    );
    expect(shuffled).toEqual(forward);
    expect(forward.changes.map((c) => c.chapterKey)).toEqual(["ch01", "ch02", "ch03"]);
  });

  it("keeps an unchanged chapter reusable even when its key position reorders (anchor-stable content, stable key)", () => {
    const result = buildChapterChangeSet(
      [chapter("ch01"), chapter("ch02")],
      [chapter("ch02"), chapter("ch01")],
    );
    expect(result.changes.every((c) => c.kind === "unchanged" && c.reuseDigest)).toBe(true);
  });
});
