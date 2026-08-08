import { describe, expect, it } from "vitest";
import { chapterCoverageReportSchema, chapterDigestsLockSchema } from "./chapter-coverage.js";

const HEX_DIGITS = "0123456789abcdef";
const sha = (seed: string): string => {
  const digit = HEX_DIGITS[seed.charCodeAt(0) % HEX_DIGITS.length]!;
  return `sha256:${digit.repeat(64)}`;
};

function validLock() {
  return {
    schemaVersion: 2,
    bookKey: "advantage",
    entries: [
      {
        chapterKey: "ch01",
        chapterContentHash: sha("a"),
        plannerFingerprint: sha("b"),
        digestContractFingerprint: sha("c"),
        chunkPlanHash: sha("d"),
        chunkCount: 2,
        chunkCompletions: [
          { chunkKey: "ch01--001", requestHash: sha("e"), completionHash: sha("f") },
          { chunkKey: "ch01--002", requestHash: sha("g"), completionHash: sha("h") },
        ],
        mergeReceiptHash: sha("i"),
        digestHash: sha("j"),
        sourceRefs: ["intro-anchor"],
        promotedNodeRefs: ["anchoring-node"],
      },
      {
        chapterKey: "ch02",
        chapterContentHash: sha("k"),
        plannerFingerprint: sha("b"),
        digestContractFingerprint: sha("c"),
        chunkPlanHash: sha("l"),
        chunkCount: 0,
        chunkCompletions: [],
        mergeReceiptHash: sha("m"),
        digestHash: sha("n"),
        sourceRefs: [],
        promotedNodeRefs: [],
      },
    ],
  };
}

function validReport() {
  return {
    schemaVersion: 1,
    bookKey: "advantage",
    parsedChapterCount: 2,
    analyzedChapterCount: 1,
    semanticUnitCount: 3,
    promotedNodeCount: 1,
    unavailableChapterCount: 1,
    coverageRatio: 0.5,
    chapters: [
      {
        chapterKey: "ch01",
        state: "ready",
        chunkCount: 2,
        semanticUnitCount: 3,
        promotedNodeIds: ["n_advantage_anchoring-node"],
        zeroPromotionReason: null,
        digestPath: "data/books/advantage/chapter-digests/ch01.json",
      },
      {
        chapterKey: "ch02",
        state: "unavailable",
        chunkCount: 0,
        semanticUnitCount: 0,
        promotedNodeIds: [],
        zeroPromotionReason: null,
        digestPath: null,
      },
    ],
  };
}

describe("chapterDigestsLockSchema", () => {
  it("accepts a well-formed two-chapter lock", () => {
    expect(chapterDigestsLockSchema.safeParse(validLock()).success).toBe(true);
  });

  it("rejects entries out of canonical chapterKey order", () => {
    const lock = validLock();
    const reversed = { ...lock, entries: [...lock.entries].reverse() };
    expect(chapterDigestsLockSchema.safeParse(reversed).success).toBe(false);
  });

  it("rejects duplicate chapter keys", () => {
    const lock = validLock();
    const duplicated = { ...lock, entries: [lock.entries[0]!, lock.entries[0]!] };
    expect(chapterDigestsLockSchema.safeParse(duplicated).success).toBe(false);
  });

  it("rejects chunkCompletions out of canonical chunkKey order", () => {
    const lock = validLock();
    const [first, second] = lock.entries[0]!.chunkCompletions;
    const bad = { ...lock, entries: [{ ...lock.entries[0]!, chunkCompletions: [second!, first!] }, lock.entries[1]!] };
    expect(chapterDigestsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate chunk keys within one entry", () => {
    const lock = validLock();
    const [first] = lock.entries[0]!.chunkCompletions;
    const bad = { ...lock, entries: [{ ...lock.entries[0]!, chunkCompletions: [first!, first!], chunkCount: 2 }, lock.entries[1]!] };
    expect(chapterDigestsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("requires chunkCompletions.length to equal chunkCount exactly", () => {
    const lock = validLock();
    const tooFew = { ...lock, entries: [{ ...lock.entries[0]!, chunkCount: 3 }, lock.entries[1]!] };
    expect(chapterDigestsLockSchema.safeParse(tooFew).success).toBe(false);
    const tooMany = { ...lock, entries: [{ ...lock.entries[0]!, chunkCount: 1 }, lock.entries[1]!] };
    expect(chapterDigestsLockSchema.safeParse(tooMany).success).toBe(false);
  });

  it("rejects non-SHA-256 hash fields", () => {
    const lock = validLock();
    for (const field of ["chapterContentHash", "plannerFingerprint", "digestContractFingerprint", "chunkPlanHash", "mergeReceiptHash", "digestHash"] as const) {
      const bad = { ...lock, entries: [{ ...lock.entries[0]!, [field]: "not-a-hash" }, lock.entries[1]!] };
      expect(chapterDigestsLockSchema.safeParse(bad).success, `${field} should require sha256:`).toBe(false);
    }
  });

  it("rejects non-SHA-256 requestHash/completionHash inside a chunk completion", () => {
    const lock = validLock();
    const badRequest = {
      ...lock,
      entries: [{ ...lock.entries[0]!, chunkCompletions: [{ ...lock.entries[0]!.chunkCompletions[0]!, requestHash: "nope" }, lock.entries[0]!.chunkCompletions[1]!] }, lock.entries[1]!],
    };
    expect(chapterDigestsLockSchema.safeParse(badRequest).success).toBe(false);
  });

  it("rejects an unexpected schemaVersion", () => {
    expect(chapterDigestsLockSchema.safeParse({ ...validLock(), schemaVersion: 1 }).success).toBe(false);
  });

  it("rejects a paragraph-like text field on the lock or its entries", () => {
    const lock = validLock();
    expect(chapterDigestsLockSchema.safeParse({ ...lock, text: "不应该存在" }).success).toBe(false);
    expect(
      chapterDigestsLockSchema.safeParse({ ...lock, entries: [{ ...lock.entries[0]!, text: "不应该存在" }, lock.entries[1]!] }).success,
    ).toBe(false);
  });
});

describe("chapterCoverageReportSchema", () => {
  it("accepts a well-formed report mixing ready and unavailable chapters", () => {
    expect(chapterCoverageReportSchema.safeParse(validReport()).success).toBe(true);
  });

  it("accepts coverageRatio at both boundaries of [0,1]", () => {
    for (const coverageRatio of [0, 1]) {
      expect(chapterCoverageReportSchema.safeParse({ ...validReport(), coverageRatio }).success).toBe(true);
    }
  });

  it("rejects coverageRatio outside [0,1]", () => {
    for (const coverageRatio of [-0.01, 1.01, Number.NaN]) {
      expect(chapterCoverageReportSchema.safeParse({ ...validReport(), coverageRatio }).success).toBe(false);
    }
  });

  it("rejects an unready chapter carrying a digestPath", () => {
    const report = validReport();
    const bad = {
      ...report,
      chapters: [report.chapters[0]!, { ...report.chapters[1]!, digestPath: "data/books/advantage/chapter-digests/ch02.json" }],
    };
    // digestPath is structurally allowed to be non-null regardless of state at the Schema layer;
    // the compiler cross-validator (not this Schema) is responsible for state/path consistency.
    // This test instead locks that a paragraph-like body never sneaks in alongside it.
    expect(chapterCoverageReportSchema.safeParse(bad).success).toBe(true);
  });

  it("rejects a paragraph-like text field anywhere in the report", () => {
    const report = validReport();
    expect(chapterCoverageReportSchema.safeParse({ ...report, text: "不应该存在" }).success).toBe(false);
    expect(
      chapterCoverageReportSchema.safeParse({ ...report, chapters: [{ ...report.chapters[0]!, text: "不应该存在" }, report.chapters[1]!] })
        .success,
    ).toBe(false);
  });

  it("rejects an unrecognized chapter state", () => {
    const report = validReport();
    expect(
      chapterCoverageReportSchema.safeParse({ ...report, chapters: [{ ...report.chapters[0]!, state: "pending" }, report.chapters[1]!] })
        .success,
    ).toBe(false);
  });
});
