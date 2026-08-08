import { z } from "zod";
import {
  chapterKeySchema,
  countUnicodeScalarsV1,
  MAX_PARAGRAPH_UNICODE_SCALARS,
  MAX_PARAGRAPH_UTF8_BYTES,
  sha256Schema,
  utf8ByteLengthV1,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";
import { ChapterInputOversizeError } from "./types.js";

export const CHAPTER_REQUEST_MAX_UTF8_BYTES = 131_072;

const requestParagraphSchema = z.object({ anchorId: z.string().min(1), text: z.string().min(1) }).strict();
export const chapterChunkRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1),
    bookKey: z.string().min(1),
    chapterKey: chapterKeySchema,
    chunkKey: z.string().min(1),
    digestContractFingerprint: sha256Schema,
    generationDecisionHash: sha256Schema,
    previousAnchorId: z.string().min(1).nullable(),
    nextAnchorId: z.string().min(1).nullable(),
    paragraphs: z.array(requestParagraphSchema).min(1).max(96),
    requestHash: sha256Schema,
  })
  .strict();

export type ChapterChunkRequest = z.infer<typeof chapterChunkRequestSchema>;

export type RequestParagraph = z.infer<typeof requestParagraphSchema>;

export function createChapterChunkRequest(
  input: Omit<ChapterChunkRequest, "requestHash">,
): ChapterChunkRequest {
  const parsed = chapterChunkRequestSchema.omit({ requestHash: true }).parse(input);
  for (const paragraph of parsed.paragraphs) {
    const scalarCount = countUnicodeScalarsV1(paragraph.text);
    const byteCount = utf8ByteLengthV1(paragraph.text);
    if (scalarCount > MAX_PARAGRAPH_UNICODE_SCALARS) {
      throw new ChapterInputOversizeError(
        parsed.bookKey,
        parsed.chapterKey,
        paragraph.anchorId,
        scalarCount,
        MAX_PARAGRAPH_UNICODE_SCALARS,
        "unicode_scalars",
      );
    }
    if (byteCount > MAX_PARAGRAPH_UTF8_BYTES) {
      throw new ChapterInputOversizeError(
        parsed.bookKey,
        parsed.chapterKey,
        paragraph.anchorId,
        byteCount,
        MAX_PARAGRAPH_UTF8_BYTES,
        "utf8_bytes",
      );
    }
  }
  const requestHash = hashCanonical(parsed);
  const result = { ...parsed, requestHash };
  const encodedBytes = new TextEncoder().encode(canonicalJsonFile(result)).byteLength;
  if (encodedBytes > CHAPTER_REQUEST_MAX_UTF8_BYTES) {
    const first = parsed.paragraphs[0]!;
    throw new ChapterInputOversizeError(
      parsed.bookKey,
      parsed.chapterKey,
      first.anchorId,
      encodedBytes,
      CHAPTER_REQUEST_MAX_UTF8_BYTES,
      "utf8_bytes",
    );
  }
  return chapterChunkRequestSchema.parse(result);
}

export function assertChapterRequestHash(request: ChapterChunkRequest): void {
  const { requestHash, ...payload } = request;
  if (hashCanonical(payload) !== requestHash) throw new Error("ChapterChunkRequest requestHash mismatch");
  if (request.digestContractFingerprint !== DIGEST_CONTRACT_FINGERPRINT) {
    throw new Error("ChapterChunkRequest digest contract fingerprint mismatch");
  }
}
