import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { COMPILED_BOOKS_DIR } from "../paths.js";

/**
 * Reads the legacy Book Package v3 on-disk shape (`spineHref`, `bookPackageSchemaVersion: 3`,
 * no `sourceFormat`/`parserProfile`) purely to form migration input for the v4 cutover. This is
 * a **one-way** legacy authority reader: it must never be imported by publication/build-candidate
 * code, and it never returns anything shaped like — or accidentally assignable to — the strict v4
 * `BookManifest`. Normal Parser output, candidate loaders and the publication validator only ever
 * accept v4.
 */
export class LegacyBookPackageV3Error extends Error {}

const legacyV3FormatConfigSchema = z
  .object({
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
    max_paragraph_unicode_scalars: z.number().int().positive(),
    max_paragraph_utf8_bytes: z.number().int().positive(),
  })
  .strict();

const legacyV3DescriptorSchema = z
  .object({
    parserCodeVersion: z.string().min(1),
    anchorSchemaVersion: z.number().int().positive(),
    bookPackageSchemaVersion: z.literal(3),
    parserConfigHash: z.string().regex(/^cfg_[a-f0-9]+$/),
    extractionBackend: z.string().min(1),
    normalizationConfig: legacyV3FormatConfigSchema,
    pythonVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    unicodeVersion: z.string().min(1),
    parserFingerprint: z.string().min(1),
  })
  .strict();

const legacyV3ManifestSchema = z
  .object({
    bookKey: z.string().min(1),
    title: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    sourceFile: z.string().min(1),
    sourceSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    parserFingerprint: z.string().min(1),
    parserDescriptor: legacyV3DescriptorSchema,
    bookPackageSchemaVersion: z.literal(3),
    sourceGranularity: z.enum(["document", "chapter", "paragraph"]),
    traceabilityStatus: z.enum(["ready", "degraded", "unsupported"]),
    contentType: z.enum(["text", "technical"]),
  })
  .strict();

const legacyV3AnchorRecordSchema = z
  .object({
    anchorId: z.string().regex(/^pa_[a-z0-9]+$/),
    spineHref: z.string().min(1),
    fragment: z.string().min(1).nullable(),
    textHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    occurrenceIndexAmongSameHash: z.number().int().nonnegative(),
    previousHash: z.string().regex(/^sha256:[a-f0-9]{64}$/).nullable(),
    nextHash: z.string().regex(/^sha256:[a-f0-9]{64}$/).nullable(),
    chapterKey: z.string().min(1),
    paragraphOrder: z.number().int().positive(),
  })
  .strict();

const legacyV3AnchorsFileSchema = z
  .object({
    bookKey: z.string().min(1),
    anchors: z.array(legacyV3AnchorRecordSchema).min(1),
  })
  .strict();

/** One legacy anchor re-expressed with `documentRef` standing in for its old `spineHref`. */
export type LegacyAnchorMigrationInput = {
  readonly anchorId: string;
  readonly documentRef: string;
  readonly fragment: string | null;
  readonly textHash: string;
  readonly occurrenceIndexAmongSameHash: number;
  readonly previousHash: string | null;
  readonly nextHash: string | null;
  readonly chapterKey: string;
  readonly paragraphOrder: number;
};

/**
 * Deliberately narrow: only the fields migration needs. No `title`/`author`/`language`/
 * `traceabilityStatus`/`sourceGranularity`/`contentType` — this can never be mistaken for, or
 * structurally satisfy, `BookManifest`.
 */
export type LegacyBookAuthorityIdentity = {
  readonly bookKey: string;
  readonly sourceSha256: string;
  readonly legacyParserDescriptor: z.infer<typeof legacyV3DescriptorSchema>;
  readonly legacyParserFingerprint: string;
  readonly sourceFormat: "epub";
  readonly parserProfile: "epub-v3-legacy";
  readonly anchorMigrationInputs: readonly LegacyAnchorMigrationInput[];
};

function pathInside(root: string, target: string): boolean {
  const base = resolve(root);
  const candidate = resolve(target);
  return candidate === base || candidate.startsWith(`${base}/`);
}

async function readJson(path: string): Promise<unknown> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new LegacyBookPackageV3Error(`legacy Book Package 缺少文件：${path}（${String(error)}）`);
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new LegacyBookPackageV3Error(`legacy Book Package 不是合法 JSON：${path}（${String(error)}）`);
  }
}

/**
 * Reads `compiled/books/<bookKey>/{manifest,anchors}.json` as legacy v3 and derives the minimal
 * identity a v3→v4 migration needs. Rejects anything that isn't exactly the old v3 EPUB shape
 * (v2, v4, unknown fields, a bookKey that disagrees with the directory it was read from, or a
 * bookKey that would resolve outside `workspaceRoot`).
 */
export async function readLegacyBookAuthorityIdentity(
  workspaceRoot: string,
  bookKey: string,
): Promise<LegacyBookAuthorityIdentity> {
  const packageDir = join(resolve(workspaceRoot), COMPILED_BOOKS_DIR, bookKey);
  if (!pathInside(workspaceRoot, packageDir)) {
    throw new LegacyBookPackageV3Error(`bookKey 解析到 workspace 之外：${bookKey}`);
  }

  const manifestRaw = await readJson(join(packageDir, "manifest.json"));
  const manifestResult = legacyV3ManifestSchema.safeParse(manifestRaw);
  if (!manifestResult.success) {
    throw new LegacyBookPackageV3Error(
      `${bookKey}：manifest.json 不是合法的 legacy v3 EPUB 形状：${manifestResult.error.message}`,
    );
  }
  const manifest = manifestResult.data;
  if (manifest.bookKey !== bookKey) {
    throw new LegacyBookPackageV3Error(
      `目录 compiled/books/${bookKey} 下的 manifest.json 记录了不同的 bookKey：${manifest.bookKey}`,
    );
  }

  const anchorsRaw = await readJson(join(packageDir, "anchors.json"));
  const anchorsResult = legacyV3AnchorsFileSchema.safeParse(anchorsRaw);
  if (!anchorsResult.success) {
    throw new LegacyBookPackageV3Error(
      `${bookKey}：anchors.json 不是合法的 legacy v3 形状：${anchorsResult.error.message}`,
    );
  }
  if (anchorsResult.data.bookKey !== bookKey) {
    throw new LegacyBookPackageV3Error(
      `${bookKey}：anchors.json 的 bookKey（${anchorsResult.data.bookKey}）与 manifest.json 不一致`,
    );
  }

  return {
    bookKey: manifest.bookKey,
    sourceSha256: manifest.sourceSha256,
    legacyParserDescriptor: manifest.parserDescriptor,
    legacyParserFingerprint: manifest.parserFingerprint,
    sourceFormat: "epub",
    parserProfile: "epub-v3-legacy",
    anchorMigrationInputs: anchorsResult.data.anchors.map((anchor) => ({
      anchorId: anchor.anchorId,
      documentRef: anchor.spineHref,
      fragment: anchor.fragment,
      textHash: anchor.textHash,
      occurrenceIndexAmongSameHash: anchor.occurrenceIndexAmongSameHash,
      previousHash: anchor.previousHash,
      nextHash: anchor.nextHash,
      chapterKey: anchor.chapterKey,
      paragraphOrder: anchor.paragraphOrder,
    })),
  };
}
