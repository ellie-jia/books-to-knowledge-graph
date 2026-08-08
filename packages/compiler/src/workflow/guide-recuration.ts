import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import {
  guideRecurationAuthoritySnapshotInputSchema,
  guideRecurationAuthoritySnapshotSchema,
  WORKFLOW_RUN_SCHEMA_VERSION,
  type GuideRecurationAuthoritySnapshot,
  type CurationRequestInput,
  type WorkflowRun,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import { COMPILED_COLLECTIONS_DIR } from "../paths.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { persistCurationHandoff, seedCandidateCurationForUpdate } from "./curation-handoff.js";
import { locateCollection, readAuthoritativeSourceManifest } from "./locate-collection.js";
import { createRun, generateRunId } from "./run-store.js";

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
  const root = resolve(workspaceRoot);
  const collectionRoot = join(root, CURATION_COLLECTIONS_DIR, routeKey);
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
  const located = await locateCollection(workspaceRoot, routeKey);
  const authorityManifest = await readAuthoritativeSourceManifest(workspaceRoot, located.collection.id);
  const collectionTreeHash = hashCanonical({ collectionFiles });
  const compiledCollectionHash = await hashDirectory(
    join(root, COMPILED_COLLECTIONS_DIR, located.collection.id),
  );
  const skillTarget = await resolveSkillDestination(
    workspaceRoot,
    located.collection.skillOutputPath,
    located.collection.skill_name,
  );
  const skillTargetHash = await hashDirectory(join(root, skillTarget.relativePath));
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
}): Promise<Extract<WorkflowRun, { status: "awaiting_curation" }>> {
  const located = await locateCollection(options.workspaceRoot, options.target);
  const runId = generateRunId();
  const createdAt = (options.clock ?? (() => new Date().toISOString()))();
  const snapshot = await captureGuideRecurationAuthoritySnapshot(options.workspaceRoot, located.routeKey, runId);
  const authorityManifest = await readAuthoritativeSourceManifest(options.workspaceRoot, located.collection.id);
  const candidateRoot = `.work/collections/${runId}/compiled`;
  const curationRoot = `.work/collections/${runId}/curation`;
  const requestInput: CurationRequestInput = {
    curationScope: "view_guides",
    authoritySnapshotHash: snapshot.snapshotHash,
    operation: "update",
    routeKey: located.routeKey,
    candidateBookPackages: [],
    changedSources: { modified: [], renamed: [], added: [], removed: [], rebuildRequired: [] },
    affectedBookKeys: [],
    affectedChapters: [],
    chapterAnalysisRoot: null,
    previousAuthorityInventoryHash: snapshot.authorityInventoryHash,
    gateProfile: "normal",
    candidateCurationRoot: curationRoot,
    requiredSelfChecks: ["guides_validate", "guides_evidence_closed", "guides_only_changed"],
  };
  await seedCandidateCurationForUpdate(
    options.workspaceRoot,
    located.routeKey,
    join(resolve(options.workspaceRoot), curationRoot),
    located.collection.bookKeys,
  );
  const snapshotPath = join(
    resolve(options.workspaceRoot),
    `.work/collections/${runId}/guide-recuration-authority-snapshot.json`,
  );
  await mkdir(join(resolve(options.workspaceRoot), `.work/collections/${runId}`), { recursive: true });
  const temporarySnapshotPath = `${snapshotPath}.tmp`;
  await writeFile(temporarySnapshotPath, `${JSON.stringify(snapshot)}\n`, "utf8");
  await rename(temporarySnapshotPath, snapshotPath);
  const persisted = await persistCurationHandoff(options.workspaceRoot, runId, requestInput);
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
    candidateRoot,
    inputSnapshot: {
      sourceInputs: authorityManifest.sourceInputs,
      files: authorityManifest.files.map((file) => ({
        relativePath: file.relativePath,
        sha256: file.sha256,
        size: file.size,
        mtimeMs: Date.parse(file.modifiedAt),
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
    status: "awaiting_curation",
    nextAction: "edit_curation",
    requestPath: persisted.requestPath,
    affectedBookKeys: [],
    affectedChapters: [],
    chapterAnalysisRoot: null,
    curationRoot,
    curationRequestHash: persisted.request.requestHash,
    curationBaselineHash: persisted.curationBaselineHash,
  });
  return run.run as Extract<WorkflowRun, { status: "awaiting_curation" }>;
}
