import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  bookManifestSchema,
  collectionCurationSchema,
  curationProfileSchema,
  WORKFLOW_RUN_SCHEMA_VERSION,
  type BookKeyAssignment,
  type BookKeyAssignmentEntry,
  type BookManifest,
  type GenerationDecision,
  type SkillConflictChoice,
  type WorkflowInputSnapshot,
  type WorkflowRun,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { COMPILED_BOOKS_DIR } from "../paths.js";
import { captureSourceSnapshot } from "../publication/source-snapshot.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { importCandidateSeed, type BookKeyProposal } from "./candidate-seed.js";
import { classifyChanges, computeChangeSetHash } from "./change-set.js";
import {
  DEFAULT_GENERATION_CONFIG,
  assertGenerationDecisionBookKeys,
  assertGenerationDecisionMatchesRequest,
  buildGenerationRequest,
  parseAndVerifyGenerationRequest,
  summarizeCandidateBooks,
} from "./generation-request.js";
import { computeCurationTransferManifest } from "./curation-transfer.js";
import { persistCurationHandoff } from "./curation-handoff.js";
import { bootstrapFreshCuration } from "./bootstrap-curation.js";
import { buildCurationDescriptor } from "../agent-curation/descriptor.js";
import { computeBookPackageContentFingerprint } from "../curation/book-package-content.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { runBuildToUpdateHandoff } from "./handoff.js";
import { locateCollection } from "./locate-collection.js";
import { resolveBookPackageForAssignment } from "./parser-worker.js";
import { prepareBookLock, type BookLockPlanKind } from "./prepare-anchor-locks.js";
import { materializeChapterChunkRequests, prepareChapterAnalysis, type ChapterAnalysisBook } from "../chapter-analysis/materialize.js";
import { ChapterInputOversizeError } from "../chapter-analysis/types.js";
import { requiredSelfChecks } from "../chapter-analysis/self-check-registry.js";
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

/**
 * Drives a brand new `build` run from its first prepare through `awaiting_book_keys` ->
 * (per-bookKey analyze/reuse + anchor lock) -> Skill conflict detection -> either
 * `awaiting_confirmation` (no conflict, or Overwrite/Rename) or a persistent parent/child handoff
 * (Update/Fold-in owner — see `handoff.ts`). Never reaches `awaiting_curation` or `completed`
 * itself — those stages belong to later tasks. See product-spec.md §8.1 and this repo's P0-F plan
 * Task 15.
 */

export class BuildCoordinatorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BuildCoordinatorError";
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

const DEFAULT_SKILL_ROOT = ".agents/skills";

/**
 * Every `WorkflowRun` variant shares these fields with the same name and type. Spreading a
 * narrowed union member directly (or via rest-destructuring) into a differently-shaped variant
 * loses precise typing in TypeScript — see the identical helper and rationale in `handoff.ts`.
 */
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

// --- New Collection identity ----------------------------------------------------------------------

/** UUIDv7: 48-bit Unix ms timestamp, version 7, variant 10 — matches `@bkg/schema`'s `collectionIdSchema`. */
export function generateCollectionUuidV7(clock?: () => number): string {
  const timestamp = clock ? clock() : Date.now();
  const timeBytes = Buffer.alloc(6);
  timeBytes.writeUIntBE(timestamp, 0, 6);
  const random = randomBytes(10);

  const byte6 = 0x70 | (random[0]! & 0x0f);
  const byte7 = random[1]!;
  const byte8 = 0x80 | (random[2]! & 0x3f);
  const byte9 = random[3]!;
  const tail = random.subarray(4, 10);

  const hex2 = (value: number) => value.toString(16).padStart(2, "0");
  const timeHex = timeBytes.toString("hex");
  return [
    timeHex.slice(0, 8),
    timeHex.slice(8, 12),
    `${hex2(byte6)}${hex2(byte7)}`,
    `${hex2(byte8)}${hex2(byte9)}`,
    tail.toString("hex"),
  ].join("-");
}

/** `<skillName>--<shortId>`; `skillName` doubles as the route slug per product-spec §8.1 "生成确认". */
export function deriveRouteKey(skillName: string): string {
  return `${skillName}--${randomBytes(3).toString("hex")}`;
}

// --- Step 1: prepare -----------------------------------------------------------------------------

export type PrepareBuildOptions = {
  readonly workspaceRoot: string;
  readonly inputExpressions: readonly string[];
  /** Doubles as the Collection's route slug — must already be a valid kebab-case semantic key. */
  readonly proposedSkillName: string;
  /** Semantic curation profile persisted with the run before any Agent stage begins. */
  readonly profile?: "quick" | "standard" | "deep";
  readonly candidateSeedRoot?: string;
  readonly clock?: () => string;
};

export type PrepareBuildResult = {
  readonly run: WorkflowRun;
  readonly hash: string;
  readonly ineligibleFiles: readonly { readonly relativePath: string; readonly extension: string }[];
  readonly seedProposals: readonly BookKeyProposal[];
};

export async function prepareBuild(options: PrepareBuildOptions): Promise<PrepareBuildResult> {
  const { workspaceRoot } = options;
  const snapshot = await captureSourceSnapshot(options.inputExpressions, { workspaceRoot });
  const eligibleFiles = snapshot.files.filter((file) => file.eligible);
  const ineligibleFiles = snapshot.files
    .filter((file) => !file.eligible)
    .map((file) => ({ relativePath: file.relativePath, extension: file.extension }));
  if (eligibleFiles.length === 0) {
    throw new BuildCoordinatorError("没有找到任何合格的 EPUB 输入，无法创建 Collection");
  }

  const runId = generateRunId();
  const collectionId = generateCollectionUuidV7();
  const routeKey = deriveRouteKey(options.proposedSkillName);

  let seedProposals: readonly BookKeyProposal[] = [];
  if (options.candidateSeedRoot) {
    const seedResult = await importCandidateSeed(
      options.candidateSeedRoot,
      join(resolve(workspaceRoot), `.work/collections/${runId}/curation`),
      routeKey,
    );
    seedProposals = seedResult.bookKeyProposals;
  }

  const currentFiles = eligibleFiles.map((file) => ({ relativePath: file.relativePath, sha256: file.sha256 }));
  const changeSet = classifyChanges([], currentFiles);
  const changeSetHash = computeChangeSetHash(changeSet);
  const pendingBookKeys = [...changeSet.added]
    .map((entry) => ({ relativePath: entry.path, sourceSha256: entry.sha256 }))
    .sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));

  const requestPath = `.work/collections/${runId}/book-key-request.json`;
  await writeJsonFile(join(resolve(workspaceRoot), requestPath), { pendingBookKeys, proposals: seedProposals });
  await writeJsonFile(join(resolve(workspaceRoot), `.work/collections/${runId}/curation-profile.json`), {
    profile: options.profile ?? "standard",
  });

  const createdAt = nowIso(options.clock);
  const run: WorkflowRun = {
    schemaVersion: WORKFLOW_RUN_SCHEMA_VERSION,
    runId,
    operation: "build",
    revision: 0,
    previousHash: null,
    createdAt,
    updatedAt: createdAt,
    targetCollectionId: collectionId,
    targetRouteKey: routeKey,
    candidateRoot: `.work/collections/${runId}/compiled`,
    inputSnapshot: {
      sourceInputs: [...snapshot.sourceInputs],
      files: eligibleFiles.map((file) => ({
        relativePath: file.relativePath,
        sha256: file.sha256,
        size: file.size,
        mtimeMs: file.mtimeMs,
        bookKey: null,
      })),
    },
    changeSetHash,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    status: "awaiting_book_keys",
    nextAction: "assign_book_keys",
    requestPath,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
    pendingBookKeys,
  };
  const created = await createRun(workspaceRoot, run);
  return { run: created.run, hash: created.hash, ineligibleFiles, seedProposals };
}

// --- Shared: advancing to awaiting_confirmation (no-conflict path and Overwrite/Rename path) ------

async function advanceToAwaitingConfirmation(params: {
  readonly workspaceRoot: string;
  readonly run: WorkflowRun;
  readonly hash: string;
  readonly inputSnapshot: WorkflowInputSnapshot;
  readonly anchorResolverFingerprint: string;
  readonly skillConflict: Parameters<typeof buildGenerationRequest>[0]["skillConflict"];
  readonly skillConflictChoice: SkillConflictChoice | null;
  readonly clock?: () => string;
}): Promise<WorkflowRun> {
  const { workspaceRoot, run, hash } = params;
  const bookKeys = params.inputSnapshot.files.map((file) => file.bookKey).filter((key): key is string => key !== null);
  const candidatePackageDirs = bookKeys.map((bookKey) => join(resolve(workspaceRoot), run.candidateRoot, "books", bookKey));
  const candidateBooks = await summarizeCandidateBooks(candidatePackageDirs);
  const analysisBooks: ChapterAnalysisBook[] = [...new Set(bookKeys)].sort().map((bookKey) => ({
    bookKey,
    packageDir: join(resolve(workspaceRoot), run.candidateRoot, "books", bookKey),
  }));
  const chapterAnalysis = await prepareChapterAnalysis(workspaceRoot, run.runId, analysisBooks);
  const sortedBookKeys = [...new Set(bookKeys)].sort();
  const skillName = run.targetRouteKey.split("--")[0]!;
  const profileRaw = await readFile(join(resolve(workspaceRoot), `.work/collections/${run.runId}/curation-profile.json`), "utf8");
  const curationProfile = curationProfileSchema.parse((JSON.parse(profileRaw) as { readonly profile?: unknown }).profile);

  const request = buildGenerationRequest({
    candidateBooks: [...candidateBooks],
    recurationContext: null,
    anchorResolverFingerprint: params.anchorResolverFingerprint,
    inputSnapshot: params.inputSnapshot,
    confirmationDefaults: {
      bookKeys: sortedBookKeys,
      collectionName: skillName,
      skillName,
      skillOutputPath: `${DEFAULT_SKILL_ROOT}/${skillName}`,
      curationProfile,
      ...DEFAULT_GENERATION_CONFIG,
    },
    chapterTransferManifest: chapterAnalysis.manifest,
    curationTransferManifest: computeCurationTransferManifest({
      profile: curationProfile,
      collectionBookKeys: sortedBookKeys,
      affectedBookKeys: sortedBookKeys,
      affectedChapterCount: chapterAnalysis.manifest.totals.chapterCount,
      requiredStages: ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"],
    }),
    skillConflict: params.skillConflict,
    skillConflictChoice: params.skillConflictChoice,
  });
  const requestPath = `.work/collections/${run.runId}/generation-request.json`;
  await writeJsonFile(join(resolve(workspaceRoot), requestPath), request);

  const advanced = await casAdvanceRun(workspaceRoot, {
    ...baseFields(run),
    status: "awaiting_generation_review",
    nextAction: "present_generation_confirmation",
    requestPath,
    generationRequestHash: request.requestHash,
    nextRevision: 0,
    revision: run.revision + 1,
    previousHash: hash,
    updatedAt: nowIso(params.clock),
    inputSnapshot: params.inputSnapshot,
    skillConflictChoice: params.skillConflictChoice,
  });
  return advanced.run;
}

// --- Step 2: resolve bookKey assignment -----------------------------------------------------------

export function computeBookKeyAssignmentHash(entries: readonly BookKeyAssignmentEntry[]): string {
  return hashCanonical(entries);
}

async function listActiveBookKeys(workspaceRoot: string): Promise<ReadonlySet<string>> {
  const dir = join(resolve(workspaceRoot), COMPILED_BOOKS_DIR);
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
  return new Set(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name));
}

async function readActiveBookManifest(workspaceRoot: string, bookKey: string): Promise<BookManifest> {
  const path = join(resolve(workspaceRoot), COMPILED_BOOKS_DIR, bookKey, "manifest.json");
  const raw = await readFile(path, "utf8");
  return bookManifestSchema.parse(JSON.parse(raw));
}

function assertAssignmentWellFormed(
  run: Extract<WorkflowRun, { status: "awaiting_book_keys" }>,
  assignment: BookKeyAssignment,
): void {
  if (assignment.assignmentHash !== computeBookKeyAssignmentHash(assignment.entries)) {
    throw new BuildCoordinatorError("bookKeyAssignment.assignmentHash 与 entries 内容不一致");
  }
  const pendingPaths = new Set(run.pendingBookKeys.map((entry) => entry.relativePath));
  const assignedPaths = new Set(assignment.entries.map((entry) => entry.relativePath));
  if (pendingPaths.size !== assignedPaths.size || [...pendingPaths].some((path) => !assignedPaths.has(path))) {
    throw new BuildCoordinatorError("bookKeyAssignment 必须恰好覆盖 pendingBookKeys 中的全部路径，不多不少");
  }
  const pendingShaByPath = new Map(run.pendingBookKeys.map((entry) => [entry.relativePath, entry.sourceSha256] as const));
  const seenBookKeys = new Set<string>();
  for (const entry of assignment.entries) {
    if (pendingShaByPath.get(entry.relativePath) !== entry.sourceSha256) {
      throw new BuildCoordinatorError(`${entry.relativePath} 的 sourceSha256 与 pendingBookKeys 记录不一致`);
    }
    if (seenBookKeys.has(entry.bookKey)) {
      throw new BuildCoordinatorError(`本次 run 内 bookKey ${entry.bookKey} 被多个来源同时声明`);
    }
    seenBookKeys.add(entry.bookKey);
  }
}

async function assertEntryIdentityMatches(
  workspaceRoot: string,
  entry: BookKeyAssignmentEntry,
  activeBookKeys: ReadonlySet<string>,
  getCurrentParserFingerprint: (sourceFormat: string, parserProfile: string) => Promise<string | null>,
): Promise<void> {
  const isActive = activeBookKeys.has(entry.bookKey);
  if (entry.mode === "new_key") {
    if (isActive) throw new BuildCoordinatorError(`${entry.bookKey} 已存在于 active Book inventory，不能作为 new_key`);
    return;
  }
  if (!isActive) {
    throw new BuildCoordinatorError(`${entry.bookKey} 不在 active Book inventory 中，不能 ${entry.mode}`);
  }
  const manifest = await readActiveBookManifest(workspaceRoot, entry.bookKey);
  if (manifest.sourceSha256 !== entry.sourceSha256) {
    throw new BuildCoordinatorError(`${entry.bookKey} 的来源 SHA 与 active Book Package manifest 不匹配，拒绝复用，请分配新的 bookKey`);
  }
  if (entry.mode === "reuse_active") {
    // 按这本书自己的 sourceFormat + parserProfile 查询——不是单一全局 fingerprint，混合格式的
    // Collection 里 PDF/DOCX/HTML/text 各自有自己的 fingerprint 空间（Task 8）。查不到（格式未
    // 注册、或 parserProfile 是旧 legacy 名称）一律当作漂移处理，不允许 reuse_active。
    const currentParserFingerprint = await getCurrentParserFingerprint(manifest.sourceFormat, manifest.parserProfile);
    if (currentParserFingerprint === null || manifest.parserFingerprint !== currentParserFingerprint) {
      throw new BuildCoordinatorError(`${entry.bookKey} 的工具链已漂移，不能 reuse_active；请改用 reuse_identity_rebuild`);
    }
  }
}

/**
 * `new_key` has no prior `curation/books/<bookKey>/book-map.yaml` yet — the Agent hasn't written
 * curation for it (that happens at a later stage, `awaiting_curation`), so anchor lock
 * preparation, which is computed *from* an existing book map's declared source labels, has
 * nothing to compute against and does not apply. Only the two reuse modes touch an existing book.
 */
function lockPlanForMode(mode: BookKeyAssignmentEntry["mode"]): BookLockPlanKind | null {
  if (mode === "new_key") return null;
  if (mode === "reuse_active") return "reuse_unchanged";
  return "migrate";
}

async function processBookKeyEntry(
  workspaceRoot: string,
  candidateCompiledRoot: string,
  candidateCurationRoot: string,
  entry: BookKeyAssignmentEntry,
  anchorResolverFingerprint: string,
): Promise<void> {
  await resolveBookPackageForAssignment({
    mode: entry.mode,
    sourceAbsolutePath: join(resolve(workspaceRoot), entry.relativePath),
    bookKey: entry.bookKey,
    workspaceRoot,
    candidateCompiledRoot,
    candidateCurationRoot,
  });
  const lockPlan = lockPlanForMode(entry.mode);
  if (!lockPlan) return;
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

export type ResolveBookKeyAssignmentOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly assignment: BookKeyAssignment;
  /** Skill root to search under; defaults to `.agents/skills` (product-spec §8.1's project default). */
  readonly skillOutputRoot?: string;
  readonly getCurrentParserFingerprint: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly clock?: () => string;
};

export type ResolveBookKeyAssignmentResult =
  | { readonly outcome: "awaiting_generation_review"; readonly run: WorkflowRun }
  | { readonly outcome: "awaiting_skill_conflict_choice"; readonly run: WorkflowRun };

export async function resolveBookKeyAssignment(
  options: ResolveBookKeyAssignmentOptions,
): Promise<ResolveBookKeyAssignmentResult> {
  const { workspaceRoot, runId, assignment } = options;
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_book_keys") {
    throw new BuildCoordinatorError(`run 必须处于 awaiting_book_keys 状态，当前是 ${run.status}`);
  }
  assertAssignmentWellFormed(run, assignment);

  const activeBookKeys = await listActiveBookKeys(workspaceRoot);
  for (const entry of assignment.entries) {
    await assertEntryIdentityMatches(workspaceRoot, entry, activeBookKeys, options.getCurrentParserFingerprint);
  }

  const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
  const candidateCompiledRoot = join(resolve(workspaceRoot), run.candidateRoot);
  const candidateCurationRoot = join(resolve(workspaceRoot), `.work/collections/${runId}/curation`);
  for (const entry of assignment.entries) {
    await processBookKeyEntry(workspaceRoot, candidateCompiledRoot, candidateCurationRoot, entry, anchorResolverFingerprint);
  }

  const bookKeyByPath = new Map(assignment.entries.map((entry) => [entry.relativePath, entry.bookKey] as const));
  const inputSnapshot: WorkflowInputSnapshot = {
    sourceInputs: run.inputSnapshot.sourceInputs,
    files: run.inputSnapshot.files.map((file) => ({
      ...file,
      bookKey: bookKeyByPath.get(file.relativePath) ?? file.bookKey,
    })),
  };

  const skillRoot = options.skillOutputRoot ?? DEFAULT_SKILL_ROOT;
  const skillName = run.targetRouteKey.split("--")[0]!;
  const target = await resolveSkillDestination(workspaceRoot, `${skillRoot}/${skillName}/`, skillName);
  const ownerIndex = await buildSkillOwnerIndex(workspaceRoot);
  const assessment = await assessSkillConflict(workspaceRoot, target, null, ownerIndex);

  if (assessment.kind === "no_conflict") {
    const advancedRun = await advanceToAwaitingConfirmation({
      workspaceRoot,
      run: { ...run, bookKeyAssignment: assignment },
      hash,
      inputSnapshot,
      anchorResolverFingerprint,
      skillConflict: null,
      skillConflictChoice: null,
      ...(options.clock ? { clock: options.clock } : {}),
    });
    return { outcome: "awaiting_generation_review", run: advancedRun };
  }

  const skillConflictRequest = toSkillConflictRequest(assessment)!;
  const requestPath = `.work/collections/${runId}/skill-conflict-request.json`;
  await writeJsonFile(join(resolve(workspaceRoot), requestPath), {
    skillConflictRequest,
    allowedChoices: allowedSkillConflictChoices(assessment.kind),
  });
  const advanced = await casAdvanceRun(workspaceRoot, {
    ...baseFields(run),
    status: "awaiting_skill_conflict_choice",
    nextAction: "choose_skill_conflict",
    requestPath,
    revision: run.revision + 1,
    previousHash: hash,
    updatedAt: nowIso(options.clock),
    inputSnapshot,
    bookKeyAssignment: assignment,
    skillConflictRequest,
  });
  return { outcome: "awaiting_skill_conflict_choice", run: advanced.run };
}

// --- Step 3: resolve Skill conflict choice --------------------------------------------------------

export type ResolveSkillConflictChoiceOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly choice: SkillConflictChoice;
  readonly skillOutputRoot?: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly clock?: () => string;
};

export type ResolveSkillConflictChoiceResult =
  | { readonly outcome: "awaiting_generation_review"; readonly run: WorkflowRun }
  | { readonly outcome: "handed_off"; readonly parentRun: WorkflowRun; readonly childRun: WorkflowRun };

export async function resolveSkillConflictChoice(
  options: ResolveSkillConflictChoiceOptions,
): Promise<ResolveSkillConflictChoiceResult> {
  const { workspaceRoot, runId, choice } = options;
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_skill_conflict_choice") {
    throw new BuildCoordinatorError(`run 必须处于 awaiting_skill_conflict_choice 状态，当前是 ${run.status}`);
  }
  assertValidSkillConflictChoice(run.skillConflictRequest.conflictKind, choice.kind);

  if (choice.kind === "update_fold_in") {
    const ownerCollectionId = run.skillConflictRequest.ownerCollectionId;
    if (!ownerCollectionId) {
      throw new BuildCoordinatorError("update_fold_in 需要一个有效的 owner Collection，但当前冲突没有 owner");
    }
    const owner = await locateCollection(workspaceRoot, ownerCollectionId);
    const handoffResult = await runBuildToUpdateHandoff({
      workspaceRoot,
      parentRun: run,
      parentHash: hash,
      ownerCollectionId,
      ownerRouteKey: owner.routeKey,
      ...(options.clock ? { clock: options.clock } : {}),
    });
    return { outcome: "handed_off", parentRun: handoffResult.parentRun, childRun: handoffResult.childRun };
  }

  const skillRoot = options.skillOutputRoot ?? DEFAULT_SKILL_ROOT;
  if (choice.kind === "rename") {
    const ownerIndex = await buildSkillOwnerIndex(workspaceRoot);
    await validateSkillRename(workspaceRoot, choice.renamedSkillName!, `${skillRoot}/${choice.renamedSkillName}/`, ownerIndex);
  }

  const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
  const advancedRun = await advanceToAwaitingConfirmation({
    workspaceRoot,
    run,
    hash,
    inputSnapshot: run.inputSnapshot,
    anchorResolverFingerprint,
    skillConflict: run.skillConflictRequest,
    skillConflictChoice: choice,
    ...(options.clock ? { clock: options.clock } : {}),
  });
  return { outcome: "awaiting_generation_review", run: advancedRun };
}

/** Build counterpart of update's generation confirmation: all first-version books require Agent curation. */
export async function resolveBuildGenerationConfirmation(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly generationDecision: GenerationDecision;
  readonly clock?: () => string;
}): Promise<{ readonly outcome: "awaiting_curation" | "blocked" | "awaiting_confirmation" | "filesystem_safety_unavailable"; readonly run: WorkflowRun }> {
  const { workspaceRoot, runId, generationDecision } = options;
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.operation !== "build" || run.status !== "awaiting_confirmation") {
    throw new BuildCoordinatorError(`build run 必须处于 awaiting_confirmation，当前是 ${run.status}`);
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
  await assertConfirmedSkillDestinationAuthorized(
    workspaceRoot,
    generationDecision.skillName,
    generationDecision.skillOutputPath,
    null,
    run.skillConflictChoice,
  );
  const affectedBookKeys = run.inputSnapshot.files
    .map((file) => file.bookKey)
    .filter((bookKey): bookKey is string => bookKey !== null)
    .sort();
  const analysisBooks: ChapterAnalysisBook[] = [...new Set(affectedBookKeys)].sort().map((bookKey) => ({
    bookKey,
    packageDir: join(resolve(workspaceRoot), run.candidateRoot, "books", bookKey),
  }));
  if (generationRequest.chapterTransferManifest === null) {
    throw new BuildCoordinatorError("build generation request 缺少章节传输清单");
  }
  const chapterAnalysisRoot = join(resolve(workspaceRoot), ".work/collections", runId, "chapter-analysis");
  let confirmedManifest;
  try {
    confirmedManifest = await prepareChapterAnalysis(workspaceRoot, runId, analysisBooks);
  } catch (error) {
    if (!isChapterInputOversize(error)) throw error;
    await rm(chapterAnalysisRoot, { recursive: true, force: true });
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
  if (hashCanonical(confirmedManifest.manifest) !== hashCanonical(generationRequest.chapterTransferManifest)) {
    throw new BuildCoordinatorError("generation request 的章节传输清单与确认后候选 Book Package 不一致，拒绝继续");
  }
  try {
    await materializeChapterChunkRequests(workspaceRoot, runId, chapterAnalysisRoot, analysisBooks, generationDecision);
  } catch (error) {
    if (!isChapterInputOversize(error)) throw error;
    await rm(chapterAnalysisRoot, { recursive: true, force: true });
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
  const profile = generationRequest.confirmationDefaults.curationProfile;
  const freshCollection = collectionCurationSchema.parse({
    id: run.targetCollectionId,
    name: generationDecision.collectionName,
    description: generationDecision.collectionName,
    skill_name: generationDecision.skillName,
    slug: run.targetRouteKey.split("--")[0]!,
    contentLocale: "zh-CN",
    bookKeys: [...affectedBookKeys].sort(),
    sourceInputs: [...run.inputSnapshot.sourceInputs],
    skillOutputPath: generationDecision.skillOutputPath,
    purpose: generationDecision.purpose,
    depth: generationDecision.depth,
    curationProfile: profile,
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: affectedBookKeys.length, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 1 },
  });
  const descriptor = buildCurationDescriptor({ workspaceRoot, collection: freshCollection, routeKey: run.targetRouteKey });
  const inventoryBooks = await Promise.all(affectedBookKeys.map(async (bookKey) => {
    const loaded = await readBookPackageFiles(join(resolve(workspaceRoot), run.candidateRoot, "books", bookKey));
    return {
      schemaVersion: 1 as const,
      bookKey,
      bookPackageHash: computeBookPackageContentFingerprint(loaded.rawBytes),
      anchors: loaded.anchors.anchors
        .map((anchor) => ({ anchorId: anchor.anchorId, chapterKey: anchor.chapterKey, paragraphOrder: anchor.paragraphOrder, textHash: anchor.textHash, previousHash: anchor.previousHash, nextHash: anchor.nextHash }))
        .sort((left, right) => left.anchorId < right.anchorId ? -1 : left.anchorId > right.anchorId ? 1 : 0),
    };
  }));
  await bootstrapFreshCuration({
    workspaceRoot,
    runId,
    candidateCurationRoot: join(resolve(workspaceRoot), `.work/collections/${runId}/curation`),
    routeKey: run.targetRouteKey,
    collection: freshCollection,
    descriptor,
    books: inventoryBooks,
  });
  const affectedChapters = generationRequest.chapterTransferManifest.books.map((book) => ({
    bookKey: book.bookKey,
    chapterKeys: book.chapters.map((chapter) => chapter.chapterKey).sort(),
  }));
  const curationRoot = `.work/collections/${runId}/curation`;
  const { requestPath, request, curationBaselineHash } = await persistCurationHandoff(workspaceRoot, runId, {
    curationScope: "source_changes",
    authoritySnapshotHash: null,
    curationProfile: profile,
    curationDescriptorFingerprint: descriptor.fingerprint,
    requiredStages: affectedChapters.length > 0 ? ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"] : ["book-maps", "connections", "presentations", "guides", "quality-review"],
    operation: "build",
    routeKey: run.targetRouteKey,
    candidateBookPackages: affectedBookKeys.map((bookKey) => ({
      bookKey,
      candidatePackageDir: `${run.candidateRoot}/books/${bookKey}`,
    })),
    changedSources: {
      modified: [],
      renamed: [],
      added: affectedBookKeys,
      removed: [],
      rebuildRequired: [],
    },
    affectedBookKeys,
    affectedChapters,
    chapterAnalysisRoot: `.work/collections/${runId}/chapter-analysis`,
    previousAuthorityInventoryHash: null,
    gateProfile: "normal",
    candidateCurationRoot: curationRoot,
    requiredSelfChecks: requiredSelfChecks("source_changes"),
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
    affectedBookKeys,
    affectedChapters,
    chapterAnalysisRoot: `.work/collections/${runId}/chapter-analysis`,
    curationRoot,
    curationRequestHash: request.requestHash,
    curationBaselineHash,
  });
  return { outcome: "awaiting_curation", run: advanced.run };
}
