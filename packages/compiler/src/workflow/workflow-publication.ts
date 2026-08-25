import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  CONNECTION_CLOSURE_LOCK_FILENAME,
  collectionCurationSchema,
  publicationSourceManifestSchema,
  qualityReviewSchema,
  type PublicationSourceManifest,
  type GenerationDecision,
  type WorkflowChangeSummary,
  type WorkflowRun,
} from "@bkg/schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { curationToCompileInput } from "../compile-input.js";
import { createFilesystemReader } from "../publication/authority-inventory.js";
import { loadCandidateCuration } from "../curation/load-curation.js";
import type { LoadedCuration } from "../curation/load-curation.js";
import { hashCanonical } from "../fingerprint.js";
import { loadAuthoritativeIdentity } from "../identity-ledger.js";
import { COMPILED_BOOKS_DIR, COMPILED_COLLECTIONS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";
import {
  buildPublicationCandidate,
  computeWorkflowTombstoneTargets,
  computeWorkflowTransactionTargets,
  type BuildCandidateCollectionInput,
  type BuildCandidateResult,
} from "../publication/build-candidate.js";
import { buildPublicationReport } from "../publication/build-report.js";
import { buildIsolationPlan, projectCompileInput } from "../publication/isolation.js";
import type { RunPublishDeps } from "../publication/publish.js";
import type { TransactionStepHook } from "../publication/transaction.js";
import { captureWebAssetInventory } from "../publication/web-assets.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { collectPortableAuthorityDocuments } from "../publication/portable-authority-documents.js";
import { ReleaseBlockedError, finalizeWorkflowRun, type FinalizeWorkflowRunResult } from "./finalize-run.js";
import { assertGuideAuthoritySnapshotUnchanged, assertReadyCurationCandidateUnchanged } from "./curation-handoff.js";
import { recomputeAndVerifyChangeSet } from "./update-coordinator.js";
import { buildCurationDescriptor, buildCurationLock, parseCurationLock } from "../agent-curation/descriptor.js";
import { parsePromotionFinalizationReceipt } from "../agent-curation/finalize-promotions.js";
import { hasCompleteAgentPromotionCommitments } from "../agent-curation/promotion-commitments.js";
import { preparePublicationCandidateConnectionClosure, readCandidateBookMaps, readCandidateCollection, validateCandidateBookMaps, validatePublicationCandidateConnections } from "../agent-curation/candidate-validation.js";
import { assertBookMapRetrievalQuality } from "../agent-curation/validate-book-maps.js";
import { writeConnectionClosureLock } from "../agent-curation/connection-closure-lock.js";
import { collectQualityInputs } from "../agent-curation/quality-inputs.js";
import {
  assertLegacyUnsealedCarriedQualityFactsPass,
  assertQualityFactsPass,
  collectLoadedQualityInputs,
  computeQualityFacts,
} from "../agent-curation/quality-facts.js";
import { validateQualityReview } from "../agent-curation/validate-quality.js";
import { assertFinalCandidateConnectionClosurePriorsFresh } from "../agent-curation/connection-validation.js";
import { stageCarriedLegacyAuthorityForPublication } from "./publication-legacy-v3-bridge.js";

/**
 * Production bridge from a ready workflow run to the existing publication candidate builder and
 * crash-safe transaction. Test fixtures call this same entry point; it contains no synthetic data
 * path or Gate-only bypass.
 */

async function writeJson(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, canonicalJsonFile(value), "utf8");
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Copies `preferredSrc` if it exists, else `fallbackSrc` — never both, never neither (throws if neither exists). */
async function copyPreferringSource(preferredSrc: string, fallbackSrc: string, dest: string): Promise<void> {
  const source = (await pathExists(preferredSrc)) ? preferredSrc : fallbackSrc;
  await cp(source, dest, { recursive: true });
}

/**
 * Mechanically derives a `PublicationSourceManifest` from each declared bookKey's own compiled
 * Book Package manifest already present under `compiledRoot` (an *absolute* path — this is called
 * against a transaction handle's own candidate directory, never `workspaceRoot`-relative), mirroring
 * `publish.ts`'s own private `buildFixtureSourceManifest` fixture-mode fallback rather than a full
 * `AuthorityInventory` re-scan (`buildPublicationSourceManifest`, which needs a real workspace-rooted
 * directory scan this bridge has no use for — every fact it needs is already sitting in the Book
 * Package manifests this same transaction just copied in).
 */
async function buildMechanicalSourceManifest(
  compiledRoot: string,
  collectionId: string,
  sourceInputs: readonly string[],
  sourceFiles: WorkflowRun["inputSnapshot"]["files"],
  bookKeys: readonly string[],
  anchorResolverFingerprint: string,
): Promise<PublicationSourceManifest> {
  const manifests = await Promise.all(
    bookKeys.map(async (bookKey) => {
      const raw = await readFile(join(compiledRoot, "books", bookKey, "manifest.json"), "utf8");
      return JSON.parse(raw) as {
        readonly bookKey: string;
        readonly sourceFile: string;
        readonly sourceSha256: string;
        readonly sourceFormat: string;
        readonly parserProfile: string;
        readonly sourceGranularity: string;
        readonly traceabilityStatus: string;
        readonly parserDescriptor: unknown;
        readonly parserFingerprint: string;
      };
    }),
  );
  const now = new Date().toISOString();
  const sourceByBookKey = new Map(
    sourceFiles
      .filter((file): file is typeof file & { readonly bookKey: string } => file.bookKey !== null)
      .map((file) => [file.bookKey, file] as const),
  );
  const sourceBySha = new Map(sourceFiles.map((file) => [file.sha256, file] as const));
  return publicationSourceManifestSchema.parse({
    schemaVersion: 2,
    collectionId,
    sourceInputs: [...new Set(sourceInputs)],
    anchorResolverFingerprint,
    scannedAt: now,
    files: manifests
      .map((bookManifest) => {
        // Newly assigned/reused books are still `bookKey:null` in the capture-time input
        // snapshot; the assignment lives separately on the run. Their source SHA is already
        // unique and authoritative, so it is the deterministic fallback mapping.
        const source = sourceByBookKey.get(bookManifest.bookKey) ?? sourceBySha.get(bookManifest.sourceSha256);
        if (!source) throw new Error(`${bookManifest.bookKey} 未出现在 workflow inputSnapshot 中`);
        return {
          sourceKey: bookManifest.bookKey,
          relativePath: source.relativePath,
          // 来自这本书自己的 Book Manifest，不再从文件扩展名猜（Task 9）。
          format: bookManifest.sourceFormat,
          parserProfile: bookManifest.parserProfile,
          parserFingerprint: bookManifest.parserFingerprint,
          parserDescriptorHash: hashCanonical(bookManifest.parserDescriptor),
          size: source.size,
          modifiedAt: new Date(source.mtimeMs).toISOString(),
          sha256: bookManifest.sourceSha256,
          bookKey: bookManifest.bookKey,
          sourceGranularity: bookManifest.sourceGranularity,
          traceabilityStatus: bookManifest.traceabilityStatus,
        };
      })
      .sort((left, right) => (left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0)),
  });
}


/**
 * `<newSkillName>--<same collectionId prefix>` — deterministic, never a fresh random suffix like a
 * brand-new build's own `deriveRouteKey` (`build-coordinator.ts`) would use: a Rename's route key
 * must be *reconstructible* the same way on every finalize attempt (a crash-then-resume calls this
 * again from the same `run.skillConflictChoice`/`run.targetCollectionId`, never re-derives from
 * scratch), and "Rename 保留现有 Collection UUID" (product-spec §8.1) means the identity survives a
 * Rename — only the human-facing slug changes, so keying the new route off the UUID that never
 * changes is what keeps it stable.
 */
export function deriveRenameRouteKey(newSkillName: string, collectionId: string): string {
  return `${newSkillName}--${collectionId.slice(0, 6)}`;
}

async function writeYamlFile(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
}

/**
 * Ensures a Rename's confirmed new `skill_name`/`slug`/`skillOutputPath` actually lands in this
 * run's own candidate curation before `finalizeReadyRun` reads it — even when the run's change-set
 * affects no bookKey at all, so `resolveGenerationConfirmation` sent it straight to
 * `ready_to_publish` and `seedCandidateCurationForUpdate` (the only other thing that ever populates
 * `.work/collections/<runId>/curation/collections/<oldRouteKey>/` for an update) never ran. Seeds a
 * full copy from authority first if nothing seeded it yet, then applies the three renamed fields on
 * top — exactly what a real Agent's curation edit would do for a Rename. Must be called with the
 * *old* route key: this run's own candidate curation, if any exists yet, is always keyed by
 * `run.targetRouteKey`, never by the not-yet-realized new route.
 */
export async function applyRenameToCandidateCuration(
  workspaceRoot: string,
  runId: string,
  oldRouteKey: string,
  newSkillName: string,
  newSkillOutputPath: string,
  confirmedConfig?: Pick<GenerationDecision, "collectionName" | "purpose" | "depth">,
): Promise<void> {
  const candidateCollectionDir = join(
    resolve(workspaceRoot),
    `.work/collections/${runId}/curation/collections/${oldRouteKey}`,
  );
  if (!(await pathExists(join(candidateCollectionDir, "collection.yaml")))) {
    await cp(join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR, oldRouteKey), candidateCollectionDir, {
      recursive: true,
    });
  }
  const collectionYamlPath = join(candidateCollectionDir, "collection.yaml");
  const currentCollection = parseYaml(await readFile(collectionYamlPath, "utf8")) as Record<string, unknown>;
  const collection = collectionCurationSchema.parse({
    ...currentCollection,
    skill_name: newSkillName,
    slug: newSkillName,
    skillOutputPath: newSkillOutputPath,
    ...(confirmedConfig
      ? {
          name: confirmedConfig.collectionName,
          purpose: confirmedConfig.purpose,
          depth: confirmedConfig.depth,
        }
      : {}),
  });
  await writeYamlFile(collectionYamlPath, collection);
  const lockPath = join(candidateCollectionDir, "curation.lock.json");
  const currentLock = parseCurationLock(await readFile(lockPath, "utf8"));
  const descriptor = buildCurationDescriptor({
    workspaceRoot: resolve(workspaceRoot),
    collection,
    routeKey: deriveRenameRouteKey(newSkillName, collection.id),
  });
  await writeJson(lockPath, buildCurationLock(descriptor, currentLock.promotionCommitments));
}

export type FinalizeReadyRunOptions = {
  readonly workspaceRoot: string;
  readonly run: Extract<WorkflowRun, { status: "ready_to_publish" }>;
  /** Every bookKey the Collection declares *after* this run (including newly assigned, excluding removed). */
  readonly allBookKeys: readonly string[];
  /**
   * BookKeys whose compiled/curation bytes this run actually rewrote — `modified`/`rebuild-required`/
   * newly-assigned `added` entries, never `unchanged`/`renamed` (see `computeWorkflowTransactionTargets`'s
   * own contract). Defaults to `allBookKeys` when omitted — a conservative, always-correct choice
   * that just means an untouched book's bytes get needlessly re-copied into the transaction with
   * identical content; pass a narrower list for a test that specifically asserts an unchanged book's
   * transaction target was never declared.
   */
  readonly rewrittenBookKeys?: readonly string[];
  readonly sourceInputs: readonly string[];
  readonly deps: RunPublishDeps;
  /** Builds/copies the production Web shell before asset capture; omitted by tests that seed it. */
  readonly prepareWebAssets?: () => Promise<void>;
  /**
   * Present exactly when this run's `skillConflictChoice` was `rename` — `run.targetRouteKey`
   * itself is never mutated by `resolveUpdateSkillConflictChoice` (see that function: `rename`
   * only validates the new identity and records the choice into the generation request/decision),
   * so the caller must supply both the still-authoritative `oldRouteKey` (`run.targetRouteKey`,
   * where this run's own candidate curation — if any — actually lives on disk) and the
   * newly-derived `newRouteKey` this publish must promote content *to*. When present, the old
   * route's Collection curation directory and old Skill directory are tombstoned in the very same
   * transaction that promotes the new route — never a separate `rm` before or after.
   */
  readonly rename?: { readonly oldRouteKey: string; readonly newRouteKey: string };
  /**
   * Forwarded to this run's own `recomputeAndVerifyChangeSet` re-verification (both the no-op fast
   * path and the real change summary) — must be the *same* function `prepareUpdate` was given, or
   * the re-verified change-set hash won't match the one already bound to this run. Omitted by every
   * caller that never involves per-book parser descriptor drift (Task 8).
   */
  readonly getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
  /** Fault-injection hook forwarded verbatim to `finalizeWorkflowRun`/`commitPublicationTransactionSafely` — see `publication/transaction.ts`'s `TransactionStepHook` for the exact step labels. Production callers never pass one. */
  readonly onStep?: TransactionStepHook;
};

async function readCollectionSkillFields(
  candidateOrAuthorityCollectionsRoot: string,
  routeKey: string,
): Promise<{ readonly skillOutputPath: string; readonly skill_name: string; readonly bookKeys: readonly string[] }> {
  const raw = await readFile(join(candidateOrAuthorityCollectionsRoot, routeKey, "collection.yaml"), "utf8");
  return parseYaml(raw) as { skillOutputPath: string; skill_name: string; bookKeys: readonly string[] };
}

type LockedWorkflowTopology = {
  readonly allDeclaredRouteKeys: readonly string[];
  readonly fieldsByRoute: ReadonlyMap<string, { skillOutputPath: string; skill_name: string; bookKeys: readonly string[] }>;
  readonly collectionIdByRoute: ReadonlyMap<string, string>;
  readonly skillRelativePathByRoute: ReadonlyMap<string, string>;
  readonly bookKeysByRoute: ReadonlyMap<string, readonly string[]>;
  readonly nonReceiptTargets: readonly import("../publication/transaction.js").TransactionTarget[];
  readonly changeSummary: WorkflowChangeSummary;
  readonly finalBookKeys: readonly string[];
};

async function discoverLockedWorkflowTopology(input: {
  readonly workspaceRoot: string;
  readonly authorityRoot: string;
  readonly runOwnRoot: string;
  readonly run: Extract<WorkflowRun, { status: "ready_to_publish" }>;
  readonly effectiveTargetRouteKey: string;
  readonly allBookKeys: readonly string[];
  readonly rewrittenBookKeys: readonly string[];
  readonly rename?: { readonly oldRouteKey: string; readonly newRouteKey: string };
  readonly getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
}): Promise<LockedWorkflowTopology> {
  const runHasCollectionCuration = await pathExists(
    join(input.runOwnRoot, "curation/collections", input.run.targetRouteKey, "collection.yaml"),
  );
  let authorityCollectionEntries: import("node:fs").Dirent[] = [];
  try {
    authorityCollectionEntries = await readdir(join(input.authorityRoot, CURATION_COLLECTIONS_DIR), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const allDeclaredRouteKeys = [...new Set([
    ...authorityCollectionEntries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
      .map((routeKey) => input.rename && routeKey === input.rename.oldRouteKey ? input.rename.newRouteKey : routeKey),
    input.effectiveTargetRouteKey,
  ])].sort();
  const fieldsByRoute = new Map<string, { skillOutputPath: string; skill_name: string; bookKeys: readonly string[] }>();
  for (const routeKey of allDeclaredRouteKeys) {
    const isTargetRoute = routeKey === input.effectiveTargetRouteKey;
    const collectionsRoot = isTargetRoute && runHasCollectionCuration
      ? join(input.runOwnRoot, "curation/collections")
      : join(input.authorityRoot, CURATION_COLLECTIONS_DIR);
    const readRouteKey = isTargetRoute && runHasCollectionCuration ? input.run.targetRouteKey : routeKey;
    fieldsByRoute.set(routeKey, await readCollectionSkillFields(collectionsRoot, readRouteKey));
  }
  const lockedTargetBookKeys = sortedUniqueBookKeys(fieldsByRoute.get(input.effectiveTargetRouteKey)!.bookKeys);
  if (JSON.stringify(lockedTargetBookKeys) !== JSON.stringify(sortedUniqueBookKeys(input.allBookKeys))) {
    throw new Error("ready workflow book keys drifted before publication lock acquisition");
  }
  const collectionIdByRoute = new Map<string, string>([[input.effectiveTargetRouteKey, input.run.targetCollectionId]]);
  const skillRelativePathByRoute = new Map<string, string>();
  for (const routeKey of allDeclaredRouteKeys) {
    if (routeKey !== input.effectiveTargetRouteKey) {
      const raw = await readFile(join(input.authorityRoot, CURATION_COLLECTIONS_DIR, routeKey, "collection.yaml"), "utf8");
      collectionIdByRoute.set(routeKey, (parseYaml(raw) as { id: string }).id);
    }
    const fields = fieldsByRoute.get(routeKey)!;
    skillRelativePathByRoute.set(routeKey, (await resolveSkillDestination(
      input.workspaceRoot, fields.skillOutputPath, fields.skill_name,
    )).relativePath);
  }
  const bookKeysByRoute = new Map(allDeclaredRouteKeys.map((routeKey) => [
    routeKey,
    fieldsByRoute.get(routeKey)!.bookKeys,
  ] as const));
  const nonReceiptTargets = [...computeWorkflowTransactionTargets(allDeclaredRouteKeys.map((routeKey) => ({
    routeKey,
    collectionId: collectionIdByRoute.get(routeKey)!,
    bookKeys: bookKeysByRoute.get(routeKey)!,
    skillRelativePath: skillRelativePathByRoute.get(routeKey)!,
  })), input.rewrittenBookKeys)];
  if (input.rename && await pathExists(join(input.authorityRoot, CURATION_COLLECTIONS_DIR, input.rename.oldRouteKey, "collection.yaml"))) {
    const oldFields = parseYaml(await readFile(
      join(input.authorityRoot, CURATION_COLLECTIONS_DIR, input.rename.oldRouteKey, "collection.yaml"), "utf8",
    )) as { skillOutputPath: string; skill_name: string };
    const oldSkillTarget = await resolveSkillDestination(input.workspaceRoot, oldFields.skillOutputPath, oldFields.skill_name);
    nonReceiptTargets.push(...computeWorkflowTombstoneTargets([
      { kind: "collection-curation", routeKey: input.rename.oldRouteKey },
      { kind: "skill", skillRelativePath: oldSkillTarget.relativePath },
    ]));
  }
  return {
    allDeclaredRouteKeys,
    fieldsByRoute,
    collectionIdByRoute,
    skillRelativePathByRoute,
    bookKeysByRoute,
    nonReceiptTargets,
    changeSummary: await deriveChangeSummary(input.workspaceRoot, input.run, input.getCurrentParserFingerprint),
    finalBookKeys: sortedUniqueBookKeys([...bookKeysByRoute.values()].flat()),
  };
}

async function detectNoChangeResult(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "ready_to_publish" }>,
  getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>,
) {
  if (run.operation !== "update" || run.skillConflictChoice?.kind !== "update_fold_in") return null;
  if (run.bookKeyAssignment !== null || run.removalDecision !== null) return null;

  // Recomputing the full change-set (rather than hand-checking the persisted --rebuild flag file
  // and source shas independently) is the only way this fast path stays aware of per-book parser
  // descriptor drift (Task 8): a drift-only rebuild leaves every source byte and bookKey untouched,
  // so a plain sha/path diff against authority would wrongly call it a no-op. `rebuildRequired`
  // already folds in both the explicit --rebuild flag and descriptor drift; `modified`/`renamed`
  // cover ordinary content changes the two null checks above don't.
  const { changeSet } = await recomputeAndVerifyChangeSet(workspaceRoot, run, getCurrentParserFingerprint);
  if (changeSet.modified.length > 0 || changeSet.renamed.length > 0 || changeSet.rebuildRequired.length > 0) {
    return null;
  }

  const root = resolve(workspaceRoot);
  const manifest = publicationSourceManifestSchema.parse(
    JSON.parse(
      await readFile(join(root, COMPILED_COLLECTIONS_DIR, run.targetCollectionId, "source-manifest.json"), "utf8"),
    ),
  );
  if (JSON.stringify(manifest.sourceInputs) !== JSON.stringify(run.inputSnapshot.sourceInputs)) return null;

  const report = JSON.parse(await readFile(join(root, "build-report.json"), "utf8")) as {
    readonly publicationFingerprint?: unknown;
  };
  if (typeof report.publicationFingerprint !== "string") return null;
  return {
    changeSetHash: run.changeSetHash,
    curationScope: run.curationScope,
    guideRecurationAuthoritySnapshotHash: run.guideRecurationAuthoritySnapshotHash,
    authoritySnapshotHash: hashCanonical(manifest),
    publicationFingerprint: report.publicationFingerprint,
  };
}


function sortedUniqueBookKeys(keys: readonly string[]): string[] {
  return [...new Set(keys)].sort();
}

/**
 * Bookkey-level summary of what this publish actually changed, per `workflowChangeSummarySchema`
 * (`@bkg/schema`'s `workflowPublicationReceiptSchema`) — sorted, deduplicated, and derived from the
 * same facts the coordinators themselves already treat as authoritative: the run's own persisted
 * decisions for identity changes (`bookKeyAssignment` for added, `removalDecision` for removed —
 * `keep_previous` entries are deliberately excluded, they were never actually removed), and the
 * verified change-set for content drift (modified/renamed/rebuild-required) a decision alone
 * doesn't capture. A `build` run has no prior authority state to diff against —
 * `classifyChanges([], current)` (see `prepareBuild`) always puts every source into `added` — so
 * recomputing a change-set for it would be both meaningless and impossible (`recomputeAndVerifyChangeSet`
 * requires an existing authority Collection); its only non-empty field is `addedBookKeys`.
 */
async function deriveChangeSummary(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "ready_to_publish" }>,
  getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>,
): Promise<WorkflowChangeSummary> {
  const addedBookKeys = sortedUniqueBookKeys(run.bookKeyAssignment?.entries.map((entry) => entry.bookKey) ?? []);
  if (run.operation === "build") {
    return { modifiedBookKeys: [], renamedBookKeys: [], addedBookKeys, removedBookKeys: [], rebuildRequiredBookKeys: [] };
  }
  if (run.curationScope === "view_guides") {
    return { modifiedBookKeys: [], renamedBookKeys: [], addedBookKeys: [], removedBookKeys: [], rebuildRequiredBookKeys: [] };
  }
  const removedBookKeys = sortedUniqueBookKeys(
    (run.removalDecision?.entries ?? [])
      .filter((entry) => entry.decision === "remove")
      .map((entry) => entry.bookKey),
  );
  const { changeSet } = await recomputeAndVerifyChangeSet(workspaceRoot, run, getCurrentParserFingerprint);
  return {
    modifiedBookKeys: sortedUniqueBookKeys(changeSet.modified.map((entry) => entry.bookKey)),
    renamedBookKeys: sortedUniqueBookKeys(changeSet.renamed.map((entry) => entry.bookKey)),
    addedBookKeys,
    removedBookKeys,
    rebuildRequiredBookKeys: sortedUniqueBookKeys(changeSet.rebuildRequired.map((entry) => entry.bookKey)),
  };
}

export async function finalizeReadyRun(options: FinalizeReadyRunOptions): Promise<FinalizeWorkflowRunResult> {
  await assertReadyCurationCandidateUnchanged(options.workspaceRoot, options.run.runId);
  const { workspaceRoot, run, deps, rename } = options;
  const rewrittenBookKeys = options.rewrittenBookKeys ?? options.allBookKeys;
  const runOwnRoot = join(resolve(workspaceRoot), `.work/collections/${run.runId}`);
  const authorityRoot = resolve(workspaceRoot);
  // Every reference to "the target route" below must distinguish two keys once a Rename is in
  // play: `run.targetRouteKey` is where this run's own *candidate* content actually lives on disk
  // (`resolveUpdateSkillConflictChoice` never mutates it), while `effectiveTargetRouteKey` is
  // where this publish must *promote* that content to. Without a rename they are identical.
  const effectiveTargetRouteKey = rename?.newRouteKey ?? run.targetRouteKey;

  let topology: LockedWorkflowTopology | null = null;
  let capturedForReport: { readonly result: BuildCandidateResult; readonly inputSnapshotHash: string } | null = null;

  return finalizeWorkflowRun({
    workspaceRoot,
    runId: run.runId,
    prepareLockedPublication: async (currentRun) => {
      topology = await discoverLockedWorkflowTopology({
        workspaceRoot,
        authorityRoot,
        runOwnRoot,
        run: currentRun,
        effectiveTargetRouteKey,
        allBookKeys: options.allBookKeys,
        rewrittenBookKeys,
        ...(rename ? { rename } : {}),
        ...(options.getCurrentParserFingerprint ? { getCurrentParserFingerprint: options.getCurrentParserFingerprint } : {}),
      });
      return {
        nonReceiptTargets: topology.nonReceiptTargets,
        changeSummary: topology.changeSummary,
        receiptRouteKey: effectiveTargetRouteKey,
        bookKeys: topology.finalBookKeys,
      };
    },
    checkFresh: async (currentRun) => {
      if (currentRun.curationScope !== "view_guides") return null;
      try {
        await assertGuideAuthoritySnapshotUnchanged(resolve(workspaceRoot), currentRun);
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
    checkNoChanges: async (currentRun) =>
      currentRun.status === "ready_to_publish"
        ? detectNoChangeResult(workspaceRoot, currentRun, options.getCurrentParserFingerprint)
        : null,
    ...(options.onStep ? { onStep: options.onStep } : {}),
    writeNonReceiptCandidateFiles: async (candidateRoot) => {
      if (!topology) throw new Error("workflow publication topology was not discovered under lock");
      const { allDeclaredRouteKeys, collectionIdByRoute, skillRelativePathByRoute, bookKeysByRoute } = topology;
      // Target route: books from this run's own candidate (falling back to authority per-book),
      // collection curation from the run's own candidate (falling back to authority wholesale for
      // a pure rename, whose .work/.../curation/ is never populated at all).
      for (const bookKey of options.allBookKeys) {
        await copyPreferringSource(
          join(runOwnRoot, "compiled/books", bookKey),
          join(authorityRoot, COMPILED_BOOKS_DIR, bookKey),
          join(candidateRoot, "compiled/books", bookKey),
        );
        await copyPreferringSource(
          join(runOwnRoot, "curation/books", bookKey),
          join(authorityRoot, CURATION_BOOKS_DIR, bookKey),
          join(candidateRoot, "curation/books", bookKey),
        );
      }
      // Source is always keyed by the pre-rename `run.targetRouteKey` (where the candidate — seeded
      // or Rename-applied — actually lives); destination is `effectiveTargetRouteKey` (identical to
      // the source key when this isn't a Rename).
      await copyPreferringSource(
        join(runOwnRoot, "curation/collections", run.targetRouteKey),
        join(authorityRoot, CURATION_COLLECTIONS_DIR, run.targetRouteKey),
        join(candidateRoot, "curation/collections", effectiveTargetRouteKey),
      );

      // Every other route starts as an authority byte snapshot. The publication-only bridge below
      // may temporarily normalize legacy v3 parser metadata so today's strict builder can consume
      // it, but every transaction target is restored before candidate promotion.
      for (const routeKey of allDeclaredRouteKeys) {
        if (routeKey === effectiveTargetRouteKey) continue;
        for (const bookKey of bookKeysByRoute.get(routeKey)!) {
          if (!(await pathExists(join(candidateRoot, "compiled/books", bookKey)))) {
            await cp(join(authorityRoot, COMPILED_BOOKS_DIR, bookKey), join(candidateRoot, "compiled/books", bookKey), {
              recursive: true,
            });
          }
          if (!(await pathExists(join(candidateRoot, "curation/books", bookKey)))) {
            await cp(join(authorityRoot, CURATION_BOOKS_DIR, bookKey), join(candidateRoot, "curation/books", bookKey), {
              recursive: true,
            });
          }
        }
        await cp(
          join(authorityRoot, CURATION_COLLECTIONS_DIR, routeKey),
          join(candidateRoot, "curation/collections", routeKey),
          { recursive: true },
        );
        await cp(
          join(authorityRoot, COMPILED_COLLECTIONS_DIR, collectionIdByRoute.get(routeKey)!),
          join(candidateRoot, "compiled/collections", collectionIdByRoute.get(routeKey)!),
          { recursive: true },
        );
      }
      // Every candidate compiled/curation byte is assembled at this point — the fault-injection
      // matrix's stand-in for "a crash mid Web build" (see gate-4.test.ts's fault-injection
      // describe block): nothing has touched the transaction's own journal/promote machinery yet,
      // so a fault here must leave authority completely untouched and simply discard this attempt's
      // never-activated candidate on the next `recoverPublication` (called at the very top of
      // `publishWorkflowCandidateWithReceipt`, before this callback ever runs again).
      await options.onStep?.("candidate-content-assembled");

      // A targeted publish still rebuilds the portable output for every declared Collection. Some
      // carried-through authority may predate the v4 Book Package cutover even though this run's
      // own books were freshly parsed as v4. Upgrade only the transaction's private copy so the
      // strict loader can validate/rebuild it; source manifests are transaction targets, so their
      // original bytes are restored immediately after the builder has consumed the staged view.
      const carriedLegacyBridge = await stageCarriedLegacyAuthorityForPublication(
        candidateRoot,
        allDeclaredRouteKeys
          .filter((routeKey) => routeKey !== effectiveTargetRouteKey)
          .map((routeKey) => ({
            routeKey,
            collectionId: collectionIdByRoute.get(routeKey)!,
            bookKeys: bookKeysByRoute.get(routeKey)!,
          })),
      );
      const targetBookKeys = new Set(bookKeysByRoute.get(effectiveTargetRouteKey)!);
      const unsealedCarriedLegacyRouteKeys = new Set<string>();
      for (const routeKey of carriedLegacyBridge.legacyRouteKeys) {
        const carriedBookKeys = bookKeysByRoute.get(routeKey)!;
        if (carriedBookKeys.length <= 1) continue;
        if (carriedBookKeys.some((bookKey) => targetBookKeys.has(bookKey))) continue;
        const relativeLockPath = join(CURATION_COLLECTIONS_DIR, routeKey, CONNECTION_CLOSURE_LOCK_FILENAME);
        if (!(await pathExists(join(authorityRoot, relativeLockPath))) &&
            !(await pathExists(join(candidateRoot, relativeLockPath)))) {
          unsealedCarriedLegacyRouteKeys.add(routeKey);
        }
      }

      const anchorResolverFingerprint = await deps.getAnchorResolverFingerprint(workspaceRoot);
      const reader = createFilesystemReader(workspaceRoot);
      const collectionInputs: BuildCandidateCollectionInput[] = [];
      const loadedForPortableScan: LoadedCuration[] = [];

      for (const routeKey of allDeclaredRouteKeys) {
        const loaded = await loadCandidateCuration(candidateRoot, routeKey, { anchorResolverFingerprint });
        loadedForPortableScan.push(loaded);
        const original = curationToCompileInput(loaded);
        const plan = buildIsolationPlan(original);
        const projected = projectCompileInput(original, plan);
        const mode: "normal" | "degraded" = loaded.isolatedSourceRefs.length > 0 ? "degraded" : "normal";
        // Non-target routes are copied byte-for-byte from authority into this transaction. Their
        // Gate 1 artifacts are not part of this workflow's change set, so requiring a legacy
        // assessment/report for every carried-through Collection can block an otherwise valid
        // targeted Agent publication.
        if (routeKey === effectiveTargetRouteKey && !hasCompleteAgentPromotionCommitments(loaded)) {
          await deps.assertGate1PassedForPublish(workspaceRoot, loaded, projected, mode, reader);
        }
        const previousIdentity = await loadAuthoritativeIdentity(workspaceRoot, original, { reader });

        const sourceManifest =
          routeKey === effectiveTargetRouteKey
            ? await (async () => {
                if (run.curationScope === "view_guides") {
                  const manifest = publicationSourceManifestSchema.parse(
                    JSON.parse(
                      await readFile(
                        join(authorityRoot, COMPILED_COLLECTIONS_DIR, run.targetCollectionId, "source-manifest.json"),
                        "utf8",
                      ),
                    ),
                  );
                  await writeJson(join(candidateRoot, "compiled/collections", run.targetCollectionId, "source-manifest.json"), manifest);
                  return manifest;
                }
                const manifest = await buildMechanicalSourceManifest(
                  join(candidateRoot, "compiled"),
                  run.targetCollectionId,
                  options.sourceInputs,
                  run.inputSnapshot.files,
                  options.allBookKeys,
                  anchorResolverFingerprint,
                );
                await writeJson(join(candidateRoot, "compiled/collections", run.targetCollectionId, "source-manifest.json"), manifest);
                return manifest;
              })()
            : publicationSourceManifestSchema.parse(
                JSON.parse(
                  await readFile(
                    join(candidateRoot, "compiled/collections", collectionIdByRoute.get(routeKey)!, "source-manifest.json"),
                    "utf8",
                  ),
                ),
              );

        let promotionFinalizations: BuildCandidateCollectionInput["promotionFinalizations"];
        if (routeKey === effectiveTargetRouteKey) {
          const lock = parseCurationLock(await readFile(join(candidateRoot, "curation/collections", effectiveTargetRouteKey, "curation.lock.json"), "utf8"));
          const publicationCollection = collectionCurationSchema.parse(parseYaml(await readFile(
            join(candidateRoot, CURATION_COLLECTIONS_DIR, effectiveTargetRouteKey, "collection.yaml"),
            "utf8",
          )));
          const authorityCollectionBookKeys = new Set(await readFile(
            join(authorityRoot, CURATION_COLLECTIONS_DIR, run.targetRouteKey, "collection.yaml"),
            "utf8",
          ).then((raw) => collectionCurationSchema.parse(parseYaml(raw)).bookKeys)
            .catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? [] : Promise.reject(error)));
          const changedBookKeys: string[] = [];
          for (const bookKey of publicationCollection.bookKeys) {
            const candidateBytes = await readFile(join(candidateRoot, CURATION_BOOKS_DIR, bookKey, "book-map.yaml"));
            const authorityBytes = await readFile(join(authorityRoot, CURATION_BOOKS_DIR, bookKey, "book-map.yaml")).catch(
              (error: NodeJS.ErrnoException) => error.code === "ENOENT" ? null : Promise.reject(error),
            );
            if (!authorityCollectionBookKeys.has(bookKey) || authorityBytes === null || !candidateBytes.equals(authorityBytes)) changedBookKeys.push(bookKey);
          }
          if (changedBookKeys.length > 0) {
            const commitmentsByBook = new Map(lock.promotionCommitments.map((commitment) => [commitment.bookKey, commitment]));
            const expected = [...changedBookKeys].sort();
            const missing = expected.filter((bookKey) => !commitmentsByBook.has(bookKey));
            if (commitmentsByBook.size !== lock.promotionCommitments.length || missing.length > 0) {
              const actual = [...commitmentsByBook.keys()].sort();
              throw new Error(`Book Map publication delta 必须逐书绑定唯一 promotion commitment：expected=${expected.join(",")} actual=${actual.join(",")}`);
            }
            const entries = await Promise.all(changedBookKeys.map(async (bookKey) => {
              const commitment = commitmentsByBook.get(bookKey)!;
              const receipt = parsePromotionFinalizationReceipt(await readFile(
                join(runOwnRoot, "agent-curation/candidates/promotion-finalizations", `${commitment.bookKey}.json`),
                "utf8",
              ));
              if (receipt.receiptHash !== commitment.finalizationReceiptHash ||
                  receipt.assessmentSetHash !== commitment.assessmentSetHash ||
                  receipt.bookMapHash !== commitment.bookMapHash ||
                  receipt.digestSetHash !== commitment.digestSetHash) {
                throw new Error(`promotion finalization 与 curation lock 不一致：${commitment.bookKey}`);
              }
              return [commitment.bookKey, receipt] as const;
            }));
            promotionFinalizations = Object.fromEntries(entries);
          }
        }
        collectionInputs.push({
          original,
          skillRelativePath: skillRelativePathByRoute.get(routeKey)!,
          previousIdentity,
          sourceManifest,
          ...(promotionFinalizations ? { promotionFinalizations } : {}),
        });
      }
      const portableAuthorityDocuments = collectPortableAuthorityDocuments(loadedForPortableScan);

      await options.prepareWebAssets?.();
      const webAssets = await captureWebAssetInventory(join(authorityRoot, "packages/web/dist"));
      // The fault-injection matrix's stand-in for "a crash mid artifact scan": the Web build's own
      // asset inventory has just been walked and validated (web-assets.ts), still strictly before
      // any transaction machinery runs — same untouched-authority guarantee as above.
      await options.onStep?.("web-assets-scanned");
      let result: Awaited<ReturnType<typeof buildPublicationCandidate>>;
      try {
        result = await buildPublicationCandidate(collectionInputs, {
          candidateRoot,
          portableAuthorityDocuments,
          webAssets,
          portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
          // The builder first writes current-schema manifests from its normalized in-memory
          // inputs. Restore the carried authority bytes only after those writes, but before its
          // security scan, so scan/report/hash/promotion all observe one identical final tree.
          finalizeCandidateTreeBeforeScan: carriedLegacyBridge.restoreTransactionTargets,
        });
      } finally {
        // Idempotent fallback for failures before candidate-tree finalization. Such a candidate is
        // never promoted, but keeping its transaction targets at authority bytes makes retries and
        // forensic inspection unambiguous.
        await carriedLegacyBridge.restoreTransactionTargets();
      }
      if (result.status === "blocked") {
        const reason =
          result.scanReport.blockingFindingCount > 0
            ? `安全扫描发现 ${result.scanReport.blockingFindingCount} 个 blocking finding`
            : "release gate 判定为 blocked";
        throw new ReleaseBlockedError(`发布被阻断：${reason}`);
      }
      for (const loaded of loadedForPortableScan) {
        if (loaded.routeKey === effectiveTargetRouteKey) continue;
        assertBookMapRetrievalQuality(new Map(loaded.books.map((book) => [book.manifest.bookKey, book.bookMap])));
        // During the one-way v3→v4 rollout, two disjoint multi-book Collections can both be ready
        // to publish while neither legacy authority tree has the newly introduced closure lock.
        // Requiring every carried route to be sealed makes either publication depend on the other
        // going first. Only an unchanged, wholly-v3, disjoint carried route may cross this bridge;
        // the active target still regenerates and validates its lock from this run's receipt below.
        const profile = loaded.curationLock?.descriptor.profile;
        if (!profile) throw new Error(`carried workflow Collection 缺少有效 curation profile：${loaded.routeKey}`);
        const isLegacyUnsealed = unsealedCarriedLegacyRouteKeys.has(loaded.routeKey);
        const connections = isLegacyUnsealed
          ? null
          : await validatePublicationCandidateConnections(candidateRoot, loaded.routeKey);
        const facts = computeQualityFacts(await collectLoadedQualityInputs({
          loaded,
          profile,
          connections,
          processAudit: null,
        }));
        if (isLegacyUnsealed) assertLegacyUnsealedCarriedQualityFactsPass(facts);
        else assertQualityFactsPass(facts);
      }
      const candidateCollection = await readCandidateCollection(candidateRoot, effectiveTargetRouteKey);
      await validateCandidateBookMaps(candidateRoot, effectiveTargetRouteKey);
      const candidateBookMaps = await readCandidateBookMaps(candidateRoot, candidateCollection.bookKeys);
      assertBookMapRetrievalQuality(new Map(candidateBookMaps.map((entry) => [entry.bookKey, entry.bookMap])));
      const closure = await preparePublicationCandidateConnectionClosure({
        candidateRoot,
        routeKey: effectiveTargetRouteKey,
        authorityRouteKey: run.targetRouteKey,
        runRoot: runOwnRoot,
        authorityRoot,
      });
      if (closure?.kind === "regenerated") {
        await writeConnectionClosureLock(candidateRoot, effectiveTargetRouteKey, closure.lock);
      }
      await assertFinalCandidateConnectionClosurePriorsFresh({
        candidateRoot,
        routes: await Promise.all(allDeclaredRouteKeys
          .filter((routeKey) => !unsealedCarriedLegacyRouteKeys.has(routeKey))
          .map(async (routeKey) => ({
          routeKey,
          collection: await readCandidateCollection(candidateRoot, routeKey),
          }))),
      });
      const finalLock = parseCurationLock(await readFile(
        join(candidateRoot, CURATION_COLLECTIONS_DIR, effectiveTargetRouteKey, "curation.lock.json"),
        "utf8",
      ));
      const finalQualityFacts = computeQualityFacts(await collectQualityInputs({
        mode: "publication_candidate",
        candidateRoot,
        routeKey: effectiveTargetRouteKey,
        authorityRouteKey: run.targetRouteKey,
        profile: finalLock.descriptor.profile,
        runRoot: runOwnRoot,
      }));
      assertQualityFactsPass(finalQualityFacts);
      const qualityReviewPath = join(runOwnRoot, "agent-curation/candidates/quality-review.json");
      const review = qualityReviewSchema.parse(JSON.parse(await readFile(qualityReviewPath, "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") throw new Error("workflow publication 缺少 mandatory quality-review.json", { cause: error });
          throw error;
        },
      )));
      validateQualityReview(review, finalLock.descriptor.profile, finalQualityFacts);
      capturedForReport = {
        result,
        inputSnapshotHash: hashCanonical({ runId: run.runId, changeSetHash: run.changeSetHash }),
      };
    },
    buildReport: async (outputManifestHash) => {
      if (!capturedForReport) throw new Error("finalizeReadyRun: internal error — no captured build result");
      const report = buildPublicationReport(
        {
          status: capturedForReport.result.status,
          collections: capturedForReport.result.collections,
          excerptBudget: capturedForReport.result.excerptBudget,
          securityScan: capturedForReport.result.scanReport,
          inputSnapshotHash: capturedForReport.inputSnapshotHash,
          outputManifestHash,
          portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
        },
        {
          ...(deps.clock ? { clock: deps.clock } : {}),
          ...(deps.runtimeVersions ? { runtimeVersions: deps.runtimeVersions } : {}),
        },
      );
      return { bytes: canonicalJsonFile(report), publicationFingerprint: report.publicationFingerprint };
    },
    ...(deps.clock ? { clock: deps.clock } : {}),
  });
}
