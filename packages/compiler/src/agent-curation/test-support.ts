import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import type { WorkflowRun } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { buildCurationRequest, snapshotCurationTree } from "../workflow/curation-handoff.js";
import { buildGenerationRequest } from "../workflow/generation-request.js";
import { computeCurationTransferManifest } from "../workflow/curation-transfer.js";

const SHA = `sha256:${"1".repeat(64)}`;

export async function seedAgentCurationTestWorkspace(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
): Promise<{ requestHash: string; baselineHash: string; generationRequestHash: string }> {
  const root = resolve(workspaceRoot);
  const bookKeys = [...run.affectedBookKeys].sort();
  const skillName = run.generationDecision?.skillName ?? run.targetRouteKey.split("--")[0]!;
  const collection = {
    id: run.targetCollectionId,
    name: run.generationDecision?.collectionName ?? "Agent Curation Test",
    description: "Agent curation protocol test fixture.",
    skill_name: skillName,
    slug: skillName,
    contentLocale: "zh-CN",
    bookKeys,
    sourceInputs: ["fixtures/p1c/non-negotiation"],
    skillOutputPath: run.generationDecision?.skillOutputPath ?? `.agents/skills/${skillName}`,
    purpose: "synthesis" as const,
    depth: "study" as const,
    curationProfile: "standard" as const,
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: bookKeys.length, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 1 },
  };
  const collectionRoot = join(root, run.curationRoot, "collections", run.targetRouteKey);
  await mkdir(collectionRoot, { recursive: true });
  await writeFile(join(collectionRoot, "collection.yaml"), stringifyYaml(collection), "utf8");
  const descriptorBase = {
    schemaVersion: 1 as const,
    collectionId: collection.id,
    routeKey: run.targetRouteKey,
    profile: collection.curationProfile,
    agentSkill: { name: "curate-book-collection" as const, skillVersion: "1.2.0", treeHash: SHA },
    contracts: { curationProfile: "2.0.0", chapterDigest: "1.0.0", bookMap: "1.2.0", connections: "2.0.0", presentations: "1.0.0", viewGuide: "1.0.0", qualityReview: "2.0.0" },
    promptVersions: { chapterDigest: "1.0.0", bookMap: "1.2.0", connections: "2.0.0", presentations: "1.0.0", viewGuide: "1.0.0", qualityReview: "2.0.0" },
    dependencyScopes: {
      curationProfile: ["book-maps", "connections", "presentations", "guides", "quality-review"],
      chapterDigest: ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"],
      bookMap: ["book-maps", "connections", "presentations", "guides", "quality-review"],
      connections: ["connections", "presentations", "guides", "quality-review"],
      presentations: ["presentations", "guides", "quality-review"],
      viewGuide: ["guides", "quality-review"],
      qualityReview: ["quality-review"],
    },
  };
  await writeFile(join(collectionRoot, "curation.lock.json"), canonicalJsonFile({
    schemaVersion: 1,
    descriptor: { ...descriptorBase, fingerprint: hashCanonical(descriptorBase) },
    promotionCommitments: [],
  }), "utf8");

  const request = buildCurationRequest({
    operation: run.operation,
    curationScope: run.curationScope,
    authoritySnapshotHash: run.curationScope === "view_guides" ? run.guideRecurationAuthoritySnapshotHash : null,
    curationProfile: collection.curationProfile,
    curationDescriptorFingerprint: hashCanonical(descriptorBase),
    requiredStages: run.curationScope === "view_guides"
      ? ["guides", "quality-review"]
      : run.curationScope === "semantic_recuration"
        ? ["book-maps", "connections", "presentations", "guides", "quality-review"]
        : run.affectedChapters.length > 0
          ? ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"]
          : ["book-maps", "connections", "presentations", "guides", "quality-review"],
    routeKey: run.targetRouteKey,
    candidateBookPackages: bookKeys.map((bookKey) => ({ bookKey, candidatePackageDir: `${run.candidateRoot}/books/${bookKey}` })),
    changedSources: { modified: [], renamed: [], added: run.operation === "build" ? bookKeys : [], removed: [], rebuildRequired: [] },
    affectedBookKeys: bookKeys,
    affectedChapters: run.affectedChapters,
    chapterAnalysisRoot: run.chapterAnalysisRoot,
    previousAuthorityInventoryHash: null,
    gateProfile: "normal",
    candidateCurationRoot: run.curationRoot,
    requiredSelfChecks: ["connections_resolve"],
  });
  const transferManifest = computeCurationTransferManifest({
    profile: collection.curationProfile,
    collectionBookKeys: bookKeys,
    affectedBookKeys: bookKeys,
    affectedChapterCount: run.affectedChapters.reduce((sum, entry) => sum + entry.chapterKeys.length, 0),
    requiredStages: request.requiredStages,
  });
  const generationRequest = buildGenerationRequest({
    candidateBooks: bookKeys.map((bookKey) => ({ bookKey, title: bookKey, chapterCount: 1, paragraphCount: 1, sourceGranularity: "paragraph", traceabilityStatus: "ready", parserFingerprint: "test-parser" })),
    recurationContext: null,
    anchorResolverFingerprint: "test-resolver",
    inputSnapshot: run.inputSnapshot,
    confirmationDefaults: { bookKeys, collectionName: collection.name, skillName: collection.skill_name, skillOutputPath: collection.skillOutputPath, purpose: collection.purpose, depth: collection.depth, curationProfile: collection.curationProfile },
    chapterTransferManifest: null,
    curationTransferManifest: transferManifest,
    skillConflict: null,
    skillConflictChoice: null,
  });
  const baseline = Object.fromEntries(await snapshotCurationTree(join(root, run.curationRoot)));
  await mkdir(dirname(join(root, run.requestPath)), { recursive: true });
  await writeFile(join(root, run.requestPath), canonicalJsonFile(request), "utf8");
  await writeFile(join(root, `.work/collections/${run.runId}/curation-baseline.json`), canonicalJsonFile(baseline), "utf8");
  await writeFile(join(root, `.work/collections/${run.runId}/generation-request.json`), canonicalJsonFile(generationRequest), "utf8");
  return { requestHash: request.requestHash, baselineHash: hashCanonical(baseline), generationRequestHash: generationRequest.requestHash };
}
