import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TERMINAL_WORKFLOW_STATUSES, type WorkflowRun } from "@bkg/schema";
import { createActiveCollectionFixture } from "../collection-storage/active-collection.test-support.js";
import { RunTerminalError, casAdvanceRun, createRun, readRun } from "./run-store.js";
import {
  HandoffError,
  activateHandoffChild,
  beginHandoff,
  completeHandoff,
  computeHandoffRequestHash,
  createHandoffChild,
  runBuildToUpdateHandoff,
} from "./handoff.js";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

async function freshRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-handoff-"));
  return root;
}

async function writeText(base: string, relativePath: string, contents: string): Promise<void> {
  const target = join(base, ...relativePath.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, "utf8");
}

async function sha256Of(bytes: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return `sha256:${createHash("sha256").update(bytes, "utf8").digest("hex")}`;
}

/**
 * None of this file's fixtures use real EPUBs, so nothing here can exercise
 * `activateHandoffChild`'s conditional-analyze fallthrough (only reached when the fold-in has no
 * `removed`/`added` entries) — every test either takes the `added` branch or short-circuits
 * earlier. Throwing here proves that assumption instead of silently relying on it.
 */
const neverCalledAnchorResolverFingerprint = async (): Promise<string> => {
  throw new Error("getAnchorResolverFingerprint: not expected to be invoked by any test in this file");
};

const OWNER_ID = "019d02d4-8a10-7a68-bc37-12825b7bc001";
const OWNER_ROUTE = "negotiation-strategy--a13f2c";
const NEW_BUILD_ID = "019d02d4-8a10-7a68-bc37-12825b7bc999";
const NEW_BUILD_ROUTE = "advantage-negotiation--b99999";

/** Owner already publishes books A and B; content on disk matches the recorded manifest exactly. */
async function writeOwnerCollection(workspaceRoot: string): Promise<{ readonly shaA: string; readonly shaB: string }> {
  const shaA = await sha256Of("AAA content");
  const shaB = await sha256Of("BBB content");
  await writeText(workspaceRoot, "data/books/a.epub", "AAA content");
  await writeText(workspaceRoot, "data/books/b.epub", "BBB content");

  const manifest = {
    collectionId: OWNER_ID,
    sourceInputs: ["data/books/a.epub", "data/books/b.epub"],
    parserVersion: "test-1",
    parserConfigHash: "cfg_test",
    parserFingerprint: "parser_test000000001",
    anchorResolverFingerprint: "resolver_test00000001",
    scannedAt: "2026-01-01T00:00:00Z",
    files: [
      {
        sourceKey: "book-a",
        relativePath: "data/books/a.epub",
        format: "epub",
        size: 12,
        modifiedAt: "2026-01-01T00:00:00Z",
        sha256: shaA,
        bookKey: "book-a",
        sourceGranularity: "paragraph",
        traceabilityStatus: "ready",
      },
      {
        sourceKey: "book-b",
        relativePath: "data/books/b.epub",
        format: "epub",
        size: 12,
        modifiedAt: "2026-01-01T00:00:00Z",
        sha256: shaB,
        bookKey: "book-b",
        sourceGranularity: "paragraph",
        traceabilityStatus: "ready",
      },
    ],
  };
  await writeText(workspaceRoot, `compiled/collections/${OWNER_ID}/source-manifest.json`, JSON.stringify(manifest));
  await mkdir(join(workspaceRoot, "curation/collections", OWNER_ROUTE), { recursive: true });
  await writeText(
    workspaceRoot,
    `curation/collections/${OWNER_ROUTE}/collection.yaml`,
    [
      `id: ${OWNER_ID}`,
      "name: Negotiation Strategy",
      "description: Handoff fixture collection.",
      "skill_name: negotiation-strategy",
      "slug: negotiation-strategy",
      "contentLocale: en-US",
      "bookKeys: [book-a, book-b]",
      "sourceInputs: [data/books/a.epub, data/books/b.epub]",
      "skillOutputPath: .agents/skills/negotiation-strategy/",
      "purpose: synthesis",
      "depth: study",
      "curationProfile: standard",
      "defaultCanvasPresetKey: full-graph",
      "releasePolicy:",
      "  minNodeCount: 0",
      "  minCrossBookEdgeCount: 0",
      "  minChapterDigestCoverageRatio: 0",
      "",
    ].join("\n"),
  );
  await createActiveCollectionFixture({
    workspaceRoot,
    collectionId: OWNER_ID,
    routeKey: OWNER_ROUTE,
    books: [
      { bookKey: "book-a", sourcePath: "data/books/a.epub", sourceSha256: shaA },
      { bookKey: "book-b", sourcePath: "data/books/b.epub", sourceSha256: shaB },
    ],
    authoritySeedRoot: join(workspaceRoot, "curation"),
    skillName: "negotiation-strategy",
    skillOutputPath: ".agents/skills/negotiation-strategy/",
  });
  return { shaA, shaB };
}

/** A parent `build` run at awaiting_skill_conflict_choice, whose own inputSnapshot mentions B (again) and C (new). */
async function createParentRun(
  workspaceRoot: string,
  overrides: { readonly runId: string; readonly shaB: string; readonly shaC: string },
): Promise<{ readonly run: WorkflowRun; readonly hash: string }> {
  const run: WorkflowRun = {
    schemaVersion: 5,
    runId: overrides.runId,
    operation: "build",
    revision: 0,
    previousHash: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    targetCollectionId: NEW_BUILD_ID,
    targetRouteKey: NEW_BUILD_ROUTE,
    candidateRoot: `.work/collections/${overrides.runId}/compiled`,
    inputSnapshot: {
      sourceInputs: ["data/books/b.epub", "data/books/c.epub"],
      files: [
        { relativePath: "data/books/b.epub", sha256: overrides.shaB, size: 12, mtimeMs: 0, bookKey: null },
        { relativePath: "data/books/c.epub", sha256: overrides.shaC, size: 12, mtimeMs: 0, bookKey: null },
      ],
    },
    changeSetHash: `sha256:${"1".repeat(64)}`,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    status: "awaiting_skill_conflict_choice",
    nextAction: "choose_skill_conflict",
    requestPath: `.work/collections/${overrides.runId}/skill-conflict-request.json`,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
    skillConflictRequest: {
      conflictKind: "cross_owner",
      skillOutputPath: ".agents/skills/negotiation-strategy",
      ownerCollectionId: OWNER_ID,
    },
  };
  return createRun(workspaceRoot, run);
}

async function setupWorkspaceWithParent(): Promise<{
  readonly workspaceRoot: string;
  readonly parentRun: WorkflowRun;
  readonly parentHash: string;
  readonly shaB: string;
  readonly shaC: string;
}> {
  const workspaceRoot = await freshRoot();
  const { shaB } = await writeOwnerCollection(workspaceRoot);
  const shaC = await sha256Of("CCC content");
  await writeText(workspaceRoot, "data/books/c.epub", "CCC content");
  const runId = `run_${"a".repeat(32)}`;
  const { run: parentRun, hash: parentHash } = await createParentRun(workspaceRoot, { runId, shaB, shaC });
  return { workspaceRoot, parentRun, parentHash, shaB, shaC };
}

describe("computeHandoffRequestHash", () => {
  it("is deterministic for the same inputs", () => {
    const input = { ownerCollectionId: OWNER_ID, ownerRouteKey: OWNER_ROUTE, parentRunId: "run_a", childRunId: "run_b" };
    expect(computeHandoffRequestHash(input)).toBe(computeHandoffRequestHash(input));
  });

  it("changes when the childRunId changes", () => {
    const base = { ownerCollectionId: OWNER_ID, ownerRouteKey: OWNER_ROUTE, parentRunId: "run_a" };
    expect(computeHandoffRequestHash({ ...base, childRunId: "run_b" })).not.toBe(
      computeHandoffRequestHash({ ...base, childRunId: "run_c" }),
    );
  });
});

describe("runBuildToUpdateHandoff — the Fold-in fixture (owner A/B, parent B/C)", () => {
  it("produces a final union of A/B/C, no A removal, B appearing exactly once", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const result = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    const paths = result.childRun.inputSnapshot.files.map((file) => file.relativePath).sort();
    expect(paths).toEqual(["data/books/a.epub", "data/books/b.epub", "data/books/c.epub"]);
    // Exactly one entry per path -- "B appears once" is structural here (files is keyed by relativePath).
    expect(result.childRun.inputSnapshot.files.length).toBe(3);
  });

  it("carries owner's known bookKeys for A/B and leaves C's bookKey null (not yet assigned)", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const result = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    const byPath = new Map(result.childRun.inputSnapshot.files.map((file) => [file.relativePath, file.bookKey]));
    expect(byPath.get("data/books/a.epub")).toBe("book-a");
    expect(byPath.get("data/books/b.epub")).toBe("book-b");
    expect(byPath.get("data/books/c.epub")).toBeNull();
  });
});

describe("runBuildToUpdateHandoff — old confirmations/hashes invalidated; owner identity only on child", () => {
  it("the child starts with every decision null — nothing inherited from the parent build", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const result = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    expect(result.childRun.bookKeyAssignment).toBeNull();
    expect(result.childRun.removalDecision).toBeNull();
    expect(result.childRun.skillConflictChoice).toBeNull();
    expect(result.childRun.generationDecision).toBeNull();
    expect(result.childRun.changeSetHash).not.toBe(parentRun.changeSetHash);
  });

  it("owner's UUID/routeKey appear only on the child; the parent's own target identity is untouched", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const result = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    expect(result.parentRun.targetCollectionId).toBe(NEW_BUILD_ID);
    expect(result.parentRun.targetRouteKey).toBe(NEW_BUILD_ROUTE);
    expect(result.childRun.targetCollectionId).toBe(OWNER_ID);
    expect(result.childRun.targetRouteKey).toBe(OWNER_ROUTE);
  });

  it("parent is handed_off (terminal) — casAdvanceRun rejects any further write to it", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const result = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    expect(result.parentRun.status).toBe("handed_off");
    expect(TERMINAL_WORKFLOW_STATUSES.has(result.parentRun.status)).toBe(true);
    const { hash: parentTerminalHash } = await readRun(workspaceRoot, result.parentRun.runId);
    await expect(
      casAdvanceRun(workspaceRoot, {
        ...result.parentRun,
        revision: result.parentRun.revision + 1,
        previousHash: parentTerminalHash,
        updatedAt: "2026-01-02T00:00:00Z",
      }),
    ).rejects.toThrow(RunTerminalError);
  });

  it("child cannot publish before activation — it starts at awaiting_handoff_activation, not ready_to_publish", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const result = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    expect(result.childRun.status).toBe("awaiting_handoff_activation");
  });
});

describe("runBuildToUpdateHandoff — four CAS-boundary fault injection points, repeated resume returns the same child", () => {
  it("boundary 1: crash right after beginHandoff (parent handoff_pending, child not yet created) resumes without creating a second child", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const begun = await beginHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });
    expect(begun.run.status).toBe("handoff_pending");
    const firstChildRunId = begun.handoff.childRunId;

    // Resume: call the full orchestrator again from the handoff_pending parent.
    const resumed = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun: begun.run,
      parentHash: begun.hash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    expect(resumed.childRun.runId).toBe(firstChildRunId);
    expect(resumed.parentRun.status).toBe("handed_off");
  });

  it("boundary 2: crash right after createHandoffChild (child exists, parent still handoff_pending) resumes to handed_off without a second child", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const begun = await beginHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });
    const created = await createHandoffChild({ workspaceRoot, parentRun: begun.run });
    expect(begun.run.status).toBe("handoff_pending");

    const resumed = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun: begun.run,
      parentHash: begun.hash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    expect(resumed.childRun.runId).toBe(created.run.runId);
    expect(resumed.parentRun.status).toBe("handed_off");
  });

  it("boundary 3: crash right after completeHandoff (parent already handed_off) resumes idempotently, same child", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();

    const firstRun = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    const { run: rereadParent, hash: rereadHash } = await readRun(workspaceRoot, parentRun.runId);
    const secondRun = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun: rereadParent,
      parentHash: rereadHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    expect(secondRun.childRun.runId).toBe(firstRun.childRun.runId);
    expect(secondRun.parentRun.status).toBe("handed_off");
  });

  it("boundary 4: crash right after activateHandoffChild (child already awaiting_book_keys) resumes as already_active, no further change", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();
    const { childRun } = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    const first = await activateHandoffChild({
      workspaceRoot,
      childRunId: childRun.runId,
      getAnchorResolverFingerprint: neverCalledAnchorResolverFingerprint,
    });
    expect(first.outcome).toBe("activated");
    expect(first.run.status).toBe("awaiting_book_keys");

    const second = await activateHandoffChild({
      workspaceRoot,
      childRunId: childRun.runId,
      getAnchorResolverFingerprint: neverCalledAnchorResolverFingerprint,
    });
    expect(second.outcome).toBe("already_active");
    expect(second.run.status).toBe("awaiting_book_keys");
    // No revision bump: the second call never wrote anything.
    expect(second.run.revision).toBe(first.run.revision);
  });
});

describe("activateHandoffChild — validation and drift", () => {
  it("rejects activation while the parent has not yet reached handed_off", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();
    const begun = await beginHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });
    const created = await createHandoffChild({ workspaceRoot, parentRun: begun.run });

    await expect(
      activateHandoffChild({
        workspaceRoot,
        childRunId: created.run.runId,
        getAnchorResolverFingerprint: neverCalledAnchorResolverFingerprint,
      }),
    ).rejects.toThrow(HandoffError);
  });

  it("writes pendingBookKeys derived from the added entries (C) and points requestPath at a real file", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();
    const { childRun } = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    const activated = await activateHandoffChild({
      workspaceRoot,
      childRunId: childRun.runId,
      getAnchorResolverFingerprint: neverCalledAnchorResolverFingerprint,
    });
    if (activated.run.status !== "awaiting_book_keys") throw new Error("test setup: expected awaiting_book_keys");
    expect(activated.run.pendingBookKeys.map((entry) => entry.relativePath)).toEqual(["data/books/c.epub"]);
    expect(activated.run.requestPath).not.toBeNull();
    const requestBytes = await readFile(join(workspaceRoot, activated.run.requestPath!), "utf8");
    expect(JSON.parse(requestBytes).pendingBookKeys).toEqual([
      { relativePath: "data/books/c.epub", sourceSha256: expect.any(String) },
    ]);
  });

  it("routes a fold-in with a removed owner file to awaiting_removal_confirmation ahead of the pending added entry, not a throw", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();
    // Owner's book A disappears from disk before the fold-in is ever computed (at handoff-child
    // creation time, not just re-verified at activation) -> both scans agree it's `removed`, so
    // this never hits the "owner drifted since creation" staleness path either. C (proposed by the
    // parent build) is still a genuinely new file, so this also proves removed wins the same
    // priority order prepareUpdate's own tail applies — the old code would have silently ignored
    // the pending removal and jumped straight to book-key assignment for C alone.
    await rm(join(workspaceRoot, "data/books/a.epub"));

    const { childRun } = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    const activated = await activateHandoffChild({
      workspaceRoot,
      childRunId: childRun.runId,
      getAnchorResolverFingerprint: neverCalledAnchorResolverFingerprint,
    });
    expect(activated.outcome).toBe("activated");
    expect(activated.run.status).toBe("awaiting_removal_confirmation");
    if (activated.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");
    expect(activated.run.pendingRemovals).toEqual([{ relativePath: "data/books/a.epub", bookKey: "book-a" }]);
    expect(activated.run.requestPath).not.toBeNull();
    const requestBytes = await readFile(join(workspaceRoot, activated.run.requestPath!), "utf8");
    expect(JSON.parse(requestBytes).pendingRemovals).toEqual([{ relativePath: "data/books/a.epub", bookKey: "book-a" }]);
  });

  it("ignores a stale global source manifest after child creation", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();
    const begun = await beginHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });
    const created = await createHandoffChild({ workspaceRoot, parentRun: begun.run });
    await completeHandoff({ workspaceRoot, parentRun: begun.run, parentHash: begun.hash });

    // Owner publishes something new (a third book) after the child was created but before activation.
    const shaD = await sha256Of("DDD content");
    await writeText(workspaceRoot, "data/books/d.epub", "DDD content");
    const driftedManifest = {
      collectionId: OWNER_ID,
      sourceInputs: ["data/books/a.epub", "data/books/b.epub", "data/books/d.epub"],
      parserVersion: "test-1",
      parserConfigHash: "cfg_test",
      parserFingerprint: "parser_test000000001",
      anchorResolverFingerprint: "resolver_test00000001",
      scannedAt: "2026-01-03T00:00:00Z",
      files: [
        {
          sourceKey: "book-a",
          relativePath: "data/books/a.epub",
          format: "epub",
          size: 12,
          modifiedAt: "2026-01-01T00:00:00Z",
          sha256: await sha256Of("AAA content"),
          bookKey: "book-a",
          sourceGranularity: "paragraph",
          traceabilityStatus: "ready",
        },
        {
          sourceKey: "book-b",
          relativePath: "data/books/b.epub",
          format: "epub",
          size: 12,
          modifiedAt: "2026-01-01T00:00:00Z",
          sha256: await sha256Of("BBB content"),
          bookKey: "book-b",
          sourceGranularity: "paragraph",
          traceabilityStatus: "ready",
        },
        {
          sourceKey: "book-d",
          relativePath: "data/books/d.epub",
          format: "epub",
          size: 12,
          modifiedAt: "2026-01-03T00:00:00Z",
          sha256: shaD,
          bookKey: "book-d",
          sourceGranularity: "paragraph",
          traceabilityStatus: "ready",
        },
      ],
    };
    await writeText(workspaceRoot, `compiled/collections/${OWNER_ID}/source-manifest.json`, JSON.stringify(driftedManifest));

    const activated = await activateHandoffChild({
      workspaceRoot,
      childRunId: created.run.runId,
      getAnchorResolverFingerprint: neverCalledAnchorResolverFingerprint,
    });
    expect(activated.outcome).toBe("activated");
    expect(activated.run.status).toBe("awaiting_book_keys");
  });

  it("creates and activates a child when legacy global authority is absent", async () => {
    const { workspaceRoot, parentRun, parentHash } = await setupWorkspaceWithParent();
    await rm(join(workspaceRoot, "curation"), { recursive: true, force: true });
    await rm(join(workspaceRoot, "compiled/collections", OWNER_ID, "source-manifest.json"), { force: true });
    const { childRun } = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun,
      parentHash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });
    expect(await readFile(
      join(workspaceRoot, ".work/collections", childRun.runId, "compiled/books/book-a/manifest.json"),
      "utf8",
    )).toContain('"bookKey":"book-a"');
    const activated = await activateHandoffChild({
      workspaceRoot,
      childRunId: childRun.runId,
      getAnchorResolverFingerprint: neverCalledAnchorResolverFingerprint,
    });
    expect(activated.run.status).toBe("awaiting_book_keys");
  });
});

describe("createHandoffChild — blocks when owner's own recorded identity disagrees with disk", () => {
  it("throws HandoffError when a path owner already has on record now hashes differently on disk", async () => {
    const workspaceRoot = await freshRoot();
    await writeOwnerCollection(workspaceRoot);
    // Silently mutate book A's bytes on disk without updating the owner's manifest — simulates drift.
    await writeText(workspaceRoot, "data/books/a.epub", "AAA content MUTATED");
    const shaC = await sha256Of("CCC content");
    await writeText(workspaceRoot, "data/books/c.epub", "CCC content");
    const runId = `run_${"a".repeat(32)}`;
    const { run: parentRun } = await createParentRun(workspaceRoot, {
      runId,
      shaB: await sha256Of("BBB content"),
      shaC,
    });

    const begun = await beginHandoff({
      workspaceRoot,
      parentRun,
      parentHash: (await readRun(workspaceRoot, runId)).hash,
      ownerCollectionId: OWNER_ID,
      ownerRouteKey: OWNER_ROUTE,
    });

    await expect(createHandoffChild({ workspaceRoot, parentRun: begun.run })).rejects.toThrow(HandoffError);
  });
});
