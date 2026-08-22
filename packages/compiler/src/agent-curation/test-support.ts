import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import {
  anchorsFileSchema,
  anchorsLockSchema,
  bookManifestSchema,
  chaptersFileSchema,
  paragraphRecordSchema,
  type WorkflowRun,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { buildCurationRequest, snapshotCurationTree } from "../workflow/curation-handoff.js";
import { buildGenerationRequest } from "../workflow/generation-request.js";
import { computeCurationTransferManifest } from "../workflow/curation-transfer.js";

const SHA = `sha256:${"1".repeat(64)}`;

export async function writeAgentCurationBookPackageFixture(input: {
  readonly compiledBookRoot: string;
  readonly curationBookRoot: string;
  readonly bookKey: string;
  readonly sourceLabels: readonly string[];
}): Promise<void> {
  const manifestFixture = JSON.parse(await readFile(
    resolve("fixtures/ui/views/compiled/books/views-alpha/manifest.json"),
    "utf8",
  ));
  const manifest = bookManifestSchema.parse({ ...manifestFixture, bookKey: input.bookKey, title: input.bookKey });
  const chapters = chaptersFileSchema.parse({
    bookKey: input.bookKey,
    chapters: [{ chapterKey: "ch01", title: `${input.bookKey} 第一章`, order: 1, anchorIds: ["pa_fixture"] }],
  });
  const paragraphText = `${input.bookKey} fixture paragraph with formal Book Package evidence.`;
  const textHash = `sha256:${createHash("sha256").update(paragraphText, "utf8").digest("hex")}`;
  const anchor = anchorsFileSchema.parse({
    bookKey: input.bookKey,
    anchors: [{
      anchorId: "pa_fixture",
      documentRef: `${input.bookKey}/ch01.xhtml`,
      sourcePosition: { kind: "epub", href: `${input.bookKey}/ch01.xhtml`, fragment: null },
      textHash,
      occurrenceIndexAmongSameHash: 0,
      previousHash: null,
      nextHash: null,
      chapterKey: "ch01",
      paragraphOrder: 1,
    }],
  });
  const paragraph = paragraphRecordSchema.parse({
    anchorId: "pa_fixture",
    chapterKey: "ch01",
    order: 1,
    text: paragraphText,
  });
  const lock = anchorsLockSchema.parse(Object.fromEntries(input.sourceLabels.map((sourceLabel) => [sourceLabel, {
    confirmed: {
      anchors: [{ anchorId: "pa_fixture", textHash, previousHash: null, nextHash: null }],
      sourceSha256: manifest.sourceSha256,
      parserFingerprint: manifest.parserFingerprint,
    },
    migration: {
      status: "unchanged",
      anchorOutcomes: [{
        anchorId: "pa_fixture",
        status: "unchanged",
        candidateAnchorIds: ["pa_fixture"],
        candidateBasis: "exact_hash",
        candidatesTruncated: false,
      }],
      sourceSha256: manifest.sourceSha256,
      parserFingerprint: manifest.parserFingerprint,
      anchorResolverFingerprint: "resolver_fixture0",
    },
  }])));
  await mkdir(input.compiledBookRoot, { recursive: true });
  await mkdir(input.curationBookRoot, { recursive: true });
  await writeFile(join(input.compiledBookRoot, "manifest.json"), canonicalJsonFile(manifest), "utf8");
  await writeFile(join(input.compiledBookRoot, "chapters.json"), canonicalJsonFile(chapters), "utf8");
  await writeFile(join(input.compiledBookRoot, "anchors.json"), canonicalJsonFile(anchor), "utf8");
  await writeFile(join(input.compiledBookRoot, "paragraphs.jsonl"), canonicalJsonFile(paragraph), "utf8");
  await writeFile(join(input.curationBookRoot, "anchors.lock.json"), canonicalJsonFile(lock), "utf8");
}

export async function seedAgentCurationTestWorkspace(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
): Promise<{ requestHash: string; baselineHash: string; generationRequestHash: string }> {
  const root = resolve(workspaceRoot);
  const bookKeys = [...run.affectedBookKeys].sort();
  for (const bookKey of bookKeys) {
    const compiledBookRoot = join(root, run.candidateRoot, "books", bookKey);
    await writeAgentCurationBookPackageFixture({
      compiledBookRoot,
      curationBookRoot: join(root, run.curationRoot, "books", bookKey),
      bookKey,
      sourceLabels: ["source-one"],
    });
  }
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
    contracts: { curationProfile: "2.0.0", chapterDigest: "1.0.0", bookMap: "1.2.0", connections: "2.0.0", presentations: "1.0.0", viewGuide: "1.0.0", qualityReview: "3.0.0" },
    promptVersions: { chapterDigest: "1.0.0", bookMap: "1.2.0", connections: "2.0.0", presentations: "1.0.0", viewGuide: "1.0.0", qualityReview: "3.0.0" },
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
    candidateBooks: bookKeys.map((bookKey) => ({
      bookKey, title: bookKey, chapterCount: 1, paragraphCount: 1, sourceGranularity: "paragraph", traceabilityStatus: "ready",
      parserFingerprint: "test-parser", sourceFormat: "epub", parserProfile: "epub-v1", physicalUnitCount: 1, structureSource: "nav",
    })),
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
