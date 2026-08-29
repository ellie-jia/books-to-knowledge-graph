import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { WORKFLOW_RUN_SCHEMA_VERSION, chapterDigestsLockSchema, collectionCurationSchema, curationLockSchema, curationProfileSchema, recurationContextSchema, type CurationProfile } from "@bkg/schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type {
  BookKeyAssignment,
  BookKeyAssignmentEntry,
  ChapterTransferManifest,
  GenerationDecision,
  RemovalDecisionSet,
  SkillConflictChoice,
  SkillConflictRequest,
  WorkflowInputSnapshot,
  WorkflowRun,
  RecurationContext,
  AgentStage,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { persistCurationHandoff, seedCandidateCurationForUpdate } from "./curation-handoff.js";
import { captureSourceSnapshot } from "../source-resolution/source-snapshot.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import {
  classifyChanges,
  computeAffectedBookKeys,
  computeChangeSetHash,
  normalizeRebuildBookKeys,
  type ChangeSet,
  type CurrentSourceFile,
  type PreviousSourceFile,
} from "./change-set.js";
import {
  assertGenerationDecisionBookKeys,
  assertGenerationDecisionMatchesRequest,
  buildGenerationRequest,
  parseAndVerifyGenerationRequest,
  summarizeCandidateBooks,
} from "./generation-request.js";
import { computeCurationTransferManifest } from "./curation-transfer.js";
import { recurationRequiredStages } from "./recuration.js";
import { locateCollection, readActiveSourceInventory, type LocatedCollection } from "./locate-collection.js";
import { materializeProjectedBookPackage, readOccurrenceDiagnostics } from "../collection-storage/source-library.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { resolveBookPackageForAssignment, resolveNewBookPackage } from "./parser-worker.js";
import { prepareBookLock } from "./prepare-anchor-locks.js";
import { materializeChapterChunkRequests, prepareChapterAnalysis, type ChapterAnalysisBook } from "../chapter-analysis/materialize.js";
import { ChapterInputOversizeError } from "../chapter-analysis/types.js";
import { requiredSelfChecks } from "../chapter-analysis/self-check-registry.js";
import { buildChapterChunkPlan } from "../chapter-analysis/chunk-plan.js";
import { buildCurationDescriptor, buildCurationLock, parseCurationLock } from "../agent-curation/descriptor.js";
import { planChapterReuse } from "../chapter-analysis/reuse.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { casAdvanceRun, createRun, generateRunId, readRun } from "./run-store.js";
import { resolveRunBoundGenerationDecision } from "./generation-decision-resolution.js";
import {
  allowedSkillConflictChoices,
  assertConfirmedSkillDestinationAuthorized,
  assertValidSkillConflictChoice,
  assessSkillConflict,
  buildSkillOwnerIndex,
  toSkillConflictRequest,
  validateSkillRename,
} from "./skill-conflict.js";
import { completeDirectBuild, type DirectActivationTestHooks } from "./direct-activation.js";
import { applyRenameToCandidateCuration, deriveRenameRouteKey } from "./route-rename.js";

/**
 * Drives an existing Collection's `update` run through the fixed combined-change order
 * (product-spec §8.1 "组合变更的唯一等待顺序"): locate -> expand/hash -> change-set ->
 * (`removed` present) `awaiting_removal_confirmation` -> (`added` present)
 * `awaiting_book_keys` -> conditional analyze (modified/rebuild-required/added, never
 * rename-only) -> Skill conflict -> `awaiting_confirmation`. A stage that needs no Agent input
 * (nothing removed, nothing added) is computed fully in memory and persisted exactly once at
 * whichever waiting state comes next — never through an intermediate placeholder status, so a
 * crash mid-computation always leaves either the previous revision or nothing at all, never a
 * run pointing at a request file that was never written. Every resumed stage re-derives the
 * change-set from a fresh read of authority and re-validates its hash before acting. See this
 * repo's P0-F plan Task 16.
 */

export class UpdateCoordinatorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpdateCoordinatorError";
  }
}

function nowIso(clock?: () => string): string {
  return (clock ?? (() => new Date().toISOString()))();
}

function isChapterInputOversize(error: unknown): error is ChapterInputOversizeError {
  return error instanceof ChapterInputOversizeError;
}

async function writeJsonFile(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, `${JSON.stringify(value)}\n`, "utf8");
}

async function readRunCurationProfile(workspaceRoot: string, runId: string): Promise<CurationProfile> {
  const raw = JSON.parse(await readFile(join(resolve(workspaceRoot), `.work/collections/${runId}/curation-profile.json`), "utf8")) as { readonly profile?: unknown };
  return curationProfileSchema.parse(raw.profile);
}

async function applyConfirmedCurationProfile(
  workspaceRoot: string,
  candidateCurationRoot: string,
  routeKey: string,
  profile: CurationProfile,
): Promise<ReturnType<typeof parseCurationLock>> {
  const root = resolve(workspaceRoot);
  const collectionPath = join(root, candidateCurationRoot, "collections", routeKey, "collection.yaml");
  const lockPath = join(root, candidateCurationRoot, "collections", routeKey, "curation.lock.json");
  const currentCollection = collectionCurationSchema.parse(parseYaml(await readFile(collectionPath, "utf8")));
  const currentLock = parseCurationLock(await readFile(lockPath, "utf8"));
  const collection = collectionCurationSchema.parse({ ...currentCollection, curationProfile: profile });
  const descriptor = buildCurationDescriptor({ workspaceRoot: root, collection, routeKey });
  const lock = buildCurationLock(descriptor, currentLock.promotionCommitments);
  await writeFile(collectionPath, stringifyYaml(collection), "utf8");
  await writeFile(lockPath, `${JSON.stringify(lock)}\n`, "utf8");
  return lock;
}

function sha256OfFile(absolutePath: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(absolutePath);
    stream.on("data", (chunk) => hash.update(chunk as Buffer));
    stream.on("end", () => resolvePromise(`sha256:${hash.digest("hex")}`));
    stream.on("error", reject);
  });
}

/**
 * `keep_previous` (product-spec §11.2) means "trust that this source is still authoritative at
 * its old path" — re-verified here, never assumed: the file must actually be readable right now.
 * `null` when it isn't (the caller blocks the run rather than fabricating a local source).
 */
async function reverifyKeepPreviousFile(
  workspaceRoot: string,
  relativePath: string,
): Promise<{ readonly sha256: string; readonly size: number; readonly mtimeMs: number } | null> {
  const absolutePath = join(resolve(workspaceRoot), relativePath);
  try {
    const info = await stat(absolutePath);
    if (!info.isFile()) return null;
    const sha256 = await sha256OfFile(absolutePath);
    return { sha256, size: info.size, mtimeMs: info.mtimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

const DEFAULT_SKILL_ROOT = ".agents/skills";

/** See the identical helper and rationale in `handoff.ts`/`build-coordinator.ts`. */
function baseFields(run: WorkflowRun) {
  return {
    schemaVersion: run.schemaVersion,
    runId: run.runId,
    operation: run.operation,
    revision: run.revision,
    previousHash: run.previousHash,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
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
    generationDecision: run.generationDecision,
  };
}

// --- Persisted --rebuild context (prepare-only flag, never re-supplied on resume) -----------------

function rebuildKeysFilePath(runId: string): string {
  return `.work/collections/${runId}/rebuild-book-keys.json`;
}

async function persistRebuildBookKeys(workspaceRoot: string, runId: string, rebuildBookKeys: readonly string[]): Promise<void> {
  await writeJsonFile(join(resolve(workspaceRoot), rebuildKeysFilePath(runId)), { rebuildBookKeys });
}

async function readPersistedRebuildBookKeys(workspaceRoot: string, runId: string): Promise<readonly string[]> {
  const raw = await readFile(join(resolve(workspaceRoot), rebuildKeysFilePath(runId)), "utf8");
  const parsed = JSON.parse(raw) as { readonly rebuildBookKeys: readonly string[] };
  return parsed.rebuildBookKeys;
}

// --- Change-set derivation --------------------------------------------------------------------

function bookKeyLookup(changeSet: ChangeSet): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of changeSet.unchanged) map.set(entry.path, entry.bookKey);
  for (const entry of changeSet.modified) map.set(entry.path, entry.bookKey);
  for (const entry of changeSet.renamed) map.set(entry.currentPath, entry.bookKey);
  for (const entry of changeSet.rebuildRequired) map.set(entry.currentPath, entry.bookKey);
  return map;
}

type SizedCurrentFile = CurrentSourceFile & { readonly size: number; readonly mtimeMs: number };

function buildInputSnapshot(
  sourceInputs: readonly string[],
  currentFiles: readonly SizedCurrentFile[],
  changeSet: ChangeSet,
  bookKeyAssignment: BookKeyAssignment | null = null,
): WorkflowInputSnapshot {
  const bookKeyByPath = bookKeyLookup(changeSet);
  for (const entry of bookKeyAssignment?.entries ?? []) {
    bookKeyByPath.set(entry.relativePath, entry.bookKey);
  }
  return {
    sourceInputs: [...sourceInputs],
    // The schema requires `files` sorted by relativePath — callers don't all supply pre-sorted
    // input (e.g. resolveRemovalConfirmation appends re-verified keep_previous entries at the end).
    files: [...currentFiles]
      .sort((a, b) => (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0))
      .map((file) => ({
        relativePath: file.relativePath,
        sha256: file.sha256,
        size: file.size,
        mtimeMs: file.mtimeMs,
        bookKey: bookKeyByPath.get(file.relativePath) ?? null,
      })),
  };
}

/**
 * Re-derives the change-set from a fresh authority read + the run's own already-captured input
 * snapshot, and asserts it still matches `run.changeSetHash` — a stale plan is rejected outright,
 * never silently trusted. Exported for the direct activation completion path, which needs
 * the same verified per-bookKey breakdown to derive a real `changeSummary` for the publication
 * receipt (see product-spec.md §8.1) rather than duplicating this recompute-and-verify logic.
 */
export async function recomputeAndVerifyChangeSet(
  workspaceRoot: string,
  run: WorkflowRun,
  getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>,
): Promise<{ readonly changeSet: ChangeSet; readonly located: LocatedCollection }> {
  const located = await locateCollection(workspaceRoot, run.targetCollectionId);
  const authorityManifest = readActiveSourceInventory(located);
  const rebuildBookKeys = await readPersistedRebuildBookKeys(workspaceRoot, run.runId);
  const previous: readonly PreviousSourceFile[] = authorityManifest.files.map((file) => ({
    relativePath: file.relativePath,
    sha256: file.sha256,
    bookKey: file.bookKey,
  }));
  const current: readonly CurrentSourceFile[] = run.inputSnapshot.files.map((file) => ({
    relativePath: file.relativePath,
    sha256: file.sha256,
  }));
  // Must recompute descriptorDriftBookKeys the exact same way prepareUpdate() did — the stored
  // run.changeSetHash was computed with it, so a resume that silently drops it here would always
  // (wrongly) report "change-set 已过期" for any run that ever involved descriptor drift.
  const descriptorDriftBookKeys = getCurrentParserFingerprint
    ? await computeDescriptorDriftBookKeys(located, located.collection.bookKeys, getCurrentParserFingerprint)
    : [];
  const changeSet = classifyChanges(previous, current, { explicitRebuildBookKeys: rebuildBookKeys, descriptorDriftBookKeys });
  if (computeChangeSetHash(changeSet) !== run.changeSetHash) {
    throw new UpdateCoordinatorError(
      `run ${run.runId}：权威 source manifest 自 prepare 后发生了变化，change-set 已过期，需要重新 prepare`,
    );
  }
  return { changeSet, located };
}

// --- Conditional analyze: modified/rebuild-required (always) + resolved added entries -------------

async function analyzeKnownEntry(
  workspaceRoot: string,
  candidateCompiledRoot: string,
  candidateCurationRoot: string,
  bookKey: string,
  relativePath: string,
  anchorResolverFingerprint: string,
): Promise<void> {
  await resolveNewBookPackage({
    sourceAbsolutePath: join(resolve(workspaceRoot), relativePath),
    bookKey,
    candidateCompiledRoot,
    workspaceRoot,
  });
  await prepareBookLock(
    {
      workspaceRoot,
      candidateCompiledRoot,
      candidateCurationRoot,
      getAnchorResolverFingerprint: async () => anchorResolverFingerprint,
    },
    { bookKey, plan: "migrate" },
  );
}

function lockPlanForAssignmentMode(mode: BookKeyAssignmentEntry["mode"]): "reuse_unchanged" | "migrate" | null {
  if (mode === "new_key") return null;
  if (mode === "reuse_active") return "reuse_unchanged";
  return "migrate";
}

async function processConditionalAnalyze(
  workspaceRoot: string,
  candidateRoot: string,
  runId: string,
  changeSet: ChangeSet,
  bookKeyAssignment: BookKeyAssignment | null,
  anchorResolverFingerprint: string,
): Promise<void> {
  const candidateCompiledRoot = join(resolve(workspaceRoot), candidateRoot);
  const candidateCurationRoot = join(resolve(workspaceRoot), `.work/collections/${runId}/curation`);

  for (const entry of changeSet.modified) {
    await analyzeKnownEntry(workspaceRoot, candidateCompiledRoot, candidateCurationRoot, entry.bookKey, entry.path, anchorResolverFingerprint);
  }
  for (const entry of changeSet.rebuildRequired) {
    await analyzeKnownEntry(
      workspaceRoot,
      candidateCompiledRoot,
      candidateCurationRoot,
      entry.bookKey,
      entry.currentPath,
      anchorResolverFingerprint,
    );
  }
  if (!bookKeyAssignment) return;
  for (const entry of bookKeyAssignment.entries) {
    await resolveBookPackageForAssignment({
      mode: entry.mode,
      sourceAbsolutePath: join(resolve(workspaceRoot), entry.relativePath),
      bookKey: entry.bookKey,
      workspaceRoot,
      candidateCompiledRoot,
      candidateCurationRoot,
    });
    const lockPlan = lockPlanForAssignmentMode(entry.mode);
    if (!lockPlan) continue;
    await prepareBookLock(
      {
        workspaceRoot,
        candidateCompiledRoot,
        candidateCurationRoot,
        getAnchorResolverFingerprint: async () => anchorResolverFingerprint,
      },
      { bookKey: entry.bookKey, plan: lockPlan },
    );
  }
}

function affectedChapterAnalysisBookKeys(
  changeSet: ChangeSet,
  assignment: BookKeyAssignment | null,
): string[] {
  return [...new Set([
    ...changeSet.modified.map((entry) => entry.bookKey),
    ...changeSet.rebuildRequired.map((entry) => entry.bookKey),
    ...(assignment?.entries.map((entry) => entry.bookKey) ?? []),
  ])].sort();
}

export function assignmentModeRequiresFullChapterAnalysis(mode: BookKeyAssignmentEntry["mode"]): boolean {
  return mode === "new_key" || mode === "reuse_identity_rebuild";
}

async function readAuthorityChapterLock(authorityRoot: string, bookKey: string) {
  try {
    return chapterDigestsLockSchema.parse(JSON.parse(await readFile(
      join(resolve(authorityRoot), "books", bookKey, "chapter-digests.lock.json"),
      "utf8",
    )));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function chapterAnalysisBooksForUpdate(
  workspaceRoot: string,
  located: LocatedCollection,
  candidateRoot: string,
  changeSet: ChangeSet,
  assignment: BookKeyAssignment | null,
): Promise<{ books: ChapterAnalysisBook[]; removedByBook: ReadonlyMap<string, readonly string[]> }> {
  const forceAll = new Set([
    ...changeSet.rebuildRequired.map((entry) => entry.bookKey),
    ...(assignment?.entries
      .filter((entry) => assignmentModeRequiresFullChapterAnalysis(entry.mode))
      .map((entry) => entry.bookKey) ?? []),
  ]);
  const books: ChapterAnalysisBook[] = [];
  const removedByBook = new Map<string, readonly string[]>();
  for (const bookKey of affectedChapterAnalysisBookKeys(changeSet, assignment)) {
    const packageDir = await resolveBookPackageDir(workspaceRoot, candidateRoot, bookKey);
    if (forceAll.has(bookKey)) {
      books.push({ bookKey, packageDir });
      continue;
    }
    const files = await readBookPackageFiles(packageDir);
    const plan = buildChapterChunkPlan({
      manifest: files.manifest,
      chapters: files.chapters,
      paragraphs: files.paragraphs,
      anchors: files.anchors,
    });
    const reuse = planChapterReuse(plan, files.anchors, await readAuthorityChapterLock(located.active.build.authorityRoot, bookKey));
    if (reuse.affectedChapterKeys.length > 0) {
      books.push({ bookKey, packageDir, affectedChapterKeys: reuse.affectedChapterKeys });
    }
    if (reuse.removedChapterKeys.length > 0) removedByBook.set(bookKey, reuse.removedChapterKeys);
  }
  return { books, removedByBook };
}

export async function pruneRemovedChapterDigests(
  candidateCurationRoot: string,
  removedByBook: ReadonlyMap<string, readonly string[]>,
): Promise<void> {
  for (const [bookKey, chapterKeys] of removedByBook) {
    const removed = new Set(chapterKeys);
    for (const chapterKey of removed) {
      await rm(join(candidateCurationRoot, "books", bookKey, "chapter-digests", `${chapterKey}.yaml`), { force: true });
    }
    const lockPath = join(candidateCurationRoot, "books", bookKey, "chapter-digests.lock.json");
    let lock;
    try {
      lock = chapterDigestsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const entries = lock.entries.filter((entry) => !removed.has(entry.chapterKey));
    await writeFile(lockPath, `${JSON.stringify({ ...lock, entries })}\n`, "utf8");
  }
}

// --- Compute (no persistence) the outcome of conditional-analyze + Skill conflict + (if clear) ----
// --- the generation request -------------------------------------------------------------------

export type ConditionalOutcome =
  | {
      readonly kind: "awaiting_generation_review";
      readonly inputSnapshot: WorkflowInputSnapshot;
      readonly requestPath: string;
      readonly generationRequestHash: string;
      readonly recurationContext: RecurationContext | null;
    }
  | {
      readonly kind: "awaiting_skill_conflict_choice";
      readonly inputSnapshot: WorkflowInputSnapshot;
      readonly requestPath: string;
      readonly skillConflictRequest: SkillConflictRequest;
    };

/**
 * Exported so `handoff.ts`'s `activateHandoffChild` can reach the exact same conditional-analyze +
 * Skill-conflict-assessment + generation-request logic a normal `prepareUpdate`/resolve* call
 * reaches once removal/book-keys are settled — never a re-implementation that could drift from it
 * (see this repo's P0-F review: a fold-in child re-deriving this itself is exactly the "测试 helper
 * 与正式 CLI 分叉" failure mode the review flagged elsewhere). Takes an already-built
 * `inputSnapshot` directly rather than `sourceInputs`/`currentFiles` — every caller already has one
 * on hand (either just built, or already sitting on the run/fold-in computation being resumed).
 */
export async function computeConditionalOutcome(params: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly candidateRoot: string;
  readonly inputSnapshot: WorkflowInputSnapshot;
  readonly changeSet: ChangeSet;
  readonly located: LocatedCollection;
  readonly bookKeyAssignment: BookKeyAssignment | null;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
}): Promise<ConditionalOutcome> {
  const { workspaceRoot, runId, inputSnapshot } = params;
  const anchorResolverFingerprint = await params.getAnchorResolverFingerprint(workspaceRoot);
  await processConditionalAnalyze(workspaceRoot, params.candidateRoot, runId, params.changeSet, params.bookKeyAssignment, anchorResolverFingerprint);

  const { books: analysisBooks } = await chapterAnalysisBooksForUpdate(
    workspaceRoot,
    params.located,
    params.candidateRoot,
    params.changeSet,
    params.bookKeyAssignment,
  );
  const chapterAnalysis = analysisBooks.length > 0
    ? await prepareChapterAnalysis(workspaceRoot, runId, analysisBooks)
    : null;

  // update always checks its own already-declared Skill destination (from collection.yaml) —
  // never a caller-chosen root; only a Rename choice (resolveUpdateSkillConflictChoice) ever
  // needs a root to validate a *new* path under.
  const target = await resolveSkillDestination(workspaceRoot, params.located.collection.skillOutputPath, params.located.collection.skill_name);
  const ownerIndex = await buildSkillOwnerIndex(workspaceRoot);
  const assessment = await assessSkillConflict(workspaceRoot, target, params.located.collection.id, ownerIndex);

  if (assessment.kind !== "no_conflict") {
    const skillConflictRequest = toSkillConflictRequest(assessment)!;
    const requestPath = `.work/collections/${runId}/skill-conflict-request.json`;
    await writeJsonFile(join(resolve(workspaceRoot), requestPath), {
      skillConflictRequest,
      allowedChoices: allowedSkillConflictChoices(assessment.kind),
    });
    return { kind: "awaiting_skill_conflict_choice", inputSnapshot, requestPath, skillConflictRequest };
  }

  const effectiveCollectionBookKeys = [...new Set(
    inputSnapshot.files
      .map((file) => file.bookKey)
      .filter((bookKey): bookKey is string => bookKey !== null),
  )].sort();
  const { requestPath, requestHash } = await writeGenerationRequest({
    workspaceRoot,
    runId,
    candidateRoot: params.candidateRoot,
    inputSnapshot,
    anchorResolverFingerprint,
    skillConflict: null,
    skillConflictChoice: null,
    collectionBookKeys: effectiveCollectionBookKeys,
    affectedBookKeys: computeAffectedBookKeys(
      params.changeSet,
      params.bookKeyAssignment?.entries.map((entry) => entry.bookKey) ?? [],
    ).filter((bookKey) => effectiveCollectionBookKeys.includes(bookKey)),
    confirmationDefaults: {
      bookKeys: [...new Set(inputSnapshot.files.map((file) => file.bookKey).filter((key): key is string => key !== null))].sort(),
      collectionName: params.located.collection.name,
      skillName: params.located.collection.skill_name,
      skillOutputPath: target.relativePath,
      purpose: params.located.collection.purpose,
      depth: params.located.collection.depth,
      curationProfile: await readRunCurationProfile(workspaceRoot, runId),
    },
    chapterTransferManifest: chapterAnalysis?.manifest ?? null,
  });
  return {
    kind: "awaiting_generation_review",
    inputSnapshot,
    requestPath,
    generationRequestHash: requestHash,
    recurationContext: null,
  };
}

/**
 * The update coordinator seeds a complete candidate before conditional analysis. Every summary
 * therefore resolves from the run-private package, including unchanged and renamed books.
 */
async function resolveBookPackageDir(workspaceRoot: string, candidateRoot: string, bookKey: string): Promise<string> {
  const candidateDir = join(resolve(workspaceRoot), candidateRoot, "books", bookKey);
  try {
    await readFile(join(candidateDir, "manifest.json"), "utf8");
    return candidateDir;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  throw new UpdateCoordinatorError(`${bookKey} 缺少 run-private package；update candidate 必须完整 seed`);
}

async function writeGenerationRequest(params: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly candidateRoot: string;
  readonly inputSnapshot: WorkflowInputSnapshot;
  readonly anchorResolverFingerprint: string;
  readonly skillConflict: Parameters<typeof buildGenerationRequest>[0]["skillConflict"];
  readonly skillConflictChoice: SkillConflictChoice | null;
  readonly collectionBookKeys: readonly string[];
  readonly affectedBookKeys: readonly string[];
  readonly confirmationDefaults: Parameters<typeof buildGenerationRequest>[0]["confirmationDefaults"];
  readonly chapterTransferManifest: ChapterTransferManifest | null;
  readonly requiredStages?: readonly AgentStage[];
  readonly recurationContext?: RecurationContext | null;
}): Promise<{ readonly requestPath: string; readonly requestHash: string }> {
  const bookKeys = params.inputSnapshot.files.map((file) => file.bookKey).filter((key): key is string => key !== null);
  const candidatePackageDirs = await Promise.all(
    bookKeys.map((bookKey) => resolveBookPackageDir(params.workspaceRoot, params.candidateRoot, bookKey)),
  );
  const candidateBooks = await summarizeCandidateBooks(candidatePackageDirs);
  const request = buildGenerationRequest({
    candidateBooks: [...candidateBooks],
    recurationContext: params.recurationContext ?? null,
    anchorResolverFingerprint: params.anchorResolverFingerprint,
    inputSnapshot: params.inputSnapshot,
    confirmationDefaults: params.confirmationDefaults,
    chapterTransferManifest: params.chapterTransferManifest,
    curationTransferManifest: computeCurationTransferManifest({
      profile: params.confirmationDefaults.curationProfile,
      collectionBookKeys: params.collectionBookKeys,
      affectedBookKeys: params.affectedBookKeys,
      affectedChapterCount: params.chapterTransferManifest?.totals.chapterCount ?? 0,
      requiredStages: params.requiredStages ?? [
        ...(params.chapterTransferManifest === null ? [] : ["chapter-digests" as const]),
        "book-maps", "connections", "presentations", "guides", "quality-review",
      ],
    }),
    skillConflict: params.skillConflict,
    skillConflictChoice: params.skillConflictChoice,
  });
  const requestPath = `.work/collections/${params.runId}/generation-request.json`;
  await writeJsonFile(join(resolve(params.workspaceRoot), requestPath), request);
  return { requestPath, requestHash: request.requestHash };
}

export type UpdateCoordinatorResult =
  | { readonly outcome: "awaiting_removal_confirmation"; readonly run: WorkflowRun }
  | { readonly outcome: "awaiting_book_keys"; readonly run: WorkflowRun }
  | { readonly outcome: "awaiting_generation_review"; readonly run: WorkflowRun }
  | { readonly outcome: "awaiting_skill_conflict_choice"; readonly run: WorkflowRun }
  | { readonly outcome: "cancelled"; readonly run: WorkflowRun }
  | { readonly outcome: "blocked"; readonly run: WorkflowRun };

// --- Per-book Parser descriptor drift (Task 8) ----------------------------------------------------

type ActiveBookParserIdentity = {
  readonly sourceFormat: string;
  readonly parserProfile: string;
  readonly parserFingerprint: string;
};

/**
 * Reads one active bookKey's own `(sourceFormat, parserProfile, parserFingerprint)`, dispatching
 * on the manifest's own declared `bookPackageSchemaVersion` — v4 is read as a strict `BookManifest`,
 * v3 only through Task 3's one-way `readLegacyBookAuthorityIdentity` (never as a `BookManifest`).
 * A v3 book's `parserProfile` is always the synthetic `"epub-v3-legacy"`, which no real adapter
 * ever reports — so it always drifts under `computeDescriptorDriftBookKeys`, correctly forcing the
 * v3→v4 migration rebuild it needs (product-spec §8.2, Task 8 Step 2).
 */
async function readActiveBookParserIdentity(located: LocatedCollection, bookKey: string): Promise<ActiveBookParserIdentity> {
  const book = located.active.booksByKey.get(bookKey);
  if (!book) throw new UpdateCoordinatorError(`${bookKey} 不在 verified predecessor manifest 中`);
  return { sourceFormat: book.sourceFormat, parserProfile: book.parserProfile, parserFingerprint: book.parserFingerprint };
}

/**
 * The sorted, deduplicated set of active bookKeys whose own format+profile fingerprint no longer
 * matches what the current Parser reports — independent of whether their source bytes changed at
 * all. A missing capability (format unavailable, or a `parserProfile` the current Parser doesn't
 * recognize) is treated identically to a mismatch: fail-closed, never silently "unchanged"
 * (product-spec §8.2 decision: "capability 缺失时对应书 fail-closed，不退化为 reuse").
 */
async function computeDescriptorDriftBookKeys(
  located: LocatedCollection,
  activeBookKeys: readonly string[],
  getCurrentParserFingerprint: (sourceFormat: string, parserProfile: string) => Promise<string | null>,
): Promise<readonly string[]> {
  const drifted: string[] = [];
  for (const bookKey of activeBookKeys) {
    const identity = await readActiveBookParserIdentity(located, bookKey);
    const current = await getCurrentParserFingerprint(identity.sourceFormat, identity.parserProfile);
    if (current === null || current !== identity.parserFingerprint) {
      drifted.push(bookKey);
    }
  }
  return [...drifted].sort();
}

// --- Step 1: prepare -----------------------------------------------------------------------------

export type PrepareUpdateOptions = {
  readonly workspaceRoot: string;
  readonly target: string;
  /** Omitted (or empty) to reuse the Collection's last authoritative `sourceInputs` (product-spec §8.1 "更新 Collection"). */
  readonly inputExpressions?: readonly string[];
  readonly rebuildBookKeys?: readonly string[];
  /** Optional semantic profile transition; authority profile is reused when omitted. */
  readonly profile?: "quick" | "standard" | "deep";
  readonly recurate?: boolean;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  /**
   * The current Parser fingerprint for a `(sourceFormat, parserProfile)` pair, or `null` when
   * that pair isn't currently available (Task 8, product-spec §8.2). Queried once per active
   * bookKey to compute `descriptorDriftBookKeys` — see `computeDescriptorDriftBookKeys`. Omitted
   * entirely skips per-book descriptor-drift detection (callers that don't care about it, e.g.
   * most fixture-driven tests, never need to construct this).
   */
  readonly getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
  readonly clock?: () => string;
};

async function hydratePredecessorPackages(workspaceRoot: string, located: LocatedCollection, candidateRoot: string): Promise<void> {
  for (const book of located.active.build.manifest.books) {
    const destination = join(resolve(candidateRoot), "books", book.bookKey);
    await materializeProjectedBookPackage(
      workspaceRoot,
      book.packageId,
      book.bookKey,
      book.packageTreeHash,
      destination,
    );
    const diagnostics = await readOccurrenceDiagnostics(
      workspaceRoot,
      book.packageId,
      book.occurrenceId,
    );
    await writeFile(join(destination, "parse-report.json"), canonicalJsonFile(diagnostics), "utf8");
  }
}

export async function prepareUpdate(options: PrepareUpdateOptions): Promise<UpdateCoordinatorResult> {
  const { workspaceRoot } = options;
  const located = await locateCollection(workspaceRoot, options.target);
  const authorityManifest = readActiveSourceInventory(located);
  const sourceInputs =
    options.inputExpressions && options.inputExpressions.length > 0 ? options.inputExpressions : authorityManifest.sourceInputs;

  const snapshot = await captureSourceSnapshot(sourceInputs, { workspaceRoot });
  const eligibleFiles = snapshot.files.filter((file) => file.eligible);
  const rebuildBookKeys = normalizeRebuildBookKeys(options.rebuildBookKeys ?? [], located.collection.bookKeys);

  const previous: readonly PreviousSourceFile[] = authorityManifest.files.map((file) => ({
    relativePath: file.relativePath,
    sha256: file.sha256,
    bookKey: file.bookKey,
  }));
  const current: readonly CurrentSourceFile[] = eligibleFiles.map((file) => ({ relativePath: file.relativePath, sha256: file.sha256 }));
  const descriptorDriftBookKeys = options.getCurrentParserFingerprint
    ? await computeDescriptorDriftBookKeys(located, located.collection.bookKeys, options.getCurrentParserFingerprint)
    : [];
  const changeSet = classifyChanges(previous, current, { explicitRebuildBookKeys: rebuildBookKeys, descriptorDriftBookKeys });
  const changeSetHash = computeChangeSetHash(changeSet);
  const initialInputSnapshot = buildInputSnapshot(snapshot.sourceInputs, eligibleFiles, changeSet);

  const runId = generateRunId();
  await writeJsonFile(join(resolve(workspaceRoot), `.work/collections/${runId}/curation-profile.json`), {
    profile: options.profile ?? located.collection.curationProfile,
  });
  await persistRebuildBookKeys(workspaceRoot, runId, rebuildBookKeys);
  const createdAt = nowIso(options.clock);
  const candidateRoot = `.work/collections/${runId}/compiled`;
  await hydratePredecessorPackages(workspaceRoot, located, join(resolve(workspaceRoot), candidateRoot));
  await seedCandidateCurationForUpdate(
    workspaceRoot,
    located.routeKey,
    join(resolve(workspaceRoot), `.work/collections/${runId}/curation`),
    located.collection.bookKeys,
  );
  const identity = {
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
    changeSetHash,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
  } as const;

  const targetProfile = options.profile ?? located.collection.curationProfile;
  const hasSourceChanges = changeSet.added.length > 0 || changeSet.modified.length > 0 || changeSet.removed.length > 0 || changeSet.renamed.length > 0 || changeSet.rebuildRequired.length > 0;
  if (!hasSourceChanges && (options.recurate === true || targetProfile !== located.collection.curationProfile)) {
    const authorityLockPath = join(located.active.build.authorityRoot, "collections", located.routeKey, "curation.lock.json");
    let previousDescriptorFingerprint: string | null = null;
    try {
      const authorityLock = curationLockSchema.parse(JSON.parse(await readFile(authorityLockPath, "utf8")));
      previousDescriptorFingerprint = authorityLock.descriptor.fingerprint;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const targetCollection = { ...located.collection, curationProfile: targetProfile };
    const targetDescriptor = buildCurationDescriptor({ workspaceRoot, collection: targetCollection, routeKey: located.routeKey });
    const recurationRequest = {
      schemaVersion: 1,
      kind: "recuration-required" as const,
      causes: [
        ...(targetProfile !== located.collection.curationProfile ? ["profile_changed" as const] : []),
        ...(options.recurate === true ? ["explicit_recuration" as const] : []),
      ].sort(),
      affectedBookKeys: [...located.collection.bookKeys].sort(),
      affectedChapters: [],
      affectedViewKeys: [],
      targetDescriptorFingerprint: targetDescriptor.fingerprint,
      previousDescriptorFingerprint,
      profileTransition: { from: located.collection.curationProfile, to: targetProfile },
    };
    const recurationRequestHash = hashCanonical(recurationRequest);
    const recurationRequestPath = `.work/collections/${runId}/recuration-request.json`;
    await writeJsonFile(join(resolve(workspaceRoot), recurationRequestPath), { ...recurationRequest, recurationRequestHash });
    const recurationContext = recurationContextSchema.parse({
      reason: {
        kind: "recuration-required",
        causes: recurationRequest.causes,
        affectedBookKeys: recurationRequest.affectedBookKeys,
        affectedChapters: recurationRequest.affectedChapters,
        affectedViewKeys: recurationRequest.affectedViewKeys,
      },
      targetDescriptorFingerprint: recurationRequest.targetDescriptorFingerprint,
      previousDescriptorFingerprint: recurationRequest.previousDescriptorFingerprint,
      profileTransition: recurationRequest.profileTransition,
      recurationRequestHash,
    });
    const generation = await writeGenerationRequest({
      workspaceRoot,
      runId,
      candidateRoot,
      inputSnapshot: initialInputSnapshot,
      anchorResolverFingerprint: await options.getAnchorResolverFingerprint(workspaceRoot),
      skillConflict: null,
      skillConflictChoice: null,
      confirmationDefaults: {
        bookKeys: [...located.collection.bookKeys].sort(),
        collectionName: located.collection.name,
        skillName: located.collection.skill_name,
        skillOutputPath: located.collection.skillOutputPath.replace(/\/+$/, ""),
        purpose: located.collection.purpose,
        depth: located.collection.depth,
        curationProfile: targetProfile,
      },
      chapterTransferManifest: null,
      recurationContext,
      requiredStages: recurationRequiredStages({ digestContractChanged: false }) as AgentStage[],
      collectionBookKeys: located.collection.bookKeys,
      affectedBookKeys: located.collection.bookKeys,
    });
    const created = await createRun(workspaceRoot, {
      ...identity,
      curationScope: "semantic_recuration",
      inputSnapshot: initialInputSnapshot,
      status: "awaiting_generation_review",
      nextAction: "present_generation_confirmation",
      requestPath: generation.requestPath,
      generationRequestHash: generation.requestHash,
      nextRevision: 0,
    });
    return { outcome: "awaiting_generation_review", run: created.run };
  }

  if (changeSet.removed.length > 0) {
    const pendingRemovals = [...changeSet.removed]
      .map((entry) => ({ relativePath: entry.path, bookKey: entry.bookKey }))
      .sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));
    const requestPath = `.work/collections/${runId}/removal-request.json`;
    await writeJsonFile(join(resolve(workspaceRoot), requestPath), { pendingRemovals });
    const created = await createRun(workspaceRoot, {
      ...identity,
      inputSnapshot: initialInputSnapshot,
      status: "awaiting_removal_confirmation",
      nextAction: "confirm_removals",
      requestPath,
      pendingRemovals,
    });
    return { outcome: "awaiting_removal_confirmation", run: created.run };
  }

  if (changeSet.added.length > 0) {
    const pendingBookKeys = [...changeSet.added]
      .map((entry) => ({ relativePath: entry.path, sourceSha256: entry.sha256 }))
      .sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));
    const requestPath = `.work/collections/${runId}/book-key-request.json`;
    await writeJsonFile(join(resolve(workspaceRoot), requestPath), { pendingBookKeys });
    const created = await createRun(workspaceRoot, {
      ...identity,
      inputSnapshot: initialInputSnapshot,
      status: "awaiting_book_keys",
      nextAction: "assign_book_keys",
      requestPath,
      pendingBookKeys,
    });
    return { outcome: "awaiting_book_keys", run: created.run };
  }

  // Nothing needs Agent input yet: compute conditional-analyze + Skill conflict fully before the
  // very first persist, so a crash here leaves no run at all rather than one pointing at an
  // unwritten request file.
  const outcome = await computeConditionalOutcome({
    workspaceRoot,
    runId,
    candidateRoot,
    inputSnapshot: initialInputSnapshot,
    changeSet,
    located,
    bookKeyAssignment: null,
    getAnchorResolverFingerprint: options.getAnchorResolverFingerprint,
  });
  if (outcome.kind === "awaiting_skill_conflict_choice") {
    const created = await createRun(workspaceRoot, {
      ...identity,
      inputSnapshot: outcome.inputSnapshot,
      status: "awaiting_skill_conflict_choice",
      nextAction: "choose_skill_conflict",
      requestPath: outcome.requestPath,
      skillConflictRequest: outcome.skillConflictRequest,
    });
    return { outcome: "awaiting_skill_conflict_choice", run: created.run };
  }
  const created = await createRun(workspaceRoot, {
    ...identity,
    inputSnapshot: outcome.inputSnapshot,
    status: "awaiting_generation_review",
    nextAction: "present_generation_confirmation",
    requestPath: outcome.requestPath,
    generationRequestHash: outcome.generationRequestHash,
    nextRevision: 0,
  });
  return { outcome: "awaiting_generation_review", run: created.run };
}

// --- Step 2: resolve removal confirmation ---------------------------------------------------------

export function computeRemovalDecisionHash(entries: RemovalDecisionSet["entries"]): string {
  return hashCanonical(entries);
}

export type ResolveRemovalConfirmationOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly removalDecision: RemovalDecisionSet;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
  readonly clock?: () => string;
};

export async function resolveRemovalConfirmation(options: ResolveRemovalConfirmationOptions): Promise<UpdateCoordinatorResult> {
  const { workspaceRoot, runId, removalDecision } = options;
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_removal_confirmation") {
    throw new UpdateCoordinatorError(`run 必须处于 awaiting_removal_confirmation 状态，当前是 ${run.status}`);
  }
  if (removalDecision.decisionHash !== computeRemovalDecisionHash(removalDecision.entries)) {
    throw new UpdateCoordinatorError("removalDecision.decisionHash 与 entries 内容不一致");
  }
  const pendingPaths = new Set(run.pendingRemovals.map((entry) => entry.relativePath));
  const decidedPaths = new Set(removalDecision.entries.map((entry) => entry.relativePath));
  if (pendingPaths.size !== decidedPaths.size || [...pendingPaths].some((path) => !decidedPaths.has(path))) {
    throw new UpdateCoordinatorError("removalDecision 必须恰好覆盖 pendingRemovals 中的全部路径，不多不少");
  }

  // The returned change-set itself is discarded — its only job here is the drift check inside
  // recomputeAndVerifyChangeSet; the effective change-set below (post keep_previous) supersedes it.
  const { located } = await recomputeAndVerifyChangeSet(workspaceRoot, run, options.getCurrentParserFingerprint);

  // `keep_previous` (product-spec §11.2) re-verifies that source at its old path right now — a
  // decision this coordinator made at prepare time is never trusted blindly at resume time.
  // Genuinely unreadable blocks the whole run rather than fabricating a local source.
  const keepPreviousPaths = removalDecision.entries.filter((entry) => entry.decision === "keep_previous").map((entry) => entry.relativePath);
  const reverified = await Promise.all(keepPreviousPaths.map((relativePath) => reverifyKeepPreviousFile(workspaceRoot, relativePath)));
  const unreadable = keepPreviousPaths.filter((_, index) => reverified[index] === null);
  if (unreadable.length > 0) {
    const blocked = await casAdvanceRun(workspaceRoot, {
      ...baseFields(run),
      status: "blocked",
      nextAction: null,
      requestPath: null,
      revision: run.revision + 1,
      previousHash: hash,
      updatedAt: nowIso(options.clock),
      removalDecision,
      blockedReason: {
        code: "removed_source_unreadable",
        message: `keep_previous 选择的来源当前不可读，无法继续：${unreadable.join(", ")}`,
      },
    });
    return { outcome: "blocked", run: blocked.run };
  }

  const keptFiles: readonly SizedCurrentFile[] = keepPreviousPaths.map((relativePath, index) => ({
    relativePath,
    ...reverified[index]!,
  }));
  const effectiveCurrentFiles = [...run.inputSnapshot.files, ...keptFiles];
  const authorityManifest = readActiveSourceInventory(await locateCollection(workspaceRoot, run.targetCollectionId));
  const rebuildBookKeys = await readPersistedRebuildBookKeys(workspaceRoot, runId);
  const previous: readonly PreviousSourceFile[] = authorityManifest.files.map((file) => ({
    relativePath: file.relativePath,
    sha256: file.sha256,
    bookKey: file.bookKey,
  }));
  const effectiveChangeSet = classifyChanges(
    previous,
    effectiveCurrentFiles.map((file) => ({ relativePath: file.relativePath, sha256: file.sha256 })),
    { explicitRebuildBookKeys: rebuildBookKeys },
  );
  const effectiveInputSnapshot = buildInputSnapshot(run.inputSnapshot.sourceInputs, effectiveCurrentFiles, effectiveChangeSet);
  if (effectiveChangeSet.added.length > 0) {
    const pendingBookKeys = [...effectiveChangeSet.added]
      .map((entry) => ({ relativePath: entry.path, sourceSha256: entry.sha256 }))
      .sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));
    const requestPath = `.work/collections/${runId}/book-key-request.json`;
    await writeJsonFile(join(resolve(workspaceRoot), requestPath), { pendingBookKeys });
    const advanced = await casAdvanceRun(workspaceRoot, {
      ...baseFields(run),
      status: "awaiting_book_keys",
      nextAction: "assign_book_keys",
      requestPath,
      revision: run.revision + 1,
      previousHash: hash,
      updatedAt: nowIso(options.clock),
      inputSnapshot: effectiveInputSnapshot,
      changeSetHash: computeChangeSetHash(effectiveChangeSet),
      removalDecision,
      pendingBookKeys,
    });
    return { outcome: "awaiting_book_keys", run: advanced.run };
  }

  const outcome = await computeConditionalOutcome({
    workspaceRoot,
    runId,
    candidateRoot: run.candidateRoot,
    inputSnapshot: effectiveInputSnapshot,
    changeSet: effectiveChangeSet,
    located,
    bookKeyAssignment: null,
    getAnchorResolverFingerprint: options.getAnchorResolverFingerprint,
  });
  return persistConditionalOutcome(
    workspaceRoot,
    { ...run, changeSetHash: computeChangeSetHash(effectiveChangeSet) },
    hash,
    outcome,
    { removalDecision },
    options.clock,
  );
}

// --- Step 3: resolve bookKey assignment -----------------------------------------------------------

export function computeBookKeyAssignmentHash(entries: readonly BookKeyAssignmentEntry[]): string {
  return hashCanonical(entries);
}

export type ResolveUpdateBookKeyAssignmentOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly assignment: BookKeyAssignment;
  readonly getCurrentParserFingerprint: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly clock?: () => string;
};

export async function resolveUpdateBookKeyAssignment(
  options: ResolveUpdateBookKeyAssignmentOptions,
): Promise<UpdateCoordinatorResult> {
  const { workspaceRoot, runId, assignment } = options;
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_book_keys") {
    throw new UpdateCoordinatorError(`run 必须处于 awaiting_book_keys 状态，当前是 ${run.status}`);
  }
  if (assignment.assignmentHash !== computeBookKeyAssignmentHash(assignment.entries)) {
    throw new UpdateCoordinatorError("bookKeyAssignment.assignmentHash 与 entries 内容不一致");
  }
  const pendingPaths = new Set(run.pendingBookKeys.map((entry) => entry.relativePath));
  const assignedPaths = new Set(assignment.entries.map((entry) => entry.relativePath));
  if (pendingPaths.size !== assignedPaths.size || [...pendingPaths].some((path) => !assignedPaths.has(path))) {
    throw new UpdateCoordinatorError("bookKeyAssignment 必须恰好覆盖 pendingBookKeys 中的全部路径，不多不少");
  }
  const pendingShaByPath = new Map(run.pendingBookKeys.map((entry) => [entry.relativePath, entry.sourceSha256] as const));
  const seenBookKeys = new Set<string>();
  for (const entry of assignment.entries) {
    if (pendingShaByPath.get(entry.relativePath) !== entry.sourceSha256) {
      throw new UpdateCoordinatorError(`${entry.relativePath} 的 sourceSha256 与 pendingBookKeys 记录不一致`);
    }
    if (seenBookKeys.has(entry.bookKey)) {
      throw new UpdateCoordinatorError(`本次 run 内 bookKey ${entry.bookKey} 被多个来源同时声明`);
    }
    seenBookKeys.add(entry.bookKey);
  }

  const { changeSet, located } = await recomputeAndVerifyChangeSet(workspaceRoot, run, options.getCurrentParserFingerprint);
  const outcome = await computeConditionalOutcome({
    workspaceRoot,
    runId,
    candidateRoot: run.candidateRoot,
    inputSnapshot: buildInputSnapshot(run.inputSnapshot.sourceInputs, run.inputSnapshot.files, changeSet, assignment),
    changeSet,
    located,
    bookKeyAssignment: assignment,
    getAnchorResolverFingerprint: options.getAnchorResolverFingerprint,
  });
  return persistConditionalOutcome(workspaceRoot, run, hash, outcome, { bookKeyAssignment: assignment }, options.clock);
}

// --- Shared: persist a computed ConditionalOutcome exactly once -----------------------------------

/** Exported so `handoff.ts`'s `activateHandoffChild` can persist a fold-in child's own `ConditionalOutcome` the same way. */
export async function persistConditionalOutcome(
  workspaceRoot: string,
  run: WorkflowRun,
  hash: string,
  outcome: ConditionalOutcome,
  decisions: { readonly removalDecision?: RemovalDecisionSet; readonly bookKeyAssignment?: BookKeyAssignment },
  clock?: () => string,
): Promise<UpdateCoordinatorResult> {
  const common = {
    ...baseFields(run),
    revision: run.revision + 1,
    previousHash: hash,
    updatedAt: nowIso(clock),
    inputSnapshot: outcome.inputSnapshot,
    ...(decisions.removalDecision ? { removalDecision: decisions.removalDecision } : {}),
    ...(decisions.bookKeyAssignment ? { bookKeyAssignment: decisions.bookKeyAssignment } : {}),
  };
  if (outcome.kind === "awaiting_skill_conflict_choice") {
    const advanced = await casAdvanceRun(workspaceRoot, {
      ...common,
      status: "awaiting_skill_conflict_choice",
      nextAction: "choose_skill_conflict",
      requestPath: outcome.requestPath,
      skillConflictRequest: outcome.skillConflictRequest,
    });
    return { outcome: "awaiting_skill_conflict_choice", run: advanced.run };
  }
  const advanced = await casAdvanceRun(workspaceRoot, {
    ...common,
    status: "awaiting_generation_review",
    nextAction: "present_generation_confirmation",
    requestPath: outcome.requestPath,
    generationRequestHash: outcome.generationRequestHash,
    nextRevision: 0,
  });
  return { outcome: "awaiting_generation_review", run: advanced.run };
}

// --- Step 4: resolve Skill conflict choice --------------------------------------------------------
//
// Unlike `build`, `update` never hands off to a different run: "update 对自身 owner 选择
// Update/Fold-in、Overwrite 都不改变 run 的 operation" (product-spec §8.1 "同名 Skill 处理") —
// every choice here just records the decision and advances to `awaiting_confirmation`.

export type ResolveUpdateSkillConflictChoiceOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly choice: SkillConflictChoice;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
  readonly skillOutputRoot?: string;
  readonly clock?: () => string;
};

export async function resolveUpdateSkillConflictChoice(
  options: ResolveUpdateSkillConflictChoiceOptions,
): Promise<{ readonly outcome: "awaiting_generation_review"; readonly run: WorkflowRun }> {
  const { workspaceRoot, runId, choice } = options;
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_skill_conflict_choice") {
    throw new UpdateCoordinatorError(`run 必须处于 awaiting_skill_conflict_choice 状态，当前是 ${run.status}`);
  }
  assertValidSkillConflictChoice(run.skillConflictRequest.conflictKind, choice.kind);

  const skillRoot = options.skillOutputRoot ?? DEFAULT_SKILL_ROOT;
  if (choice.kind === "rename") {
    const ownerIndex = await buildSkillOwnerIndex(workspaceRoot);
    await validateSkillRename(workspaceRoot, choice.renamedSkillName!, `${skillRoot}/${choice.renamedSkillName}/`, ownerIndex);
  }

  const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
  const located = await locateCollection(workspaceRoot, run.targetRouteKey);
  const effectiveSkillName = choice.kind === "rename" ? choice.renamedSkillName! : located.collection.skill_name;
  const effectiveSkillPath = await resolveSkillDestination(
    workspaceRoot,
    `${skillRoot}/${effectiveSkillName}/`,
    effectiveSkillName,
  );
  const effectiveBookKeys = [...new Set(
    run.inputSnapshot.files
      .map((file) => file.bookKey)
      .filter((key): key is string => key !== null),
  )].sort();
  const { changeSet } = await recomputeAndVerifyChangeSet(workspaceRoot, run, options.getCurrentParserFingerprint);
  const affectedBookKeys = computeAffectedBookKeys(
    changeSet,
    run.bookKeyAssignment?.entries.map((entry) => entry.bookKey) ?? [],
  );
  const { books: analysisBooks } = await chapterAnalysisBooksForUpdate(
    workspaceRoot,
    located,
    run.candidateRoot,
    changeSet,
    run.bookKeyAssignment,
  );
  const chapterAnalysis = analysisBooks.length > 0
    ? await prepareChapterAnalysis(workspaceRoot, runId, analysisBooks)
    : null;
  const { requestPath, requestHash } = await writeGenerationRequest({
    workspaceRoot,
    runId,
    candidateRoot: run.candidateRoot,
    inputSnapshot: run.inputSnapshot,
    anchorResolverFingerprint,
    skillConflict: run.skillConflictRequest,
    skillConflictChoice: choice,
    collectionBookKeys: effectiveBookKeys,
    affectedBookKeys: affectedBookKeys.filter((bookKey) => effectiveBookKeys.includes(bookKey)),
    confirmationDefaults: {
      bookKeys: effectiveBookKeys,
      collectionName: located.collection.name,
      skillName: effectiveSkillName,
      skillOutputPath: effectiveSkillPath.relativePath,
      purpose: located.collection.purpose,
      depth: located.collection.depth,
      curationProfile: await readRunCurationProfile(workspaceRoot, runId),
    },
    chapterTransferManifest: chapterAnalysis?.manifest ?? null,
  });
  const advanced = await casAdvanceRun(workspaceRoot, {
    ...baseFields(run),
    status: "awaiting_generation_review",
    nextAction: "present_generation_confirmation",
    requestPath,
    generationRequestHash: requestHash,
    nextRevision: 0,
    revision: run.revision + 1,
    previousHash: hash,
    updatedAt: nowIso(options.clock),
    skillConflictChoice: choice,
  });
  return { outcome: "awaiting_generation_review", run: advanced.run };
}

// --- Step 5: resolve generation confirmation -> awaiting_curation or direct activation -------------
//
// "需要语义修改时进入 awaiting_curation，否则直接 activate" (product-spec §8.1, direct-activation.ts
// successor): a pure rename/unchanged update has an empty affectedBookKeys and skips curation
// entirely; anything with a modified/rebuild-required/removed/newly-added bookKey needs the Agent
// to review it.

export type ResolveGenerationConfirmationOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly generationDecision: GenerationDecision;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
  readonly clock?: () => string;
  /** Fault injection for activation recovery tests; production callers omit it. */
  readonly directActivationTestHooks?: DirectActivationTestHooks;
};

export type ResolveGenerationConfirmationResult =
  | { readonly outcome: "awaiting_curation"; readonly run: WorkflowRun }
  | { readonly outcome: "completed"; readonly run: WorkflowRun }
  | { readonly outcome: "blocked"; readonly run: WorkflowRun }
  | { readonly outcome: "awaiting_confirmation"; readonly run: WorkflowRun }
  | { readonly outcome: "filesystem_safety_unavailable"; readonly run: WorkflowRun };

export async function resolveGenerationConfirmation(
  options: ResolveGenerationConfirmationOptions,
): Promise<ResolveGenerationConfirmationResult> {
  const { workspaceRoot, runId, generationDecision } = options;
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_confirmation") {
    throw new UpdateCoordinatorError(`run 必须处于 awaiting_confirmation 状态，当前是 ${run.status}`);
  }
  const binding = await resolveRunBoundGenerationDecision({ workspaceRoot, runId, generationDecision });
  if (binding.status === "filesystem_safety_unavailable") return { outcome: "filesystem_safety_unavailable", run: binding.run };
  if (binding.status === "awaiting_confirmation") return { outcome: "awaiting_confirmation", run: binding.run };
  const requestRaw = await readFile(join(resolve(workspaceRoot), run.requestPath), "utf8");
  const generationRequest = parseAndVerifyGenerationRequest(
    requestRaw,
    run.generationRequestHash,
    generationDecision.requestHash,
  );
  assertGenerationDecisionBookKeys(generationRequest, generationDecision);
  assertGenerationDecisionMatchesRequest(generationRequest, generationDecision);

  const locatedBeforeChangeCheck = await locateCollection(workspaceRoot, run.targetCollectionId);
  // A process may die after activation COMMITTED but before the run CAS. In that state current no
  // longer equals the recorded predecessor, so recomputing the original change-set against the
  // newly-active build would report a false stale-source error. Re-enter the deterministic direct
  // build instead: it accepts only the exact same sealed build/manifest/route, and still rejects a
  // genuinely different concurrent current via its predecessor check.
  if (
    run.predecessor &&
    (locatedBeforeChangeCheck.active.build.buildId !== run.predecessor.buildId ||
      locatedBeforeChangeCheck.active.build.manifestHash !== run.predecessor.manifestHash)
  ) {
    const retryRouteKey = run.skillConflictChoice?.kind === "rename"
      ? deriveRenameRouteKey(run.skillConflictChoice.renamedSkillName!, run.targetCollectionId)
      : undefined;
    const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
    const result = await completeDirectBuild({
      workspaceRoot,
      runId,
      anchorResolverFingerprint,
      skillOutputPath: generationDecision.skillOutputPath,
      skillName: generationDecision.skillName,
      generationDecision,
      ...(retryRouteKey ? { targetRouteKey: retryRouteKey } : {}),
      ...(options.clock ? { clock: options.clock } : {}),
      ...(options.directActivationTestHooks ? { testHooks: options.directActivationTestHooks } : {}),
    });
    return { outcome: "completed", run: result.run };
  }
  await assertConfirmedSkillDestinationAuthorized(
    workspaceRoot,
    generationDecision.skillName,
    generationDecision.skillOutputPath,
    locatedBeforeChangeCheck.collection.id,
    run.skillConflictChoice,
    { allowImplicitSameOwner: run.curationScope === "semantic_recuration" },
  );
  const { changeSet, located } = await recomputeAndVerifyChangeSet(workspaceRoot, run, options.getCurrentParserFingerprint);
  const addedBookKeys = run.bookKeyAssignment?.entries.map((entry) => entry.bookKey) ?? [];
  const affectedBookKeys = computeAffectedBookKeys(changeSet, addedBookKeys);

  if (run.curationScope === "semantic_recuration") {
    const curationRoot = `.work/collections/${runId}/curation`;
    await seedCandidateCurationForUpdate(
      workspaceRoot,
      located.routeKey,
      join(resolve(workspaceRoot), curationRoot),
      located.collection.bookKeys,
    );
    const candidateLock = await applyConfirmedCurationProfile(
      workspaceRoot,
      curationRoot,
      located.routeKey,
      generationRequest.confirmationDefaults.curationProfile,
    );
    const authorityManifest = readActiveSourceInventory(located);
    const { requestPath, request, curationBaselineHash } = await persistCurationHandoff(workspaceRoot, runId, {
      curationScope: "semantic_recuration",
      authoritySnapshotHash: null,
      curationProfile: candidateLock.descriptor.profile,
      curationDescriptorFingerprint: candidateLock.descriptor.fingerprint,
      requiredStages: ["book-maps", "connections", "presentations", "guides", "quality-review"],
      operation: "update",
      routeKey: located.routeKey,
      candidateBookPackages: located.collection.bookKeys.map((bookKey) => ({ bookKey, candidatePackageDir: `${run.candidateRoot}/books/${bookKey}` })),
      changedSources: { modified: [], renamed: [], added: [], removed: [], rebuildRequired: [] },
      affectedBookKeys: [...located.collection.bookKeys].sort(),
      affectedChapters: [],
      chapterAnalysisRoot: null,
      previousAuthorityInventoryHash: hashCanonical(authorityManifest),
      gateProfile: "normal",
      candidateCurationRoot: curationRoot,
      requiredSelfChecks: requiredSelfChecks("source_changes", { includeChapterAnalysis: false }),
    });
    const advanced = await casAdvanceRun(workspaceRoot, {
      ...baseFields(run),
      status: "awaiting_curation",
      nextAction: "edit_curation",
      requestPath,
      revision: run.revision + 1,
      previousHash: hash,
      updatedAt: nowIso(options.clock),
      generationDecision,
      affectedBookKeys: [...located.collection.bookKeys].sort(),
      affectedChapters: [],
      chapterAnalysisRoot: null,
      curationRoot,
      curationRequestHash: request.requestHash,
      curationBaselineHash,
    });
    return { outcome: "awaiting_curation", run: advanced.run };
  }

  if (affectedBookKeys.length === 0) {
    // Nothing semantic changed (pure rename/unchanged update) — curation was never seeded for
    // this run at all (contrast the semantic_recuration branch above, and the chapter-analysis
    // branch below, which both call seedCandidateCurationForUpdate themselves). Direct activation
    // always compiles from this run's own candidate curation root, so it must be seeded here,
    // fresh from current authority, before completeDirectBuild can read it.
    const curationRoot = `.work/collections/${runId}/curation`;
    await seedCandidateCurationForUpdate(
      workspaceRoot,
      located.routeKey,
      join(resolve(workspaceRoot), curationRoot),
      located.collection.bookKeys,
    );
    let targetRouteKeyOverride: string | undefined;
    if (run.skillConflictChoice?.kind === "rename") {
      const newSkillName = run.skillConflictChoice.renamedSkillName!;
      if (generationDecision.skillName !== newSkillName) {
        throw new UpdateCoordinatorError(
          `run ${runId} 的 rename Skill（${newSkillName}）与已确认的 generationDecision.skillName` +
            `（${generationDecision.skillName}）不一致`,
        );
      }
      await applyRenameToCandidateCuration(
        workspaceRoot,
        runId,
        run.targetRouteKey,
        newSkillName,
        generationDecision.skillOutputPath,
        generationDecision,
      );
      targetRouteKeyOverride = deriveRenameRouteKey(newSkillName, run.targetCollectionId);
    }
    const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
    const result = await completeDirectBuild({
      workspaceRoot,
      runId,
      anchorResolverFingerprint,
      skillOutputPath: generationDecision.skillOutputPath,
      skillName: generationDecision.skillName,
      generationDecision,
      ...(targetRouteKeyOverride ? { targetRouteKey: targetRouteKeyOverride } : {}),
      ...(options.clock ? { clock: options.clock } : {}),
      ...(options.directActivationTestHooks ? { testHooks: options.directActivationTestHooks } : {}),
    });
    return { outcome: "completed", run: result.run };
  }

  const chapterSelection = await chapterAnalysisBooksForUpdate(
    workspaceRoot,
    located,
    run.candidateRoot,
    changeSet,
    run.bookKeyAssignment,
  );
  const analysisBooks = chapterSelection.books;
  let chapterAnalysis;
  if (analysisBooks.length > 0 && generationRequest.chapterTransferManifest === null) {
    throw new UpdateCoordinatorError("确认后的受影响章节缺少 generation request 传输清单，拒绝继续");
  }
  try {
    chapterAnalysis = generationRequest.chapterTransferManifest === null
      ? null
      : await prepareChapterAnalysis(workspaceRoot, runId, analysisBooks);
  } catch (error) {
    if (!isChapterInputOversize(error)) throw error;
    await rm(join(resolve(workspaceRoot), `.work/collections/${runId}/chapter-analysis`), { recursive: true, force: true });
    const blocked = await casAdvanceRun(workspaceRoot, {
      ...baseFields(run),
      status: "blocked",
      nextAction: null,
      requestPath: null,
      revision: run.revision + 1,
      previousHash: hash,
      updatedAt: nowIso(options.clock),
      generationDecision,
      blockedReason: { code: error.code, message: error.message },
    });
    return { outcome: "blocked", run: blocked.run };
  }
  if (chapterAnalysis && hashCanonical(chapterAnalysis.manifest) !== hashCanonical(generationRequest.chapterTransferManifest)) {
    throw new UpdateCoordinatorError("generation request 的章节传输清单与确认后候选 Book Package 不一致，拒绝继续");
  }
  if (generationRequest.chapterTransferManifest !== null && chapterAnalysis === null) {
    throw new UpdateCoordinatorError("generation request 声明了章节传输清单，但没有可分析的候选书");
  }
  if (chapterAnalysis) {
    try {
      await materializeChapterChunkRequests(workspaceRoot, runId, chapterAnalysis.analysisRoot, analysisBooks, generationDecision);
    } catch (error) {
      if (!isChapterInputOversize(error)) throw error;
      await rm(chapterAnalysis.analysisRoot, { recursive: true, force: true });
      const blocked = await casAdvanceRun(workspaceRoot, {
        ...baseFields(run),
        status: "blocked",
        nextAction: null,
        requestPath: null,
        revision: run.revision + 1,
        previousHash: hash,
        updatedAt: nowIso(options.clock),
        generationDecision,
        blockedReason: { code: error.code, message: error.message },
      });
      return { outcome: "blocked", run: blocked.run };
    }
  }

  const curationRoot = `.work/collections/${runId}/curation`;
  await seedCandidateCurationForUpdate(
    workspaceRoot,
    located.routeKey,
    join(resolve(workspaceRoot), curationRoot),
    located.collection.bookKeys,
  );
  const candidateLock = await applyConfirmedCurationProfile(
    workspaceRoot,
    curationRoot,
    located.routeKey,
    generationRequest.confirmationDefaults.curationProfile,
  );
  await pruneRemovedChapterDigests(join(resolve(workspaceRoot), curationRoot), chapterSelection.removedByBook);
  const authorityManifest = readActiveSourceInventory(located);
  const { requestPath, request, curationBaselineHash } = await persistCurationHandoff(workspaceRoot, runId, {
    curationScope: "source_changes",
    authoritySnapshotHash: null,
    curationProfile: candidateLock.descriptor.profile,
    curationDescriptorFingerprint: candidateLock.descriptor.fingerprint,
    requiredStages: chapterAnalysis ? ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"] : ["book-maps", "connections", "presentations", "guides", "quality-review"],
    operation: "update",
    routeKey: located.routeKey,
    candidateBookPackages: affectedBookKeys.map((bookKey) => ({
      bookKey,
      candidatePackageDir: `${run.candidateRoot}/books/${bookKey}`,
    })),
    changedSources: {
      modified: changeSet.modified.map((entry) => entry.bookKey),
      renamed: changeSet.renamed.map((entry) => ({
        previousPath: entry.previousPath,
        currentPath: entry.currentPath,
        bookKey: entry.bookKey,
      })),
      added: addedBookKeys,
      removed: changeSet.removed.map((entry) => entry.bookKey),
      rebuildRequired: changeSet.rebuildRequired.map((entry) => entry.bookKey),
    },
    affectedBookKeys: [...affectedBookKeys],
    affectedChapters: chapterAnalysis?.affectedChapters.map((group) => ({ bookKey: group.bookKey, chapterKeys: [...group.chapterKeys] })) ?? [],
    chapterAnalysisRoot: chapterAnalysis ? `.work/collections/${runId}/chapter-analysis` : null,
    previousAuthorityInventoryHash: hashCanonical(authorityManifest),
    gateProfile: "normal",
    candidateCurationRoot: curationRoot,
    requiredSelfChecks: requiredSelfChecks("source_changes", { includeChapterAnalysis: chapterAnalysis !== null }),
  });
  const advanced = await casAdvanceRun(workspaceRoot, {
    ...baseFields(run),
    status: "awaiting_curation",
    nextAction: "edit_curation",
    requestPath,
    revision: run.revision + 1,
    previousHash: hash,
    updatedAt: nowIso(options.clock),
    generationDecision,
    affectedBookKeys: [...affectedBookKeys],
    affectedChapters: chapterAnalysis?.affectedChapters.map((group) => ({ bookKey: group.bookKey, chapterKeys: [...group.chapterKeys] })) ?? [],
    chapterAnalysisRoot: chapterAnalysis ? `.work/collections/${runId}/chapter-analysis` : null,
    curationRoot,
    curationRequestHash: request.requestHash,
    curationBaselineHash,
  });
  return { outcome: "awaiting_curation", run: advanced.run };
}
