import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import {
  guideRecurationAuthoritySnapshotInputSchema,
  guideRecurationAuthoritySnapshotSchema,
  WORKFLOW_RUN_SCHEMA_VERSION,
  type GuideRecurationAuthoritySnapshot,
  type CurationRequestInput,
  type GenerationDecision,
  type WorkflowRun,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import { persistCurationHandoff, seedCandidateCurationForUpdate } from "./curation-handoff.js";
import { locateCollection, readActiveSourceInventory } from "./locate-collection.js";
import { seedCandidateFromActiveBuild } from "../collection-storage/active-collection.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { casAdvanceRun, createRun, generateRunId, readRun } from "./run-store.js";
import { resolveRunBoundGenerationDecision } from "./generation-decision-resolution.js";
import { parseCurationLock } from "../agent-curation/descriptor.js";
import { assertGenerationDecisionBookKeys, assertGenerationDecisionMatchesRequest, buildGenerationRequest, parseAndVerifyGenerationRequest, summarizeCandidateBooks } from "./generation-request.js";
import { computeCurationTransferManifest } from "./curation-transfer.js";
import { assertGuideAuthoritySnapshotUnchanged } from "./curation-handoff.js";
import { ensurePriorAuthoritySnapshot } from "../agent-curation/prior-authority-snapshot.js";

function sha256(bytes: Buffer | string): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function walkFiles(root: string, current: string, output: string[]): Promise<void> {
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const absolute = join(current, entry.name);
    if (entry.isDirectory()) await walkFiles(root, absolute, output);
    else if (entry.isFile()) output.push(relative(root, absolute).split("\\").join("/"));
  }
}

async function hashDirectory(directory: string): Promise<string | null> {
  const files: string[] = [];
  try {
    await walkFiles(directory, directory, files);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const entries = await Promise.all(
    files.sort().map(async (relativePath) => ({
      relativePath,
      sha256: sha256(await readFile(join(directory, relativePath))),
    })),
  );
  return hashCanonical(entries);
}

export async function captureGuideRecurationAuthoritySnapshot(
  workspaceRoot: string,
  routeKey: string,
  runId: string,
): Promise<GuideRecurationAuthoritySnapshot> {
  const located = await locateCollection(workspaceRoot, routeKey);
  const collectionRoot = join(located.active.build.authorityRoot, "collections", routeKey);
  const paths: string[] = [];
  await walkFiles(collectionRoot, collectionRoot, paths);
  const collectionFiles = [];
  const viewFiles = [];
  for (const path of paths.sort()) {
    const contentsUtf8 = await readFile(join(collectionRoot, path), "utf8");
    const entry = { relativePath: `${CURATION_COLLECTIONS_DIR}/${routeKey}/${path}`, sha256: sha256(contentsUtf8) };
    collectionFiles.push(entry);
    if (path.startsWith("views/") && path.endsWith(".yaml")) viewFiles.push({ ...entry, contentsUtf8 });
  }
  const authorityManifest = readActiveSourceInventory(located);
  const collectionTreeHash = hashCanonical({ collectionFiles });
  const compiledCollectionHash = await hashDirectory(
    join(located.active.build.runtimeRoot, "data", "collections", routeKey),
  );
  const skillTargetHash = await hashDirectory(located.active.build.skillRoot);
  const sourceManifestHash = hashCanonical(authorityManifest);
  const input = guideRecurationAuthoritySnapshotInputSchema.parse({
    schemaVersion: 1,
    runId,
    collectionId: located.collection.id,
    routeKey,
    identity: {
      collectionName: located.collection.name,
      purpose: located.collection.purpose,
      depth: located.collection.depth,
      skillName: located.collection.skill_name,
      skillOutputPath: located.collection.skillOutputPath.replace(/\/+$/, ""),
      bookKeys: [...located.collection.bookKeys].sort(),
    },
    authorityInventoryHash: hashCanonical({ collectionTreeHash, compiledCollectionHash, skillTargetHash, sourceManifestHash }),
    collectionTreeHash,
    compiledCollectionHash,
    skillTargetHash,
    sourceManifestHash,
    collectionFiles,
    viewFiles,
  });
  const snapshotHash = hashCanonical(input);
  return guideRecurationAuthoritySnapshotSchema.parse({ ...input, snapshotHash });
}

export async function prepareGuideRecuration(options: {
  readonly workspaceRoot: string;
  readonly target: string;
  readonly clock?: () => string;
}): Promise<Extract<WorkflowRun, { status: "awaiting_generation_review" }>> {
  const located = await locateCollection(options.workspaceRoot, options.target);
  const runId = generateRunId();
  const createdAt = (options.clock ?? (() => new Date().toISOString()))();
  await ensurePriorAuthoritySnapshot(options.workspaceRoot, runId);
  const snapshot = await captureGuideRecurationAuthoritySnapshot(options.workspaceRoot, located.routeKey, runId);
  const authorityManifest = readActiveSourceInventory(located);
  const candidateRoot = `.work/collections/${runId}/compiled`;
  await seedCandidateFromActiveBuild({
    workspaceRoot: options.workspaceRoot,
    context: located.active,
    candidateCompiledRoot: join(resolve(options.workspaceRoot), candidateRoot),
    candidateCurationRoot: join(resolve(options.workspaceRoot), `.work/collections/${runId}/curation`),
  });
  const snapshotPath = join(
    resolve(options.workspaceRoot),
    `.work/collections/${runId}/guide-recuration-authority-snapshot.json`,
  );
  await mkdir(join(resolve(options.workspaceRoot), `.work/collections/${runId}`), { recursive: true });
  const temporarySnapshotPath = `${snapshotPath}.tmp`;
  await writeFile(temporarySnapshotPath, `${JSON.stringify(snapshot)}\n`, "utf8");
  await rename(temporarySnapshotPath, snapshotPath);
  const generationRequest = buildGenerationRequest({
    candidateBooks: [...await summarizeCandidateBooks(located.collection.bookKeys.map((bookKey) => join(resolve(options.workspaceRoot), candidateRoot, "books", bookKey)))],
    recurationContext: null,
    anchorResolverFingerprint: await getCurrentAnchorResolverFingerprint(options.workspaceRoot),
    inputSnapshot: {
      sourceInputs: [...authorityManifest.sourceInputs],
      files: authorityManifest.files.map((file) => ({ relativePath: file.relativePath, sha256: file.sha256, size: 0, mtimeMs: 0, bookKey: file.bookKey })),
    },
    confirmationDefaults: {
      bookKeys: [...located.collection.bookKeys].sort(),
      collectionName: located.collection.name,
      skillName: located.collection.skill_name,
      skillOutputPath: located.collection.skillOutputPath.replace(/\/+$/, ""),
      purpose: located.collection.purpose,
      depth: located.collection.depth,
      curationProfile: located.collection.curationProfile,
    },
    chapterTransferManifest: null,
    curationTransferManifest: computeCurationTransferManifest({
      profile: located.collection.curationProfile,
      collectionBookKeys: located.collection.bookKeys,
      affectedBookKeys: [],
      affectedChapterCount: 0,
      requiredStages: ["guides", "quality-review"],
    }),
    skillConflict: null,
    skillConflictChoice: null,
  });
  const generationRequestPath = `.work/collections/${runId}/generation-request.json`;
  await writeFile(join(resolve(options.workspaceRoot), generationRequestPath), `${JSON.stringify(generationRequest)}\n`, "utf8");
  const run = await createRun(options.workspaceRoot, {
    schemaVersion: WORKFLOW_RUN_SCHEMA_VERSION,
    runId,
    operation: "update",
    revision: 0,
    previousHash: null,
    createdAt,
    updatedAt: createdAt,
    targetCollectionId: located.collection.id,
    targetRouteKey: located.routeKey,
    predecessor: { buildId: located.active.build.buildId, manifestHash: located.active.build.manifestHash },
    candidateRoot,
    inputSnapshot: {
      sourceInputs: [...authorityManifest.sourceInputs],
      files: authorityManifest.files.map((file) => ({
        relativePath: file.relativePath,
        sha256: file.sha256,
        size: 0,
        mtimeMs: 0,
        bookKey: file.bookKey,
      })),
    },
    changeSetHash: hashCanonical({ curationScope: "view_guides", snapshotHash: snapshot.snapshotHash }),
    curationScope: "view_guides",
    guideRecurationAuthoritySnapshotHash: snapshot.snapshotHash,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
    status: "awaiting_generation_review",
    nextAction: "present_generation_confirmation",
    requestPath: generationRequestPath,
    generationRequestHash: generationRequest.requestHash,
    nextRevision: 0,
  });
  return run.run as Extract<WorkflowRun, { status: "awaiting_generation_review" }>;
}

export async function resolveGuideGenerationConfirmation(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly generationDecision: GenerationDecision;
  readonly clock?: () => string;
}): Promise<
  | { readonly outcome: "awaiting_curation"; readonly run: Extract<WorkflowRun, { status: "awaiting_curation" }> }
  | { readonly outcome: "awaiting_confirmation"; readonly run: Extract<WorkflowRun, { status: "awaiting_confirmation" }> }
  | { readonly outcome: "filesystem_safety_unavailable"; readonly run: Extract<WorkflowRun, { status: "awaiting_confirmation" }> }
> {
  const root = resolve(options.workspaceRoot);
  const { run, hash } = await readRun(root, options.runId);
  if (run.status !== "awaiting_confirmation" || run.curationScope !== "view_guides") {
    throw new Error(`run 不是 awaiting_confirmation/view_guides：${run.status}/${run.curationScope}`);
  }
  const binding = await resolveRunBoundGenerationDecision({ workspaceRoot: root, runId: options.runId, generationDecision: options.generationDecision });
  if (binding.status === "filesystem_safety_unavailable") return { outcome: "filesystem_safety_unavailable", run: binding.run };
  if (binding.status === "awaiting_confirmation") return { outcome: "awaiting_confirmation", run: binding.run };
  const request = parseAndVerifyGenerationRequest(
    await readFile(join(root, run.requestPath), "utf8"),
    run.generationRequestHash,
    options.generationDecision.requestHash,
  );
  assertGenerationDecisionBookKeys(request, options.generationDecision);
  assertGenerationDecisionMatchesRequest(request, options.generationDecision);
  await assertGuideAuthoritySnapshotUnchanged(root, run);
  const located = await locateCollection(root, run.targetRouteKey);
  const authorityManifest = readActiveSourceInventory(located);
  const curationRoot = `.work/collections/${run.runId}/curation`;
  await seedCandidateCurationForUpdate(root, located.routeKey, join(root, curationRoot), located.collection.bookKeys);
  const authorityLock = parseCurationLock(await readFile(join(located.active.build.authorityRoot, "collections", located.routeKey, "curation.lock.json"), "utf8"));
  const requestInput: CurationRequestInput = {
    curationScope: "view_guides",
    authoritySnapshotHash: run.guideRecurationAuthoritySnapshotHash,
    curationProfile: authorityLock.descriptor.profile,
    curationDescriptorFingerprint: authorityLock.descriptor.fingerprint,
    requiredStages: ["guides", "quality-review"],
    operation: "update",
    routeKey: located.routeKey,
    candidateBookPackages: [],
    changedSources: { modified: [], renamed: [], added: [], removed: [], rebuildRequired: [] },
    affectedBookKeys: [],
    affectedChapters: [],
    chapterAnalysisRoot: null,
    previousAuthorityInventoryHash: authorityManifest ? (await captureGuideRecurationAuthoritySnapshot(root, located.routeKey, run.runId)).authorityInventoryHash : null,
    gateProfile: "normal",
    candidateCurationRoot: curationRoot,
    requiredSelfChecks: ["guides_validate", "guides_evidence_closed", "guides_only_changed"],
  };
  const persisted = await persistCurationHandoff(root, run.runId, requestInput);
  const advanced = await casAdvanceRun(root, {
    schemaVersion: run.schemaVersion,
    runId: run.runId,
    operation: run.operation,
    createdAt: run.createdAt,
    targetCollectionId: run.targetCollectionId,
    targetRouteKey: run.targetRouteKey,
    predecessor: run.predecessor ?? null,
    candidateRoot: run.candidateRoot,
    inputSnapshot: run.inputSnapshot,
    changeSetHash: run.changeSetHash,
    curationScope: run.curationScope,
    guideRecurationAuthoritySnapshotHash: run.guideRecurationAuthoritySnapshotHash,
    bookKeyAssignment: run.bookKeyAssignment,
    removalDecision: run.removalDecision,
    skillConflictChoice: run.skillConflictChoice,
    status: "awaiting_curation",
    nextAction: "edit_curation",
    requestPath: persisted.requestPath,
    revision: run.revision + 1,
    previousHash: hash,
    updatedAt: (options.clock ?? (() => new Date().toISOString()))(),
    generationDecision: options.generationDecision,
    affectedBookKeys: [],
    affectedChapters: [],
    chapterAnalysisRoot: null,
    curationRoot,
    curationRequestHash: persisted.request.requestHash,
    curationBaselineHash: persisted.curationBaselineHash,
  });
  return { outcome: "awaiting_curation", run: advanced.run as Extract<WorkflowRun, { status: "awaiting_curation" }> };
}
