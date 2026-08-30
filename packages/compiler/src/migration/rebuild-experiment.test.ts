import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BookKnowledge, CollectionLearningSynthesis } from "@bkg/schema";
import { listActiveCollectionContexts } from "../collection-storage/active-collection.js";
import { buildAnchors, type BuiltAnchor } from "../curation/formal-workspace.test-support.js";
import {
  advancePlanBIdentityLedger,
  PlanBIdentityLedgerError,
  type PlanBIdentityBinding,
} from "../collection-synthesis/identity-ledger.js";
import { deriveNodeId } from "../ids.js";
import {
  activatePreparedBuild,
  buildLearningCollection,
  prepareLearningBuild,
  readPlanBIdentityLedgerFromActiveContext,
  type LearningBuildBookInput,
  type PrepareLearningBuildOptions,
} from "../runtime/learning-build.js";
import { bookKnowledgeFor, ingestTestBook, loadedBookFor } from "../runtime/learning-build.test-support.js";
import type { PinnedSynthesisBook } from "../runtime/synthesis-adapter.js";
import {
  RebuildExperimentError,
  acceptRebuildExperimentCandidate,
  prepareRebuildExperimentCandidate,
  type RebuildExperimentBook,
} from "./rebuild-experiment.js";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bkg-rebuild-experiment-"));
  tempDirs.push(dir);
  return dir;
}

function synthesisFor(knowledgeId: string, itemKey: string, overview: string): CollectionLearningSynthesis {
  const ref = { knowledgeId, itemKey };
  return {
    schemaVersion: 1,
    overview,
    themes: [
      {
        key: "core-theme",
        title: "核心主题",
        summary: "本主题总结了这本书最重要的方法论，帮助读者快速掌握其应用方式与边界。",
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
}

/** Seeds an already-active "predecessor" Collection standing in for a legacy one:
 * `prepareRebuildExperimentCandidate` only ever reads `legacy.build.manifest.books[]` /
 * `legacy.collection.{id,routeKey,sourceInputs}` off whatever is currently active, and those
 * fields have the same shape regardless of which pipeline produced the predecessor build. */
async function seedPredecessorCollection(
  workspaceRoot: string,
  id: string,
  itemKey: string,
): Promise<{
  readonly collectionId: string;
  readonly routeKey: string;
  readonly bookSlug: string;
  readonly knowledgeId: string;
  readonly anchors: readonly BuiltAnchor[];
}> {
  const bookSlug = `legacy-book-${id}`;
  const knowledgeId = `bk_${id.repeat(64).slice(0, 64)}`;
  const anchors = buildAnchors([
    {
      documentRef: "text/ch01.xhtml",
      chapterKey: "ch01",
      text: `第一段正文，用于迁移测试第 ${id} 号合集的核心内容说明与示例，介绍其基本方法与适用场景。`,
    },
  ]);
  const ingested = await ingestTestBook(workspaceRoot, bookSlug, anchors, (dir) => tempDirs.push(dir));
  const pinned: PinnedSynthesisBook = {
    bookSlug,
    title: `遗留书籍 ${id}`,
    author: "Test Author",
    language: "zh-CN",
    knowledgeId,
    knowledge: bookKnowledgeFor(itemKey, anchors),
    loadedBook: loadedBookFor(bookSlug, ingested.sourceSha256, anchors),
  };
  const book: LearningBuildBookInput = {
    book: pinned,
    relativePath: `data/books/${bookSlug}.epub`,
    packageId: ingested.packageId,
    packageTreeHash: ingested.packageTreeHash,
    occurrenceDiagnostics: ingested.occurrenceDiagnostics,
  };
  const options: PrepareLearningBuildOptions = {
    workspaceRoot,
    collectionId: `019c1e7a-4db2-7a68-bc37-12825b7b3c${id.padStart(2, "0")}`,
    routeKey: `rebuild-legacy-${id}--f${id.padStart(5, "0")}`,
    collectionName: `迁移测试合集 ${id}`,
    description: "legacy predecessor collection",
    skillName: `rebuild-legacy-${id}`,
    skillOutputPath: `.agents/skills/rebuild-legacy-${id}`,
    sourceInputs: ["data/books"],
    books: [book],
    synthesis: synthesisFor(knowledgeId, itemKey, `第 ${id} 号合集的遗留学习概览，说明其定位与核心价值。`),
    curationFingerprint: `sha256:${id.repeat(64).slice(0, 64)}`,
    portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
  };
  await buildLearningCollection(options);
  return { collectionId: options.collectionId, routeKey: options.routeKey, bookSlug, knowledgeId, anchors };
}

function migrationKnowledge(itemKey: string, anchors: readonly BuiltAnchor[]): BookKnowledge {
  return bookKnowledgeFor(itemKey, anchors);
}

function migrationOptionsFor(
  predecessor: Awaited<ReturnType<typeof seedPredecessorCollection>>,
  itemKey: string,
  curationFingerprint: string,
): { readonly workspaceRoot: string } & Parameters<typeof prepareRebuildExperimentCandidate>[0] {
  const knowledge = migrationKnowledge(itemKey, predecessor.anchors);
  const book: RebuildExperimentBook = {
    bookSlug: predecessor.bookSlug,
    legacyBookKey: predecessor.bookSlug,
    title: `迁移后书籍`,
    author: "Test Author",
    language: "zh-CN",
    knowledgeId: predecessor.knowledgeId,
    knowledge,
  };
  // The migration reuses the predecessor's own routeKey (it replaces that Collection in place),
  // and `collectionCurationSchema` requires `skill_name` to equal the routeKey's slug prefix.
  const skillName = predecessor.routeKey.split("--")[0]!;
  return {
    workspaceRoot: "",
    legacyCollectionRef: predecessor.routeKey,
    collectionName: "迁移后的学习合集",
    description: "迁移后的学习合集描述",
    skillName,
    skillOutputPath: `.agents/skills/${skillName}`,
    books: [book],
    synthesis: synthesisFor(predecessor.knowledgeId, itemKey, "迁移候选的全新学习概览，说明其定位与核心价值所在。"),
    curationFingerprint,
    portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
  };
}

describe("prepareRebuildExperimentCandidate + acceptRebuildExperimentCandidate", () => {
  it("returns a needs_input gate and leaves current.json untouched until accepted", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessor = await seedPredecessorCollection(workspaceRoot, "1", "core-method-1");
    const before = await listActiveCollectionContexts(workspaceRoot);

    const { prepared, result } = await prepareRebuildExperimentCandidate({
      ...migrationOptionsFor(predecessor, "core-method-1", `sha256:${"1".repeat(64)}`),
      workspaceRoot,
    });
    expect(result).toEqual({
      status: "needs_input",
      nextAction: "review_rebuild_experiment",
      candidateBuildId: prepared.persistedBuild.buildId,
    });

    const after = await listActiveCollectionContexts(workspaceRoot);
    expect(after).toEqual(before);
  });

  it("accepting activates the candidate and seeds a fresh, empty-history Plan B ledger", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessor = await seedPredecessorCollection(workspaceRoot, "2", "core-method-2");
    const { prepared } = await prepareRebuildExperimentCandidate({
      ...migrationOptionsFor(predecessor, "core-method-2", `sha256:${"2".repeat(64)}`),
      workspaceRoot,
    });

    const accepted = await acceptRebuildExperimentCandidate(prepared);
    expect(accepted).toEqual({ status: "completed", nextAction: null, buildId: prepared.persistedBuild.buildId });

    const [active] = await listActiveCollectionContexts(workspaceRoot);
    expect(active!.build.buildId).toBe(prepared.persistedBuild.buildId);
    const ledger = await readPlanBIdentityLedgerFromActiveContext(active!);
    expect(ledger).not.toBeNull();
    expect(ledger!.previousLedgerId).toBeNull();
    expect(ledger!.retiredKeys).toEqual([]);
    const expectedNodeId = deriveNodeId(predecessor.bookSlug, "core-method-2");
    expect(ledger!.activeBindings).toEqual({
      [expectedNodeId]: { knowledgeId: predecessor.knowledgeId, itemKey: "core-method-2" },
    });
  }, 60_000);

  it("rejection leaves the sealed candidate available for diagnosis, and a new fingerprint opens a new request", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessor = await seedPredecessorCollection(workspaceRoot, "3", "core-method-3");
    const first = await prepareRebuildExperimentCandidate({
      ...migrationOptionsFor(predecessor, "core-method-3", `sha256:${"3".repeat(64)}`),
      workspaceRoot,
    });
    // Never accepted. The sealed build must still be readable on disk for review/diagnosis.
    await expect(access(join(first.prepared.persistedBuild.buildRoot, "build-manifest.json"))).resolves.toBeUndefined();
    const stillActive = await listActiveCollectionContexts(workspaceRoot);
    expect(stillActive[0]!.build.buildId).not.toBe(first.prepared.persistedBuild.buildId);

    const second = await prepareRebuildExperimentCandidate({
      ...migrationOptionsFor(predecessor, "core-method-3", `sha256:${"4".repeat(64)}`),
      workspaceRoot,
    });
    expect(second.result.candidateBuildId).not.toBe(first.result.candidateBuildId);
  });

  it("a candidate item key that collides with a legacy-retired-looking name does not fail — no legacy ledger is ever consulted", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessor = await seedPredecessorCollection(workspaceRoot, "5", "core-method-5");
    // `prepareRebuildExperimentCandidate` has no parameter through which a legacy ledger could
    // even be supplied, so a key named to look exactly like a retired legacy key imports and
    // seals with no special handling — this succeeding is the proof itself.
    const options = migrationOptionsFor(predecessor, "core-method-5", `sha256:${"5".repeat(64)}`);
    const retiredLookingKey = "retired-in-legacy-ledger";
    const relabeled = {
      ...options,
      workspaceRoot,
      books: [{ ...options.books[0]!, knowledge: migrationKnowledge(retiredLookingKey, predecessor.anchors) }],
      synthesis: synthesisFor(predecessor.knowledgeId, retiredLookingKey, options.synthesis.overview),
    };
    const { prepared } = await prepareRebuildExperimentCandidate(relabeled);
    await expect(acceptRebuildExperimentCandidate(prepared)).resolves.toMatchObject({ status: "completed" });
  });

  // Runs two full prepare+activate cycles (four sealed builds total); comfortably under 20s
  // standalone, but the default per-test timeout can be tight under full-suite parallel load.
  it("retiring a key and then reusing it across two subsequent Plan B builds fails", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessor = await seedPredecessorCollection(workspaceRoot, "6", "core-method-6");
    const migration = await prepareRebuildExperimentCandidate({
      ...migrationOptionsFor(predecessor, "core-method-6", `sha256:${"6".repeat(64)}`),
      workspaceRoot,
    });
    await acceptRebuildExperimentCandidate(migration.prepared);
    const [afterMigration] = await listActiveCollectionContexts(workspaceRoot);
    const ledgerAfterMigration = await readPlanBIdentityLedgerFromActiveContext(afterMigration!);
    const nodeIdA = deriveNodeId(predecessor.bookSlug, "core-method-6");
    expect(ledgerAfterMigration!.activeBindings[nodeIdA]).toBeDefined();

    // Ordinary Plan B build 2: the same book, but the node is renamed away — "core-method-6"
    // vanishes from the active set, so the ledger retires it.
    const renamedItemKey = "core-method-6-renamed";
    const secondBook: LearningBuildBookInput = {
      book: {
        bookSlug: predecessor.bookSlug,
        title: "迁移后书籍",
        author: "Test Author",
        language: "zh-CN",
        knowledgeId: predecessor.knowledgeId,
        knowledge: migrationKnowledge(renamedItemKey, predecessor.anchors),
        // Same underlying package as the migration build — only the Book Knowledge item name
        // changed, not the source — so its already-verified sourceSha256 must be reused exactly,
        // not re-derived from a fresh (and therefore mismatched) ingestion.
        loadedBook: loadedBookFor(predecessor.bookSlug, afterMigration!.build.manifest.books[0]!.sourceSha256, predecessor.anchors),
      },
      relativePath: `data/books/${predecessor.bookSlug}.epub`,
      packageId: afterMigration!.build.manifest.books[0]!.packageId,
      packageTreeHash: afterMigration!.build.manifest.books[0]!.packageTreeHash,
      occurrenceDiagnostics: {
        occurrenceId: afterMigration!.build.manifest.books[0]!.occurrenceId,
        path: join(afterMigration!.build.authorityRoot, "books", predecessor.bookSlug, "occurrences", afterMigration!.build.manifest.books[0]!.occurrenceId, "parse-report.json"),
      },
    };
    const nodeIdRenamed = deriveNodeId(predecessor.bookSlug, renamedItemKey);
    const build2ActiveBindings: Readonly<Record<string, PlanBIdentityBinding>> = {
      [nodeIdRenamed]: { knowledgeId: predecessor.knowledgeId, itemKey: renamedItemKey },
    };
    const ledgerForBuild2 = advancePlanBIdentityLedger(ledgerAfterMigration!, build2ActiveBindings);
    expect(ledgerForBuild2.retiredKeys).toEqual([nodeIdA]);

    const skillName = predecessor.routeKey.split("--")[0]!;
    const build2 = await prepareLearningBuild({
      workspaceRoot,
      collectionId: predecessor.collectionId,
      routeKey: predecessor.routeKey,
      collectionName: "迁移后的学习合集 v2",
      description: "第二次普通构建",
      skillName,
      skillOutputPath: `.agents/skills/${skillName}`,
      sourceInputs: ["data/books"],
      books: [secondBook],
      synthesis: synthesisFor(predecessor.knowledgeId, renamedItemKey, "第二次普通构建的学习概览，说明其定位与核心价值所在。"),
      curationFingerprint: `sha256:${"7".repeat(64)}`,
      portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
      planBIdentityLedger: ledgerForBuild2,
    });
    await activatePreparedBuild(build2);

    // Ordinary Plan B build 3: tries to bring back the retired key. Computing its ledger (exactly
    // what a real "ordinary build" orchestration would do before ever calling prepareLearningBuild)
    // must fail — the retired key must never silently point at a new concept again.
    const build3ActiveBindings: Readonly<Record<string, PlanBIdentityBinding>> = {
      ...build2ActiveBindings,
      [nodeIdA]: { knowledgeId: predecessor.knowledgeId, itemKey: "core-method-6" },
    };
    expect(() => advancePlanBIdentityLedger(ledgerForBuild2, build3ActiveBindings)).toThrow(PlanBIdentityLedgerError);
  }, 60_000);

  it("is idempotent: accepting the same prepared candidate twice converges on one build", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessor = await seedPredecessorCollection(workspaceRoot, "8", "core-method-8");
    const { prepared } = await prepareRebuildExperimentCandidate({
      ...migrationOptionsFor(predecessor, "core-method-8", `sha256:${"8".repeat(64)}`),
      workspaceRoot,
    });
    const first = await acceptRebuildExperimentCandidate(prepared);
    const second = await acceptRebuildExperimentCandidate(prepared);
    expect(second).toEqual(first);
    expect(await listActiveCollectionContexts(workspaceRoot)).toHaveLength(1);
  });

  // Seeds two full predecessor Collections plus one migration cycle; same load-sensitivity as the
  // retirement test above.
  it("isolates unrelated Collections: migrating one leaves another's active build untouched", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessorA = await seedPredecessorCollection(workspaceRoot, "9", "core-method-9");
    const predecessorB = await seedPredecessorCollection(workspaceRoot, "10", "core-method-10");
    const migrationA = await prepareRebuildExperimentCandidate({
      ...migrationOptionsFor(predecessorA, "core-method-9", `sha256:${"9".repeat(64)}`),
      workspaceRoot,
    });
    await acceptRebuildExperimentCandidate(migrationA.prepared);

    const active = await listActiveCollectionContexts(workspaceRoot);
    const contextB = active.find((context) => context.routeKey === predecessorB.routeKey)!;
    expect(contextB.build.buildId).not.toBe(migrationA.prepared.persistedBuild.buildId);
    const ledgerB = await readPlanBIdentityLedgerFromActiveContext(contextB);
    expect(ledgerB).toBeNull(); // B is still on its legacy-standing-in predecessor build, never migrated
  }, 60_000);

  it("throws RebuildExperimentError when the legacy manifest is missing a requested book", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessor = await seedPredecessorCollection(workspaceRoot, "11", "core-method-11");
    const options = migrationOptionsFor(predecessor, "core-method-11", `sha256:${"a".repeat(64)}`);
    const wrongBookKey = {
      ...options,
      workspaceRoot,
      books: [{ ...options.books[0]!, legacyBookKey: "book-that-does-not-exist" }],
    };
    await expect(prepareRebuildExperimentCandidate(wrongBookKey)).rejects.toThrow(RebuildExperimentError);
  });

  it("recovers from a crash interrupting acceptance and lets the same prepared candidate retry", async () => {
    const workspaceRoot = await tempWorkspace();
    const predecessor = await seedPredecessorCollection(workspaceRoot, "12", "core-method-12");
    const { prepared } = await prepareRebuildExperimentCandidate({
      ...migrationOptionsFor(predecessor, "core-method-12", `sha256:${"c".repeat(64)}`),
      workspaceRoot,
    });

    let stepCount = 0;
    await expect(
      activatePreparedBuild(prepared, {
        onStep: () => {
          stepCount += 1;
          if (stepCount === 1) throw new Error("simulated crash before commit");
        },
      }),
    ).rejects.toThrow("simulated crash before commit");

    const retried = await acceptRebuildExperimentCandidate(prepared);
    expect(retried.buildId).toBe(prepared.persistedBuild.buildId);
    const [active] = await listActiveCollectionContexts(workspaceRoot);
    expect(active!.build.buildId).toBe(prepared.persistedBuild.buildId);
  });
});
