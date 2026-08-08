import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";

const positiveSafeInt = z.number().int().safe().positive();
const graphemeBounded = (max: number) =>
  z.string().trim().min(1).refine((value) => countGraphemes(value) <= max, `不超过 ${max} 个 grapheme`);

export const chapterTransferManifestSchema = z
  .object({
    schemaVersion: z.literal(2),
    requestLimits: z.object({
      maxRequestUtf8Bytes: z.literal(131_072),
      maxParagraphsPerChunk: z.literal(96),
      maxParagraphUnicodeScalars: z.literal(12_000),
      maxParagraphUtf8Bytes: z.literal(36_000),
      maxCompletionUtf8BytesPerChunk: z.literal(262_144),
    }).strict(),
    inputTokenEstimateMethod: z.literal("ceil_transfer_utf8_bytes_div_3"),
    outputTokenEstimateMethod: z.literal("chunks_times_2048_target"),
    outputTokenCeilingMethod: z.literal("chunks_times_completion_utf8_byte_cap"),
    books: z.array(z.object({
      bookKey: semanticKeySchema,
      chapters: z.array(z.object({
        chapterKey: z.string().min(1),
        chunkCount: positiveSafeInt,
        paragraphCount: positiveSafeInt,
        sourceTextUtf8Bytes: positiveSafeInt,
        transferUtf8Bytes: positiveSafeInt,
        estimatedInputTokens: positiveSafeInt,
        estimatedOutputTokens: positiveSafeInt,
        maxOutputTokens: positiveSafeInt,
      }).strict()).min(1),
    }).strict()).min(1),
    totals: z.object({
      bookCount: positiveSafeInt,
      chapterCount: positiveSafeInt,
      chunkCount: positiveSafeInt,
      paragraphCount: positiveSafeInt,
      sourceTextUtf8Bytes: positiveSafeInt,
      transferUtf8Bytes: positiveSafeInt,
      estimatedInputTokens: positiveSafeInt,
      estimatedOutputTokens: positiveSafeInt,
      maxOutputTokens: positiveSafeInt,
    }).strict(),
  })
  .strict();

export const chapterTransferEstimateSchema = z.object({
  requestHash: sha256Schema,
  provider: graphemeBounded(160),
  model: graphemeBounded(160),
  estimatedInputTokens: positiveSafeInt,
  estimatedOutputTokens: positiveSafeInt,
  estimateMethod: graphemeBounded(500),
}).strict();

export type ChapterTransferManifest = z.infer<typeof chapterTransferManifestSchema>;
export type ChapterTransferEstimate = z.infer<typeof chapterTransferEstimateSchema>;
