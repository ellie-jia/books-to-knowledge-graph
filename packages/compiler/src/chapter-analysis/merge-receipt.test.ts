import { describe, expect, it } from "vitest";
import { CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT, DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";
import type { ChapterChunkCompletion } from "./completion.js";
import {
  chapterMergeReceiptSchema,
  evidenceAnchorIdsFor,
  MAX_MERGE_RECEIPT_UTF8_BYTES,
  parseBoundedChapterMergeReceiptJson,
  validateChapterMergeReceiptAgainstCompletions,
  type ChapterMergeReceipt,
} from "./merge-receipt.js";

const sha = (seed: string) => `sha256:${"0123456789abcdef"[seed.charCodeAt(0) % 16]!.repeat(64)}`;
const RUN_ID = "01911111-1111-7111-8111-111111111111";

function completionWith(overrides: Partial<ChapterChunkCompletion> = {}): ChapterChunkCompletion {
  return {
    schemaVersion: 1,
    runId: RUN_ID,
    bookKey: "advantage",
    chapterKey: "ch01",
    chunkKey: "ch01--001",
    requestHash: sha("r"),
    receipt: {
      generationDecisionHash: sha("g"),
      executionMode: "local",
      provider: null,
      model: "local-test-model",
      promptContractFingerprint: CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT,
      configurationHash: sha("h"),
    },
    candidates: [
      { candidateKey: "anchoring", category: "concept", title: "锚定", statement: "占位。", evidenceAnchorIds: ["pa_000001"] },
      {
        candidateKey: "opening-high",
        category: "method",
        title: "狮子大开口",
        statement: "占位。",
        whenToUse: "占位。",
        how: ["占位步骤"],
        whyItWorks: "占位。",
        evidenceAnchorIds: ["pa_000002"],
        limitations: [{ limitationKey: "risk", statement: "占位限制。", evidenceAnchorIds: ["pa_000003"] }],
      },
    ],
    ...overrides,
  };
}

function fullyDisposedReceipt(overrides: Partial<ChapterMergeReceipt> = {}): ChapterMergeReceipt {
  return {
    schemaVersion: 1,
    runId: RUN_ID,
    bookKey: "advantage",
    chapterKey: "ch01",
    digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
    summaryCandidateRefs: [{ chunkKey: "ch01--001", candidateKey: "anchoring", subKey: null }],
    units: [
      { semanticKey: "anchoring", category: "concept", candidateRefs: [{ chunkKey: "ch01--001", candidateKey: "anchoring", subKey: null }] },
      { semanticKey: "opening-high", category: "method", candidateRefs: [{ chunkKey: "ch01--001", candidateKey: "opening-high", subKey: null }] },
      { semanticKey: "opening-high-risk", category: "limitation", candidateRefs: [{ chunkKey: "ch01--001", candidateKey: "opening-high", subKey: "risk" }] },
    ],
    discardedCandidates: [],
    ...overrides,
  };
}

describe("chapterMergeReceiptSchema", () => {
  it("accepts a fully-disposed receipt", () => {
    expect(chapterMergeReceiptSchema.safeParse(fullyDisposedReceipt()).success).toBe(true);
  });

  it("rejects unsorted units", () => {
    const receipt = fullyDisposedReceipt();
    const reversed = { ...receipt, units: [...receipt.units].reverse() };
    expect(chapterMergeReceiptSchema.safeParse(reversed).success).toBe(false);
  });

  it("rejects a duplicate unit semanticKey", () => {
    const receipt = fullyDisposedReceipt();
    const duplicated = { ...receipt, units: [receipt.units[0]!, receipt.units[0]!] };
    expect(chapterMergeReceiptSchema.safeParse(duplicated).success).toBe(false);
  });

  it("rejects a candidate discarded and adopted at the same time", () => {
    const receipt = fullyDisposedReceipt();
    const conflicting = {
      ...receipt,
      discardedCandidates: [{ candidateRef: receipt.units[0]!.candidateRefs[0]!, reason: "重复计入的候选。" }],
    };
    expect(chapterMergeReceiptSchema.safeParse(conflicting).success).toBe(false);
  });

  it("rejects duplicate discardedCandidates entries", () => {
    const receipt = fullyDisposedReceipt();
    const dup = {
      ...receipt,
      units: [],
      discardedCandidates: [
        { candidateRef: { chunkKey: "ch01--001", candidateKey: "x", subKey: null }, reason: "占位。" },
        { candidateRef: { chunkKey: "ch01--001", candidateKey: "x", subKey: null }, reason: "占位。" },
      ],
    };
    expect(chapterMergeReceiptSchema.safeParse(dup).success).toBe(false);
  });

  it("rejects summaryCandidateRefs that reference a non-adopted candidate", () => {
    const receipt = fullyDisposedReceipt({
      summaryCandidateRefs: [{ chunkKey: "ch01--001", candidateKey: "never-adopted", subKey: null }],
    });
    expect(chapterMergeReceiptSchema.safeParse(receipt).success).toBe(false);
  });

  it("accepts summaryCandidateRefs repeating an adopted candidate for provenance only", () => {
    const receipt = fullyDisposedReceipt({
      summaryCandidateRefs: [
        { chunkKey: "ch01--001", candidateKey: "anchoring", subKey: null },
        { chunkKey: "ch01--001", candidateKey: "opening-high", subKey: null },
      ],
    });
    expect(chapterMergeReceiptSchema.safeParse(receipt).success).toBe(true);
  });

  describe("collection limits", () => {
    it("accepts exactly 32 summaryCandidateRefs and rejects 33", () => {
      const receipt = fullyDisposedReceipt();
      const refs32 = Array.from({ length: 32 }, () => receipt.units[0]!.candidateRefs[0]!);
      expect(chapterMergeReceiptSchema.safeParse({ ...receipt, summaryCandidateRefs: refs32 }).success).toBe(true);
      const refs33 = Array.from({ length: 33 }, () => receipt.units[0]!.candidateRefs[0]!);
      expect(chapterMergeReceiptSchema.safeParse({ ...receipt, summaryCandidateRefs: refs33 }).success).toBe(false);
    });

    it("rejects more than 16 candidateRefs in one unit", () => {
      const receipt = fullyDisposedReceipt();
      const tooMany = {
        ...receipt.units[0]!,
        candidateRefs: Array.from({ length: 17 }, (_, i) => ({ chunkKey: "ch01--001", candidateKey: `c${i}`, subKey: null })),
      };
      expect(chapterMergeReceiptSchema.safeParse({ ...receipt, units: [tooMany] }).success).toBe(false);
    });

    it("rejects a discard reason over 500 graphemes", () => {
      const receipt = fullyDisposedReceipt({ units: [] });
      const bad = {
        ...receipt,
        discardedCandidates: [
          { candidateRef: { chunkKey: "ch01--001", candidateKey: "x", subKey: null }, reason: "字".repeat(501) },
        ],
      };
      expect(chapterMergeReceiptSchema.safeParse(bad).success).toBe(false);
    });
  });
});

describe("pre-parse byte boundary", () => {
  it(`accepts a file at exactly ${MAX_MERGE_RECEIPT_UTF8_BYTES} bytes`, () => {
    const prefix = '{"a":1,"pad":"';
    const suffix = '"}';
    const padLen = MAX_MERGE_RECEIPT_UTF8_BYTES - Buffer.byteLength(prefix + suffix, "utf8");
    const padded = prefix + "x".repeat(padLen) + suffix;
    expect(Buffer.byteLength(padded, "utf8")).toBe(MAX_MERGE_RECEIPT_UTF8_BYTES);
    expect(() => parseBoundedChapterMergeReceiptJson(padded)).not.toThrow();
  });

  it(`rejects a file at ${MAX_MERGE_RECEIPT_UTF8_BYTES + 1} bytes before JSON.parse runs`, () => {
    const prefix = '{"a":1,"pad":"';
    const padLen = MAX_MERGE_RECEIPT_UTF8_BYTES + 1 - Buffer.byteLength(prefix, "utf8");
    const padded = prefix + "x".repeat(padLen); // unterminated on purpose
    expect(Buffer.byteLength(padded, "utf8")).toBe(MAX_MERGE_RECEIPT_UTF8_BYTES + 1);
    expect(() => parseBoundedChapterMergeReceiptJson(padded)).toThrow(new RegExp(`exceeds ${MAX_MERGE_RECEIPT_UTF8_BYTES} UTF-8 bytes`));
  });
});

describe("validateChapterMergeReceiptAgainstCompletions", () => {
  it("accepts a fully-disposed receipt matching its completions", () => {
    expect(() => validateChapterMergeReceiptAgainstCompletions(fullyDisposedReceipt(), [completionWith()])).not.toThrow();
  });

  it("rejects a receipt referencing a candidate absent from any completion", () => {
    const receipt = fullyDisposedReceipt({
      units: [{ semanticKey: "ghost", category: "concept", candidateRefs: [{ chunkKey: "ch01--001", candidateKey: "does-not-exist", subKey: null }] }],
      discardedCandidates: [
        { candidateRef: { chunkKey: "ch01--001", candidateKey: "anchoring", subKey: null }, reason: "占位。" },
        { candidateRef: { chunkKey: "ch01--001", candidateKey: "opening-high", subKey: null }, reason: "占位。" },
        { candidateRef: { chunkKey: "ch01--001", candidateKey: "opening-high", subKey: "risk" }, reason: "占位。" },
      ],
    });
    expect(() => validateChapterMergeReceiptAgainstCompletions(receipt, [completionWith()])).toThrow(/absent from any completion/);
  });

  it("rejects a unit whose declared category does not match the underlying candidate's category", () => {
    const receipt = fullyDisposedReceipt();
    const mismatched = {
      ...receipt,
      units: receipt.units.map((unit) => (unit.semanticKey === "anchoring" ? { ...unit, category: "mechanism" as const } : unit)),
    };
    expect(() => validateChapterMergeReceiptAgainstCompletions(mismatched, [completionWith()])).toThrow(/declares category/);
  });

  it("requires every atomic origin (method root AND each nested limitation) to be disposed of", () => {
    // Drops the "opening-high-risk" unit entirely, so the method's nested limitation
    // candidate is never adopted or discarded — must be rejected.
    const receipt = fullyDisposedReceipt({
      units: fullyDisposedReceipt().units.filter((unit) => unit.semanticKey !== "opening-high-risk"),
    });
    expect(() => validateChapterMergeReceiptAgainstCompletions(receipt, [completionWith()])).toThrow(/missing disposition/);
  });

  it("accepts a candidate that is explicitly discarded instead of adopted", () => {
    const receipt = fullyDisposedReceipt({
      units: fullyDisposedReceipt().units.filter((unit) => unit.semanticKey === "anchoring"),
      discardedCandidates: [
        { candidateRef: { chunkKey: "ch01--001", candidateKey: "opening-high", subKey: null }, reason: "本章未采纳该方法。" },
        { candidateRef: { chunkKey: "ch01--001", candidateKey: "opening-high", subKey: "risk" }, reason: "根候选未采纳，限制一并丢弃。" },
      ],
    });
    expect(() => validateChapterMergeReceiptAgainstCompletions(receipt, [completionWith()])).not.toThrow();
  });

  it("rejects a completion bound to a different chapter", () => {
    const otherChapterCompletion = completionWith({ chapterKey: "ch02" });
    expect(() => validateChapterMergeReceiptAgainstCompletions(fullyDisposedReceipt(), [otherChapterCompletion])).toThrow(/not bound to this chapter/);
  });
});

describe("evidenceAnchorIdsFor", () => {
  it("returns the union of evidence anchors for the given refs, sorted and deduplicated", () => {
    const completions = [completionWith()];
    const anchorIds = evidenceAnchorIdsFor(
      [
        { chunkKey: "ch01--001", candidateKey: "anchoring", subKey: null },
        { chunkKey: "ch01--001", candidateKey: "opening-high", subKey: "risk" },
      ],
      completions,
    );
    expect(anchorIds).toEqual(["pa_000001", "pa_000003"]);
  });

  it("throws when asked to resolve evidence for a candidate absent from the completions", () => {
    expect(() =>
      evidenceAnchorIdsFor([{ chunkKey: "ch01--001", candidateKey: "nope", subKey: null }], [completionWith()]),
    ).toThrow(/cannot resolve evidence/);
  });
});
