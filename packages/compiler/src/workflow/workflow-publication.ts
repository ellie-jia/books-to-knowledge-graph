import { cp, lstat, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  agentCurationProgressSchema,
  collectionCurationSchema,
  connectionDispositionReceiptSchema,
  publicationSourceManifestSchema,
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
import { assertConnectionDispositionPriorAuthoritySnapshot, assertConnectionDispositionReceiptHash, connectionDispositionRelativePath } from "../agent-curation/connection-disposition.js";
import { loadRelevantPriorConnectionsUnderPublicationLock } from "../agent-curation/prior-connections.js";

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

function inferFormat(sourceFile: string): string {
  const dot = sourceFile.lastIndexOf(".");
  return dot >= 0 ? sourceFile.slice(dot + 1).toLowerCase() : "";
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
        readonly sourceGranularity: string;
        readonly traceabilityStatus: string;
        readonly parserDescriptor: { readonly parserCodeVersion: string; readonly parserConfigHash: string };
        readonly parserFingerprint: string;
      };
    }),
  );
  const descriptor = manifests[0]!.parserDescriptor;
  const now = new Date().toISOString();
  const sourceByBookKey = new Map(
    sourceFiles
      .filter((file): file is typeof file & { readonly bookKey: string } => file.bookKey !== null)
      .map((file) => [file.bookKey, file] as const),
  );
  const sourceBySha = new Map(sourceFiles.map((file) => [file.sha256, file] as const));
  return publicationSourceManifestSchema.parse({
    collectionId,
    sourceInputs: [...new Set(sourceInputs)],
    parserVersion: descriptor.parserCodeVersion,
    parserConfigHash: descriptor.parserConfigHash,
    parserFingerprint: manifests[0]!.parserFingerprint,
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
          format: inferFormat(source.relativePath),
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
  /** Fault-injection hook forwarded verbatim to `finalizeWorkflowRun`/`commitPublicationTransactionSafely` — see `publication/transaction.ts`'s `TransactionStepHook` for the exact step labels. Production callers never pass one. */
  readonly onStep?: TransactionStepHook;
};

/**
 * The connections stage reads authoritative prior relations before writing its receipt. Re-read
 * that authority while the final publication lock is held so a late authority edit cannot be
 * silently published against a stale disposition closure.
 */
export async function assertConnectionDispositionAuthoritySnapshot(
  workspaceRoot: string,
  run: Pick<Extract<WorkflowRun, { status: "ready_to_publish" }>, "runId">,
  allBookKeys: readonly string[],
): Promise<void> {
  const runRoot = join(resolve(workspaceRoot), `.work/collections/${run.runId}`);
  const progressPath = join(runRoot, "agent-curation/progress.json");
  if (!(await pathExists(progressPath))) return;
  const progress = agentCurationProgressSchema.parse(JSON.parse(await readFile(progressPath, "utf8")));
  if (!progress.requiredStages.includes("connections")) return;
  const receiptPath = resolve(workspaceRoot, connectionDispositionRelativePath(run.runId));
  const receipt = connectionDispositionReceiptSchema.parse(JSON.parse(await readFile(receiptPath, "utf8")));
  assertConnectionDispositionReceiptHash(receipt);

  const authorityCollectionsRoot = join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR);
  let priorAuthoritySnapshotHash = hashCanonical([]);
  try {
    const authorityInfo = await lstat(authorityCollectionsRoot);
    if (authorityInfo.isSymbolicLink() || !authorityInfo.isDirectory()) throw new Error(`权威 collections 目录非法：${authorityCollectionsRoot}`);
    priorAuthoritySnapshotHash = (await loadRelevantPriorConnectionsUnderPublicationLock(workspaceRoot, allBookKeys)).priorAuthoritySnapshotHash;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  assertConnectionDispositionPriorAuthoritySnapshot(receipt, priorAuthoritySnapshotHash);
}

async function readCollectionSkillFields(
  candidateOrAuthorityCollectionsRoot: string,
  routeKey: string,
): Promise<{ readonly skillOutputPath: string; readonly skill_name: string; readonly bookKeys: readonly string[] }> {
  const raw = await readFile(join(candidateOrAuthorityCollectionsRoot, routeKey, "collection.yaml"), "utf8");
  return parseYaml(raw) as { skillOutputPath: string; skill_name: string; bookKeys: readonly string[] };
}

async function detectNoChangeResult(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "ready_to_publish" }>,
) {
  if (run.operation !== "update" || run.skillConflictChoice?.kind !== "update_fold_in") return null;
  if (run.bookKeyAssignment !== null || run.removalDecision !== null) return null;

  const root = resolve(workspaceRoot);
  const rebuild = JSON.parse(
    await readFile(join(root, `.work/collections/${run.runId}/rebuild-book-keys.json`), "utf8"),
  ) as { readonly rebuildBookKeys?: unknown };
  if (!Array.isArray(rebuild.rebuildBookKeys) || rebuild.rebuildBookKeys.length > 0) return null;

  const manifest = publicationSourceManifestSchema.parse(
    JSON.parse(
      await readFile(join(root, COMPILED_COLLECTIONS_DIR, run.targetCollectionId, "source-manifest.json"), "utf8"),
    ),
  );
  if (JSON.stringify(manifest.sourceInputs) !== JSON.stringify(run.inputSnapshot.sourceInputs)) return null;
  const authorityByPath = new Map(manifest.files.map((file) => [file.relativePath, file] as const));
  if (
    authorityByPath.size !== run.inputSnapshot.files.length ||
    run.inputSnapshot.files.some((file) => {
      const authority = authorityByPath.get(file.relativePath);
      return authority === undefined || authority.sha256 !== file.sha256 || authority.bookKey !== file.bookKey;
    })
  ) {
    return null;
  }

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
  const { changeSet } = await recomputeAndVerifyChangeSet(workspaceRoot, run);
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

  const runHasCollectionCuration = await pathExists(
    join(runOwnRoot, "curation/collections", run.targetRouteKey, "collection.yaml"),
  );

  // `dist` is a single atomic tree (`kind: "dist"`, one whole-directory target — see
  // computeWorkflowTransactionTargets), not scoped per Collection: finalizing *this* run must
  // reconstruct every currently-declared Collection's content, or committing it would silently
  // wipe out every other Collection's already-published dist/ output. Every route other than the
  // target is carried through unchanged, straight from authority. A Rename's old route is still
  // physically present in authority until this same transaction tombstones it — substitute it for
  // the new route name up front so every route-keyed computation below already reasons in terms of
  // where content is going, not where it currently, soon-to-be-obsolete, sits.
  let authorityCollectionEntries: import("node:fs").Dirent[] = [];
  try {
    authorityCollectionEntries = await readdir(join(authorityRoot, CURATION_COLLECTIONS_DIR), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const allDeclaredRouteKeys = [
    ...new Set([
      ...authorityCollectionEntries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .map((routeKey) => (rename && routeKey === rename.oldRouteKey ? rename.newRouteKey : routeKey)),
      effectiveTargetRouteKey,
    ]),
  ].sort();

  const fieldsByRoute = new Map<string, { skillOutputPath: string; skill_name: string; bookKeys: readonly string[] }>();
  for (const routeKey of allDeclaredRouteKeys) {
    const isTargetRoute = routeKey === effectiveTargetRouteKey;
    const collectionsRoot =
      isTargetRoute && runHasCollectionCuration
        ? join(runOwnRoot, "curation/collections")
        : join(authorityRoot, CURATION_COLLECTIONS_DIR);
    // The on-disk directory name to *read* from: this run's own candidate (when present) is always
    // keyed by the pre-rename `run.targetRouteKey`; every other route (including a Rename's own new
    // route, which never existed in authority) reads straight from authority under its own name.
    const readRouteKey = isTargetRoute && runHasCollectionCuration ? run.targetRouteKey : routeKey;
    fieldsByRoute.set(routeKey, await readCollectionSkillFields(collectionsRoot, readRouteKey));
  }

  const collectionIdByRoute = new Map<string, string>([[effectiveTargetRouteKey, run.targetCollectionId]]);
  const skillRelativePathByRoute = new Map<string, string>();
  for (const routeKey of allDeclaredRouteKeys) {
    if (routeKey !== effectiveTargetRouteKey) {
      const raw = await readFile(join(authorityRoot, CURATION_COLLECTIONS_DIR, routeKey, "collection.yaml"), "utf8");
      collectionIdByRoute.set(routeKey, (parseYaml(raw) as { id: string }).id);
    }
    const fields = fieldsByRoute.get(routeKey)!;
    const target = await resolveSkillDestination(workspaceRoot, fields.skillOutputPath, fields.skill_name);
    skillRelativePathByRoute.set(routeKey, target.relativePath);
  }
  const bookKeysByRoute = (routeKey: string): readonly string[] =>
    routeKey === effectiveTargetRouteKey ? options.allBookKeys : fieldsByRoute.get(routeKey)!.bookKeys;

  const nonReceiptTargets = [
    ...computeWorkflowTransactionTargets(
      allDeclaredRouteKeys.map((routeKey) => ({
        routeKey,
        collectionId: collectionIdByRoute.get(routeKey)!,
        bookKeys: bookKeysByRoute(routeKey),
        skillRelativePath: skillRelativePathByRoute.get(routeKey)!,
      })),
      rewrittenBookKeys,
    ),
  ];

  // A `build` run choosing Rename never had anything published under its own pre-rename route —
  // `run.targetRouteKey` was only ever a proposal, never realized in authority — so there is
  // nothing to tombstone; this is its very first publish, straight under the renamed identity. An
  // `update` run's Rename, by contrast, always renames an already-published route/Skill, which
  // this block tombstones in the same transaction that promotes the new ones.
  if (rename && (await pathExists(join(authorityRoot, CURATION_COLLECTIONS_DIR, rename.oldRouteKey, "collection.yaml")))) {
    // The old route's Skill destination must be read from *authority*'s still-unrenamed
    // collection.yaml — by this point `fieldsByRoute`/`skillRelativePathByRoute` only ever know
    // about the *new* route, never the old one being superseded.
    const oldFieldsRaw = await readFile(
      join(authorityRoot, CURATION_COLLECTIONS_DIR, rename.oldRouteKey, "collection.yaml"),
      "utf8",
    );
    const oldFields = parseYaml(oldFieldsRaw) as { skillOutputPath: string; skill_name: string };
    const oldSkillTarget = await resolveSkillDestination(workspaceRoot, oldFields.skillOutputPath, oldFields.skill_name);
    nonReceiptTargets.push(
      ...computeWorkflowTombstoneTargets([
        { kind: "collection-curation", routeKey: rename.oldRouteKey },
        { kind: "skill", skillRelativePath: oldSkillTarget.relativePath },
      ]),
    );
  }

  let capturedForReport: { readonly result: BuildCandidateResult; readonly inputSnapshotHash: string } | null = null;

  const changeSummary = await deriveChangeSummary(workspaceRoot, run);

  return finalizeWorkflowRun({
    workspaceRoot,
    runId: run.runId,
    nonReceiptTargets,
    changeSummary,
    checkFresh: async (currentRun) => {
      if (currentRun.curationScope !== "view_guides") return null;
      try {
        await assertGuideAuthoritySnapshotUnchanged(resolve(workspaceRoot), currentRun);
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
    receiptRouteKey: effectiveTargetRouteKey,
    checkNoChanges: async (currentRun) =>
      currentRun.status === "ready_to_publish" ? detectNoChangeResult(workspaceRoot, currentRun) : null,
    ...(options.onStep ? { onStep: options.onStep } : {}),
    writeNonReceiptCandidateFiles: async (candidateRoot) => {
      await assertConnectionDispositionAuthoritySnapshot(workspaceRoot, run, options.allBookKeys);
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

      // Every other route: entirely unchanged, straight from authority — including its own
      // already-correct source-manifest.json, never mechanically rebuilt.
      for (const routeKey of allDeclaredRouteKeys) {
        if (routeKey === effectiveTargetRouteKey) continue;
        for (const bookKey of bookKeysByRoute(routeKey)) {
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
          const progressPath = join(runOwnRoot, "agent-curation/progress.json");
          const usesPromotionFinalization = await pathExists(progressPath) && agentCurationProgressSchema.parse(
            JSON.parse(await readFile(progressPath, "utf8")),
          ).requiredStages.includes("book-maps");
          if (usesPromotionFinalization) {
            if (lock.promotionCommitments.length === 0) throw new Error("book-maps stage 已完成，但 curation lock 没有 promotion commitments");
            const entries = await Promise.all(lock.promotionCommitments.map(async (commitment) => {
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
      const result = await buildPublicationCandidate(collectionInputs, {
        candidateRoot,
        portableAuthorityDocuments,
        webAssets,
        portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
      });
      if (result.status === "blocked") {
        const reason =
          result.scanReport.blockingFindingCount > 0
            ? `安全扫描发现 ${result.scanReport.blockingFindingCount} 个 blocking finding`
            : "release gate 判定为 blocked";
        throw new ReleaseBlockedError(`发布被阻断：${reason}`);
      }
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
