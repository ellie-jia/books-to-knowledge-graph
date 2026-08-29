import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkflowRun } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { createRun } from "../workflow/run-store.js";
import { buildOpenCollectionAction, OpenCollectionActionError } from "./open-collection.js";

const RUN_ID = `run_${"2".repeat(32)}`;
const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const ROUTE_KEY = "curation-fixture--a13f2c";
const SHA = `sha256:${"a".repeat(64)}`;
const BUILD_ID = `build_${"b".repeat(64)}`;
let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

function completedRun(overrides: Partial<Extract<WorkflowRun, { status: "completed" }>> = {}): Extract<WorkflowRun, { status: "completed" }> {
  return {
    schemaVersion: 5, runId: RUN_ID, operation: "build", revision: 0, previousHash: null,
    createdAt: "2026-08-10T00:00:00Z", updatedAt: "2026-08-10T00:00:00Z",
    targetCollectionId: COLLECTION_ID, targetRouteKey: ROUTE_KEY,
    candidateRoot: `.work/collections/${RUN_ID}/compiled`, changeSetHash: SHA,
    curationScope: "source_changes", guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: { sourceInputs: ["fixtures/p1c/non-negotiation"], files: [] },
    status: "completed", nextAction: null, requestPath: null,
    bookKeyAssignment: null, removalDecision: null, skillConflictChoice: null,
    generationDecision: {
      bookKeys: ["book-a"], collectionName: "Fixture", skillName: "curation-fixture",
      skillOutputPath: ".agents/skills/curation-fixture", purpose: "synthesis", depth: "study",
      executionMode: "local", provider: null, remoteContentConsent: null,
      chapterTransferEstimate: null, curationTransferEstimate: null, requestHash: SHA,
      presentationHash: SHA, presentationRevision: 0,
    },
    completedBuild: { buildId: BUILD_ID, routeKey: ROUTE_KEY },
    ...overrides,
  };
}

async function writeCurrentPointer(routeKey: string, buildId: string): Promise<void> {
  const path = join(root, "collections", routeKey, "current.json");
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(
    path,
    canonicalJsonFile({ schemaVersion: 1, collectionId: COLLECTION_ID, routeKey, buildId, manifestHash: SHA }),
    "utf8",
  );
}

async function writeWorkspace(run: WorkflowRun, current?: { readonly routeKey: string; readonly buildId: string } | null): Promise<void> {
  root = await mkdtemp(join(tmpdir(), "bkg-open-collection-"));
  await createRun(root, run);
  if (current) await writeCurrentPointer(current.routeKey, current.buildId);
}

describe("buildOpenCollectionAction", () => {
  it("returns a route-bound action for a completed run whose build matches the live activation pointer", async () => {
    await writeWorkspace(completedRun(), { routeKey: ROUTE_KEY, buildId: BUILD_ID });
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "full_graph" })).resolves.toMatchObject({
      action: "open_collection", runId: RUN_ID, routeKey: ROUTE_KEY, buildId: BUILD_ID,
      path: `/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`,
    });
  });

  it("opens the activated rename route instead of the immutable request route", async () => {
    const renamedRoute = "renamed-fixture--a13f2c";
    await writeWorkspace(
      completedRun({ completedBuild: { buildId: BUILD_ID, routeKey: renamedRoute } }),
      { routeKey: renamedRoute, buildId: BUILD_ID },
    );
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "overview" })).resolves.toMatchObject({
      routeKey: renamedRoute,
      path: `/collections/${renamedRoute}`,
    });
  });

  it.each(["no_changes", "blocked"] as const)("rejects a non-completed run status %s", async (status) => {
    const { completedBuild: _droppedBuild, ...withoutCompletedBuild } = completedRun();
    const run = status === "no_changes"
      ? { ...withoutCompletedBuild, status, nextAction: null, requestPath: null, noChangeResult: { changeSetHash: SHA, authoritySnapshotHash: SHA, publicationFingerprint: "pub_fixture123" } }
      : { ...withoutCompletedBuild, status, nextAction: null, requestPath: null, blockedReason: { code: "test", message: "test" } };
    await writeWorkspace(run, { routeKey: ROUTE_KEY, buildId: BUILD_ID });
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "overview" })).rejects.toThrow(OpenCollectionActionError);
  });

  it("rejects when no Collection has ever activated at this route", async () => {
    await writeWorkspace(completedRun(), null);
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "overview" })).rejects.toThrow(OpenCollectionActionError);
  });

  it("rejects when the run's build has since been superseded by a later activation", async () => {
    await writeWorkspace(completedRun(), { routeKey: ROUTE_KEY, buildId: `build_${"c".repeat(64)}` });
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "overview" })).rejects.toThrow(OpenCollectionActionError);
  });
});
