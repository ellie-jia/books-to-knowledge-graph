import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkflowRun } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { createRun } from "../workflow/run-store.js";
import { buildOpenCollectionAction, OpenCollectionActionError } from "./open-collection.js";

const RUN_ID = `run_${"2".repeat(32)}`;
const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const ROUTE_KEY = "curation-fixture--a13f2c";
const SHA = `sha256:${"a".repeat(64)}`;
let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

function publishedRun(overrides: Partial<Extract<WorkflowRun, { status: "published" }>> = {}): Extract<WorkflowRun, { status: "published" }> {
  return {
    schemaVersion: 5, runId: RUN_ID, operation: "build", revision: 0, previousHash: null,
    createdAt: "2026-08-10T00:00:00Z", updatedAt: "2026-08-10T00:00:00Z",
    targetCollectionId: COLLECTION_ID, targetRouteKey: ROUTE_KEY,
    candidateRoot: `.work/collections/${RUN_ID}/compiled`, changeSetHash: SHA,
    curationScope: "source_changes", guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: { sourceInputs: ["fixtures/p1c/non-negotiation"], files: [] },
    status: "published", nextAction: null, requestPath: null,
    bookKeyAssignment: null, removalDecision: null, skillConflictChoice: null,
    generationDecision: {
      bookKeys: ["book-a"], collectionName: "Fixture", skillName: "curation-fixture",
      skillOutputPath: ".agents/skills/curation-fixture", purpose: "synthesis", depth: "study",
      executionMode: "local", provider: null, remoteContentConsent: null,
      chapterTransferEstimate: null, curationTransferEstimate: null, requestHash: SHA,
      presentationHash: SHA, presentationRevision: 0,
    },
    ...overrides,
  };
}

async function writePublishedWorkspace(run: WorkflowRun = publishedRun()): Promise<void> {
  root = await mkdtemp(join(tmpdir(), "bkg-open-collection-"));
  await createRun(root, run);
  const receipt = {
    schemaVersion: 1, runId: run.runId, requestHash: run.changeSetHash, operation: run.operation,
    collectionId: COLLECTION_ID, routeKey: ROUTE_KEY, publicationFingerprint: "pub_fixture123",
    changeSummary: { modifiedBookKeys: [], renamedBookKeys: [], addedBookKeys: ["book-a"], removedBookKeys: [], rebuildRequiredBookKeys: [] },
    nonReceiptTargetHashes: [{ targetId: "build-report", hash: SHA }],
    authorityTargetSetHash: hashCanonical([{ targetId: "build-report", hash: SHA }]),
  };
  const report = {
    schemaVersion: 1, generatedAt: "2026-08-10T00:00:00Z", status: "published", publicationFingerprint: "pub_fixture123",
    inputSnapshotHash: SHA, outputManifestHash: SHA,
    collections: [{ collectionId: COLLECTION_ID, routeKey: ROUTE_KEY, isolatedSourceCount: 0, isolatedNodeCount: 0, isolatedEdgeCount: 0, nodeCount: 1, crossBookEdgeCount: 0, presentationCount: 1, skillManifestHash: SHA }],
    excerptBudget: { bookCount: 1, usedGraphemes: 1, maxGraphemes: 10 },
    securityScan: { rulesVersion: "test", blockingFindingCount: 0, findingCount: 0, findings: [] },
    versions: { node: "20", icu: "1", compiler: "test" },
  };
  const index = { schemaVersion: 1, collections: [{ collectionId: COLLECTION_ID, routeKey: ROUTE_KEY, name: "Fixture", description: "Fixture", books: [{ bookKey: "book-a", title: "Book A", displayIndex: 1, colorToken: "book-1" }], bookCount: 1, presentationCount: 1, crossBookEdgeCount: 0, hasSkill: true }] };
  const descriptorBase = {
      schemaVersion: 1, collectionId: COLLECTION_ID, routeKey: ROUTE_KEY, profile: "standard",
      agentSkill: { name: "curate-book-collection", skillVersion: "1.0.0", treeHash: SHA },
      contracts: { curationProfile: "2.0.0", chapterDigest: "1.0.0", bookMap: "1.0.0", connections: "2.0.0", presentations: "1.0.0", viewGuide: "1.0.0", qualityReview: "2.0.0" },
      promptVersions: { chapterDigest: "1.0.0", bookMap: "1.0.0", connections: "1.0.0", presentations: "1.0.0", viewGuide: "1.0.0", qualityReview: "1.0.0" },
      dependencyScopes: { curationProfile: [], chapterDigest: [], bookMap: [], connections: [], presentations: [], viewGuide: [], qualityReview: [] },
  };
  const lock = {
    schemaVersion: 1,
    descriptor: { ...descriptorBase, fingerprint: hashCanonical(descriptorBase) },
    promotionCommitments: [],
  };
  for (const [relativePath, value] of [
    [`compiled/collections/${COLLECTION_ID}/workflow-receipt.json`, receipt],
    ["build-report.json", report],
    ["dist/data/index.json", index],
    [`curation/collections/${ROUTE_KEY}/curation.lock.json`, lock],
  ] as const) {
    const path = join(root, relativePath);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, canonicalJsonFile(value), "utf8");
  }
}

describe("buildOpenCollectionAction", () => {
  it("returns a route-bound action only for a fully matching published workspace", async () => {
    await writePublishedWorkspace();
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "full_graph" })).resolves.toMatchObject({
      action: "open_collection", runId: RUN_ID, routeKey: ROUTE_KEY, publicationFingerprint: "pub_fixture123",
      path: `/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`,
    });
  });

  it.each(["ready_to_publish", "no_changes"] as const)("rejects non-published state %s", async (status) => {
    const run = status === "ready_to_publish"
      ? { ...publishedRun(), status, nextAction: "publish" as const, requestPath: null, precommitIntent: null }
      : { ...publishedRun(), status, nextAction: null, requestPath: null, noChangeResult: { changeSetHash: SHA, authoritySnapshotHash: SHA, publicationFingerprint: "pub_fixture123" } };
    await writePublishedWorkspace(run);
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "overview" })).rejects.toThrow(OpenCollectionActionError);
  });

  it("recomputes Rename's effective route and rejects a stale receipt", async () => {
    const renamed = "renamed-fixture";
    await writePublishedWorkspace({ ...publishedRun(), skillConflictChoice: { kind: "rename", renamedSkillName: renamed }, generationDecision: { ...publishedRun().generationDecision!, skillName: renamed } });
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "overview" })).rejects.toThrow(/receipt/);
  });

  it("rejects a symlinked root publication artifact", async () => {
    await writePublishedWorkspace();
    const real = join(root, "build-report.json");
    const copy = join(root, "build-report.real.json");
    await writeFile(copy, await import("node:fs/promises").then(({ readFile }) => readFile(real)), "utf8");
    await rm(real);
    await symlink(copy, real);
    await expect(buildOpenCollectionAction({ workspaceRoot: root, runId: RUN_ID, view: "sources" })).rejects.toThrow(/symbolic link/);
  });
});
