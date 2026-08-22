import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { publicationSourceManifestSchema } from "@bkg/schema";
import { COMPILED_COLLECTIONS_DIR } from "../paths.js";

/**
 * Reads `compiled/collections/<collectionId>/source-manifest.json` tolerating either shape: the
 * current per-file-parser-identity v2 (`publicationSourceManifestSchema`), or the legacy
 * unversioned v1 shape every currently-published Collection in this repo actually has on disk
 * today (single collection-level `parserVersion`/`parserConfigHash`/`parserFingerprint`, no
 * `schemaVersion` at all — EPUB was the only format that ever existed). Every legacy file is
 * normalized to `sourceFormat: "epub"`, `parserProfile: "epub-v3-legacy"` — the same synthetic
 * profile `legacy-book-package-v3.ts` uses, which no real adapter ever reports, so Task 8's
 * per-book descriptor-drift check always (correctly) flags it for a rebuild — carrying the old
 * top-level `parserFingerprint` forward per file.
 *
 * This is a **one-way** migration reader, mirroring `legacy-book-package-v3.ts`: it must never be
 * imported by publication/build-candidate/overlay/the final validator, and its output can never
 * be mistaken for — or written back as — a real v2 `PublicationSourceManifest`. Only
 * `update`'s omitted-sourceInputs / change-classification path reads through here; everywhere
 * else keeps reading `locate-collection.ts`'s `readAuthoritativeSourceManifest()`, which stays
 * strictly v2-only.
 */
export class LegacySourceManifestError extends Error {}

const legacySourceFileSchema = z
  .object({
    sourceKey: z.string().min(1),
    relativePath: z.string().min(1),
    // v1 only ever supported EPUB — a literal, not a free string: any other value here means
    // this isn't actually a legacy manifest (or has been hand-edited/corrupted), and must fail
    // closed rather than being silently normalized as if it were a real historical fact.
    format: z.literal("epub"),
    size: z.number().int().nonnegative(),
    modifiedAt: z.string().datetime({ offset: true }),
    sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    bookKey: z.string().min(1),
    sourceGranularity: z.enum(["document", "chapter", "paragraph"]),
    traceabilityStatus: z.enum(["ready", "degraded", "unsupported"]),
  })
  .strict();

const legacySourceManifestSchema = z
  .object({
    collectionId: z.string().min(1),
    sourceInputs: z.array(z.string().min(1)).min(1),
    parserVersion: z.string().min(1),
    parserConfigHash: z.string().min(1),
    parserFingerprint: z.string().min(1),
    anchorResolverFingerprint: z.string().min(1),
    scannedAt: z.string().datetime({ offset: true }),
    files: z.array(legacySourceFileSchema).min(1),
  })
  .strict();

/** One file, already normalized to the same shape whether it came from v1 or v2 authority. */
export type NormalizedAuthoritySourceFile = {
  readonly sourceKey: string;
  readonly relativePath: string;
  readonly sourceFormat: string;
  readonly parserProfile: string;
  readonly parserFingerprint: string;
  readonly size: number;
  readonly modifiedAt: string;
  readonly sha256: string;
  readonly bookKey: string;
  readonly sourceGranularity: string;
  readonly traceabilityStatus: string;
};

/**
 * Deliberately narrow and flat — field names (`sourceFormat`, not `format`) and the added
 * `requiresSchemaMigration` flag keep this from structurally satisfying, or being mistaken for,
 * `PublicationSourceManifest` itself.
 */
export type AuthoritySourceInventoryForUpdate = {
  readonly collectionId: string;
  readonly sourceInputs: readonly string[];
  readonly anchorResolverFingerprint: string;
  readonly scannedAt: string;
  readonly files: readonly NormalizedAuthoritySourceFile[];
  /** True when this came from a legacy v1 manifest — every file's identity is synthetic
   * (`epub-v3-legacy`), so any consumer computing descriptor drift must already treat it as
   * drifted (Task 8) rather than trusting it as a real, current Parser fingerprint. */
  readonly requiresSchemaMigration: boolean;
};

/**
 * Reads and normalizes one Collection's authority source manifest for `update`'s own needs
 * (change classification, and `sourceInputs` when the caller omits input expressions) — tries the
 * real v2 schema first, only falling back to the strict legacy v1 shape if that fails. Fails
 * closed (throws) for anything that matches neither: unknown fields, a manifest missing parser
 * identity entirely, or a legacy-shaped manifest whose `files` mix in a non-`"epub"` format.
 */
export async function readAuthoritySourceInventoryForUpdate(
  workspaceRoot: string,
  collectionId: string,
): Promise<AuthoritySourceInventoryForUpdate> {
  const path = join(resolve(workspaceRoot), COMPILED_COLLECTIONS_DIR, collectionId, "source-manifest.json");
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new LegacySourceManifestError(
        `${collectionId} 没有已发布的 source-manifest.json（${path}）；省略 update 输入需要至少一次成功发布，` +
          "不会回退读取 dist/ 查询索引",
      );
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new LegacySourceManifestError(
      `${path} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const v2 = publicationSourceManifestSchema.safeParse(parsed);
  if (v2.success) {
    return {
      collectionId: v2.data.collectionId,
      sourceInputs: v2.data.sourceInputs,
      anchorResolverFingerprint: v2.data.anchorResolverFingerprint,
      scannedAt: v2.data.scannedAt,
      files: v2.data.files.map((file) => ({
        sourceKey: file.sourceKey,
        relativePath: file.relativePath,
        sourceFormat: file.format,
        parserProfile: file.parserProfile,
        parserFingerprint: file.parserFingerprint,
        size: file.size,
        modifiedAt: file.modifiedAt,
        sha256: file.sha256,
        bookKey: file.bookKey,
        sourceGranularity: file.sourceGranularity,
        traceabilityStatus: file.traceabilityStatus,
      })),
      requiresSchemaMigration: false,
    };
  }

  const legacy = legacySourceManifestSchema.safeParse(parsed);
  if (!legacy.success) {
    throw new LegacySourceManifestError(
      `${path} 既不是合法的 v2 source manifest，也不是合法的 legacy v1 形状：` +
        `v2 错误：${v2.error.message}；legacy 错误：${legacy.error.message}`,
    );
  }
  return {
    collectionId: legacy.data.collectionId,
    sourceInputs: legacy.data.sourceInputs,
    anchorResolverFingerprint: legacy.data.anchorResolverFingerprint,
    scannedAt: legacy.data.scannedAt,
    files: legacy.data.files.map((file) => ({
      sourceKey: file.sourceKey,
      relativePath: file.relativePath,
      sourceFormat: "epub",
      parserProfile: "epub-v3-legacy",
      parserFingerprint: legacy.data.parserFingerprint,
      size: file.size,
      modifiedAt: file.modifiedAt,
      sha256: file.sha256,
      bookKey: file.bookKey,
      sourceGranularity: file.sourceGranularity,
      traceabilityStatus: file.traceabilityStatus,
    })),
    requiresSchemaMigration: true,
  };
}
