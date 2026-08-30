import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BookKnowledge, BookManifest, CollectionLearningSynthesis } from "@bkg/schema";
import { listActiveCollectionContexts } from "../collection-storage/active-collection.js";
import { ingestSourcePackage, type OccurrenceDiagnosticsReference } from "../collection-storage/source-library.js";
import {
  TEST_PARSER_DESCRIPTOR,
  TEST_PARSER_FINGERPRINT,
  buildAnchors,
  type BuiltAnchor,
} from "../curation/formal-workspace.test-support.js";
import type { PinnedSynthesisBook } from "./synthesis-adapter.js";
import {
  LearningBuildValidationError,
  activatePreparedBuild,
  buildLearningCollection,
  prepareLearningBuild,
  type LearningBuildBookInput,
  type PrepareLearningBuildOptions,
} from "./learning-build.js";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bkg-learning-build-"));
  tempDirs.push(dir);
  return dir;
}

async function tempCandidateDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bkg-learning-build-candidate-"));
  tempDirs.push(dir);
  return dir;
}

function sha256Of(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

function manifestFor(bookSlug: string, sourceSha256: string): BookManifest {
  return {
    bookKey: bookSlug,
    title: bookSlug,
    author: "Test Author",
    language: "zh-CN",
    sourceFile: `data/books/${bookSlug}.epub`,
    sourceSha256,
    sourceFormat: "epub",
    parserProfile: "epub-v1",
    parserFingerprint: TEST_PARSER_FINGERPRINT,
    parserDescriptor: TEST_PARSER_DESCRIPTOR,
    bookPackageSchemaVersion: 4,
    sourceGranularity: "paragraph",
    traceabilityStatus: "ready",
    contentType: "text",
  };
}

function loadedBookFor(bookSlug: string, sourceSha256: string, anchors: readonly BuiltAnchor[]): PinnedSynthesisBook["loadedBook"] {
  return {
    manifest: manifestFor(bookSlug, sourceSha256),
    chapters: {
      bookKey: bookSlug,
      chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: anchors.map((a) => a.anchorId) }],
    },
    anchors: {
      bookKey: bookSlug,
      anchors: anchors.map((a) => ({
        anchorId: a.anchorId,
        documentRef: a.documentRef,
        sourcePosition: { kind: "epub" as const, href: a.documentRef, fragment: null },
        textHash: a.textHash,
        occurrenceIndexAmongSameHash: a.occurrenceIndexAmongSameHash,
        previousHash: a.previousHash,
        nextHash: a.nextHash,
        chapterKey: a.chapterKey,
        paragraphOrder: a.paragraphOrder,
      })),
    },
    paragraphs: anchors.map((a) => ({
      anchorId: a.anchorId,
      chapterKey: a.chapterKey,
      order: a.paragraphOrder,
      text: a.text,
    })),
  };
}

function bookKnowledgeFor(itemKey: string, anchors: readonly BuiltAnchor[]): BookKnowledge {
  return {
    schemaVersion: 1,
    packageId: `pkg_${"1".repeat(64)}`,
    chapterDigests: [{ chapterKey: "ch01", summary: "章节摘要说明内容。", itemKeys: [itemKey] }],
    nodes: [
      {
        itemKey,
        type: "method",
        title: itemKey,
        titleSource: "curated_label",
        summary: `${itemKey} 的摘要说明，介绍这一方法的核心用途。`,
        chapterKey: "ch01",
        evidenceRefs: [{ chapterKey: "ch01", anchorIds: [anchors[0]!.anchorId] }],
      },
    ],
    relations: [],
    coverage: { chapterCount: 1, coveredChapterCount: 1, nodeCount: 1 },
    generator: {
      contractFingerprint: "x",
      provider: "anthropic",
      model: "claude-test",
      generatedAt: "2026-08-28T00:00:00Z",
    },
  };
}

/**
 * Ingests a lightweight, synthetic Book Package into `workspaceRoot`'s real content-addressed
 * library — `sealBuild`'s own verification cross-checks every book against this library (package
 * tree hash, occurrence diagnostics, derived packageId), so a build can only seal successfully
 * over a book that has genuinely gone through `ingestSourcePackage`. This mirrors
 * `source-library.test.ts`'s own `tempFullBookPackageCandidate` + `baseInput` pattern, which is the
 * proven-working shape for a minimal candidate `readBookPackageFiles` accepts.
 */
async function ingestTestBook(
  workspaceRoot: string,
  bookSlug: string,
  anchors: readonly BuiltAnchor[],
): Promise<{ readonly sourceSha256: string; readonly packageId: string; readonly packageTreeHash: string; readonly occurrenceDiagnostics: OccurrenceDiagnosticsReference }> {
  const sourceText = `${bookSlug}-source-bytes`;
  const sourceSha256 = sha256Of(sourceText);
  const candidateRoot = await tempCandidateDir();
  await writeFile(join(candidateRoot, "manifest.json"), JSON.stringify(manifestFor(bookSlug, sourceSha256)), "utf8");
  await writeFile(
    join(candidateRoot, "chapters.json"),
    JSON.stringify({
      bookKey: bookSlug,
      chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: anchors.map((a) => a.anchorId) }],
    }),
    "utf8",
  );
  await writeFile(
    join(candidateRoot, "anchors.json"),
    JSON.stringify({
      bookKey: bookSlug,
      anchors: anchors.map((a) => ({
        anchorId: a.anchorId,
        documentRef: a.documentRef,
        sourcePosition: { kind: "epub", href: a.documentRef, fragment: null },
        textHash: a.textHash,
        occurrenceIndexAmongSameHash: a.occurrenceIndexAmongSameHash,
        previousHash: a.previousHash,
        nextHash: a.nextHash,
        chapterKey: a.chapterKey,
        paragraphOrder: a.paragraphOrder,
      })),
    }),
    "utf8",
  );
  await writeFile(
    join(candidateRoot, "paragraphs.jsonl"),
    anchors.map((a) => JSON.stringify({ anchorId: a.anchorId, chapterKey: a.chapterKey, order: a.paragraphOrder, text: a.text })).join("\n"),
    "utf8",
  );
  await writeFile(
    join(candidateRoot, "parse-report.json"),
    JSON.stringify({ sourceFormat: "epub", parserProfile: "epub-v1", physicalUnitCount: 1, structureSource: "nav" }),
    "utf8",
  );

  const result = await ingestSourcePackage({
    workspaceRoot,
    sourceBytes: new TextEncoder().encode(sourceText),
    sourceExtension: ".epub",
    parserFingerprint: TEST_PARSER_FINGERPRINT,
    packageCandidateRoot: candidateRoot,
  });
  return {
    sourceSha256: result.sourceSha256,
    packageId: result.packageId,
    packageTreeHash: result.treeHash,
    occurrenceDiagnostics: result.occurrenceDiagnostics,
  };
}

/** One minimal, self-contained pinned book + its synthesis, keyed by a unique `id` so two
 * independent Collections in the same test never share a bookSlug, knowledgeId, or itemKey. */
async function singleBookFixture(
  workspaceRoot: string,
  id: string,
): Promise<{ readonly book: LearningBuildBookInput; readonly synthesis: CollectionLearningSynthesis }> {
  const bookSlug = `book-${id}`;
  const itemKey = `core-method-${id}`;
  const knowledgeId = `bk_${id.repeat(64).slice(0, 64)}`;
  const anchors = buildAnchors([
    {
      documentRef: "text/ch01.xhtml",
      chapterKey: "ch01",
      text: `第一段正文，用较长的篇幅介绍第 ${id} 本书的核心方法，说明其适用场景与基本步骤，帮助读者建立初步的直觉理解。`,
    },
  ]);
  const ingested = await ingestTestBook(workspaceRoot, bookSlug, anchors);
  const pinned: PinnedSynthesisBook = {
    bookSlug,
    title: `测试书籍 ${id}`,
    author: "Test Author",
    language: "zh-CN",
    knowledgeId,
    knowledge: bookKnowledgeFor(itemKey, anchors),
    loadedBook: loadedBookFor(bookSlug, ingested.sourceSha256, anchors),
  };
  const ref = { knowledgeId, itemKey };
  const synthesis: CollectionLearningSynthesis = {
    schemaVersion: 1,
    overview: `这是关于第 ${id} 本书的整体学习概览，说明其在本合集中的定位与核心价值。`,
    themes: [
      {
        key: `core-theme-${id}`,
        title: "核心主题",
        summary: `本主题总结了这本书最重要的方法论，帮助读者快速掌握其应用方式与边界。`,
        memberRefs: [ref],
      },
    ],
    bookRoles: [
      { knowledgeId, role: "方法论", strengths: "步骤清晰", boundaries: "案例有限", uniqueMaterial: "核心清单" },
    ],
    crossBookRelations: [],
    views: [],
    coverage: { baselineRefs: [ref], placedRefs: [ref], fallbackAssignedRefs: [], unreachableRefs: [] },
    review: { fallbackNotes: [] },
  };
  return {
    book: {
      book: pinned,
      relativePath: `data/books/${bookSlug}.epub`,
      packageId: ingested.packageId,
      packageTreeHash: ingested.packageTreeHash,
      occurrenceDiagnostics: ingested.occurrenceDiagnostics,
    },
    synthesis,
  };
}

async function baseOptions(
  workspaceRoot: string,
  id: string,
  overrides: Partial<PrepareLearningBuildOptions> = {},
): Promise<PrepareLearningBuildOptions> {
  const { book, synthesis } = await singleBookFixture(workspaceRoot, id);
  return {
    workspaceRoot,
    collectionId: `019c1e7a-4db2-7a68-bc37-12825b7b3c${id}a`,
    routeKey: `learning-collection-${id}--f0000${id}`,
    collectionName: `学习合集 ${id}`,
    description: `学习合集 ${id} 的描述`,
    skillName: `learning-collection-${id}`,
    skillOutputPath: `.agents/skills/learning-collection-${id}`,
    sourceInputs: ["data/books"],
    books: [book],
    synthesis,
    curationFingerprint: `sha256:${id.repeat(64).slice(0, 64)}`,
    portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
    ...overrides,
  };
}

describe("prepareLearningBuild + activatePreparedBuild", () => {
  it("buildLearningCollection completes an ordinary build end to end", async () => {
    const workspaceRoot = await tempWorkspace();
    const result = await buildLearningCollection(await baseOptions(workspaceRoot, "1"));
    expect(result).toMatchObject({ status: "completed", nextAction: null, buildId: expect.any(String) });
    const active = await listActiveCollectionContexts(workspaceRoot);
    expect(active).toHaveLength(1);
    expect(active[0]!.routeKey).toBe("learning-collection-1--f00001");
  });

  it("is idempotent: activating the same prepared build twice succeeds and converges on one build", async () => {
    const workspaceRoot = await tempWorkspace();
    const prepared = await prepareLearningBuild(await baseOptions(workspaceRoot, "2"));
    const first = await activatePreparedBuild(prepared);
    const second = await activatePreparedBuild(prepared);
    expect(second).toEqual(first);
    expect(await listActiveCollectionContexts(workspaceRoot)).toHaveLength(1);
  });

  it("enforces optimistic concurrency: only the first of two concurrently-prepared builds may activate", async () => {
    const workspaceRoot = await tempWorkspace();
    const options = await baseOptions(workspaceRoot, "3");
    // Distinct `description` text gives the two candidates different content (different buildId),
    // matching two competing generations racing from the same never-activated starting point —
    // identical content instead would make the second activation a legitimate idempotent no-op.
    const preparedFirst = await prepareLearningBuild(options);
    const preparedSecond = await prepareLearningBuild({ ...options, description: `${options.description} v2` });
    expect(preparedFirst.persistedBuild.buildId).not.toBe(preparedSecond.persistedBuild.buildId);
    expect(preparedFirst.predecessor).toBeNull();
    expect(preparedSecond.predecessor).toBeNull();

    await activatePreparedBuild(preparedFirst);
    await expect(activatePreparedBuild(preparedSecond)).rejects.toThrow();
    const active = await listActiveCollectionContexts(workspaceRoot);
    expect(active).toHaveLength(1);
    expect(active[0]!.build.buildId).toBe(preparedFirst.persistedBuild.buildId);
  });

  it("isolates unrelated Collections: activating one leaves another's active build untouched", async () => {
    const workspaceRoot = await tempWorkspace();
    const resultB = await buildLearningCollection(await baseOptions(workspaceRoot, "5"));
    const resultA = await buildLearningCollection(await baseOptions(workspaceRoot, "4"));

    const active = await listActiveCollectionContexts(workspaceRoot);
    expect(active.map((context) => context.routeKey).sort()).toEqual([
      "learning-collection-4--f00004",
      "learning-collection-5--f00005",
    ]);
    const contextB = active.find((context) => context.routeKey === "learning-collection-5--f00005")!;
    expect(contextB.build.buildId).toBe(resultB.buildId);
    const contextA = active.find((context) => context.routeKey === "learning-collection-4--f00004")!;
    expect(contextA.build.buildId).toBe(resultA.buildId);
  });

  it("rejects malformed generated content before touching the filesystem", async () => {
    const workspaceRoot = await tempWorkspace();
    const options = await baseOptions(workspaceRoot, "6");
    // `collectionLearningSynthesisSchema` requires a `bookRoles` entry for every pinned book —
    // dropping it violates that cross-check without needing a real model to produce bad output.
    const broken = { ...options, synthesis: { ...options.synthesis, bookRoles: [] } };
    await expect(prepareLearningBuild(broken)).rejects.toThrow(LearningBuildValidationError);
    expect(await listActiveCollectionContexts(workspaceRoot)).toHaveLength(0);
  });

  it("recovers from a crash interrupting activation and lets the same prepared build retry", async () => {
    const workspaceRoot = await tempWorkspace();
    const prepared = await prepareLearningBuild(await baseOptions(workspaceRoot, "7"));

    // Throwing on the *first* step (whatever it is) guarantees the injected failure lands before
    // "committed" — transaction.ts treats a throw after commit is durable as cleanup-only trouble
    // and still reports success (proven by its own test suite), so only a pre-commit failure
    // exercises the "activation never completed, must roll back and allow retry" path this test
    // is actually about.
    let stepCount = 0;
    await expect(
      activatePreparedBuild(prepared, {
        onStep: () => {
          stepCount += 1;
          if (stepCount === 1) throw new Error("simulated crash before commit");
        },
      }),
    ).rejects.toThrow("simulated crash before commit");
    expect(await listActiveCollectionContexts(workspaceRoot)).toHaveLength(0);

    const retried = await activatePreparedBuild(prepared);
    expect(retried.buildId).toBe(prepared.persistedBuild.buildId);
    const active = await listActiveCollectionContexts(workspaceRoot);
    expect(active).toHaveLength(1);
    expect(active[0]!.build.buildId).toBe(prepared.persistedBuild.buildId);
  });
});
