import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildAnchors } from "../curation/formal-workspace.test-support.js";
import { listActiveCollectionContexts } from "../collection-storage/active-collection.js";
import { buildLearningCollection } from "../runtime/learning-build.js";
import { bookKnowledgeFor, ingestTestBook, loadedBookFor } from "../runtime/learning-build.test-support.js";
import type { PinnedSynthesisBook } from "../runtime/synthesis-adapter.js";
import { operationLivenessSchema, OperationRecoveryRequiredError, type OperationLiveness } from "../workflow/operation-liveness.js";
import { computeRetentionRoots, type RetainedBuildDescriptor } from "./retention.js";
import {
  applyGc,
  computeGcReport,
  describeSealedBuildForRetention,
  ensureLibraryDirsExist,
  gcDryRun,
  inventoryLibrary,
  type LibraryInventory,
} from "./gc.js";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bkg-gc-"));
  tempDirs.push(dir);
  return dir;
}

function build(overrides: Partial<RetainedBuildDescriptor> = {}): RetainedBuildDescriptor {
  return {
    collectionId: "collection-a",
    buildId: "build_current",
    packageIds: [],
    bookKnowledgeIds: [],
    collectionSynthesisIds: [],
    ...overrides,
  };
}

function inventory(overrides: Partial<LibraryInventory> = {}): LibraryInventory {
  return {
    packageIds: [],
    bookKnowledgeObjectIds: [],
    bookKnowledgeRequests: [],
    collectionSynthesisObjectIds: [],
    collectionSynthesisRequests: [],
    ...overrides,
  };
}

const PREVIOUS_KNOWLEDGE_ID = "bk_previous0000000000000000000000000000000000000000000000000000";
const CURRENT_KNOWLEDGE_ID = "bk_current00000000000000000000000000000000000000000000000000000";
const ORPHAN_KNOWLEDGE_ID = "bk_orphan0000000000000000000000000000000000000000000000000000000";

describe("computeGcReport (pure mark-sweep)", () => {
  it("keeps objects referenced only by a retained previous build", () => {
    const roots = computeRetentionRoots(
      [
        build({ buildId: "build_current", bookKnowledgeIds: [CURRENT_KNOWLEDGE_ID] }),
        build({ buildId: "build_previous", bookKnowledgeIds: [PREVIOUS_KNOWLEDGE_ID] }),
      ],
      [],
    );
    const report = computeGcReport(
      roots,
      inventory({ bookKnowledgeObjectIds: [CURRENT_KNOWLEDGE_ID, PREVIOUS_KNOWLEDGE_ID, ORPHAN_KNOWLEDGE_ID] }),
    );
    expect(report.deletableKnowledgeIds).not.toContain(PREVIOUS_KNOWLEDGE_ID);
    expect(report.deletableKnowledgeIds).not.toContain(CURRENT_KNOWLEDGE_ID);
    expect(report.deletableKnowledgeIds).toEqual([ORPHAN_KNOWLEDGE_ID]);
  });

  it("removes a request mapping only alongside the unreferenced object it points to", () => {
    const roots = computeRetentionRoots([build({ bookKnowledgeIds: [CURRENT_KNOWLEDGE_ID] })], []);
    const report = computeGcReport(
      roots,
      inventory({
        bookKnowledgeObjectIds: [CURRENT_KNOWLEDGE_ID, ORPHAN_KNOWLEDGE_ID],
        bookKnowledgeRequests: [
          { requestKey: "req_kept", contentId: CURRENT_KNOWLEDGE_ID },
          { requestKey: "req_orphaned", contentId: ORPHAN_KNOWLEDGE_ID },
        ],
      }),
    );
    expect(report.deletableKnowledgeRequestKeys).toEqual(["req_orphaned"]);
  });

  it("never mentions library/sources anywhere in its shape", () => {
    const report = computeGcReport(computeRetentionRoots([], []), inventory());
    expect(Object.keys(report).join(",")).not.toMatch(/source/i);
  });
});

describe("gcDryRun (real filesystem, read-only)", () => {
  it("reports deletable ids computed from what is actually on disk", async () => {
    const workspaceRoot = await tempWorkspace();
    await ensureLibraryDirsExist(workspaceRoot);
    await mkdir(join(workspaceRoot, "library/book-knowledge/objects", CURRENT_KNOWLEDGE_ID), { recursive: true });
    await mkdir(join(workspaceRoot, "library/book-knowledge/objects", ORPHAN_KNOWLEDGE_ID), { recursive: true });

    const roots = computeRetentionRoots([build({ bookKnowledgeIds: [CURRENT_KNOWLEDGE_ID] })], []);
    const report = await gcDryRun(workspaceRoot, roots, []);
    expect(report.deletableKnowledgeIds).toEqual([ORPHAN_KNOWLEDGE_ID]);
    expect(report.blockedOperationIds).toEqual([]);
  });

  it("throws operation_recovery_required instead of returning a report when a lease has expired", async () => {
    const workspaceRoot = await tempWorkspace();
    await ensureLibraryDirsExist(workspaceRoot);
    const expired: OperationLiveness = operationLivenessSchema.parse({
      operationId: "op_crashed",
      workflowStatus: "building",
      disposition: "active",
      leaseExpiresAt: "2020-01-01T00:00:00Z",
      updatedAt: "2020-01-01T00:00:00Z",
    });
    await expect(gcDryRun(workspaceRoot, computeRetentionRoots([], []), [expired])).rejects.toThrow(
      OperationRecoveryRequiredError,
    );
    await expect(gcDryRun(workspaceRoot, computeRetentionRoots([], []), [expired])).rejects.toThrow(
      "operation_recovery_required",
    );
  });

  it("does not keep a crashed candidate forever: once abandoned, it no longer blocks a dry run", async () => {
    const workspaceRoot = await tempWorkspace();
    await ensureLibraryDirsExist(workspaceRoot);
    const abandoned: OperationLiveness = operationLivenessSchema.parse({
      operationId: "op_crashed",
      workflowStatus: "failed",
      disposition: "abandoned",
      leaseExpiresAt: "2020-01-01T00:00:00Z",
      updatedAt: "2026-08-30T00:00:00Z",
    });
    const report = await gcDryRun(workspaceRoot, computeRetentionRoots([], []), [abandoned]);
    expect(report.blockedOperationIds).toEqual([]);
  });
});

describe("applyGc", () => {
  it("deletes an unreferenced object and its request mapping together, leaving referenced ones untouched", async () => {
    const workspaceRoot = await tempWorkspace();
    await ensureLibraryDirsExist(workspaceRoot);
    await mkdir(join(workspaceRoot, "library/book-knowledge/objects", CURRENT_KNOWLEDGE_ID), { recursive: true });
    await mkdir(join(workspaceRoot, "library/book-knowledge/objects", ORPHAN_KNOWLEDGE_ID), { recursive: true });
    await writeFile(join(workspaceRoot, "library/book-knowledge/requests/req_kept.json"), "{}", "utf8");
    await writeFile(join(workspaceRoot, "library/book-knowledge/requests/req_orphaned.json"), "{}", "utf8");

    const roots = computeRetentionRoots([build({ bookKnowledgeIds: [CURRENT_KNOWLEDGE_ID] })], []);
    const inventoryBefore = await inventoryLibrary(workspaceRoot);
    const report = computeGcReport(roots, {
      ...inventoryBefore,
      bookKnowledgeRequests: [
        { requestKey: "req_kept", contentId: CURRENT_KNOWLEDGE_ID },
        { requestKey: "req_orphaned", contentId: ORPHAN_KNOWLEDGE_ID },
      ],
    });
    await applyGc(workspaceRoot, report);

    const remainingObjects = await readdir(join(workspaceRoot, "library/book-knowledge/objects"));
    expect(remainingObjects.sort()).toEqual([CURRENT_KNOWLEDGE_ID]);
    const remainingRequests = await readdir(join(workspaceRoot, "library/book-knowledge/requests"));
    expect(remainingRequests.sort()).toEqual(["req_kept.json"]);
  });
});

describe("describeSealedBuildForRetention (real sealed build)", () => {
  it("derives packageIds from the manifest and re-derives knowledge/synthesis ids from the authority tree's own bytes", async () => {
    const workspaceRoot = await tempWorkspace();
    const anchors = buildAnchors([
      { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "第一段正文，用于 GC 派生测试的核心内容说明，介绍其基本方法。" },
    ]);
    const ingested = await ingestTestBook(workspaceRoot, "gc-book", anchors, (dir) => tempDirs.push(dir));
    const knowledgeId = `bk_${"7".repeat(64)}`;
    const knowledge = bookKnowledgeFor("core-method", anchors);
    const pinned: PinnedSynthesisBook = {
      bookSlug: "gc-book",
      title: "GC 测试书籍",
      author: "Test Author",
      language: "zh-CN",
      knowledgeId,
      knowledge,
      loadedBook: loadedBookFor("gc-book", ingested.sourceSha256, anchors),
    };
    const ref = { knowledgeId, itemKey: "core-method" };
    const synthesis = {
      schemaVersion: 1 as const,
      overview: "GC 派生测试用的整体学习概览，说明其定位与核心价值所在。",
      themes: [
        {
          key: "core-theme",
          title: "核心主题",
          summary: "本主题总结了这本书最重要的方法论。它帮助读者快速掌握其应用方式与边界。",
          memberRefs: [ref],
        },
      ],
      bookRoles: [{ knowledgeId, role: "方法论", strengths: "步骤清晰", boundaries: "案例有限", uniqueMaterial: "核心清单" }],
      crossBookRelations: [],
      views: [],
      coverage: { baselineRefs: [ref], placedRefs: [ref], fallbackAssignedRefs: [], unreachableRefs: [] },
      review: { fallbackNotes: [] },
    };
    await buildLearningCollection({
      workspaceRoot,
      collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3cff",
      routeKey: "gc-derive-collection--f00099",
      collectionName: "GC 派生测试合集",
      description: "GC 派生测试合集描述",
      skillName: "gc-derive-collection",
      skillOutputPath: ".agents/skills/gc-derive-collection",
      sourceInputs: ["data/books"],
      books: [
        {
          book: pinned,
          relativePath: "data/books/gc-book.epub",
          packageId: ingested.packageId,
          packageTreeHash: ingested.packageTreeHash,
          occurrenceDiagnostics: ingested.occurrenceDiagnostics,
        },
      ],
      synthesis,
      curationFingerprint: `sha256:${"8".repeat(64)}`,
      portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
    });

    const [active] = await listActiveCollectionContexts(workspaceRoot);
    const descriptor = await describeSealedBuildForRetention(active!.build);
    expect(descriptor.packageIds).toEqual([ingested.packageId]);
    expect(descriptor.bookKnowledgeIds).toHaveLength(1);
    expect(descriptor.collectionSynthesisIds).toHaveLength(1);
    // Re-derivation is deterministic: computing it twice from the same sealed bytes agrees.
    const again = await describeSealedBuildForRetention(active!.build);
    expect(again).toEqual(descriptor);
  }, 30_000);

  it("a legacy-shaped build (no knowledge.json/synthesis.json in authority) yields empty arrays", async () => {
    const workspaceRoot = await tempWorkspace();
    await mkdir(join(workspaceRoot, "authority-only-fixture/books/some-book"), { recursive: true });
    const fakeBuild = {
      buildId: "build_legacy",
      buildRoot: join(workspaceRoot, "fake"),
      manifest: {
        schemaVersion: 1 as const,
        collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3cee",
        routeKey: "legacy-collection--f00098",
        curationDescriptorFingerprint: `sha256:${"9".repeat(64)}`,
        sourceInputs: ["data/books"],
        books: [
          {
            bookKey: "some-book",
            relativePath: "data/books/some-book.epub",
            sourceSha256: `sha256:${"1".repeat(64)}`,
            sourceFormat: "epub" as const,
            parserProfile: "epub-v1",
            parserFingerprint: "parser_1",
            packageId: `pkg_${"2".repeat(64)}`,
            packageTreeHash: `sha256:${"3".repeat(64)}`,
            occurrenceId: `occ_${"4".repeat(64)}`,
          },
        ],
        artifacts: { authority: `sha256:${"5".repeat(64)}`, runtime: `sha256:${"6".repeat(64)}`, skill: `sha256:${"7".repeat(64)}` },
        validation: { passed: true as const, checkedRules: ["x"] },
      },
      manifestHash: `sha256:${"8".repeat(64)}`,
      authorityRoot: join(workspaceRoot, "authority-only-fixture"),
      runtimeRoot: join(workspaceRoot, "authority-only-fixture", "runtime"),
      skillRoot: join(workspaceRoot, "authority-only-fixture", "skill"),
    };
    const descriptor = await describeSealedBuildForRetention(fakeBuild);
    expect(descriptor.bookKnowledgeIds).toEqual([]);
    expect(descriptor.collectionSynthesisIds).toEqual([]);
    expect(descriptor.packageIds).toEqual([fakeBuild.manifest.books[0]!.packageId]);
  });
});
