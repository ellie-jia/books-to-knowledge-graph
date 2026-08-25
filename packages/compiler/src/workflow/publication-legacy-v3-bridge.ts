import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  anchorsFileSchema,
  anchorsLockSchema,
  bookManifestSchema,
  parserConfigHash,
  parserDescriptorFingerprint,
  publicationSourceManifestSchema,
  type BookManifest,
  type PublicationSourceManifest,
} from "@bkg/schema";
import { z } from "zod";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";

/**
 * Publication still rebuilds every declared Collection so `dist/` and Skills remain one coherent
 * snapshot. During the one-way Book Package v3→v4 rollout, an otherwise-unaffected Collection can
 * therefore be copied from legacy authority into a transaction candidate and reach today's strict
 * loader. This bridge upgrades only that private candidate copy. The caller must restore the
 * carried Collection's original source-manifest bytes before the transaction is allowed to promote
 * targets; compiled books and book curation are already outside the target set unless rewritten by
 * the current workflow run.
 */

const legacyFormatConfigSchema = z.object({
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
  max_paragraph_unicode_scalars: z.literal(12_000),
  max_paragraph_utf8_bytes: z.literal(36_000),
}).strict();

const legacyDescriptorSchema = z.object({
  parserCodeVersion: z.string().min(1),
  anchorSchemaVersion: z.number().int().positive(),
  bookPackageSchemaVersion: z.literal(3),
  parserConfigHash: z.string().regex(/^cfg_[a-f0-9]+$/),
  extractionBackend: z.string().min(1),
  normalizationConfig: legacyFormatConfigSchema,
  pythonVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  unicodeVersion: z.string().min(1),
  parserFingerprint: z.string().min(1),
}).strict();

const legacyManifestSchema = z.object({
  bookKey: z.string().min(1),
  title: z.string().min(1),
  author: z.string().min(1),
  language: z.string().min(2),
  sourceFile: z.string().min(1),
  sourceSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  parserFingerprint: z.string().min(1),
  parserDescriptor: legacyDescriptorSchema,
  bookPackageSchemaVersion: z.literal(3),
  sourceGranularity: z.enum(["document", "chapter", "paragraph"]),
  traceabilityStatus: z.enum(["ready", "degraded", "unsupported"]),
  contentType: z.enum(["text", "technical"]),
}).strict();

const legacyAnchorSchema = z.object({
  anchorId: z.string().regex(/^pa_[a-z0-9]+$/),
  spineHref: z.string().min(1),
  fragment: z.string().min(1).nullable(),
  textHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  occurrenceIndexAmongSameHash: z.number().int().nonnegative(),
  previousHash: z.string().regex(/^sha256:[a-f0-9]{64}$/).nullable(),
  nextHash: z.string().regex(/^sha256:[a-f0-9]{64}$/).nullable(),
  chapterKey: z.string().min(1),
  paragraphOrder: z.number().int().positive(),
}).strict();

const legacyAnchorsSchema = z.object({
  bookKey: z.string().min(1),
  anchors: z.array(legacyAnchorSchema).min(1),
}).strict();

const legacySourceFileSchema = z.object({
  sourceKey: z.string().min(1),
  relativePath: z.string().min(1),
  format: z.literal("epub"),
  size: z.number().int().nonnegative(),
  modifiedAt: z.string().datetime({ offset: true }),
  sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  bookKey: z.string().min(1),
  sourceGranularity: z.enum(["document", "chapter", "paragraph"]),
  traceabilityStatus: z.enum(["ready", "degraded", "unsupported"]),
}).strict();

const legacySourceManifestSchema = z.object({
  collectionId: z.string().min(1),
  sourceInputs: z.array(z.string().min(1)).min(1),
  parserVersion: z.string().min(1),
  parserConfigHash: z.string().min(1),
  parserFingerprint: z.string().min(1),
  anchorResolverFingerprint: z.string().min(1),
  scannedAt: z.string().datetime({ offset: true }),
  files: z.array(legacySourceFileSchema).min(1),
}).strict();

type CarriedRoute = {
  readonly routeKey: string;
  readonly collectionId: string;
  readonly bookKeys: readonly string[];
};

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, canonicalJsonFile(value), "utf8");
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function assertExactBookInventory(collectionId: string, expected: readonly string[], actual: readonly string[]): void {
  const expectedKeys = sortedUnique(expected);
  const actualKeys = sortedUnique(actual);
  if (actualKeys.length !== actual.length || JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    throw new Error(
      `carried Collection ${collectionId} 的 source manifest 书目不一致：expected=${expectedKeys.join(",")} actual=${actual.join(",")}`,
    );
  }
}

async function stageLegacyBook(candidateRoot: string, bookKey: string): Promise<BookManifest> {
  const packageRoot = join(candidateRoot, "compiled/books", bookKey);
  const manifestPath = join(packageRoot, "manifest.json");
  const manifestRaw = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;
  const current = bookManifestSchema.safeParse(manifestRaw);
  if (current.success) {
    anchorsFileSchema.parse(JSON.parse(await readFile(join(packageRoot, "anchors.json"), "utf8")));
    return current.data;
  }

  const legacy = legacyManifestSchema.parse(manifestRaw);
  if (legacy.bookKey !== bookKey) {
    throw new Error(`carried legacy Book Package 目录 ${bookKey} 与 manifest.bookKey=${legacy.bookKey} 不一致`);
  }
  const formatConfig = { sourceFormat: "epub" as const, ...legacy.parserDescriptor.normalizationConfig };
  const descriptorPayload = {
    parserCodeVersion: legacy.parserDescriptor.parserCodeVersion,
    anchorSchemaVersion: legacy.parserDescriptor.anchorSchemaVersion,
    bookPackageSchemaVersion: 4 as const,
    sourceFormat: "epub" as const,
    parserProfile: "epub-v3-publication-bridge",
    parserConfigHash: parserConfigHash(formatConfig),
    extractionBackend: legacy.parserDescriptor.extractionBackend,
    formatConfig,
    pythonVersion: legacy.parserDescriptor.pythonVersion,
    unicodeVersion: legacy.parserDescriptor.unicodeVersion,
  };
  const parserFingerprint = parserDescriptorFingerprint(descriptorPayload);
  const manifest = bookManifestSchema.parse({
    ...legacy,
    sourceFormat: "epub",
    parserProfile: descriptorPayload.parserProfile,
    parserFingerprint,
    parserDescriptor: { ...descriptorPayload, parserFingerprint },
    bookPackageSchemaVersion: 4,
  });

  const legacyAnchors = legacyAnchorsSchema.parse(
    JSON.parse(await readFile(join(packageRoot, "anchors.json"), "utf8")),
  );
  if (legacyAnchors.bookKey !== bookKey) {
    throw new Error(`carried legacy anchors 目录 ${bookKey} 与 anchors.bookKey=${legacyAnchors.bookKey} 不一致`);
  }
  const anchors = anchorsFileSchema.parse({
    bookKey,
    anchors: legacyAnchors.anchors.map(({ spineHref, fragment, ...anchor }) => ({
      ...anchor,
      documentRef: spineHref,
      sourcePosition: { kind: "epub", href: spineHref, fragment },
    })),
  });

  const lockPath = join(candidateRoot, "curation/books", bookKey, "anchors.lock.json");
  const lock = anchorsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
  const stagedLock = anchorsLockSchema.parse(Object.fromEntries(
    Object.entries(lock).map(([label, entry]) => [label, {
      ...entry,
      confirmed: { ...entry.confirmed, parserFingerprint },
      migration: { ...entry.migration, parserFingerprint },
    }]),
  ));

  await writeJson(manifestPath, manifest);
  await writeJson(join(packageRoot, "anchors.json"), anchors);
  await writeJson(lockPath, stagedLock);
  return manifest;
}

function normalizeSourceManifest(
  raw: unknown,
  collectionId: string,
  bookKeys: readonly string[],
  manifests: ReadonlyMap<string, BookManifest>,
): PublicationSourceManifest {
  const current = publicationSourceManifestSchema.safeParse(raw);
  const legacy = current.success ? null : legacySourceManifestSchema.parse(raw);
  const source = current.success ? current.data : legacy!;
  if (source.collectionId !== collectionId) {
    throw new Error(`carried source manifest collectionId=${source.collectionId}，预期 ${collectionId}`);
  }
  assertExactBookInventory(collectionId, bookKeys, source.files.map((file) => file.bookKey));

  return publicationSourceManifestSchema.parse({
    schemaVersion: 2,
    collectionId,
    sourceInputs: source.sourceInputs,
    anchorResolverFingerprint: source.anchorResolverFingerprint,
    scannedAt: source.scannedAt,
    files: source.files.map((file) => {
      const manifest = manifests.get(file.bookKey);
      if (!manifest) throw new Error(`carried source manifest 引用了未声明书籍：${file.bookKey}`);
      if (file.sha256 !== manifest.sourceSha256) {
        throw new Error(`carried source manifest 与 Book Package sourceSha256 不一致：${file.bookKey}`);
      }
      return {
        sourceKey: file.sourceKey,
        relativePath: file.relativePath,
        format: manifest.sourceFormat,
        parserProfile: manifest.parserProfile,
        parserFingerprint: manifest.parserFingerprint,
        parserDescriptorHash: hashCanonical(manifest.parserDescriptor),
        size: file.size,
        modifiedAt: file.modifiedAt,
        sha256: file.sha256,
        bookKey: file.bookKey,
        sourceGranularity: file.sourceGranularity,
        traceabilityStatus: file.traceabilityStatus,
      };
    }),
  });
}

export type CarriedLegacyPublicationBridge = {
  /** Carried routes whose complete declared Book Package inventory was staged from schema v3. */
  readonly legacyRouteKeys: ReadonlySet<string>;
  /** Restores bytes that are transaction targets; must run before candidate promotion. */
  readonly restoreTransactionTargets: () => Promise<void>;
};

/**
 * Makes carried, non-target legacy authority readable by the strict current publication builder.
 * It never accepts the workflow's target route and never mutates authorityRoot.
 */
export async function stageCarriedLegacyAuthorityForPublication(
  candidateRoot: string,
  routes: readonly CarriedRoute[],
): Promise<CarriedLegacyPublicationBridge> {
  const originalSourceManifests = new Map<string, string>();
  const manifests = new Map<string, { readonly manifest: BookManifest; readonly wasLegacy: boolean }>();
  const legacyRouteKeys = new Set<string>();
  for (const route of routes) {
    for (const bookKey of route.bookKeys) {
      if (!manifests.has(bookKey)) {
        const manifestPath = join(candidateRoot, "compiled/books", bookKey, "manifest.json");
        const raw = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;
        const wasLegacy = !bookManifestSchema.safeParse(raw).success;
        manifests.set(bookKey, { manifest: await stageLegacyBook(candidateRoot, bookKey), wasLegacy });
      }
    }
    if (route.bookKeys.every((bookKey) => manifests.get(bookKey)!.wasLegacy)) {
      legacyRouteKeys.add(route.routeKey);
    }
    const sourceManifestPath = join(candidateRoot, "compiled/collections", route.collectionId, "source-manifest.json");
    const rawBytes = await readFile(sourceManifestPath, "utf8");
    originalSourceManifests.set(sourceManifestPath, rawBytes);
    const normalized = normalizeSourceManifest(
      JSON.parse(rawBytes),
      route.collectionId,
      route.bookKeys,
      new Map(route.bookKeys.map((bookKey) => [bookKey, manifests.get(bookKey)!.manifest])),
    );
    await writeJson(sourceManifestPath, normalized);
  }

  return {
    legacyRouteKeys,
    restoreTransactionTargets: async () => {
      for (const [path, contents] of originalSourceManifests) await writeFile(path, contents, "utf8");
    },
  };
}
