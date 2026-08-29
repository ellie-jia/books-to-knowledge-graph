import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { readCurrent } from "../activation/transaction.js";
import { collectionBuildRoot } from "../collection-storage/paths.js";
import {
  ingestSourcePackage,
  materializeProjectedBookPackage,
  readProjectedBookPackage,
} from "../collection-storage/source-library.js";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { COMPILED_BOOKS_DIR, COMPILED_COLLECTIONS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";
import { computeBookKeyAssignmentHash, prepareBuild, resolveBookKeyAssignment } from "../workflow/build-coordinator.js";
import { prepareBookLock } from "../workflow/prepare-anchor-locks.js";
import { buildRealEpub, type BookSpec, bookMapYaml } from "../workflow/gate-4-fixtures.js";
import {
  importLegacySeeds,
  LegacySeedImportError,
  stageLegacyBookPackage,
} from "./import-legacy-seeds.js";

const REPO_ROOT = resolve(new URL("../../../..", import.meta.url).pathname);

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function writeYaml(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(join(absolutePath, ".."), { recursive: true });
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
}

async function sha256OfFile(absolutePath: string): Promise<string> {
  const bytes = await readFile(absolutePath);
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

const REAL_RESOLVER_FINGERPRINT = await getCurrentAnchorResolverFingerprint("");

const LEGACY_BOOKS: readonly BookSpec[] = [
  { bookKey: "legacy-alpha", title: "Legacy Alpha", relativePath: "data/books/legacy-alpha.epub" },
  { bookKey: "legacy-beta", title: "Legacy Beta", relativePath: "data/books/legacy-beta.epub" },
];

/**
 * Builds a temp workspace that looks exactly like this repo's three real pre-isolation
 * Collections: real, already-authoritative `curation/collections/<routeKey>` and
 * `curation/books/<bookKey>` content (with a real identity ledger), a real compiled Book Package
 * per book under `compiled/books/<bookKey>`, and a real `compiled/collections/<collectionId>/
 * source-manifest.json` — but deliberately no `current.json` and no import manifest, since a
 * legacy Collection was never activated through the isolated build/activation transaction.
 *
 * Gets there by running the *real* new-build machinery (prepareBuild -> resolveBookKeyAssignment
 * -> prepareBookLock) into a throwaway run candidate, then copying that candidate's authority-
 * shaped output straight into the workspace's authority locations — never calling
 * `completeDirectBuild`, which is exactly the step `importLegacySeeds` itself is responsible for.
 */
async function seedLegacyWorkspace(options: { readonly withConnections?: boolean } = {}): Promise<{
  readonly workspaceRoot: string;
  readonly routeKey: string;
  readonly collectionId: string;
  readonly skillName: string;
  readonly skillOutputPath: string;
}> {
  const workspaceRoot = await tempDir("bkg-legacy-seed-import-");
  await cp(
    join(REPO_ROOT, ".agents/skills/curate-book-collection"),
    join(workspaceRoot, ".agents/skills/curate-book-collection"),
    { recursive: true },
  );
  for (const book of LEGACY_BOOKS) {
    await buildRealEpub(join(workspaceRoot, book.relativePath), book.bookKey);
  }

  const skillName = "legacy-seed-import-fixture";
  const prepared = await prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: skillName });
  if (prepared.run.status !== "awaiting_book_keys") throw new Error("test setup: expected awaiting_book_keys");

  const entries = prepared.run.pendingBookKeys.map((pending) => {
    const book = LEGACY_BOOKS.find((candidate) => pending.relativePath.endsWith(`${candidate.bookKey}.epub`));
    if (!book) throw new Error(`test setup: unexpected pending book key entry ${pending.relativePath}`);
    return { relativePath: pending.relativePath, sourceSha256: pending.sourceSha256, bookKey: book.bookKey, mode: "new_key" as const };
  });
  const resolved = await resolveBookKeyAssignment({
    workspaceRoot,
    runId: prepared.run.runId,
    assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
    getCurrentParserFingerprint: async () => "parser_x",
    getAnchorResolverFingerprint: async () => REAL_RESOLVER_FINGERPRINT,
  });
  if (resolved.outcome !== "awaiting_generation_review") {
    throw new Error(`test setup: expected awaiting_generation_review, got ${resolved.outcome}`);
  }
  const routeKey = resolved.run.targetRouteKey;
  const collectionId = resolved.run.targetCollectionId;
  const runRoot = join(workspaceRoot, ".work/collections", prepared.run.runId);
  const candidateCompiledRoot = join(runRoot, "compiled");
  const candidateCurationRoot = join(runRoot, "curation");

  for (const book of LEGACY_BOOKS) {
    const base = bookMapYaml(book);
    await writeYaml(join(candidateCurationRoot, "books", book.bookKey, "book-map.yaml"), options.withConnections ? {
      ...base,
      themes: [...base.themes, {
        key: "second-theme",
        title: "第二占位主题",
        summary: "第二主题用于验证同一批 legacy authority 中的多条既有跨书关系。每条关系都必须被逐条绑定并原样迁移。",
        sourceRefs: ["some-source"],
        itemRefs: [`${book.bookKey}-item-2`],
      }],
      items: [...base.items, {
        ...base.items[0],
        key: `${book.bookKey}-item-2`,
        title: `${book.title}的第二占位节点`,
      }],
    } : base);
    await prepareBookLock(
      { workspaceRoot, candidateCompiledRoot, candidateCurationRoot, getAnchorResolverFingerprint: async () => REAL_RESOLVER_FINGERPRINT },
      { bookKey: book.bookKey, plan: "create" },
    );
  }

  const collection = {
    id: collectionId,
    name: "Legacy Seed Import Fixture",
    description: "importLegacySeeds 集成测试用的占位 legacy Collection。",
    skill_name: skillName,
    slug: skillName,
    contentLocale: "zh-CN",
    bookKeys: LEGACY_BOOKS.map((book) => book.bookKey),
    sourceInputs: LEGACY_BOOKS.map((book) => book.relativePath),
    skillOutputPath: `.agents/skills/${skillName}/`,
    purpose: "synthesis" as const,
    depth: "study" as const,
    curationProfile: "standard" as const,
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 1, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  };
  await writeYaml(join(candidateCurationRoot, "collections", routeKey, "collection.yaml"), collection);
  const legacyConnections = options.withConnections ? [
    {
      key: "legacy-main-connection",
      title: "第一条旧关系",
      from: "legacy-alpha/legacy-alpha-item",
      to: "legacy-beta/legacy-beta-item",
      type: "complementary_combination",
      explanation: "第一条已经发布的旧关系必须由迁移 receipt 精确保留。",
      evidenceSourceRefs: ["legacy-alpha/some-source", "legacy-beta/some-source"],
    },
    {
      key: "legacy-second-connection",
      title: "第二条旧关系",
      from: "legacy-alpha/legacy-alpha-item-2",
      to: "legacy-beta/legacy-beta-item-2",
      type: "supports",
      explanation: "第二条已经发布的旧关系也必须独立绑定，不能被全拒绝 receipt 丢失。",
      evidenceSourceRefs: ["legacy-alpha/some-source", "legacy-beta/some-source"],
    },
  ] : [];
  await writeYaml(join(candidateCurationRoot, "collections", routeKey, "connections.yaml"), { connections: legacyConnections });
  if (options.withConnections) {
    await writeYaml(join(candidateCurationRoot, "collections", routeKey, "views/overview.yaml"), {
      type: "overview",
      recommendedConnectionKeys: legacyConnections.map((connection) => connection.key),
    });
  }
  const descriptor = buildCurationDescriptor({ workspaceRoot, collection, routeKey });
  const lock = buildCurationLock(descriptor);
  await mkdir(join(candidateCurationRoot, "collections", routeKey), { recursive: true });
  await writeFile(
    join(candidateCurationRoot, "collections", routeKey, "curation.lock.json"),
    canonicalJsonFile(lock),
    "utf8",
  );

  // Promote the candidate straight into authority — simulating a legacy Collection that has
  // always lived at these paths, never through completeDirectBuild's own promotion step.
  await cp(join(candidateCurationRoot, "collections", routeKey), join(workspaceRoot, CURATION_COLLECTIONS_DIR, routeKey), {
    recursive: true,
  });
  const sourceManifestFiles = [];
  for (const book of LEGACY_BOOKS) {
    await cp(join(candidateCurationRoot, "books", book.bookKey), join(workspaceRoot, CURATION_BOOKS_DIR, book.bookKey), {
      recursive: true,
    });
    await cp(join(candidateCompiledRoot, "books", book.bookKey), join(workspaceRoot, COMPILED_BOOKS_DIR, book.bookKey), {
      recursive: true,
    });
    const { manifest } = await readBookPackageFiles(join(workspaceRoot, COMPILED_BOOKS_DIR, book.bookKey));
    const sourceAbsolutePath = join(workspaceRoot, book.relativePath);
    const stats = await stat(sourceAbsolutePath);
    sourceManifestFiles.push({
      sourceKey: book.bookKey,
      relativePath: book.relativePath,
      format: "epub" as const,
      parserProfile: "epub-v1",
      parserFingerprint: manifest.parserFingerprint,
      parserDescriptorHash: `sha256:${createHash("sha256").update(manifest.parserFingerprint).digest("hex")}`,
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
      sha256: await sha256OfFile(sourceAbsolutePath),
      bookKey: book.bookKey,
      sourceGranularity: "paragraph" as const,
      traceabilityStatus: "ready" as const,
    });
  }
  await mkdir(join(workspaceRoot, COMPILED_COLLECTIONS_DIR, collectionId), { recursive: true });
  await writeFile(
    join(workspaceRoot, COMPILED_COLLECTIONS_DIR, collectionId, "source-manifest.json"),
    canonicalJsonFile({
      schemaVersion: 2,
      collectionId,
      sourceInputs: LEGACY_BOOKS.map((book) => book.relativePath),
      anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT,
      scannedAt: new Date().toISOString(),
      files: [...sourceManifestFiles].sort((left, right) => left.relativePath.localeCompare(right.relativePath)),
    }),
    "utf8",
  );

  return { workspaceRoot, routeKey, collectionId, skillName, skillOutputPath: `.agents/skills/${skillName}/` };
}

describe("importLegacySeeds", () => {
  it("projects one verified shared package across aliases and fills only missing v4 diagnostics", async () => {
    const { workspaceRoot } = await seedLegacyWorkspace();
    const sourcePath = join(workspaceRoot, LEGACY_BOOKS[0]!.relativePath);
    const sourceBytes = await readFile(sourcePath);
    const originalRoot = join(workspaceRoot, COMPILED_BOOKS_DIR, "legacy-alpha");
    const { manifest } = await readBookPackageFiles(originalRoot);
    const ingested = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes,
      sourceExtension: ".epub",
      parserFingerprint: manifest.parserFingerprint,
      packageCandidateRoot: originalRoot,
    });

    const aliasRoot = join(workspaceRoot, COMPILED_BOOKS_DIR, "legacy-alpha-alias");
    await materializeProjectedBookPackage(
      workspaceRoot,
      ingested.packageId,
      "legacy-alpha-alias",
      ingested.treeHash,
      aliasRoot,
    );
    const currentReport = JSON.parse(await readFile(join(originalRoot, "parse-report.json"), "utf8")) as Record<string, unknown>;
    delete currentReport.sourceFormat;
    delete currentReport.parserProfile;
    delete currentReport.physicalUnitCount;
    delete currentReport.structureSource;
    await writeFile(
      join(aliasRoot, "parse-report.json"),
      canonicalJsonFile({ ...currentReport, bookKey: "legacy-alpha-alias" }),
      "utf8",
    );

    const candidateRoot = join(workspaceRoot, ".work/alias-candidate");
    const staged = await stageLegacyBookPackage({
      workspaceRoot,
      legacyPackageRoot: aliasRoot,
      candidatePackageRoot: candidateRoot,
      sourceBytes,
      bookKey: "legacy-alpha-alias",
    });

    expect(staged).toEqual({ packageId: ingested.packageId, reusedCanonicalPackage: true });
    const report = JSON.parse(await readFile(join(candidateRoot, "parse-report.json"), "utf8")) as Record<string, unknown>;
    expect(report).toMatchObject({
      bookKey: "legacy-alpha-alias",
      sourceFormat: "epub",
      parserProfile: "epub-v1",
      physicalUnitCount: expect.any(Number),
      structureSource: expect.any(String),
    });
    expect((await readProjectedBookPackage(workspaceRoot, staged.packageId, "legacy-alpha-alias", ingested.treeHash)).manifest.bookKey)
      .toBe("legacy-alpha-alias");
  }, 90_000);

  it("rejects an exact package whose occurrence set mixes compatible and incompatible parser metadata", async () => {
    const { workspaceRoot } = await seedLegacyWorkspace();
    const sourcePath = join(workspaceRoot, LEGACY_BOOKS[0]!.relativePath);
    const sourceBytes = await readFile(sourcePath);
    const originalRoot = join(workspaceRoot, COMPILED_BOOKS_DIR, "legacy-alpha");
    const { manifest } = await readBookPackageFiles(originalRoot);
    const compatible = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes,
      sourceExtension: ".epub",
      parserFingerprint: manifest.parserFingerprint,
      packageCandidateRoot: originalRoot,
    });

    const incompatibleRoot = join(workspaceRoot, ".work/incompatible-occurrence");
    await cp(originalRoot, incompatibleRoot, { recursive: true });
    const incompatibleReport = JSON.parse(
      await readFile(join(incompatibleRoot, "parse-report.json"), "utf8"),
    ) as Record<string, unknown>;
    await writeFile(
      join(incompatibleRoot, "parse-report.json"),
      canonicalJsonFile({ ...incompatibleReport, sourceFormat: "html", parserProfile: "html-v1" }),
      "utf8",
    );
    const incompatible = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes,
      sourceExtension: ".epub",
      parserFingerprint: manifest.parserFingerprint,
      packageCandidateRoot: incompatibleRoot,
    });
    expect(incompatible.packageId).toBe(compatible.packageId);

    await expect(stageLegacyBookPackage({
      workspaceRoot,
      legacyPackageRoot: originalRoot,
      candidatePackageRoot: join(workspaceRoot, ".work/rejected-candidate"),
      sourceBytes,
      bookKey: "legacy-alpha",
    })).rejects.toThrow(/occurrence .*sourceFormat\/parserProfile/u);
  }, 90_000);

  it("preserves and replays multiple non-empty legacy connections", async () => {
    const { workspaceRoot, routeKey, collectionId } = await seedLegacyWorkspace({ withConnections: true });
    const result = await importLegacySeeds(workspaceRoot, routeKey, { anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT });
    const lock = JSON.parse(await readFile(join(
      collectionBuildRoot(workspaceRoot, collectionId, result.buildId),
      "authority/collections",
      routeKey,
      "connection-closure.lock.json",
    ), "utf8")) as { acceptedConnections: readonly { key: string }[] };
    expect(lock.acceptedConnections.map((connection) => connection.key).sort()).toEqual([
      "legacy-main-connection",
      "legacy-second-connection",
    ]);
  }, 90_000);

  it("copies legacy semantics without running an LLM", async () => {
    const { workspaceRoot, routeKey, collectionId } = await seedLegacyWorkspace();

    const result = await importLegacySeeds(workspaceRoot, routeKey, { anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT });

    expect(result.outcome).toBe("imported");
    expect(result.llmInvocationCount).toBe(0);
    expect(result.routeKey).toBe(routeKey);
    expect(result.collectionId).toBe(collectionId);
    expect(result.bookKeys).toEqual(["legacy-alpha", "legacy-beta"]);
    expect(result.buildId).toMatch(/^build_[0-9a-f]{64}$/);

    const current = await readCurrent(workspaceRoot, routeKey);
    expect(current?.buildId).toBe(result.buildId);

    expect(await exists(join(workspaceRoot, "dist/data/collections", routeKey, "collection.json"))).toBe(true);
    expect(await exists(join(workspaceRoot, "local-sources/books/legacy-alpha/chapters/ch01.json"))).toBe(true);
    expect(await exists(join(workspaceRoot, ".agents/skills/legacy-seed-import-fixture/SKILL.md"))).toBe(true);

    const manifestPath = join(workspaceRoot, ".work/legacy-seed-imports", `${routeKey}.json`);
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      schemaVersion: number;
      routeKey: string;
      collectionId: string;
      buildId: string;
      books: readonly { bookKey: string; packageId: string }[];
    };
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.routeKey).toBe(routeKey);
    expect(manifest.collectionId).toBe(collectionId);
    expect(manifest.buildId).toBe(result.buildId);
    expect(manifest.books.map((book) => book.bookKey)).toEqual(["legacy-alpha", "legacy-beta"]);
    for (const book of manifest.books) {
      expect(book.packageId).toMatch(/^pkg_[0-9a-f]{64}$/);
    }
  }, 90_000);

  it("is idempotent: rerunning an already-imported route returns the same recorded build without rebuilding", async () => {
    const { workspaceRoot, routeKey } = await seedLegacyWorkspace();
    const first = await importLegacySeeds(workspaceRoot, routeKey, { anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT });

    const second = await importLegacySeeds(workspaceRoot, routeKey, { anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT });

    expect(second.outcome).toBe("already_imported");
    expect(second.buildId).toBe(first.buildId);
    expect(second.bookKeys).toEqual(first.bookKeys);
  }, 90_000);

  it("refuses a route with no legacy collection.yaml", async () => {
    const workspaceRoot = await tempDir("bkg-legacy-seed-import-empty-");
    await expect(
      importLegacySeeds(workspaceRoot, "nonexistent-route--abc123", { anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT }),
    ).rejects.toThrow(LegacySeedImportError);
  });

  it("refuses to overwrite a route that is already an isolated Collection outside this importer's own record", async () => {
    const { workspaceRoot, routeKey } = await seedLegacyWorkspace();
    await importLegacySeeds(workspaceRoot, routeKey, { anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT });
    // Simulate "this route was actually isolated through some other means" by discarding this
    // importer's own record while current.json (written by the real activation transaction) stays.
    await rm(join(workspaceRoot, ".work/legacy-seed-imports", `${routeKey}.json`));

    await expect(
      importLegacySeeds(workspaceRoot, routeKey, { anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT }),
    ).rejects.toThrow(LegacySeedImportError);
  }, 90_000);
});
