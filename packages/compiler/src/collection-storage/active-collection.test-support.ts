import { createHash } from "node:crypto";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { collectionBuildManifestSchema, collectionCurationSchema } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { collectionCurrentRelativePath } from "../activation/transaction.js";
import { sealBuild } from "./sealed-build.js";
import {
  CANONICAL_PACKAGE_BOOK_KEY,
  CANONICAL_PACKAGE_SOURCE_FILE,
  parserPackageRequestKey,
  treeHash,
} from "./source-library.js";

const REPO_ROOT = resolve(new URL("../../../..", import.meta.url).pathname);

export async function createActiveCollectionFixture(params: {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly routeKey: string;
  readonly bookKey?: string;
  readonly sourcePath?: string;
  readonly books?: readonly { readonly bookKey: string; readonly sourcePath: string; readonly sourceSha256?: string }[];
  readonly authoritySeedRoot?: string;
  readonly sourcePackageRoot?: string;
  readonly bookIdentityByBookKey?: Readonly<Record<string, unknown>>;
  readonly skillName?: string;
  readonly skillOutputPath?: string;
}): Promise<{ readonly buildId: string; readonly manifestHash: string }> {
  const defaultBookKey = params.bookKey ?? "fixture-alpha";
  const books = params.books ?? [{ bookKey: defaultBookKey, sourcePath: params.sourcePath ?? `data/books/${defaultBookKey}.epub` }];
  const skillName = params.skillName ?? params.routeKey.split("--")[0]!;
  const staging = join(params.workspaceRoot, ".test-staging", params.routeKey);
  const authorityRoot = join(staging, "authority");
  const runtimeRoot = join(staging, "runtime");
  const skillRoot = join(staging, "skill");
  if (params.authoritySeedRoot) {
    await cp(params.authoritySeedRoot, authorityRoot, { recursive: true });
  }
  const collection = collectionCurationSchema.parse({
    id: params.collectionId,
    name: "Fixture Collection",
    description: "用于 active Collection 测试的合成 fixture。",
    skill_name: skillName,
    slug: skillName,
    contentLocale: "zh-CN",
    bookKeys: books.map((book) => book.bookKey),
    sourceInputs: books.map((book) => book.sourcePath),
    skillOutputPath: params.skillOutputPath ?? `.agents/skills/${skillName}`,
    purpose: "synthesis",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  });
  await mkdir(join(authorityRoot, "collections", params.routeKey), { recursive: true });
  await writeFile(
    join(authorityRoot, "collections", params.routeKey, "collection.yaml"),
    stringifyYaml(collection),
    "utf8",
  );
  const emptyCollectionIdentity = canonicalJsonFile({
    schemaVersion: 1,
    publishedKeys: { items: {}, relations: {}, sources: {}, presentations: {} },
  });
  await writeFile(
    join(authorityRoot, "collections", params.routeKey, "identity.lock.json"),
    emptyCollectionIdentity,
    "utf8",
  );
  const sourcePackage = params.sourcePackageRoot ?? join(REPO_ROOT, "fixtures/ui/minimal/compiled/books/fixture-alpha");
  const sourceManifest = JSON.parse(await readFile(join(sourcePackage, "manifest.json"), "utf8")) as {
    readonly parserFingerprint: string;
    readonly sourceFormat: string;
    readonly parserProfile: string;
    readonly [key: string]: unknown;
  };
  const occurrenceRaw = canonicalJsonFile({
    sourceFormat: sourceManifest.sourceFormat,
    parserProfile: sourceManifest.parserProfile,
    physicalUnitCount: 1,
    structureSource: "nav",
  });
  const occurrenceId = `occ_${createHash("sha256").update(occurrenceRaw).digest("hex")}`;
  const manifestBooks = [];
  for (const book of books) {
    const sourceSha256 = book.sourceSha256 ?? `sha256:${createHash("sha256").update(`${params.collectionId}:${book.bookKey}`).digest("hex")}`;
    const packageId = `pkg_${parserPackageRequestKey(sourceSha256, sourceManifest.parserFingerprint)}`;
    const packageRoot = join(params.workspaceRoot, "library/book-packages", packageId);
    await cp(sourcePackage, packageRoot, { recursive: true });
    await writeFile(join(packageRoot, "manifest.json"), canonicalJsonFile({
      ...sourceManifest,
      bookKey: CANONICAL_PACKAGE_BOOK_KEY,
      sourceFile: CANONICAL_PACKAGE_SOURCE_FILE,
      sourceSha256,
    }), "utf8");
    for (const fileName of ["chapters.json", "anchors.json"] as const) {
      const value = JSON.parse(await readFile(join(packageRoot, fileName), "utf8")) as Record<string, unknown>;
      await writeFile(join(packageRoot, fileName), canonicalJsonFile({ ...value, bookKey: CANONICAL_PACKAGE_BOOK_KEY }), "utf8");
    }
    const occurrencePath = join(params.workspaceRoot, "library/book-package-occurrences", packageId, occurrenceId, "parse-report.json");
    await mkdir(dirname(occurrencePath), { recursive: true });
    await writeFile(occurrencePath, occurrenceRaw, "utf8");
    await mkdir(join(authorityRoot, "books", book.bookKey), { recursive: true });
    await writeFile(
      join(authorityRoot, "books", book.bookKey, "identity.lock.json"),
      canonicalJsonFile(params.bookIdentityByBookKey?.[book.bookKey] ?? {
        schemaVersion: 1,
        publishedKeys: { items: {}, relations: {}, sources: {}, presentations: {} },
      }),
      "utf8",
    );
    const authorityOccurrence = join(authorityRoot, "books", book.bookKey, "occurrences", occurrenceId, "parse-report.json");
    await mkdir(dirname(authorityOccurrence), { recursive: true });
    await writeFile(authorityOccurrence, occurrenceRaw, "utf8");
    manifestBooks.push({
      bookKey: book.bookKey,
      relativePath: book.sourcePath,
      sourceSha256,
      sourceFormat: sourceManifest.sourceFormat,
      parserProfile: sourceManifest.parserProfile,
      parserFingerprint: sourceManifest.parserFingerprint,
      packageId,
      packageTreeHash: await treeHash(packageRoot),
      occurrenceId,
    });
  }

  await mkdir(join(runtimeRoot, "data/collections", params.routeKey), { recursive: true });
  await writeFile(join(runtimeRoot, "data/collections", params.routeKey, "collection.json"), canonicalJsonFile({
    id: params.collectionId,
    name: collection.name,
    description: collection.description,
    slug: collection.slug,
    routeKey: params.routeKey,
    contentLocale: collection.contentLocale,
    skillName: collection.skill_name,
    skillBrowsePath: `dist/skills/${params.routeKey}`,
    bookKeys: collection.bookKeys,
    defaultCanvasPresetKey: collection.defaultCanvasPresetKey,
    sourceMaintenanceStatus: null,
    schemaVersion: 1,
  }), "utf8");
  await mkdir(join(runtimeRoot, "data/collections", params.routeKey, "books"), { recursive: true });
  for (const book of books) {
    await writeFile(join(runtimeRoot, "data/collections", params.routeKey, "books", `${book.bookKey}.json`), canonicalJsonFile({ key: book.bookKey }), "utf8");
  }
  await mkdir(skillRoot, { recursive: true });
  await writeFile(join(skillRoot, "SKILL.md"), `---\nname: ${skillName}\ndescription: Fixture\n---\n# Fixture\n`, "utf8");
  const manifest = collectionBuildManifestSchema.parse({
    schemaVersion: 1,
    collectionId: params.collectionId,
    routeKey: params.routeKey,
    curationDescriptorFingerprint: `sha256:${"1".repeat(64)}`,
    sourceInputs: books.map((book) => book.sourcePath),
    books: manifestBooks.sort((left, right) => left.bookKey.localeCompare(right.bookKey)),
    artifacts: {
      authority: await treeHash(authorityRoot),
      runtime: await treeHash(runtimeRoot),
      skill: await treeHash(skillRoot),
    },
    validation: { passed: true, checkedRules: [] },
  });
  const manifestHash = hashCanonical(manifest);
  const buildId = `build_${manifestHash.slice("sha256:".length)}`;
  await sealBuild({ workspaceRoot: params.workspaceRoot, buildId, manifest, authorityRoot, runtimeRoot, skillRoot });
  const currentPath = join(params.workspaceRoot, collectionCurrentRelativePath(params.routeKey));
  await mkdir(dirname(currentPath), { recursive: true });
  await writeFile(currentPath, canonicalJsonFile({
    schemaVersion: 1,
    collectionId: params.collectionId,
    routeKey: params.routeKey,
    buildId,
    manifestHash,
  }), "utf8");
  return { buildId, manifestHash };
}
