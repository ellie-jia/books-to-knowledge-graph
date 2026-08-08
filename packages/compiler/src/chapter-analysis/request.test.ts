import { describe, expect, it } from "vitest";
import { hashCanonical } from "../fingerprint.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";
import { assertChapterRequestHash, createChapterChunkRequest, type ChapterChunkRequest } from "./request.js";
import { ChapterInputOversizeError } from "./types.js";

const sha = (seed: string) => `sha256:${"0123456789abcdef"[seed.charCodeAt(0) % 16]!.repeat(64)}`;

function baseInput(overrides: Partial<Omit<ChapterChunkRequest, "requestHash">> = {}): Omit<ChapterChunkRequest, "requestHash"> {
  return {
    schemaVersion: 1,
    runId: "01911111-1111-7111-8111-111111111111",
    bookKey: "advantage",
    chapterKey: "ch01",
    chunkKey: "ch01--001",
    digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
    generationDecisionHash: sha("g"),
    previousAnchorId: null,
    nextAnchorId: null,
    paragraphs: [{ anchorId: "pa_000001", text: "占位正文。" }],
    ...overrides,
  };
}

describe("createChapterChunkRequest", () => {
  it("creates a valid request with a matching requestHash", () => {
    const request = createChapterChunkRequest(baseInput());
    expect(request.requestHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(() => assertChapterRequestHash(request)).not.toThrow();
  });

  it("is deterministic — identical input produces an identical requestHash", () => {
    const a = createChapterChunkRequest(baseInput());
    const b = createChapterChunkRequest(baseInput());
    expect(a.requestHash).toBe(b.requestHash);
  });

  it("produces no text field outside paragraphs — only paragraphs carry text", () => {
    const request = createChapterChunkRequest(baseInput());
    const { paragraphs: _paragraphs, ...rest } = request;
    expect(JSON.stringify(rest)).not.toContain("占位正文");
  });

  it("rejects more than 96 paragraphs", () => {
    const paragraphs = Array.from({ length: 97 }, (_, i) => ({ anchorId: `pa_${i}`, text: "x" }));
    expect(() => createChapterChunkRequest(baseInput({ paragraphs }))).toThrow();
  });

  it("accepts exactly 96 paragraphs", () => {
    const paragraphs = Array.from({ length: 96 }, (_, i) => ({ anchorId: `pa_${i}`, text: "x" }));
    expect(() => createChapterChunkRequest(baseInput({ paragraphs }))).not.toThrow();
  });

  it("accepts a paragraph at exactly 12,000 Unicode scalars", () => {
    const paragraphs = [{ anchorId: "pa_000001", text: "x".repeat(12_000) }];
    expect(() => createChapterChunkRequest(baseInput({ paragraphs }))).not.toThrow();
  });

  it("rejects a paragraph at 12,001 Unicode scalars with a typed oversize error", () => {
    const paragraphs = [{ anchorId: "pa_000001", text: "x".repeat(12_001) }];
    let caught: unknown;
    try {
      createChapterChunkRequest(baseInput({ paragraphs }));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ChapterInputOversizeError);
    expect((caught as ChapterInputOversizeError).unit).toBe("unicode_scalars");
    expect((caught as ChapterInputOversizeError).measured).toBe(12_001);
  });

  it("rejects a paragraph at 36,001 UTF-8 bytes while staying below the scalar cap", () => {
    const text = `${"\u{1F600}".repeat(9_000)}x`; // 9,001 scalars, 36,001 bytes
    let caught: unknown;
    try {
      createChapterChunkRequest(baseInput({ paragraphs: [{ anchorId: "pa_000001", text }] }));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ChapterInputOversizeError);
    expect((caught as ChapterInputOversizeError).unit).toBe("utf8_bytes");
    expect((caught as ChapterInputOversizeError).measured).toBe(36_001);
  });

  it("rejects a handcrafted lone UTF-16 surrogate", () => {
    expect(() => createChapterChunkRequest(baseInput({ paragraphs: [{ anchorId: "pa_000001", text: "\uD800" }] }))).toThrow();
  });

  it("rejects a request whose canonical JSON file exceeds 131,072 UTF-8 bytes", () => {
    // 96 paragraphs near the per-paragraph max keeps scalar/byte-per-paragraph caps
    // satisfied while pushing the total serialized request over the request-file cap.
    const paragraphs = Array.from({ length: 96 }, (_, i) => ({ anchorId: `pa_${String(i).padStart(6, "0")}`, text: "x".repeat(2_000) }));
    expect(() => createChapterChunkRequest(baseInput({ paragraphs }))).toThrow(ChapterInputOversizeError);
  });

  it("rejects an empty paragraphs array", () => {
    expect(() => createChapterChunkRequest(baseInput({ paragraphs: [] }))).toThrow();
  });
});

describe("assertChapterRequestHash", () => {
  it("rejects a tampered requestHash", () => {
    const request = createChapterChunkRequest(baseInput());
    const tampered = { ...request, requestHash: sha("z") };
    expect(() => assertChapterRequestHash(tampered)).toThrow(/requestHash mismatch/);
  });

  it("rejects a stale digestContractFingerprint even with a self-consistent hash", () => {
    const request = createChapterChunkRequest(baseInput());
    const stale = { ...request, digestContractFingerprint: sha("q") };
    // requestHash must still match its own (stale) payload to isolate the fingerprint check
    const { requestHash: _old, ...payload } = stale;
    const restamped = { ...stale, requestHash: hashCanonical(payload) };
    expect(() => assertChapterRequestHash(restamped)).toThrow(/digest contract fingerprint mismatch/);
  });
});
