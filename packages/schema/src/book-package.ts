import { z } from "zod";
import { createHash } from "node:crypto";
import { anchorIdSchema } from "./source.js";
import {
  chapterKeySchema,
  sha256Schema,
  sourceGranularitySchema,
  traceabilityStatusSchema,
} from "./primitives.js";
import { countUnicodeScalarsV1, utf8ByteLengthV1 } from "./unicode-scalar-contract.js";

export const BOOK_PACKAGE_SCHEMA_VERSION = 4;
export const MAX_PARAGRAPH_UNICODE_SCALARS = 12_000;
export const MAX_PARAGRAPH_UTF8_BYTES = 36_000;

/**
 * The file format a book was parsed from. Broader than `parserProfile`: a format can have
 * more than one profile over time (e.g. a future `pdf-layout-v1` alongside `pdf-text-v1`),
 * all sharing the same `sourceFormat`.
 */
export const sourceFormatSchema = z.enum(["epub", "pdf", "docx", "html", "text", "rtf", "calibre_ebook"]);
export type SourceFormat = z.infer<typeof sourceFormatSchema>;

/**
 * epub/text/html/docx currently share one Python `ParserConfig` dataclass (`config.py`) — this
 * schema reflects that real on-disk shape, not an aspiration. It's deliberately *not* collapsed
 * into a single non-discriminated shape: the day any of these formats gets its own dataclass
 * (mirroring PDF's `PdfParserConfig`), only that one member needs to change, the other three and
 * every existing manifest stay exactly as they are.
 */
function sharedFormatConfigSchema<Format extends string>(sourceFormat: Format) {
  return z
    .object({
      sourceFormat: z.literal(sourceFormat),
      unicode_normalization: z.string().min(1),
      extraction_backend: z.string().min(1),
      min_paragraph_characters: z.number().int().positive(),
      min_paragraph_count: z.number().int().positive(),
      min_body_character_count: z.number().int().positive(),
      min_nav_coverage_ratio: z.number().positive().max(1),
      min_chapter_paragraphs: z.number().int().positive(),
      max_archive_entries: z.number().int().positive(),
      max_entry_uncompressed_bytes: z.number().int().positive(),
      max_total_uncompressed_bytes: z.number().int().positive(),
      max_compression_ratio: z.number().positive(),
      text_unit_contract: z.literal("unicode-scalar-v1"),
      max_paragraph_unicode_scalars: z.literal(MAX_PARAGRAPH_UNICODE_SCALARS),
      max_paragraph_utf8_bytes: z.literal(MAX_PARAGRAPH_UTF8_BYTES),
    })
    .strict();
}

const epubFormatConfigSchema = sharedFormatConfigSchema("epub");
const textFormatConfigSchema = sharedFormatConfigSchema("text");
const htmlFormatConfigSchema = sharedFormatConfigSchema("html");
const docxFormatConfigSchema = sharedFormatConfigSchema("docx");

/**
 * PDF has its own Python `PdfParserConfig` dataclass (`config.py`) — no nav/archive-safety
 * fields (PDF isn't ZIP-based, has no nav concept), plus PDF-only untrusted-input resource
 * budgets and the blank-page-ratio eligibility threshold (Task 7).
 */
const pdfFormatConfigSchema = z
  .object({
    sourceFormat: z.literal("pdf"),
    unicode_normalization: z.string().min(1),
    extraction_backend: z.string().min(1),
    min_paragraph_characters: z.number().int().positive(),
    min_paragraph_count: z.number().int().positive(),
    min_body_character_count: z.number().int().positive(),
    min_chapter_paragraphs: z.number().int().positive(),
    text_unit_contract: z.literal("unicode-scalar-v1"),
    max_paragraph_unicode_scalars: z.literal(MAX_PARAGRAPH_UNICODE_SCALARS),
    max_paragraph_utf8_bytes: z.literal(MAX_PARAGRAPH_UTF8_BYTES),
    max_source_bytes: z.number().int().positive(),
    max_pdf_indirect_objects: z.number().int().positive(),
    max_pdf_pages: z.number().int().positive(),
    max_extracted_characters_per_page: z.number().int().positive(),
    max_extracted_characters_total: z.number().int().positive(),
    parser_timeout_seconds: z.number().int().positive(),
    max_pdf_blank_page_ratio: z.number().positive().max(1),
  })
  .strict();

export const formatConfigSchema = z.discriminatedUnion("sourceFormat", [
  epubFormatConfigSchema,
  pdfFormatConfigSchema,
  docxFormatConfigSchema,
  htmlFormatConfigSchema,
  textFormatConfigSchema,
]);

type FormatConfigDescriptor = z.infer<typeof formatConfigSchema>;

type ParserDescriptorFingerprintPayload = {
  readonly parserCodeVersion: string;
  readonly anchorSchemaVersion: number;
  readonly bookPackageSchemaVersion: number;
  readonly sourceFormat: SourceFormat;
  readonly parserProfile: string;
  readonly parserConfigHash: string;
  readonly extractionBackend: string;
  readonly formatConfig: FormatConfigDescriptor;
  readonly pythonVersion: string;
  readonly unicodeVersion: string;
};

/** Matches parser/books_to_kg/canonical.py: recursively sorted keys and compact UTF-8 JSON. */
function canonicalJson(value: unknown): string {
  if (typeof value === "number") return canonicalNumber(value);
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

/**
 * Python json uses exponent form below 1e-4 and pads a one-digit exponent
 * (`1e-07`); JavaScript's JSON.stringify uses fixed form through 1e-6 and
 * writes `1e-7`. Parser descriptors must verify after JSON has been parsed,
 * so reproduce Python's finite float spelling rather than hashing JS output.
 */
function canonicalNumber(value: number): string {
  if (!Number.isFinite(value)) throw new TypeError("canonical parser descriptor number must be finite");
  if (Object.is(value, -0)) return "-0";
  if (Number.isInteger(value)) return String(value);
  const absolute = Math.abs(value);
  if (absolute !== 0 && (absolute < 1e-4 || absolute >= 1e16)) {
    return value.toExponential().replace(/e([+-])(\d)$/, "e$10$2");
  }
  return JSON.stringify(value);
}

function sha256(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

/** The stable short config identity persisted by the Python parser. */
export function parserConfigHash(config: FormatConfigDescriptor): string {
  return `cfg_${sha256(config).slice(0, 12)}`;
}

/** Recomputes the Parser fingerprint from the complete persisted canonical payload. */
export function parserDescriptorFingerprint(payload: ParserDescriptorFingerprintPayload): string {
  return `parser_${sha256(payload).slice(0, 12)}`;
}

export const parserDescriptorSchema = z
  .object({
    parserCodeVersion: z.string().min(1),
    anchorSchemaVersion: z.number().int().positive(),
    bookPackageSchemaVersion: z.literal(4),
    sourceFormat: sourceFormatSchema,
    parserProfile: z.string().min(1),
    parserConfigHash: z.string().regex(/^cfg_[a-f0-9]+$/),
    extractionBackend: z.string().min(1),
    formatConfig: formatConfigSchema,
    pythonVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    unicodeVersion: z.string().min(1),
    parserFingerprint: z.string().min(1),
  })
  .strict()
  .superRefine((descriptor, ctx) => {
    if (descriptor.sourceFormat !== descriptor.formatConfig.sourceFormat) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["formatConfig", "sourceFormat"],
        message: "formatConfig.sourceFormat 必须与 descriptor.sourceFormat 一致",
      });
    }
    if (descriptor.extractionBackend !== descriptor.formatConfig.extraction_backend) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["extractionBackend"],
        message: "extractionBackend 必须与 formatConfig.extraction_backend 一致",
      });
    }
    if (descriptor.parserConfigHash !== parserConfigHash(descriptor.formatConfig)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parserConfigHash"],
        message: "parserConfigHash 必须由 formatConfig 的 canonical SHA-256 推导",
      });
    }
    const { parserFingerprint, ...payload } = descriptor;
    if (parserFingerprint !== parserDescriptorFingerprint(payload)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parserFingerprint"],
        message: "parserFingerprint 必须由完整 parserDescriptor canonical payload 推导",
      });
    }
  });

export const bookManifestSchema = z
  .object({
    bookKey: z.string().min(1),
    title: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    sourceFile: z.string().min(1),
    sourceSha256: sha256Schema,
    sourceFormat: sourceFormatSchema,
    parserProfile: z.string().min(1),
    parserFingerprint: z.string().min(1),
    parserDescriptor: parserDescriptorSchema,
    bookPackageSchemaVersion: z.literal(4),
    sourceGranularity: sourceGranularitySchema,
    traceabilityStatus: traceabilityStatusSchema,
    contentType: z.enum(["text", "technical"]),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    if (manifest.parserFingerprint !== manifest.parserDescriptor.parserFingerprint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parserDescriptor", "parserFingerprint"],
        message: "parserDescriptor fingerprint 必须与 manifest.parserFingerprint 一致",
      });
    }
    if (manifest.sourceFormat !== manifest.parserDescriptor.sourceFormat) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parserDescriptor", "sourceFormat"],
        message: "manifest.sourceFormat 必须与 parserDescriptor.sourceFormat 一致",
      });
    }
    if (manifest.parserProfile !== manifest.parserDescriptor.parserProfile) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parserDescriptor", "parserProfile"],
        message: "manifest.parserProfile 必须与 parserDescriptor.parserProfile 一致",
      });
    }
  });

export const chapterSchema = z
  .object({
    chapterKey: chapterKeySchema,
    title: z.string().min(1),
    order: z.number().int().positive(),
    anchorIds: z.array(anchorIdSchema).min(1, "每个规范化章节至少包含 1 个段落"),
  })
  .strict();

export const chaptersFileSchema = z
  .object({
    bookKey: z.string().min(1),
    chapters: z.array(chapterSchema).min(1),
  })
  .strict();

export const paragraphRecordSchema = z
  .object({
    anchorId: anchorIdSchema,
    chapterKey: chapterKeySchema,
    order: z.number().int().positive(),
    text: z.string().min(1),
  })
  .strict()
  .superRefine((paragraph, ctx) => {
    try {
      assertParagraphWithinBookPackageLimits(paragraph.text);
    } catch (error) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["text"], message: String(error) });
    }
  });

export function assertParagraphWithinBookPackageLimits(text: string): void {
  const scalarCount = countUnicodeScalarsV1(text);
  const byteCount = utf8ByteLengthV1(text);
  if (scalarCount > MAX_PARAGRAPH_UNICODE_SCALARS) {
    throw new Error(`paragraph exceeds ${MAX_PARAGRAPH_UNICODE_SCALARS} Unicode scalars`);
  }
  if (byteCount > MAX_PARAGRAPH_UTF8_BYTES) {
    throw new Error(`paragraph exceeds ${MAX_PARAGRAPH_UTF8_BYTES} UTF-8 bytes`);
  }
}

/**
 * Format-specific physical coordinates. Display/debug only — never part of `anchorId` — so a
 * block can move (e.g. an unrelated PDF page renumbering) without minting a new anchor.
 */
export const sourcePositionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("epub"), href: z.string().min(1), fragment: z.string().min(1).nullable() }).strict(),
  z
    .object({ kind: z.literal("pdf"), pageNumber: z.number().int().positive(), blockIndex: z.number().int().nonnegative() })
    .strict(),
  z
    .object({
      kind: z.literal("docx"),
      part: z.literal("word/document.xml"),
      blockIndex: z.number().int().nonnegative(),
      tableCell: z.string().min(1).nullable(),
    })
    .strict(),
  z
    .object({ kind: z.literal("html"), blockIndex: z.number().int().nonnegative(), domPath: z.string().min(1) })
    .strict(),
  z.object({ kind: z.literal("text"), lineStart: z.number().int().positive(), lineEnd: z.number().int().positive() }).strict(),
]);
export type SourcePosition = z.infer<typeof sourcePositionSchema>;

export const anchorRecordSchema = z
  .object({
    anchorId: anchorIdSchema,
    documentRef: z.string().min(1),
    sourcePosition: sourcePositionSchema,
    textHash: sha256Schema,
    occurrenceIndexAmongSameHash: z.number().int().nonnegative(),
    previousHash: sha256Schema.nullable(),
    nextHash: sha256Schema.nullable(),
    chapterKey: chapterKeySchema,
    paragraphOrder: z.number().int().positive(),
  })
  .strict();

export const anchorsFileSchema = z
  .object({
    bookKey: z.string().min(1),
    anchors: z.array(anchorRecordSchema).min(1),
  })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const anchor of file.anchors) {
      if (seen.has(anchor.anchorId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `anchorId 碰撞：${anchor.anchorId}`,
          path: ["anchors"],
        });
      }
      seen.add(anchor.anchorId);
    }
  });

export type ParserDescriptor = Omit<z.infer<typeof parserDescriptorSchema>, "bookPackageSchemaVersion" | "formatConfig"> & {
  readonly bookPackageSchemaVersion: number;
  readonly formatConfig: FormatConfigDescriptor;
};
export type BookManifest = Omit<z.infer<typeof bookManifestSchema>, "bookPackageSchemaVersion" | "parserDescriptor"> & {
  readonly bookPackageSchemaVersion: number;
  readonly parserDescriptor: ParserDescriptor;
};
export type ChaptersFile = z.infer<typeof chaptersFileSchema>;
export type ParagraphRecord = z.infer<typeof paragraphRecordSchema>;
export type AnchorRecord = z.infer<typeof anchorRecordSchema>;
export type AnchorsFile = z.infer<typeof anchorsFileSchema>;
