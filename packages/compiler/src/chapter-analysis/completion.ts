import { z } from "zod";
import { countGraphemes, chapterKeySchema, sha256Schema } from "@bkg/schema";
import { assertChapterRequestHash, type ChapterChunkRequest } from "./request.js";
import { CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT, DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";

const bounded = (max: number) =>
  z.string().min(1).refine((value) => countGraphemes(value) <= max, `文本不超过 ${max} 个 grapheme`);
const evidenceSchema = z
  .array(z.string().min(1))
  .min(1)
  .max(64)
  .refine((values) => new Set(values).size === values.length, "evidenceAnchorIds 不得重复");
const rootCandidate = z
  .object({
    candidateKey: bounded(160),
    category: z.enum(["concept", "mechanism"]),
    title: bounded(160),
    statement: bounded(1_200),
    evidenceAnchorIds: evidenceSchema,
  })
  .strict();
const statementCandidate = z
  .object({
    candidateKey: bounded(160),
    category: z.enum(["condition", "limitation"]),
    statement: bounded(1_200),
    evidenceAnchorIds: evidenceSchema,
  })
  .strict();
const methodCandidate = z
  .object({
    candidateKey: bounded(160),
    category: z.literal("method"),
    title: bounded(160),
    statement: bounded(1_200),
    whenToUse: bounded(800),
    how: z.array(bounded(500)).min(1).max(12),
    whyItWorks: bounded(800),
    limitations: z.array(z.object({
      limitationKey: bounded(160),
      statement: bounded(500),
      evidenceAnchorIds: evidenceSchema,
    }).strict()).max(8),
    evidenceAnchorIds: evidenceSchema,
  })
  .strict();

export const chapterChunkCompletionSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1),
    bookKey: z.string().min(1),
    chapterKey: chapterKeySchema,
    chunkKey: z.string().min(1),
    requestHash: sha256Schema,
    receipt: z.object({
      generationDecisionHash: sha256Schema,
      executionMode: z.enum(["local", "remote"]),
      provider: bounded(160).nullable(),
      model: bounded(160),
      promptContractFingerprint: z.literal(CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT),
      configurationHash: sha256Schema,
    }).strict(),
    candidates: z.array(z.union([rootCandidate, statementCandidate, methodCandidate])).max(64),
  })
  .strict()
  .superRefine((completion, ctx) => {
    const keys = completion.candidates.map((candidate) => candidate.candidateKey);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["candidates"], message: "candidateKey 不得重复" });
    }
    if (completion.receipt.provider === null && completion.receipt.executionMode === "remote") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["receipt", "provider"], message: "remote completion requires provider" });
    }
    for (const [index, candidate] of completion.candidates.entries()) {
      if (candidate.category !== "method") continue;
      const limitationKeys = candidate.limitations.map((limitation) => limitation.limitationKey);
      if (new Set(limitationKeys).size !== limitationKeys.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["candidates", index, "limitations"],
          message: "limitationKey 在同一 method 内不得重复",
        });
      }
    }
  });

export type ChapterChunkCompletion = z.infer<typeof chapterChunkCompletionSchema>;

export const CHAPTER_COMPLETION_MAX_UTF8_BYTES = 262_144;

/** Rejects an oversized completion file before `JSON.parse()` ever runs. */
export function parseBoundedChapterChunkCompletionJson(raw: string): unknown {
  const byteLength = Buffer.byteLength(raw, "utf8");
  if (byteLength > CHAPTER_COMPLETION_MAX_UTF8_BYTES) {
    throw new Error(`chapter chunk completion exceeds ${CHAPTER_COMPLETION_MAX_UTF8_BYTES} UTF-8 bytes`);
  }
  return JSON.parse(raw) as unknown;
}

export function validateChapterChunkCompletion(
  completion: unknown,
  request: ChapterChunkRequest,
): ChapterChunkCompletion {
  const parsed = chapterChunkCompletionSchema.parse(completion);
  assertChapterRequestHash(request);
  if (
    parsed.runId !== request.runId ||
    parsed.bookKey !== request.bookKey ||
    parsed.chapterKey !== request.chapterKey ||
    parsed.chunkKey !== request.chunkKey ||
    parsed.requestHash !== request.requestHash
  ) {
    throw new Error("ChapterChunkCompletion is not bound to the requested chunk");
  }
  const anchors = new Set(request.paragraphs.map((paragraph) => paragraph.anchorId));
  for (const candidate of parsed.candidates) {
    if (candidate.evidenceAnchorIds.some((anchorId) => !anchors.has(anchorId))) {
      throw new Error(`candidate ${candidate.candidateKey} references an anchor outside its chunk`);
    }
    if (candidate.category === "method") {
      for (const limitation of candidate.limitations) {
        if (limitation.evidenceAnchorIds.some((anchorId) => !anchors.has(anchorId))) {
          throw new Error(`method limitation ${limitation.limitationKey} references an anchor outside its chunk`);
        }
      }
    }
  }
  if (request.digestContractFingerprint !== DIGEST_CONTRACT_FINGERPRINT) {
    throw new Error("completion request uses an unsupported Digest contract");
  }
  return parsed;
}
