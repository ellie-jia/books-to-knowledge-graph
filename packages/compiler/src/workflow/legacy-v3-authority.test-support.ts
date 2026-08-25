import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify as stringifyYaml } from "yaml";
import {
  anchorsFileSchema,
  bookManifestSchema,
  curationLockSchema,
  publicationSourceManifestSchema,
  type BookManifest,
  type AnchorsFile,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { COMPILED_BOOKS_DIR, COMPILED_COLLECTIONS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";
import { resolveNewBookPackage } from "./parser-worker.js";
import { buildRealEpub, bookMapYaml, sha256OfFile, writeMinimalWebDist, type BookSpec } from "./gate-4-fixtures.js";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

/**
 * Reshapes a real, freshly-parsed v4 Book Package's `manifest.json` into the exact legacy v3
 * shape `legacy-book-package-v3.ts` reads: no top-level `sourceFormat`/`parserProfile`,
 * `parserDescriptor.formatConfig` renamed to `normalizationConfig` with `sourceFormat` dropped,
 * `bookPackageSchemaVersion: 3` throughout. This is a pure reshape of already-real parser
 * output — never a second, independent parse — so the plan's "never call today's Parser to
 * generate the v3 shape itself" holds: today's Parser only ever produces v4, and this function
 * is the static, hand-written transform down to what v3 used to look like.
 */
function toLegacyV3Manifest(manifest: BookManifest): unknown {
  const { sourceFormat: _sourceFormat, parserProfile: _parserProfile, parserDescriptor, bookPackageSchemaVersion: _v4, ...rest } = manifest;
  const { sourceFormat: _formatConfigFormat, ...normalizationConfig } = parserDescriptor.formatConfig;
  return {
    ...rest,
    parserFingerprint: manifest.parserFingerprint,
    parserDescriptor: {
      parserCodeVersion: parserDescriptor.parserCodeVersion,
      anchorSchemaVersion: parserDescriptor.anchorSchemaVersion,
      bookPackageSchemaVersion: 3,
      parserConfigHash: parserDescriptor.parserConfigHash,
      extractionBackend: parserDescriptor.extractionBackend,
      normalizationConfig,
      pythonVersion: parserDescriptor.pythonVersion,
      unicodeVersion: parserDescriptor.unicodeVersion,
      parserFingerprint: parserDescriptor.parserFingerprint,
    },
    bookPackageSchemaVersion: 3,
  };
}

/** Reshapes a real v4 `anchors.json` into the legacy v3 shape: `documentRef`/`sourcePosition`
 * collapse back into a single EPUB-only `spineHref`/`fragment` pair. */
function toLegacyV3Anchors(anchors: AnchorsFile): unknown {
  return {
    bookKey: anchors.bookKey,
    anchors: anchors.anchors.map((anchor) => {
      if (anchor.sourcePosition.kind !== "epub") {
        throw new Error(`legacy v3 authority is EPUB-only; got sourcePosition.kind=${anchor.sourcePosition.kind}`);
      }
      return {
        anchorId: anchor.anchorId,
        spineHref: anchor.sourcePosition.href,
        fragment: anchor.sourcePosition.fragment,
        textHash: anchor.textHash,
        occurrenceIndexAmongSameHash: anchor.occurrenceIndexAmongSameHash,
        previousHash: anchor.previousHash,
        nextHash: anchor.nextHash,
        chapterKey: anchor.chapterKey,
        paragraphOrder: anchor.paragraphOrder,
      };
    }),
  };
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(resolve(path, ".."), { recursive: true });
  await writeFile(path, canonicalJsonFile(value), "utf8");
}

async function writeYaml(path: string, value: unknown): Promise<void> {
  await mkdir(resolve(path, ".."), { recursive: true });
  await writeFile(path, stringifyYaml(value), "utf8");
}

export type LegacyV3AuthorityOptions = {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly skillName: string;
  readonly bookLabels: readonly string[];
};

export type LegacyV3AuthorityResult = {
  readonly collectionId: string;
  readonly routeKey: string;
  readonly skillName: string;
  readonly books: readonly BookSpec[];
  readonly shaByBookKey: ReadonlyMap<string, string>;
  readonly legacyParserFingerprint: string;
};

/**
 * Downgrades an already-published, internally complete v4 Collection to the exact v3/v1 Book
 * Package and source-manifest shapes that existed before multi-format ingestion. Unlike
 * `writeLegacyV3AuthorityWorkspace`, this preserves every curation lock, identity lock, view and
 * Skill emitted by a real current publish. It is therefore the representative fixture for a
 * different Collection being carried through an otherwise-unrelated publication transaction.
 */
export async function downgradePublishedCollectionToLegacyV3(options: {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly bookKeys: readonly string[];
}): Promise<void> {
  const { workspaceRoot, collectionId, bookKeys } = options;
  const manifests = new Map<string, BookManifest>();
  for (const bookKey of bookKeys) {
    const packageRoot = join(workspaceRoot, COMPILED_BOOKS_DIR, bookKey);
    const manifest = bookManifestSchema.parse(
      JSON.parse(await readFile(join(packageRoot, "manifest.json"), "utf8")),
    );
    if (manifest.sourceFormat !== "epub") {
      throw new Error(`legacy v3 downgrade fixture is EPUB-only; got ${manifest.sourceFormat}`);
    }
    const anchors = anchorsFileSchema.parse(
      JSON.parse(await readFile(join(packageRoot, "anchors.json"), "utf8")),
    );
    manifests.set(bookKey, manifest);
    await writeJson(join(packageRoot, "manifest.json"), toLegacyV3Manifest(manifest));
    await writeJson(join(packageRoot, "anchors.json"), toLegacyV3Anchors(anchors));
  }

  const sourceManifestPath = join(
    workspaceRoot,
    COMPILED_COLLECTIONS_DIR,
    collectionId,
    "source-manifest.json",
  );
  const sourceManifest = publicationSourceManifestSchema.parse(
    JSON.parse(await readFile(sourceManifestPath, "utf8")),
  );
  const expected = [...bookKeys].sort();
  const actual = sourceManifest.files.map((file) => file.bookKey).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `legacy v3 downgrade source inventory mismatch: expected=${expected.join(",")} actual=${actual.join(",")}`,
    );
  }
  const representative = manifests.get(bookKeys[0]!);
  if (!representative) throw new Error("legacy v3 downgrade requires at least one book");
  await writeJson(sourceManifestPath, {
    collectionId,
    sourceInputs: sourceManifest.sourceInputs,
    parserVersion: "legacy-v3-parser",
    parserConfigHash: representative.parserDescriptor.parserConfigHash,
    parserFingerprint: representative.parserFingerprint,
    anchorResolverFingerprint: sourceManifest.anchorResolverFingerprint,
    scannedAt: sourceManifest.scannedAt,
    files: sourceManifest.files.map((file) => ({
      sourceKey: file.sourceKey,
      relativePath: file.relativePath,
      format: "epub",
      size: file.size,
      modifiedAt: file.modifiedAt,
      sha256: file.sha256,
      bookKey: file.bookKey,
      sourceGranularity: file.sourceGranularity,
      traceabilityStatus: file.traceabilityStatus,
    })),
  });
}

/**
 * Writes a complete, static legacy-v3 authority workspace on disk: real EPUB source bytes, two
 * v3-shaped Book Packages (manifest/anchors reshaped from a real parse; chapters/paragraphs are
 * schema-stable across v3→v4 and carried over verbatim), an unversioned single-parser-field
 * SourceManifest, two Book Maps, connections, a Collection, and a curation lock — everything a
 * real pre-P1-D publish would have left on disk. Never calls `runPublish`: this function *is* the
 * "already published under the old contract" starting state a migration test drives from.
 */
export async function writeLegacyV3AuthorityWorkspace(options: LegacyV3AuthorityOptions): Promise<LegacyV3AuthorityResult> {
  const { workspaceRoot, collectionId, skillName, bookLabels } = options;
  const root = resolve(workspaceRoot);
  const routeKey = `${skillName}--${collectionId.slice(0, 6)}`;
  const books: BookSpec[] = bookLabels.map((label) => ({
    bookKey: label,
    title: `占位书籍 ${label}`,
    relativePath: `data/books/${label}.epub`,
  }));

  await cp(join(REPO_ROOT, ".agents/skills/curate-book-collection"), join(root, ".agents/skills/curate-book-collection"), { recursive: true });
  // A real pre-P1-D publish would already have a Web build sitting on disk from its last `npm run
  // build` — `finalizeReadyRun`'s asset capture requires one to exist, and this fixture never goes
  // through `runPublish` itself to produce one incidentally.
  await writeMinimalWebDist(root);

  // The Parser CLI requires `--out` to live inside `--workspace`, so staging has to be a hidden
  // directory under the same authority workspace, not a separate `mkdtemp(tmpdir())` root.
  const stagingRoot = join(root, ".legacy-v3-staging");
  let legacyParserFingerprint = "";
  const shaByBookKey = new Map<string, string>();
  try {
    for (const book of books) {
      const absoluteSourcePath = join(root, book.relativePath);
      await mkdir(resolve(absoluteSourcePath, ".."), { recursive: true });
      await buildRealEpub(absoluteSourcePath, book.bookKey);
      const sha256 = await sha256OfFile(absoluteSourcePath);
      shaByBookKey.set(book.bookKey, sha256);

      // A real parse, staged outside the authority tree — never written as v4 into `compiled/`.
      const { book: parsed } = await resolveNewBookPackage({
        sourceAbsolutePath: absoluteSourcePath,
        bookKey: book.bookKey,
        candidateCompiledRoot: join(stagingRoot, "compiled"),
        workspaceRoot: root,
      });
      legacyParserFingerprint = parsed.manifest.parserFingerprint;

      const packageDir = join(root, COMPILED_BOOKS_DIR, book.bookKey);
      await writeJson(join(packageDir, "manifest.json"), toLegacyV3Manifest(parsed.manifest));
      await writeJson(join(packageDir, "anchors.json"), toLegacyV3Anchors(parsed.anchors));
      await writeJson(join(packageDir, "chapters.json"), parsed.chapters);
      await writeJson(join(packageDir, "paragraphs.json"), parsed.paragraphs);

      await writeYaml(join(root, CURATION_BOOKS_DIR, book.bookKey, "book-map.yaml"), bookMapYaml(book));
    }
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }

  const collection = {
    id: collectionId,
    name: `占位 Collection（${bookLabels.length} 本书，legacy v3）`,
    description: "Task 11 迁移回归用的 legacy v3 占位 Collection。",
    skill_name: skillName,
    slug: skillName,
    contentLocale: "zh-CN",
    bookKeys: books.map((book) => book.bookKey),
    sourceInputs: ["data/books"],
    skillOutputPath: `.agents/skills/${skillName}/`,
    purpose: "synthesis" as const,
    depth: "study" as const,
    curationProfile: "standard" as const,
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  };
  await writeYaml(join(root, CURATION_COLLECTIONS_DIR, routeKey, "collection.yaml"), collection);
  // A real curation.lock.json — legacy authority already had one; only the Book Package contract
  // (manifest/anchors) predates v4, never the curation-side descriptor/profile binding.
  const descriptor = buildCurationDescriptor({ workspaceRoot: root, collection, routeKey });
  const lock = curationLockSchema.parse(buildCurationLock(descriptor, []));
  await writeJson(join(root, CURATION_COLLECTIONS_DIR, routeKey, "curation.lock.json"), lock);
  await writeYaml(
    join(root, CURATION_COLLECTIONS_DIR, routeKey, "connections.yaml"),
    books.length >= 2
      ? {
          connections: [{
            key: `${books[0]!.bookKey}-links-${books[1]!.bookKey}`,
            title: "占位跨书关系",
            from: `${books[0]!.bookKey}/${books[0]!.bookKey}-item`,
            to: `${books[1]!.bookKey}/${books[1]!.bookKey}-item`,
            type: "shared_domain",
            explanation: "占位说明：两本书在同一主题域内互相补充。",
            evidenceSourceRefs: [`${books[0]!.bookKey}/some-source`, `${books[1]!.bookKey}/some-source`],
            recommendedPresetKey: "full-graph",
          }],
        }
      : { connections: [] },
  );
  await writeYaml(join(root, CURATION_COLLECTIONS_DIR, routeKey, "views/overview.yaml"), {
    type: "overview",
    recommendedConnectionKeys: books.length >= 2 ? [`${books[0]!.bookKey}-links-${books[1]!.bookKey}`] : [],
  });

  const scannedAt = "2025-01-01T00:00:00.000Z";
  const files = await Promise.all(books.map(async (book) => {
    const info = await stat(join(root, book.relativePath));
    return {
      sourceKey: book.bookKey,
      relativePath: book.relativePath,
      format: "epub" as const,
      size: info.size,
      modifiedAt: info.mtime.toISOString(),
      sha256: shaByBookKey.get(book.bookKey)!,
      bookKey: book.bookKey,
      sourceGranularity: "paragraph" as const,
      traceabilityStatus: "ready" as const,
    };
  }));
  await writeJson(join(root, COMPILED_COLLECTIONS_DIR, collectionId, "source-manifest.json"), {
    collectionId,
    sourceInputs: ["data/books"],
    parserVersion: "legacy-v3-parser",
    parserConfigHash: "cfg_legacyv3aaaa",
    parserFingerprint: legacyParserFingerprint,
    anchorResolverFingerprint: "resolver_legacy_v3_aaaa",
    scannedAt,
    files,
  });

  return { collectionId, routeKey, skillName, books, shaByBookKey, legacyParserFingerprint };
}
