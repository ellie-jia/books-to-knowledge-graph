import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  chapterDigestsLockSchema,
  parserConfigHash,
  parserDescriptorFingerprint,
  type BookKeyAssignmentEntry,
  type RemovalDecisionSet,
} from "@bkg/schema";
import { collectionCurationSchema } from "@bkg/schema";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { ingestSourcePackage, treeHash } from "../collection-storage/source-library.js";
import { sealBuild } from "../collection-storage/sealed-build.js";
import { collectionBuildManifestSchema } from "@bkg/schema";
import { stringify as stringifyYaml } from "yaml";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { presentConfirmation } from "./generation-request-cli.js";
import { readRun } from "./run-store.js";
import {
  UpdateCoordinatorError,
  assignmentModeRequiresFullChapterAnalysis,
  computeBookKeyAssignmentHash,
  computeRemovalDecisionHash,
  prepareUpdate,
  pruneRemovedChapterDigests,
  resolveGenerationConfirmation,
  resolveRemovalConfirmation,
  resolveUpdateBookKeyAssignment,
  resolveUpdateSkillConflictChoice,
} from "./update-coordinator.js";

describe("chapter Digest incremental maintenance", () => {
  it("reuses an active compatible identity but fully analyzes new or toolchain-rebuilt identities", () => {
    expect(assignmentModeRequiresFullChapterAnalysis("reuse_active")).toBe(false);
    expect(assignmentModeRequiresFullChapterAnalysis("new_key")).toBe(true);
    expect(assignmentModeRequiresFullChapterAnalysis("reuse_identity_rebuild")).toBe(true);
  });

  it("removes deleted chapters from both the Digest directory and its durable lock", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-prune-chapter-digests-"));
    tempRoots.push(root);
    const bookRoot = join(root, "books/book-a");
    await mkdir(join(bookRoot, "chapter-digests"), { recursive: true });
    await writeFile(join(bookRoot, "chapter-digests/ch01.yaml"), "chapterKey: ch01\n", "utf8");
    await writeFile(join(bookRoot, "chapter-digests/ch02.yaml"), "chapterKey: ch02\n", "utf8");
    const entry = (chapterKey: string) => ({
      chapterKey,
      chapterContentHash: sha256Of(`${chapterKey}-content`),
      plannerFingerprint: sha256Of("planner"),
      digestContractFingerprint: sha256Of("contract"),
      chunkPlanHash: sha256Of(`${chapterKey}-plan`),
      chunkCount: 1,
      chunkCompletions: [{ chunkKey: `${chapterKey}--001`, requestHash: sha256Of("request"), completionHash: sha256Of("completion") }],
      mergeReceiptHash: sha256Of("merge"),
      digestHash: sha256Of(`${chapterKey}-digest`),
      sourceRefs: [],
      promotedNodeRefs: [],
    });
    await writeFile(
      join(bookRoot, "chapter-digests.lock.json"),
      `${JSON.stringify({ schemaVersion: 2, bookKey: "book-a", entries: [entry("ch01"), entry("ch02")] })}\n`,
      "utf8",
    );

    await pruneRemovedChapterDigests(root, new Map([["book-a", ["ch02"]]]));

    await expect(readFile(join(bookRoot, "chapter-digests/ch02.yaml"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(bookRoot, "chapter-digests/ch01.yaml"), "utf8")).toContain("ch01");
    const lock = chapterDigestsLockSchema.parse(JSON.parse(await readFile(join(bookRoot, "chapter-digests.lock.json"), "utf8")));
    expect(lock.entries.map((item) => item.chapterKey)).toEqual(["ch01"]);
  });
});

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const PARSER_DIR = resolve(REPO_ROOT, "parser");

let tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })));
  tempRoots = [];
});

async function freshWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bkg-update-coordinator-"));
  tempRoots.push(dir);
  await cp(join(REPO_ROOT, ".agents/skills/curate-book-collection"), join(dir, ".agents/skills/curate-book-collection"), { recursive: true });
  return dir;
}

async function writeText(base: string, relativePath: string, contents: string | Uint8Array): Promise<void> {
  const target = join(base, ...relativePath.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, typeof contents === "string" ? "utf8" : undefined);
}

function sha256Of(bytes: string | Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function buildReadyEpub(destinationAbsolutePath: string): Promise<void> {
  const script = `
import sys
sys.path.insert(0, "tests")
from fixtures.epub_builder import FixtureDoc, NavPoint, build_epub
from pathlib import Path
paragraph = "这是一段用于测试的占位正文，需要足够长以越过正文字符下限。" * 13
docs = [
    FixtureDoc(href=f"text/ch{i:02d}.xhtml", paragraphs=tuple(f"{paragraph}第{i}章第{n}段。" for n in range(20)))
    for i in range(1, 4)
]
nav = [NavPoint(label=f"第{i}章 占位", target=f"text/ch{i:02d}.xhtml") for i in range(1, 4)]
build_epub(Path(${JSON.stringify(destinationAbsolutePath)}), docs=docs, nav_points=nav)
`;
  await execFileAsync("uv", ["run", "--directory", PARSER_DIR, "python3", "-c", script], { cwd: REPO_ROOT });
}

const REAL_RESOLVER_FINGERPRINT = await getCurrentAnchorResolverFingerprint("");
const getRealAnchorResolverFingerprint = async () => REAL_RESOLVER_FINGERPRINT;

const TEST_PARSER_CONFIG = {
  sourceFormat: "epub" as const,
  unicode_normalization: "NFC",
  extraction_backend: "test-parser",
  min_paragraph_characters: 2,
  min_paragraph_count: 1,
  min_body_character_count: 2,
  min_nav_coverage_ratio: 0.6,
  min_chapter_paragraphs: 1,
  max_archive_entries: 1,
  max_entry_uncompressed_bytes: 1,
  max_total_uncompressed_bytes: 1,
  max_compression_ratio: 1,
  text_unit_contract: "unicode-scalar-v1" as const,
  max_paragraph_unicode_scalars: 12000 as const,
  max_paragraph_utf8_bytes: 36000 as const,
};

function testParserDescriptor(seed: string) {
  const payload = {
    parserCodeVersion: seed,
    anchorSchemaVersion: 1,
    bookPackageSchemaVersion: 4 as const,
    sourceFormat: "epub" as const,
    parserProfile: "epub-v1",
    parserConfigHash: parserConfigHash(TEST_PARSER_CONFIG),
    extractionBackend: "test-parser",
    formatConfig: TEST_PARSER_CONFIG,
    pythonVersion: "3.12.0",
    unicodeVersion: "15.0.0",
  };
  const fingerprint = parserDescriptorFingerprint(payload);
  return { descriptor: { ...payload, parserFingerprint: fingerprint }, fingerprint };
}

/**
 * Matches `writeAuthoritativeBook`'s own default seed (`parserFingerprintSeed ?? "parser_seed_default"`).
 * Tests that construct a `getCurrentParserFingerprint` mock for reasons unrelated to descriptor
 * drift (e.g. checking `new_key`/`removal` flows) must still report every already-active,
 * default-seeded book as non-drifted, or `prepareUpdate`'s per-book drift check would spuriously
 * promote it to rebuild-required and the test's later resume steps would see a stale change-set.
 */
const DEFAULT_ACTIVE_FINGERPRINT = testParserDescriptor("parser_seed_default").fingerprint;

const PLACEHOLDER_TEXT = `占位正文。${"填充内容用于满足引文预算下限。".repeat(20)}`;
const PLACEHOLDER_TEXT_HASH = sha256Of(PLACEHOLDER_TEXT);
const PLACEHOLDER_ANCHOR_ID = `pa_${createHash("sha256")
  .update(["text/ch01.xhtml", PLACEHOLDER_TEXT_HASH, "0"].join("\0"), "utf8")
  .digest("hex")
  .slice(0, 12)}`;

/** Writes a fully authoritative book (compiled + curation), with real bytes on disk at `relativePath`. */
async function writeAuthoritativeBook(
  workspaceRoot: string,
  bookKey: string,
  relativePath: string,
  content: string | Uint8Array,
  parserFingerprintSeed: string,
  formatOverride?: { readonly sourceFormat: string; readonly parserProfile: string },
): Promise<{ readonly sha256: string; readonly parserFingerprint: string }> {
  const sha256 = sha256Of(content);
  await writeText(workspaceRoot, relativePath, content);
  const { descriptor, fingerprint } = testParserDescriptor(parserFingerprintSeed);
  const sourceFormat = formatOverride?.sourceFormat ?? "epub";
  const parserProfile = formatOverride?.parserProfile ?? "epub-v1";

  const placeholderTextHash = PLACEHOLDER_TEXT_HASH;
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/manifest.json`,
    JSON.stringify({
      bookKey,
      title: bookKey,
      author: "Test Author",
      language: "zh-CN",
      sourceFile: relativePath,
      sourceSha256: sha256,
      sourceFormat,
      parserProfile,
      parserFingerprint: fingerprint,
      parserDescriptor: { ...descriptor, sourceFormat, parserProfile },
      bookPackageSchemaVersion: 4,
      sourceGranularity: "paragraph",
      traceabilityStatus: "ready",
      contentType: "text",
    }),
  );
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/chapters.json`,
    JSON.stringify({ bookKey, chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: [PLACEHOLDER_ANCHOR_ID] }] }),
  );
  // summarizeCandidateBook (Task 8) reads physicalUnitCount/structureSource from here — a real
  // authority Book Package always has this alongside manifest.json (books_to_kg.report.write_report
  // runs unconditionally for every ready book), so the fixture must too.
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/parse-report.json`,
    JSON.stringify({ sourceFormat, parserProfile, physicalUnitCount: 1, structureSource: "nav" }),
  );
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/anchors.json`,
    JSON.stringify({
      bookKey,
      anchors: [
        {
          anchorId: PLACEHOLDER_ANCHOR_ID,
          documentRef: "text/ch01.xhtml",
          sourcePosition: { kind: "epub", href: "text/ch01.xhtml", fragment: null },
          textHash: placeholderTextHash,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
      ],
    }),
  );
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/paragraphs.jsonl`,
    `${JSON.stringify({ anchorId: PLACEHOLDER_ANCHOR_ID, chapterKey: "ch01", order: 1, text: PLACEHOLDER_TEXT })}\n`,
  );
  await writeText(
    workspaceRoot,
    `curation/books/${bookKey}/book-map.yaml`,
    stringifyYaml({
      book: bookKey,
      short_title: bookKey,
      focus_summary: "占位摘要。",
      sources: { "some-source": { chapterHint: "第1章 占位", rangeHint: "p001-p001", quoteHint: "占位正文" } },
      themes: [{ key: "main-theme", title: "占位主题", summary: "该主题汇集用于验证更新流程、来源闭包和运行时投影的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。", sourceRefs: ["some-source"], itemRefs: ["placeholder-item"] }],
      items: [
        {
          key: "placeholder-item",
          type: "claim",
          title: "占位节点",
          summary: "占位节点摘要。",
          sourceRefs: ["some-source"],
          provenance: "author_explicit",
          titleSource: "curated_label",
        },
      ],
      relations: [],
      retiredKeys: { items: [], relations: [], sources: [] },
    }),
  );
  await writeText(
    workspaceRoot,
    `curation/books/${bookKey}/anchors.lock.json`,
    JSON.stringify({
      "some-source": {
        confirmed: { anchors: [{ anchorId: PLACEHOLDER_ANCHOR_ID, textHash: placeholderTextHash, previousHash: null, nextHash: null }], sourceSha256: sha256, parserFingerprint: fingerprint },
        migration: {
          status: "unchanged",
          anchorOutcomes: [
            { anchorId: PLACEHOLDER_ANCHOR_ID, status: "unchanged", candidateAnchorIds: [PLACEHOLDER_ANCHOR_ID], candidateBasis: "exact_hash", candidatesTruncated: false },
          ],
          sourceSha256: sha256,
          parserFingerprint: fingerprint,
          anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT,
        },
      },
    }),
  );
  return { sha256, parserFingerprint: fingerprint };
}

type BookSpec = {
  readonly bookKey: string;
  readonly relativePath: string;
  readonly content: string | Uint8Array;
  readonly parserFingerprintSeed?: string;
  readonly formatOverride?: { readonly sourceFormat: string; readonly parserProfile: string };
};

/** Writes a fully self-consistent published Collection: collection.yaml, source-manifest.json, and every book's compiled+curation authority. */
async function setupPublishedCollection(
  workspaceRoot: string,
  options: {
    readonly collectionId: string;
    readonly routeKey: string;
    readonly skillName: string;
    readonly books: readonly BookSpec[];
  },
): Promise<{ readonly shaByBookKey: ReadonlyMap<string, string> }> {
  const shaByBookKey = new Map<string, string>();
  const manifestFiles = [];
  for (const book of options.books) {
    const { sha256 } = await writeAuthoritativeBook(
      workspaceRoot,
      book.bookKey,
      book.relativePath,
      book.content,
      book.parserFingerprintSeed ?? "parser_seed_default",
      book.formatOverride,
    );
    shaByBookKey.set(book.bookKey, sha256);
    manifestFiles.push({
      sourceKey: book.bookKey,
      relativePath: book.relativePath,
      format: book.formatOverride?.sourceFormat ?? "epub",
      size: book.content.length,
      modifiedAt: "2026-01-01T00:00:00Z",
      sha256,
      bookKey: book.bookKey,
      sourceGranularity: "paragraph",
      traceabilityStatus: "ready",
    });
  }
  manifestFiles.sort((a, b) => (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0));

  await writeText(
    workspaceRoot,
    `compiled/collections/${options.collectionId}/source-manifest.json`,
    JSON.stringify({
      collectionId: options.collectionId,
      sourceInputs: options.books.map((book) => book.relativePath),
      parserVersion: "test-1",
      parserConfigHash: "cfg_test",
      parserFingerprint: "parser_test",
      anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT,
      scannedAt: "2026-01-01T00:00:00Z",
      files: manifestFiles,
    }),
  );
  const collection = collectionCurationSchema.parse({
      id: options.collectionId,
      name: "Test Collection",
      description: "测试用 Collection。",
      skill_name: options.skillName,
      slug: options.skillName,
      contentLocale: "zh-CN",
      bookKeys: options.books.map((book) => book.bookKey),
      sourceInputs: options.books.map((book) => book.relativePath),
      skillOutputPath: `.agents/skills/${options.skillName}/`,
      purpose: "synthesis",
      depth: "study",
      defaultCanvasPresetKey: "full-graph",
      releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  });
  await writeText(workspaceRoot, `curation/collections/${options.routeKey}/collection.yaml`, stringifyYaml(collection));
  await writeText(
    workspaceRoot,
    `curation/collections/${options.routeKey}/curation.lock.json`,
    canonicalJsonFile(buildCurationLock(buildCurationDescriptor({ workspaceRoot, collection, routeKey: options.routeKey }), [])),
  );
  // loadCuration (direct activation's own compile path) requires this file to exist, unlike the
  // older paths every other test using this fixture only ever exercised.
  await writeText(workspaceRoot, `curation/collections/${options.routeKey}/connections.yaml`, stringifyYaml({ connections: [] }));
  const authorityRoot = join(workspaceRoot, "curation");
  const emptyIdentity = canonicalJsonFile({ schemaVersion: 1, publishedKeys: { items: {}, relations: {}, sources: {}, presentations: {} } });
  await writeText(workspaceRoot, `curation/collections/${options.routeKey}/identity.lock.json`, emptyIdentity);
  const books = [];
  for (const book of options.books) {
    await writeText(workspaceRoot, `curation/books/${book.bookKey}/identity.lock.json`, canonicalJsonFile({ schemaVersion: 1, publishedKeys: { items: {}, relations: {}, sources: {}, presentations: {} } }));
    const sourceBytes = Buffer.from(book.content);
    const manifest = JSON.parse(await readFile(join(workspaceRoot, `compiled/books/${book.bookKey}/manifest.json`), "utf8"));
    const ingested = await ingestSourcePackage({ workspaceRoot, sourceBytes, sourceExtension: ".epub", parserFingerprint: manifest.parserFingerprint, packageCandidateRoot: join(workspaceRoot, `compiled/books/${book.bookKey}`) });
    const occurrenceDestination = join(authorityRoot, "books", book.bookKey, "occurrences", ingested.occurrenceDiagnostics.occurrenceId, "parse-report.json");
    await mkdir(dirname(occurrenceDestination), { recursive: true });
    await cp(ingested.occurrenceDiagnostics.path, occurrenceDestination);
    books.push({ bookKey: book.bookKey, relativePath: book.relativePath, sourceSha256: manifest.sourceSha256, sourceFormat: manifest.sourceFormat, parserProfile: manifest.parserProfile, parserFingerprint: manifest.parserFingerprint, packageId: ingested.packageId, packageTreeHash: ingested.treeHash, occurrenceId: ingested.occurrenceDiagnostics.occurrenceId });
  }
  const runtimeRoot = join(workspaceRoot, ".work/test-runtime");
  const skillRoot = join(workspaceRoot, ".work/test-skill");
  await writeText(runtimeRoot, `data/collections/${options.routeKey}/collection.json`, canonicalJsonFile({ id: options.collectionId, name: collection.name, description: collection.description, slug: collection.slug, routeKey: options.routeKey, contentLocale: collection.contentLocale, skillName: collection.skill_name, skillBrowsePath: `dist/skills/${options.routeKey}`, bookKeys: collection.bookKeys, defaultCanvasPresetKey: collection.defaultCanvasPresetKey, sourceMaintenanceStatus: null, schemaVersion: 1 }));
  for (const book of options.books) {
    await writeText(runtimeRoot, `data/collections/${options.routeKey}/books/${book.bookKey}.json`, canonicalJsonFile({ key: book.bookKey }));
  }
  await writeText(skillRoot, "SKILL.md", `---\nname: ${options.skillName}\ndescription: Fixture\n---\n# fixture\n`);
  const manifest = collectionBuildManifestSchema.parse({ schemaVersion: 1, collectionId: options.collectionId, routeKey: options.routeKey, curationDescriptorFingerprint: `sha256:${"1".repeat(64)}`, sourceInputs: options.books.map((book) => book.relativePath), books: books.sort((a, b) => a.bookKey.localeCompare(b.bookKey)), artifacts: { authority: await treeHash(authorityRoot), runtime: await treeHash(runtimeRoot), skill: await treeHash(skillRoot) }, validation: { passed: true, checkedRules: [] } });
  const manifestHash = hashCanonical(manifest);
  const buildId = `build_${manifestHash.slice(7)}`;
  await sealBuild({ workspaceRoot, buildId, manifest, authorityRoot, runtimeRoot, skillRoot });
  await writeText(workspaceRoot, `collections/${options.routeKey}/current.json`, canonicalJsonFile({ schemaVersion: 1, collectionId: options.collectionId, routeKey: options.routeKey, buildId, manifestHash }));
  return { shaByBookKey };
}

const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const ROUTE_KEY = "negotiation-strategy--a13f2c";
const SKILL_NAME = "negotiation-strategy";

describe("semantic recuration generation review", () => {
  it("normalizes the authority Skill destination before binding generation confirmation", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: ROUTE_KEY,
      recurate: true,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_generation_review");
    if (prepared.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const request = JSON.parse(await readFile(join(workspaceRoot, `.work/collections/${prepared.run.runId}/generation-request.json`), "utf8")) as { confirmationDefaults: { skillOutputPath: string } };
    expect(request.confirmationDefaults.skillOutputPath).toBe(`.agents/skills/${SKILL_NAME}`);
  });
});

function submitAssignment(entries: readonly BookKeyAssignmentEntry[]) {
  return { entries: [...entries].sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1)), assignmentHash: computeBookKeyAssignmentHash(entries) };
}

function submitRemoval(entries: RemovalDecisionSet["entries"]) {
  return { entries: [...entries].sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1)), decisionHash: computeRemovalDecisionHash(entries) };
}

/**
 * `update` always checks its own already-declared Skill destination, which it already owns —
 * so every real run passes through `awaiting_skill_conflict_choice` with `conflictKind:
 * "same_owner"` before reaching `awaiting_generation_review`. `update_fold_in` is the natural default
 * (product-spec §8.1: "保留现有 Skill，只合并新增或修改书籍"), never a handoff for `update`.
 */
async function resolveThroughOwnSkill(
  workspaceRoot: string,
  runId: string,
  getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>,
) {
  const result = await resolveUpdateSkillConflictChoice({
    workspaceRoot,
    runId,
    choice: { kind: "update_fold_in", renamedSkillName: null },
    getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    ...(getCurrentParserFingerprint ? { getCurrentParserFingerprint } : {}),
  });
  return result;
}

describe("prepareUpdate — locate, expand/hash, change-set, first waiting state", () => {
  it("with nothing changed at all, fast-forwards straight through removal/book-key stops (there are none) to the Skill check", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });

    const result = await prepareUpdate({ workspaceRoot, target: COLLECTION_ID, getAnchorResolverFingerprint: getRealAnchorResolverFingerprint });

    // update always already owns its own declared Skill path -> same_owner, never skipped outright.
    expect(result.outcome).toBe("awaiting_skill_conflict_choice");
    if (result.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
    expect(result.run.skillConflictRequest.conflictKind).toBe("same_owner");

    const confirmed = await resolveThroughOwnSkill(workspaceRoot, result.run.runId);
    expect(confirmed.outcome).toBe("awaiting_generation_review");
  });

  it("reuses the Collection's last authoritative sourceInputs when inputExpressions is omitted", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });

    const result = await prepareUpdate({ workspaceRoot, target: ROUTE_KEY, getAnchorResolverFingerprint: getRealAnchorResolverFingerprint });

    if (result.run.status === "awaiting_removal_confirmation" || result.run.status === "awaiting_book_keys") throw new Error("unreachable");
    expect(result.run.inputSnapshot.sourceInputs).toEqual(["data/books/advantage.epub"]);
  });

  it("a removed source stops at awaiting_removal_confirmation before anything else", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    // advantage.epub no longer exists in the rescanned directory.
    await rm(join(workspaceRoot, "data/books/advantage.epub"), { force: true });

    const result = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("awaiting_removal_confirmation");
    if (result.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");
    expect(result.run.pendingRemovals).toEqual([{ relativePath: "data/books/advantage.epub", bookKey: "advantage" }]);
  });

  it("an added source with undetermined identity stops at awaiting_book_keys", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await writeText(workspaceRoot, "data/books/harvard.epub", "BBB content");

    const result = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("awaiting_book_keys");
    if (result.run.status !== "awaiting_book_keys") throw new Error("unreachable");
    expect(result.run.pendingBookKeys.map((entry) => entry.relativePath)).toEqual(["data/books/harvard.epub"]);
  });

  it("rejects an unknown --rebuild bookKey outright, before any run is created", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });

    await expect(
      prepareUpdate({
        workspaceRoot,
        target: COLLECTION_ID,
        rebuildBookKeys: ["not-a-real-book"],
        getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      }),
    ).rejects.toThrow();
  });
});

describe("prepareUpdate — explicit --rebuild forces re-analyze even though nothing changed", () => {
  it("promotes the requested bookKey to rebuild-required and re-analyzes it, keeping the same bookKey", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/advantage.epub"));
    const originalEpub = await readFile(join(workspaceRoot, "data/books/advantage.epub"));
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: originalEpub }],
    });

    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      rebuildBookKeys: ["advantage"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
    const result = await resolveThroughOwnSkill(workspaceRoot, prepared.run.runId);

    expect(result.outcome).toBe("awaiting_generation_review");
    const candidateManifestPath = join(workspaceRoot, result.run.candidateRoot, "books/advantage/manifest.json");
    const candidateManifest = JSON.parse(await readFile(candidateManifestPath, "utf8"));
    expect(candidateManifest.bookKey).toBe("advantage");
  }, 30_000);
});

describe("prepareUpdate — per-book descriptor drift (Task 8)", () => {
  it("promotes a book whose own format+profile fingerprint drifted to rebuild-required and re-analyzes it, even though its source bytes are unchanged", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/advantage.epub"));
    const originalEpub = await readFile(join(workspaceRoot, "data/books/advantage.epub"));
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: originalEpub, parserFingerprintSeed: "seed_stored" }],
    });

    const storedFingerprint = testParserDescriptor("seed_stored").fingerprint;
    const driftedCurrentFingerprint = testParserDescriptor("seed_current_differs").fingerprint;
    expect(driftedCurrentFingerprint).not.toBe(storedFingerprint);

    const getCurrentParserFingerprint = async (sourceFormat: string, parserProfile: string) => {
      expect(sourceFormat).toBe("epub");
      expect(parserProfile).toBe("epub-v1");
      return driftedCurrentFingerprint;
    };
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      getCurrentParserFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
    // Every resume step must recompute descriptor drift the same way prepare did, or its
    // recomputed change-set hash will never match the one stored at prepare time.
    const result = await resolveThroughOwnSkill(workspaceRoot, prepared.run.runId, getCurrentParserFingerprint);

    expect(result.outcome).toBe("awaiting_generation_review");
    if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const candidateManifestPath = join(workspaceRoot, result.run.candidateRoot, "books/advantage/manifest.json");
    const candidateManifest = JSON.parse(await readFile(candidateManifestPath, "utf8"));
    expect(candidateManifest.bookKey).toBe("advantage");
  }, 30_000);

  it("leaves a book unchanged when its own format+profile fingerprint still matches — no spurious rebuild", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content", parserFingerprintSeed: "seed_stored" }],
    });
    const stableFingerprint = testParserDescriptor("seed_stored").fingerprint;

    const result = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      getCurrentParserFingerprint: async () => stableFingerprint,
    });
    expect(result.outcome).toBe("awaiting_skill_conflict_choice");
    const outcome = await resolveThroughOwnSkill(workspaceRoot, result.run.runId);
    expect(outcome.outcome).toBe("awaiting_generation_review");
    // No re-analysis happened: the complete candidate retained the predecessor's projected package.
    expect(JSON.parse(await readFile(
      join(workspaceRoot, outcome.run.candidateRoot, "books/advantage/manifest.json"),
      "utf8",
    )).parserFingerprint).toBe(stableFingerprint);
  });

  it("treats a missing capability (format the current Parser can't report on) as drift, not as unchanged", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content", parserFingerprintSeed: "seed_stored" }],
    });
    await buildReadyEpub(join(workspaceRoot, "data/books/advantage.epub"));
    const epubBytes = await readFile(join(workspaceRoot, "data/books/advantage.epub"));
    const epubSha = `sha256:${createHash("sha256").update(epubBytes).digest("hex")}`;
    const manifestPath = join(workspaceRoot, `compiled/collections/${COLLECTION_ID}/source-manifest.json`);
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.files[0].sha256 = epubSha;
    await writeFile(manifestPath, JSON.stringify(manifest), "utf8");

    // Simulates a capability that is missing/unavailable for this book's format.
    const getCurrentParserFingerprint = async () => null;
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      getCurrentParserFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
    const result = await resolveThroughOwnSkill(workspaceRoot, prepared.run.runId, getCurrentParserFingerprint);
    expect(result.outcome).toBe("awaiting_generation_review");
    if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const candidateManifestPath = join(workspaceRoot, result.run.candidateRoot, "books/advantage/manifest.json");
    const candidateManifest = JSON.parse(await readFile(candidateManifestPath, "utf8"));
    expect(candidateManifest.bookKey).toBe("advantage");
  }, 30_000);
});

describe("prepareUpdate — rename E2E: a.epub -> b.epub, same bytes, never touches the Parser", () => {
  it("preserves the previous bookKey, updates only the source snapshot path, and reuses the seeded package", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/a.epub", content: "AAA content" }],
    });
    await writeText(workspaceRoot, "data/books/b.epub", "AAA content");

    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books/b.epub"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
    const result = await resolveThroughOwnSkill(workspaceRoot, prepared.run.runId);

    expect(result.outcome).toBe("awaiting_generation_review");
    if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    expect(result.run.inputSnapshot.files).toEqual([
      expect.objectContaining({ relativePath: "data/books/b.epub", bookKey: "advantage" }),
    ]);
    // Nothing was passed to the Parser worker: the complete candidate retains the predecessor package.
    expect(JSON.parse(await readFile(
      join(workspaceRoot, result.run.candidateRoot, "books/advantage/manifest.json"),
      "utf8",
    )).bookKey).toBe("advantage");

    const authorityManifestBefore = await readFile(join(workspaceRoot, "compiled/books/advantage/manifest.json"), "utf8");
    const authorityLockBefore = await readFile(join(workspaceRoot, "curation/books/advantage/anchors.lock.json"), "utf8");
    // Re-read authority after the whole prepare completed — byte-identical, never rewritten.
    expect(await readFile(join(workspaceRoot, "compiled/books/advantage/manifest.json"), "utf8")).toBe(authorityManifestBefore);
    expect(await readFile(join(workspaceRoot, "curation/books/advantage/anchors.lock.json"), "utf8")).toBe(authorityLockBefore);
  });

  it("duplicate-hash rename is classified as added+removed, not as a rename", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/a.epub", content: "AAA content" }],
    });
    // Two files with the same content as a.epub — an ambiguous rename target.
    await writeText(workspaceRoot, "data/books/b.epub", "AAA content");
    await writeText(workspaceRoot, "data/books/c.epub", "AAA content");

    const result = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books/b.epub", "data/books/c.epub"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });

    // Both b.epub and c.epub are `added` (undetermined identity); a.epub falls out as removed —
    // but removal is checked BEFORE added, so this lands at awaiting_removal_confirmation first.
    expect(result.outcome).toBe("awaiting_removal_confirmation");
  });
});

describe("state-entry validation: each stage only accepts a run at its Schema-allowed prior status", () => {
  it("resolveRemovalConfirmation rejects a run that is not awaiting_removal_confirmation", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    const prepared = await prepareUpdate({ workspaceRoot, target: COLLECTION_ID, getAnchorResolverFingerprint: getRealAnchorResolverFingerprint });
    expect(prepared.outcome).toBe("awaiting_skill_conflict_choice"); // never reached removal at all

    await expect(
      resolveRemovalConfirmation({
        workspaceRoot,
        runId: prepared.run.runId,
        removalDecision: submitRemoval([]),
        getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      }),
    ).rejects.toThrow(UpdateCoordinatorError);
  });

  it("resolveUpdateBookKeyAssignment rejects a run still awaiting removal confirmation — cannot skip ahead", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await rm(join(workspaceRoot, "data/books/advantage.epub"), { force: true }); // advantage.epub now missing -> removed
    await writeText(workspaceRoot, "data/books/harvard.epub", "BBB content"); // also added
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_removal_confirmation");

    await expect(
      resolveUpdateBookKeyAssignment({
        workspaceRoot,
        runId: prepared.run.runId,
        assignment: submitAssignment([{ relativePath: "data/books/harvard.epub", sourceSha256: sha256Of("BBB content"), bookKey: "harvard", mode: "new_key" }]),
        getCurrentParserFingerprint: async () => "parser_x",
        getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      }),
    ).rejects.toThrow(UpdateCoordinatorError);
  });

  it("resolveUpdateSkillConflictChoice rejects a run not at awaiting_skill_conflict_choice", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await rm(join(workspaceRoot, "data/books/advantage.epub"), { force: true });
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_removal_confirmation"); // not the Skill-conflict stage

    await expect(
      resolveUpdateSkillConflictChoice({
        workspaceRoot,
        runId: prepared.run.runId,
        choice: { kind: "update_fold_in", renamedSkillName: null },
        getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      }),
    ).rejects.toThrow(UpdateCoordinatorError);
  });

  it("resolveGenerationConfirmation rejects a run not at awaiting_generation_review", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await rm(join(workspaceRoot, "data/books/advantage.epub"), { force: true });
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_removal_confirmation");

    await expect(
      resolveGenerationConfirmation({
        workspaceRoot,
        runId: prepared.run.runId,
        getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
        generationDecision: {
          bookKeys: ["advantage"],
          collectionName: "x",
          skillName: SKILL_NAME,
          skillOutputPath: `.agents/skills/${SKILL_NAME}`,
          purpose: "synthesis",
          depth: "study",
          executionMode: "local",
          provider: null,
          remoteContentConsent: null,
          chapterTransferEstimate: null, curationTransferEstimate: null,
          requestHash: `sha256:${"0".repeat(64)}`,
          presentationHash: `sha256:${"0".repeat(64)}`, presentationRevision: 0,
        },
      }),
    ).rejects.toThrow(UpdateCoordinatorError);
  });

  it("SIGINT-then-resume never skips a stage: re-reading the run fresh and continuing lands at the same next state", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await rm(join(workspaceRoot, "data/books/advantage.epub"), { force: true });
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_removal_confirmation");

    // Simulate a fresh process: forget everything in memory, re-read the run from disk.
    const { run: reread } = await readRun(workspaceRoot, prepared.run.runId);
    expect(reread.status).toBe("awaiting_removal_confirmation");
    if (reread.status !== "awaiting_removal_confirmation") throw new Error("unreachable");

    const resumed = await resolveRemovalConfirmation({
      workspaceRoot,
      runId: reread.runId,
      removalDecision: submitRemoval(reread.pendingRemovals.map((entry) => ({ ...entry, decision: "remove" }))),
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(resumed.outcome).toBe("awaiting_skill_conflict_choice");
  });
});

describe("keep_previous re-verification (product-spec §11.2)", () => {
  it("keep_previous re-adds the source as unchanged when the file is still readable at its old path", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    // The file physically still exists, just outside this narrower scan's expression set.
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books/does-not-exist.epub"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_removal_confirmation");
    if (prepared.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");

    const afterRemoval = await resolveRemovalConfirmation({
      workspaceRoot,
      runId: prepared.run.runId,
      removalDecision: submitRemoval(prepared.run.pendingRemovals.map((entry) => ({ ...entry, decision: "keep_previous" }))),
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(afterRemoval.outcome).toBe("awaiting_skill_conflict_choice");
    const result = await resolveThroughOwnSkill(workspaceRoot, afterRemoval.run.runId);

    expect(result.outcome).toBe("awaiting_generation_review");
    if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    expect(result.run.inputSnapshot.files).toEqual([
      expect.objectContaining({ relativePath: "data/books/advantage.epub", bookKey: "advantage" }),
    ]);
  });

  it("blocks the run when keep_previous is chosen for a source that is genuinely unreadable", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await rm(join(workspaceRoot, "data/books/advantage.epub"), { force: true });
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books/does-not-exist.epub"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_removal_confirmation");
    if (prepared.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");

    const result = await resolveRemovalConfirmation({
      workspaceRoot,
      runId: prepared.run.runId,
      removalDecision: submitRemoval(prepared.run.pendingRemovals.map((entry) => ({ ...entry, decision: "keep_previous" }))),
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("blocked");
    if (result.run.status !== "blocked") throw new Error("unreachable");
    expect(result.run.blockedReason.code).toBe("removed_source_unreadable");
  });

  it("remove excludes the book from the effective snapshot going forward", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [
        { bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" },
        { bookKey: "harvard", relativePath: "data/books/harvard.epub", content: "BBB content" },
      ],
    });
    await rm(join(workspaceRoot, "data/books/advantage.epub"), { force: true });
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_removal_confirmation");
    if (prepared.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");

    const afterRemoval = await resolveRemovalConfirmation({
      workspaceRoot,
      runId: prepared.run.runId,
      removalDecision: submitRemoval(prepared.run.pendingRemovals.map((entry) => ({ ...entry, decision: "remove" }))),
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(afterRemoval.outcome).toBe("awaiting_skill_conflict_choice");
    const result = await resolveThroughOwnSkill(workspaceRoot, afterRemoval.run.runId);

    expect(result.outcome).toBe("awaiting_generation_review");
    if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    expect(result.run.inputSnapshot.files.map((file) => file.relativePath)).toEqual(["data/books/harvard.epub"]);
  });
});

describe("added book identity assignment", () => {
  it("rejects reuse_active for a bookKey that exists only outside the active Collection", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      // Same seed as "harvard" below — both are meant to read as not-drifted for this test's own
      // getCurrentParserFingerprint mock, which (like production) only distinguishes by format.
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content", parserFingerprintSeed: "parser_shared" }],
    });
    // "harvard" is already an active bookKey elsewhere in authority inventory (active orphan).
    await writeAuthoritativeBook(workspaceRoot, "harvard", "data/other/harvard-original.epub", "HHH content", "parser_shared");
    await writeText(workspaceRoot, "data/books/harvard.epub", "HHH content");

    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_book_keys");
    if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = prepared.run.pendingBookKeys[0]!;

    const { fingerprint } = testParserDescriptor("parser_shared");
    await expect(resolveUpdateBookKeyAssignment({
        workspaceRoot,
        runId: prepared.run.runId,
        assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "harvard", mode: "reuse_active" }]),
        getCurrentParserFingerprint: async () => fingerprint,
        getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      })).rejects.toThrow(/active Collection|当前 Collection|reuse_active/);
  }, 30_000);

  it("new_key for an added source runs a real analyze", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await buildReadyEpub(join(workspaceRoot, "data/books/harvard.epub"));

    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_book_keys");
    if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = prepared.run.pendingBookKeys[0]!;

    const afterAssignment = await resolveUpdateBookKeyAssignment({
      workspaceRoot,
      runId: prepared.run.runId,
      assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "harvard", mode: "new_key" }]),
      getCurrentParserFingerprint: async () => DEFAULT_ACTIVE_FINGERPRINT,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(afterAssignment.outcome).toBe("awaiting_skill_conflict_choice");
    const result = await resolveThroughOwnSkill(workspaceRoot, afterAssignment.run.runId);

    expect(result.outcome).toBe("awaiting_generation_review");
    if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const candidateManifest = JSON.parse(
      await readFile(join(workspaceRoot, result.run.candidateRoot, "books/harvard/manifest.json"), "utf8"),
    );
    expect(candidateManifest.traceabilityStatus).toBe("ready");
  }, 30_000);
});

describe("resolveGenerationConfirmation — Plan B learning handoff", () => {
  it("keeps the predecessor package only for an explicit changed-source keep_previous choice", async () => {
    const workspaceRoot = await freshWorkspace();
    const seeded = await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await writeText(workspaceRoot, "data/books/advantage.epub", "changed bytes that must not be parsed");

    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      keepPreviousBookKeys: ["advantage"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
    const confirmed = await resolveThroughOwnSkill(workspaceRoot, prepared.run.runId);
    if (confirmed.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const presented = await presentConfirmation({ workspaceRoot, runId: confirmed.run.runId, executionMode: "local" });
    if (presented.run.status !== "awaiting_confirmation") throw new Error("unreachable");
    const request = JSON.parse(await readFile(join(workspaceRoot, presented.run.requestPath), "utf8"));
    const result = await resolveGenerationConfirmation({
      workspaceRoot,
      runId: presented.run.runId,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      generationDecision: {
        bookKeys: ["advantage"], collectionName: "Test Collection", skillName: SKILL_NAME,
        skillOutputPath: `.agents/skills/${SKILL_NAME}`, purpose: "synthesis", depth: "study",
        executionMode: "local", provider: null, remoteContentConsent: null,
        chapterTransferEstimate: null, curationTransferEstimate: null,
        requestHash: request.requestHash, presentationHash: presented.shown.shownHash,
        presentationRevision: presented.shown.revision,
      },
    });
    if (result.run.status !== "awaiting_book_knowledge") throw new Error("unreachable");
    const manifest = JSON.parse(await readFile(join(workspaceRoot, result.run.requestPath), "utf8"));
    expect(manifest.books[0]).toMatchObject({
      bookKey: "advantage",
      sourceReuseDecision: "reuse_explicitly",
    });
    expect(manifest.books[0].packageId).not.toBeUndefined();
    expect(result.run.inputSnapshot.files[0]!.sha256).not.toBe(seeded.shaByBookKey.get("advantage"));
  });

  it("rejects keep_previous for an unchanged or unknown book before creating a run", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    await expect(prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      keepPreviousBookKeys: ["advantage"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    })).rejects.toThrow(/只适用于/);
  });

  it("a pure rename enters Book Knowledge with the new route pinned in the learning manifest", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/a.epub", content: "AAA content" }],
    });
    // resolveGenerationConfirmation's fast path now compiles and activates directly
    // (completeDirectBuild), which loads and strictly verifies the real Book Package —
    // writeAuthoritativeBook's fixture anchors carry a placeholder textHash/anchorId that don't
    // reproduce from its own placeholder paragraph text, and that text (5 graphemes) is also far
    // too short for the quote-hint's 4-grapheme excerpt to clear the 2%-of-body portable-quote
    // budget. Patch anchors/paragraph text to a real, self-consistent, budget-sized replacement
    // rather than changing that widely-shared fixture helper for every other test using it.
    // anchorId mirrors computeAnchorId (validate-book-package.ts): pa_ + sha256(documentRef \0
    // textHash \0 occurrenceIndex).slice(0, 12); text keeps "占位正文" as a literal substring so
    // book-map.yaml's own quoteHint ("占位正文") still resolves against it.
    const ADVANTAGE_FIXTURE_PARAGRAPH_TEXT = `占位正文。${"填充内容用于满足引文预算下限。".repeat(20)}`;
    const realAdvantageTextHash = sha256Of(ADVANTAGE_FIXTURE_PARAGRAPH_TEXT);
    const realAdvantageAnchorId = `pa_${createHash("sha256")
      .update(["text/ch01.xhtml", realAdvantageTextHash, "0"].join("\0"), "utf8")
      .digest("hex")
      .slice(0, 12)}`;
    await writeText(
      workspaceRoot,
      "compiled/books/advantage/anchors.json",
      JSON.stringify({
        bookKey: "advantage",
        anchors: [
          {
            anchorId: realAdvantageAnchorId,
            documentRef: "text/ch01.xhtml",
            sourcePosition: { kind: "epub", href: "text/ch01.xhtml", fragment: null },
            textHash: realAdvantageTextHash,
            occurrenceIndexAmongSameHash: 0,
            previousHash: null,
            nextHash: null,
            chapterKey: "ch01",
            paragraphOrder: 1,
          },
        ],
      }),
    );
    await writeText(
      workspaceRoot,
      "compiled/books/advantage/chapters.json",
      JSON.stringify({ bookKey: "advantage", chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: [realAdvantageAnchorId] }] }),
    );
    await writeText(
      workspaceRoot,
      "compiled/books/advantage/paragraphs.jsonl",
      `${JSON.stringify({ anchorId: realAdvantageAnchorId, chapterKey: "ch01", order: 1, text: ADVANTAGE_FIXTURE_PARAGRAPH_TEXT })}\n`,
    );
    const lockPath = join(workspaceRoot, "curation/books/advantage/anchors.lock.json");
    const lock = JSON.parse(await readFile(lockPath, "utf8")) as {
      "some-source": {
        confirmed: { anchors: Array<Record<string, unknown>> };
        migration: { anchorOutcomes: Array<Record<string, unknown>> };
      };
    };
    lock["some-source"].confirmed.anchors = [
      { anchorId: realAdvantageAnchorId, textHash: realAdvantageTextHash, previousHash: null, nextHash: null },
    ];
    lock["some-source"].migration.anchorOutcomes = [
      { anchorId: realAdvantageAnchorId, status: "unchanged", candidateAnchorIds: [realAdvantageAnchorId], candidateBasis: "exact_hash", candidatesTruncated: false },
    ];
    await writeText(workspaceRoot, "curation/books/advantage/anchors.lock.json", JSON.stringify(lock));
    await writeText(workspaceRoot, "data/books/b.epub", "AAA content");
    await writeText(workspaceRoot, `.agents/skills/${SKILL_NAME}/SKILL.md`, "old skill\n");
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books/b.epub"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
    const renamedSkillName = "renamed-active-collection";
    const confirmed = await resolveUpdateSkillConflictChoice({
      workspaceRoot,
      runId: prepared.run.runId,
      choice: { kind: "rename", renamedSkillName },
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    if (confirmed.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const presented = await presentConfirmation({ workspaceRoot, runId: confirmed.run.runId, executionMode: "local" });
    if (presented.run.status !== "awaiting_confirmation") throw new Error("unreachable");
    const request = JSON.parse(await readFile(join(workspaceRoot, presented.run.requestPath), "utf8"));

    const generationDecision = {
      bookKeys: ["advantage"],
      collectionName: "Test Collection",
      skillName: renamedSkillName,
      skillOutputPath: `.agents/skills/${renamedSkillName}`,
      purpose: "synthesis" as const,
      depth: "study" as const,
      executionMode: "local" as const,
      provider: null,
      remoteContentConsent: null,
      chapterTransferEstimate: null,
      curationTransferEstimate: null,
      requestHash: request.requestHash,
      presentationHash: presented.shown.shownHash,
      presentationRevision: presented.shown.revision,
    };
    const result = await resolveGenerationConfirmation({
      workspaceRoot,
      runId: presented.run.runId,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      generationDecision,
    });
    expect(result.outcome).toBe("awaiting_book_knowledge");
    const renamedRouteKey = `${renamedSkillName}--${COLLECTION_ID.slice(0, 6)}`;
    if (result.run.status !== "awaiting_book_knowledge") throw new Error("test assertion: expected Book Knowledge");
    const manifest = JSON.parse(await readFile(join(workspaceRoot, result.run.requestPath), "utf8"));
    expect(manifest.targetRouteKey).toBe(renamedRouteKey);
    expect(manifest.skillName).toBe(renamedSkillName);
    expect(result.run.pendingBookKeys).toEqual(["advantage"]);
    expect(JSON.parse(await readFile(join(workspaceRoot, `collections/${ROUTE_KEY}/current.json`), "utf8"))).toMatchObject({
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
    });
  });

  it("rejects a generationDecision whose requestHash references a stale request", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [{ bookKey: "advantage", relativePath: "data/books/advantage.epub", content: "AAA content" }],
    });
    const prepared = await prepareUpdate({ workspaceRoot, target: COLLECTION_ID, getAnchorResolverFingerprint: getRealAnchorResolverFingerprint });
    expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
    const confirmed = await resolveThroughOwnSkill(workspaceRoot, prepared.run.runId);
    expect(confirmed.outcome).toBe("awaiting_generation_review");
    const presented = await presentConfirmation({ workspaceRoot, runId: confirmed.run.runId, executionMode: "local" });

    await expect(
      resolveGenerationConfirmation({
        workspaceRoot,
        runId: confirmed.run.runId,
        getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
        generationDecision: {
          bookKeys: ["advantage"],
          collectionName: "Test Collection",
          skillName: SKILL_NAME,
          skillOutputPath: `.agents/skills/${SKILL_NAME}`,
          purpose: "synthesis",
          depth: "study",
          executionMode: "local",
          provider: null,
          remoteContentConsent: null,
          chapterTransferEstimate: null, curationTransferEstimate: null,
          requestHash: `sha256:${"0".repeat(64)}`,
        presentationHash: presented.shown.shownHash, presentationRevision: presented.shown.revision,
        },
      }),
    ).rejects.toThrow();
  });
});

describe("mixed fixture: added + removed + modified + Skill conflict — sequential stops through to Book Knowledge", () => {
  it("stops at removal -> book keys -> Skill choice -> generation confirmation -> Book Knowledge, in order, with keep_previous/modified books surviving into the final snapshot", async () => {
    const workspaceRoot = await freshWorkspace();
    await setupPublishedCollection(workspaceRoot, {
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      skillName: SKILL_NAME,
      books: [
        { bookKey: "book-a", relativePath: "data/books/a.epub", content: "AAA content" },
        { bookKey: "book-b", relativePath: "data/books/b.epub", content: "BBB content" },
        { bookKey: "book-c", relativePath: "data/books/c.epub", content: "CCC content" },
      ],
    });
    // b.epub is left untouched on disk (so a keep_previous re-verification below can succeed) but
    // outside this run's narrower scan expressions — that's what makes it `removed` at all; c is
    // modified; d is added.
    // A real EPUB — "modified" entries actually get re-analyzed by the real Parser subprocess.
    await buildReadyEpub(join(workspaceRoot, "data/books/c.epub"));
    await buildReadyEpub(join(workspaceRoot, "data/books/d.epub"));

    // Stop 1: removal confirmation.
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: COLLECTION_ID,
      inputExpressions: ["data/books/a.epub", "data/books/c.epub", "data/books/d.epub"],
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });
    expect(prepared.outcome).toBe("awaiting_removal_confirmation");
    if (prepared.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");
    expect(prepared.run.pendingRemovals.map((entry) => entry.relativePath)).toEqual(["data/books/b.epub"]);

    // keep_previous for b — it must survive into the final snapshot, not be dropped.
    const afterRemoval = await resolveRemovalConfirmation({
      workspaceRoot,
      runId: prepared.run.runId,
      removalDecision: submitRemoval([{ relativePath: "data/books/b.epub", bookKey: "book-b", decision: "keep_previous" }]),
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });

    // Stop 2: book keys (for d).
    expect(afterRemoval.outcome).toBe("awaiting_book_keys");
    if (afterRemoval.run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const addedEntry = afterRemoval.run.pendingBookKeys[0]!;
    expect(addedEntry.relativePath).toBe("data/books/d.epub");

    const afterAssignment = await resolveUpdateBookKeyAssignment({
      workspaceRoot,
      runId: afterRemoval.run.runId,
      assignment: submitAssignment([{ relativePath: addedEntry.relativePath, sourceSha256: addedEntry.sourceSha256, bookKey: "book-d", mode: "new_key" }]),
      getCurrentParserFingerprint: async () => DEFAULT_ACTIVE_FINGERPRINT,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });

    // Stop 3: Skill conflict choice — update always hits its own declared Skill path (same_owner).
    expect(afterAssignment.outcome).toBe("awaiting_skill_conflict_choice");
    if (afterAssignment.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
    expect(afterAssignment.run.skillConflictRequest.conflictKind).toBe("same_owner");

    const renamedSkillName = "renamed-mixed-collection";
    const afterSkillChoice = await resolveUpdateSkillConflictChoice({
      workspaceRoot,
      runId: afterAssignment.run.runId,
      choice: { kind: "rename", renamedSkillName },
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
    });

    // Stop 4: generation confirmation.
    expect(afterSkillChoice.outcome).toBe("awaiting_generation_review");
    if (afterSkillChoice.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const finalSnapshotPaths = afterSkillChoice.run.inputSnapshot.files.map((file) => file.relativePath).sort();
    expect(finalSnapshotPaths).toEqual(["data/books/a.epub", "data/books/b.epub", "data/books/c.epub", "data/books/d.epub"]);
    // Each downstream decision recomputes the generation request hash from scratch.
    const request = JSON.parse(await readFile(join(workspaceRoot, afterSkillChoice.run.requestPath), "utf8"));
    expect(request.requestHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(request.skillConflictChoice).toEqual({ kind: "rename", renamedSkillName });

    // Stop 5 (final): the new Book Knowledge stage owns the complete effective book closure.
    const presented = await presentConfirmation({ workspaceRoot, runId: afterSkillChoice.run.runId, executionMode: "local" });
    const afterConfirmation = await resolveGenerationConfirmation({
      workspaceRoot,
      runId: afterSkillChoice.run.runId,
      getAnchorResolverFingerprint: getRealAnchorResolverFingerprint,
      generationDecision: {
        bookKeys: ["book-a", "book-b", "book-c", "book-d"],
        collectionName: "Test Collection",
        skillName: renamedSkillName,
        skillOutputPath: `.agents/skills/${renamedSkillName}`,
        purpose: "synthesis",
        depth: "study",
        executionMode: "local",
        provider: null,
        remoteContentConsent: null,
        chapterTransferEstimate: null, curationTransferEstimate: null,
        requestHash: request.requestHash,
        presentationHash: presented.shown.shownHash, presentationRevision: presented.shown.revision,
      },
    });

    expect(afterConfirmation.outcome).toBe("awaiting_book_knowledge");
    if (afterConfirmation.run.status !== "awaiting_book_knowledge") throw new Error("unreachable");
    expect(afterConfirmation.run.pendingBookKeys).toEqual(["book-a", "book-b", "book-c", "book-d"]);
    const manifest = JSON.parse(await readFile(join(workspaceRoot, afterConfirmation.run.requestPath), "utf8"));
    expect(manifest.books.map((book: { bookKey: string }) => book.bookKey)).toEqual(["book-a", "book-b", "book-c", "book-d"]);
  }, 45_000);
});
