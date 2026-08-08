import { describe, expect, it } from "vitest";
import { CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT, DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";
import {
  CHAPTER_COMPLETION_MAX_UTF8_BYTES,
  chapterChunkCompletionSchema,
  parseBoundedChapterChunkCompletionJson,
  validateChapterChunkCompletion,
} from "./completion.js";
import { createChapterChunkRequest } from "./request.js";

const sha = (seed: string) => `sha256:${"0123456789abcdef"[seed.charCodeAt(0) % 16]!.repeat(64)}`;

function baseRequest() {
  return createChapterChunkRequest({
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
  });
}

function baseCompletion(request: ReturnType<typeof baseRequest>, overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    runId: request.runId,
    bookKey: request.bookKey,
    chapterKey: request.chapterKey,
    chunkKey: request.chunkKey,
    requestHash: request.requestHash,
    receipt: {
      generationDecisionHash: sha("g"),
      executionMode: "local",
      provider: null,
      model: "local-test-model",
      promptContractFingerprint: CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT,
      configurationHash: sha("h"),
    },
    candidates: [
      {
        candidateKey: "anchoring",
        category: "concept",
        title: "锚定效应",
        statement: "第一个报价会锚定谈判范围。",
        evidenceAnchorIds: ["pa_000001"],
      },
    ],
    ...overrides,
  };
}

describe("chapterChunkCompletionSchema", () => {
  it("accepts a well-formed local completion", () => {
    const request = baseRequest();
    expect(chapterChunkCompletionSchema.safeParse(baseCompletion(request)).success).toBe(true);
  });

  it("rejects duplicate candidateKey values", () => {
    const request = baseRequest();
    const completion = baseCompletion(request);
    (completion.candidates as unknown[]).push({ ...completion.candidates[0]! });
    expect(chapterChunkCompletionSchema.safeParse(completion).success).toBe(false);
  });

  it("rejects a remote completion with a null provider", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, {
      receipt: { ...baseCompletion(request).receipt, executionMode: "remote", provider: null },
    });
    expect(chapterChunkCompletionSchema.safeParse(completion).success).toBe(false);
  });

  it("accepts more than 64 candidates as a rejection (max 64)", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, {
      candidates: Array.from({ length: 65 }, (_, i) => ({
        candidateKey: `c${i}`,
        category: "concept",
        title: "t",
        statement: "s",
        evidenceAnchorIds: ["pa_000001"],
      })),
    });
    expect(chapterChunkCompletionSchema.safeParse(completion).success).toBe(false);
  });

  it("accepts exactly 64 candidates", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, {
      candidates: Array.from({ length: 64 }, (_, i) => ({
        candidateKey: `c${i}`,
        category: "concept",
        title: "t",
        statement: "s",
        evidenceAnchorIds: ["pa_000001"],
      })),
    });
    expect(chapterChunkCompletionSchema.safeParse(completion).success).toBe(true);
  });

  it("rejects duplicate evidenceAnchorIds within one candidate", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, {
      candidates: [{ ...baseCompletion(request).candidates[0]!, evidenceAnchorIds: ["pa_000001", "pa_000001"] }],
    });
    expect(chapterChunkCompletionSchema.safeParse(completion).success).toBe(false);
  });

  it("rejects a method candidate with duplicate nested limitationKey values", () => {
    const request = baseRequest();
    const method = {
      candidateKey: "m1",
      category: "method",
      title: "方法",
      statement: "陈述。",
      whenToUse: "何时使用。",
      how: ["步骤一"],
      whyItWorks: "为什么有效。",
      limitations: [
        { limitationKey: "l1", statement: "限制一。", evidenceAnchorIds: ["pa_000001"] },
        { limitationKey: "l1", statement: "限制二。", evidenceAnchorIds: ["pa_000001"] },
      ],
      evidenceAnchorIds: ["pa_000001"],
    };
    const completion = baseCompletion(request, { candidates: [method] });
    expect(chapterChunkCompletionSchema.safeParse(completion).success).toBe(false);
  });

  it("accepts a well-formed method candidate with distinct nested limitationKeys", () => {
    const request = baseRequest();
    const method = {
      candidateKey: "m1",
      category: "method",
      title: "方法",
      statement: "陈述。",
      whenToUse: "何时使用。",
      how: ["步骤一"],
      whyItWorks: "为什么有效。",
      limitations: [
        { limitationKey: "l1", statement: "限制一。", evidenceAnchorIds: ["pa_000001"] },
        { limitationKey: "l2", statement: "限制二。", evidenceAnchorIds: ["pa_000001"] },
      ],
      evidenceAnchorIds: ["pa_000001"],
    };
    const completion = baseCompletion(request, { candidates: [method] });
    expect(chapterChunkCompletionSchema.safeParse(completion).success).toBe(true);
  });

  it("rejects an unrecognized promptContractFingerprint", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, {
      receipt: { ...baseCompletion(request).receipt, promptContractFingerprint: sha("z") },
    });
    expect(chapterChunkCompletionSchema.safeParse(completion).success).toBe(false);
  });
});

describe("validateChapterChunkCompletion", () => {
  it("accepts a completion correctly bound to its request", () => {
    const request = baseRequest();
    const completion = validateChapterChunkCompletion(baseCompletion(request), request);
    expect(completion.requestHash).toBe(request.requestHash);
  });

  it("rejects a completion for a different runId", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, { runId: "01911111-1111-7111-8111-111111111112" });
    expect(() => validateChapterChunkCompletion(completion, request)).toThrow(/not bound/);
  });

  it("rejects a completion for a different chunkKey", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, { chunkKey: "ch01--002" });
    expect(() => validateChapterChunkCompletion(completion, request)).toThrow(/not bound/);
  });

  it("rejects a completion carrying a stale requestHash", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, { requestHash: sha("z") });
    expect(() => validateChapterChunkCompletion(completion, request)).toThrow(/not bound/);
  });

  it("rejects a candidate whose evidence anchor falls outside the requested chunk", () => {
    const request = baseRequest();
    const completion = baseCompletion(request, {
      candidates: [{ ...baseCompletion(request).candidates[0]!, evidenceAnchorIds: ["pa_outside_chunk"] }],
    });
    expect(() => validateChapterChunkCompletion(completion, request)).toThrow(/outside its chunk/);
  });

  it("rejects a method's nested limitation evidence anchor outside the requested chunk", () => {
    const request = baseRequest();
    const method = {
      candidateKey: "m1",
      category: "method",
      title: "方法",
      statement: "陈述。",
      whenToUse: "何时使用。",
      how: ["步骤一"],
      whyItWorks: "为什么有效。",
      limitations: [{ limitationKey: "l1", statement: "限制一。", evidenceAnchorIds: ["pa_outside_chunk"] }],
      evidenceAnchorIds: ["pa_000001"],
    };
    const completion = baseCompletion(request, { candidates: [method] });
    expect(() => validateChapterChunkCompletion(completion, request)).toThrow(/outside its chunk/);
  });
});

describe("parseBoundedChapterChunkCompletionJson", () => {
  it("parses a well-formed JSON string", () => {
    expect(parseBoundedChapterChunkCompletionJson('{"a":1}')).toEqual({ a: 1 });
  });

  it(`accepts a file at exactly ${CHAPTER_COMPLETION_MAX_UTF8_BYTES} UTF-8 bytes`, () => {
    const prefix = '{"a":1,"pad":"';
    const suffix = '"}';
    const padLen = CHAPTER_COMPLETION_MAX_UTF8_BYTES - Buffer.byteLength(prefix + suffix, "utf8");
    const padded = prefix + "x".repeat(padLen) + suffix;
    expect(Buffer.byteLength(padded, "utf8")).toBe(CHAPTER_COMPLETION_MAX_UTF8_BYTES);
    expect(() => parseBoundedChapterChunkCompletionJson(padded)).not.toThrow();
  });

  it(`rejects a file at ${CHAPTER_COMPLETION_MAX_UTF8_BYTES + 1} UTF-8 bytes before JSON.parse runs`, () => {
    // Deliberately malformed JSON (no closing quote/brace): if the size check ran after
    // parsing this would fail with a JSON syntax error instead of the expected size message.
    const prefix = '{"a":1,"pad":"';
    const padLen = CHAPTER_COMPLETION_MAX_UTF8_BYTES + 1 - Buffer.byteLength(prefix, "utf8");
    const padded = prefix + "x".repeat(padLen);
    expect(Buffer.byteLength(padded, "utf8")).toBe(CHAPTER_COMPLETION_MAX_UTF8_BYTES + 1);
    expect(() => parseBoundedChapterChunkCompletionJson(padded)).toThrow(
      new RegExp(`exceeds ${CHAPTER_COMPLETION_MAX_UTF8_BYTES} UTF-8 bytes`),
    );
  });
});
