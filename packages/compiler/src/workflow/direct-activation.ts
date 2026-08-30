import { dirname, join, resolve } from "node:path";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import {
  collectionBuildManifestSchema,
  bookMapSchema,
  chapterDigestCurationSchema,
  collectionCurationSchema,
  promotionAssessmentFileSchema,
  viewIndexSchema,
  type ConnectionClosureLock,
  type CollectionBuildManifest,
  type GenerationDecision,
  type WorkflowRun,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import type { CompileInput } from "../compile-input.js";
import { curationToCompileInput } from "../compile-input.js";
import { buildChapterDigestOutputs } from "../emit-chapter-digests.js";
import { buildDistIndexFromSummaries, type DistIndexCollectionSummary } from "../emit-dist-index.js";
import { hashCanonical } from "../fingerprint.js";
import { loadCandidateCuration, readBookPackageFiles } from "../curation/load-curation.js";
import { buildIdentityCandidates, loadAuthoritativeIdentity, type Authoritative, type BookPromotionFinalization, type IdentityCandidates } from "../identity-ledger.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR } from "../paths.js";
import { buildCollectionRuntime, type CollectionRuntimeBuild } from "../collection-storage/build-runtime.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { validateOutputs } from "../validate-outputs.js";
import { withWorkspaceWriteLock } from "../activation/workspace-lock.js";
import { writeAll, type OutputFile } from "../write-outputs.js";
import {
  beginActivation,
  recoverActivation,
  runActivationSafely,
  sealActivationCandidate,
  type ActivationTarget,
} from "../activation/transaction.js";
import { materializeActivationCandidate } from "../collection-storage/materialize-current.js";
import { listActiveCollectionContexts, type ActiveCollectionContext } from "../collection-storage/active-collection.js";
import { sealBuild } from "../collection-storage/sealed-build.js";
import { ingestSourcePackage, treeHash, type OccurrenceDiagnosticsReference } from "../collection-storage/source-library.js";
import { casAdvanceRun, readRun } from "./run-store.js";
import { stringify as stringifyYaml } from "yaml";
import { parse as parseYaml } from "yaml";
import {
  assertPromotionFinalizationReceiptBindings,
  loadPromotionFinalizationSourceDigests,
  parsePromotionFinalizationReceipt,
} from "../agent-curation/finalize-promotions.js";
import { loadStageCandidateInputs } from "../agent-curation/candidate-validation.js";
import { validateStageCandidateConnections } from "../agent-curation/connection-validation.js";
import { loadPriorAuthoritySnapshot } from "../agent-curation/prior-authority-snapshot.js";
import { loadRelevantPriorConnectionsFromSnapshot } from "../agent-curation/prior-connections.js";
import {
  rebaseConnectionClosureLock,
  replayInventoryConnectionClosureLock,
  writeInventoryConnectionClosureLock,
} from "../agent-curation/connection-closure-lock.js";
import { createFilesystemReader, readStableAuthorityText } from "../authority/reader.js";
import type { PriorAuthoritySnapshot } from "../agent-curation/prior-authority-snapshot.js";

export class DirectActivationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DirectActivationError";
  }
}

export type DirectActivationTestHooks = {
  readonly afterActivationCommitted?: () => void | Promise<void>;
  readonly beforeRunCas?: () => void | Promise<void>;
};

export type CompleteDirectBuildParams = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly anchorResolverFingerprint: string;
  /** From the run's own `generationDecision` — resolved once, by the caller, into a real target. */
  readonly skillOutputPath: string;
  readonly skillName: string;
  /**
   * Overrides the run's own persisted `generationDecision` on the terminal `completed` write.
   * Omit when the run already carries one (every path reaching `awaiting_curation` sets it on
   * that same transition); pass it when this call is itself the first write to record it — e.g.
   * `resolveGenerationConfirmation`'s no-semantic-change fast path, which used to fold "record the
   * decision" and "advance to terminal" into one `casAdvanceRun` call before direct activation
   * replaced the second half of that.
   */
  readonly generationDecision?: GenerationDecision;
  /**
   * Overrides the route key this build activates under. Omit when the run's own `targetRouteKey`
   * is already final; pass the resolved value for a first-activation rename — `targetRouteKey` is
   * derived once from the *originally proposed* skill name (build-coordinator.ts) and never
   * mutated by a later skill-conflict "rename" choice, so a caller that applied a rename to the
   * candidate curation (`applyRenameToCandidateCuration`) must also redirect activation here or
   * this build would seal and activate under the stale pre-rename route while the Skill installs
   * under the new one. The candidate curation directory itself is still located via the run's own
   * `targetRouteKey` (a rename updates that directory's content, not its path).
   */
  readonly targetRouteKey?: string;
  /**
   * The one-time legacy identity seed a pre-isolation Collection's very first isolated build reads
   * instead of `loadAuthoritativeIdentity`'s own (empty, on a first activation) result — see
   * `migration/import-legacy-seeds.ts`, the only intended caller. Omit for every ordinary build or
   * update; a Collection that has already been activated once must never receive this, since its
   * real baseline is now whatever `current.json`'s own `buildId` names, not the legacy tree.
   */
  readonly legacyIdentitySeed?: Authoritative;
  readonly clock?: () => string;
  /** Deterministic crash-window injection used only by direct-activation recovery tests. */
  readonly testHooks?: DirectActivationTestHooks;
};

export type CompleteDirectBuildResult = {
  readonly outcome: "completed";
  readonly run: WorkflowRun;
  readonly buildId: string;
};

export async function loadDirectBuildIdentityBaseline(
  workspaceRoot: string,
  input: CompileInput,
  legacyIdentitySeed?: Authoritative,
  predecessor?: { readonly collectionId: string; readonly routeKey: string },
): Promise<Authoritative> {
  const activeIdentity = await loadAuthoritativeIdentity(workspaceRoot, input, predecessor);
  if (legacyIdentitySeed && activeIdentity.collection) {
    throw new DirectActivationError("legacyIdentitySeed 仅允许 current.json 不存在的首次 isolated activation");
  }
  return legacyIdentitySeed ?? activeIdentity;
}

/** `.work/collections/<runId>/`, whose candidate contains complete curation and compiled trees. */
function runScopedRoot(workspaceRoot: string, candidateRoot: string): string {
  return join(resolve(workspaceRoot), dirname(candidateRoot));
}

/**
 * Candidate seeding is an explicit coordinator responsibility. Activation fails closed when any
 * package is absent; it never reaches into a predecessor or global namespace to repair a run.
 */
async function ensureCandidateBookPackagesPresent(
  runRoot: string,
  bookKeys: readonly string[],
): Promise<void> {
  for (const bookKey of bookKeys) {
    const candidateDir = join(runRoot, "compiled", "books", bookKey);
    const hasCandidate = await readFile(join(candidateDir, "manifest.json"), "utf8").then(
      () => true,
      () => false,
    );
    if (!hasCandidate) throw new DirectActivationError(`${bookKey} 缺少 run-private Book Package；candidate 必须完整 seed`);
  }
}

async function loadRunPromotionFinalizations(
  runRoot: string,
  compileInput: CompileInput,
): Promise<Readonly<Record<string, BookPromotionFinalization>>> {
  const finalizationRoot = join(runRoot, "agent-curation", "candidates", "promotion-finalizations");
  const names = await readdir(finalizationRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const byBook = new Map(compileInput.books.map((book) => [book.manifest.bookKey, book]));
  const assessmentRoot = join(runRoot, "agent-curation", "candidates", "promotion-assessments");
  const assessedBookKeys = (await readdir(assessmentRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  }))
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .filter((bookKey) => byBook.has(bookKey));
  const receiptNames = new Set(names.filter((entry) => entry.endsWith(".json")));
  for (const bookKey of assessedBookKeys) {
    if (!receiptNames.has(`${bookKey}.json`)) {
      throw new DirectActivationError(`${bookKey} 有 promotion assessment 但缺少 run-bound finalization receipt`);
    }
  }
  if (names.length === 0) return {};
  const result: Record<string, BookPromotionFinalization> = {};
  for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
    const receipt = parsePromotionFinalizationReceipt(await readFile(join(finalizationRoot, name), "utf8"));
    const book = byBook.get(receipt.bookKey);
    if (!book) continue; // Removed books have no ledger in the new active manifest.
    const assessment = promotionAssessmentFileSchema.parse(JSON.parse(await readFile(
      join(runRoot, "agent-curation", "candidates", "promotion-assessments", `${receipt.bookKey}.json`),
      "utf8",
    )));
    const projectedDigestRoot = join(runRoot, "curation", "books", receipt.bookKey, "chapter-digests");
    const digestNames = await readdir(projectedDigestRoot).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const projectedDigests = await Promise.all(digestNames.filter((entry) => entry.endsWith(".yaml")).sort().map(async (entry) =>
      chapterDigestCurationSchema.parse(parseYaml(await readFile(join(projectedDigestRoot, entry), "utf8"))),
    ));
    const sourceDigests = await loadPromotionFinalizationSourceDigests(runRoot, receipt.bookKey);
    assertPromotionFinalizationReceiptBindings(
      receipt,
      assessment,
      bookMapSchema.parse(book.bookMap),
      sourceDigests,
      projectedDigests,
    );
    if (result[receipt.bookKey]) throw new DirectActivationError(`重复的 promotion finalization：${receipt.bookKey}`);
    result[receipt.bookKey] = receipt;
  }
  return result;
}

async function resolveRunBoundConnectionClosure(
  workspaceRoot: string,
  runId: string,
  runRoot: string,
  curationRoot: string,
  routeKey: string,
): Promise<{ readonly lock: ConnectionClosureLock | null; readonly snapshot: PriorAuthoritySnapshot | null }> {
  const inputs = await loadStageCandidateInputs({ workspaceRoot, runCurationRoot: curationRoot, routeKey });
  if (inputs.collection.bookKeys.length <= 1) return { lock: null, snapshot: null };
  // Connections-stage preparation freezes this snapshot before the Agent sees any prior
  // authority. Activation must only replay those bytes; capturing here would move the boundary
  // and let a concurrent Collection activation alter the receipt's meaning.
  const snapshot = await loadPriorAuthoritySnapshot(workspaceRoot, runId);
  const priorConnections = loadRelevantPriorConnectionsFromSnapshot(snapshot, inputs.collection.bookKeys);
  const facts = await validateStageCandidateConnections({ stageInputs: inputs, runRoot, priorConnections, priorSnapshot: snapshot });
  if (!facts?.closureLock) throw new DirectActivationError("multi-book authority 缺少可重放的 connection closure lock");
  return { lock: facts.closureLock, snapshot };
}

export async function stageFinalConnectionClosure(
  authorityRoot: string,
  fromRouteKey: string,
  toRouteKey: string,
  bookCount: number,
  lock: ConnectionClosureLock | null,
): Promise<void> {
  const path = join(authorityRoot, "collections", toRouteKey, "connection-closure.lock.json");
  if (bookCount <= 1) {
    await rm(path, { force: true });
    return;
  }
  if (!lock) throw new DirectActivationError("multi-book final authority 缺少 connection closure lock");
  const rebased = rebaseConnectionClosureLock(lock, fromRouteKey, toRouteKey);
  await writeInventoryConnectionClosureLock(authorityRoot, toRouteKey, rebased);
  const filesystemReader = createFilesystemReader(authorityRoot);
  await replayInventoryConnectionClosureLock({
    root: authorityRoot,
    routeKey: toRouteKey,
    lock: rebased,
    reader: {
      list: (path) => filesystemReader.list(path.replace(/^curation\//u, "")),
      readText: (path) => filesystemReader.readText(path.replace(/^curation\//u, "")),
    },
  });
}

export async function assertRelevantPriorSnapshotCurrent(
  snapshot: PriorAuthoritySnapshot,
  contexts: readonly ActiveCollectionContext[],
  targetBookKeys: readonly string[],
): Promise<void> {
  const targetBooks = new Set(targetBookKeys);
  const currentRelevant = contexts.filter((context) => context.collection.bookKeys.some((key) => targetBooks.has(key)));
  const snapshotById = new Map(snapshot.entries.map((entry) => [entry.collectionId, entry]));
  for (const current of currentRelevant) {
    const entry = snapshotById.get(current.collection.id);
    if (!entry || current.build.buildId !== entry.buildId || current.build.manifestHash !== entry.manifestHash) {
      throw new DirectActivationError(`run-bound prior authority 已过期：${current.routeKey}`);
    }
    const paths = [
      `collections/${current.routeKey}/collection.yaml`,
      `collections/${current.routeKey}/connections.yaml`,
      `collections/${current.routeKey}/connection-closure.lock.json`,
      ...current.collection.bookKeys.map((bookKey) => `books/${bookKey}/book-map.yaml`),
    ];
    const snapshotFiles = new Map(entry.files.map((file) => [file.relativePath, file]));
    for (const relativePath of paths) {
      const expected = snapshotFiles.get(relativePath);
      let actual: string | null;
      try {
        actual = await readStableAuthorityText(current.build.authorityRoot, relativePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT" && relativePath.endsWith("connection-closure.lock.json")) actual = null;
        else throw error;
      }
      if ((expected?.contentsUtf8 ?? null) !== actual || (expected && expected.sha256 !== hashCanonical(actual))) {
        throw new DirectActivationError(`run-bound prior authority bytes 已过期：${current.routeKey}/${relativePath}`);
      }
      snapshotFiles.delete(relativePath);
    }
    if (snapshotFiles.size > 0) throw new DirectActivationError(`run-bound prior authority 包含未绑定文件：${current.routeKey}`);
    snapshotById.delete(current.collection.id);
  }
  for (const entry of snapshotById.values()) {
    const raw = entry.files.find((file) => file.relativePath === `collections/${entry.routeKey}/collection.yaml`);
    if (!raw) throw new DirectActivationError(`prior snapshot 缺少 collection.yaml：${entry.routeKey}`);
    if (collectionCurationSchema.parse(parseYaml(raw.contentsUtf8)).bookKeys.some((key) => targetBooks.has(key))) {
      throw new DirectActivationError(`run-bound prior authority 已移除：${entry.routeKey}`);
    }
  }
}

/**
 * Ingests every candidate book's already-parsed package into the shared, content-addressed
 * `library/` — the one piece the pre-isolation candidate shape has no notion of. Reads the
 * original source bytes fresh from the workspace and re-derives `sourceSha256` itself, matching
 * `ingestSourcePackage`'s own "never trust a claimed hash" contract.
 */
async function ingestCandidateBooks(
  workspaceRoot: string,
  runRoot: string,
  bookFiles: readonly { readonly relativePath: string; readonly bookKey: string }[],
): Promise<ReadonlyMap<string, { readonly packageId: string; readonly packageTreeHash: string; readonly occurrence: OccurrenceDiagnosticsReference }>> {
  const packageIdByBookKey = new Map<
    string,
    { readonly packageId: string; readonly packageTreeHash: string; readonly occurrence: OccurrenceDiagnosticsReference }
  >();
  for (const file of [...bookFiles].sort((left, right) => left.bookKey.localeCompare(right.bookKey))) {
    const packageCandidateRoot = join(runRoot, "compiled", "books", file.bookKey);
    const parsed = await readBookPackageFiles(packageCandidateRoot);
    const sourceAbsolutePath = join(resolve(workspaceRoot), file.relativePath);
    const sourceBytes = await readFile(sourceAbsolutePath);
    const dot = file.relativePath.lastIndexOf(".");
    const sourceExtension = dot >= 0 ? file.relativePath.slice(dot) : "";
    const ingested = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes,
      sourceExtension,
      parserFingerprint: parsed.manifest.parserFingerprint,
      packageCandidateRoot,
    });
    packageIdByBookKey.set(file.bookKey, {
      packageId: ingested.packageId,
      packageTreeHash: ingested.treeHash,
      occurrence: ingested.occurrenceDiagnostics,
    });
  }
  return packageIdByBookKey;
}

/**
 * The exact mapping from a compiled `CollectionRuntimeBuild` to dist-shaped output files —
 * mirrors `packages/compiler/src/cli.ts`'s own fixture pipeline, minus `local-sources` (which
 * `materializeActivationCandidate` derives separately, fresh from `library/`) and `identity-next`
 * (cross-build identity-ledger continuity is deliberately deferred — see the module doc below).
 */
function buildDistOutputFiles(input: CompileInput, runtime: CollectionRuntimeBuild): OutputFile[] {
  const collectionDir = `${DIST_DATA_DIR}/collections/${input.routeKey}`;
  const booksDir = `${collectionDir}/books`;
  return [
    { path: `${collectionDir}/collection.json`, contents: canonicalJsonFile(runtime.data.collection) },
    { path: `${collectionDir}/nodes.json`, contents: canonicalJsonFile(runtime.data.nodes) },
    { path: `${collectionDir}/edges.json`, contents: canonicalJsonFile(runtime.data.edges) },
    { path: `${collectionDir}/sources.json`, contents: canonicalJsonFile(runtime.data.sources) },
    { path: `${collectionDir}/excerpt-registry.json`, contents: canonicalJsonFile(runtime.data.excerptRegistry) },
    { path: `${collectionDir}/views/overview.json`, contents: canonicalJsonFile(runtime.overview) },
    { path: `${collectionDir}/knowledge-canvas.json`, contents: canonicalJsonFile(runtime.canvas) },
    { path: `${collectionDir}/views/index.json`, contents: canonicalJsonFile(runtime.viewIndex) },
    { path: `${collectionDir}/skill.json`, contents: canonicalJsonFile(runtime.skill.collectionSkillManifest) },
    ...runtime.methodChains.map((chain) => ({
      path: `${collectionDir}/views/${chain.key}.json`,
      contents: canonicalJsonFile(chain),
    })),
    ...runtime.bookRuntimes.map((book) => ({
      path: `${booksDir}/${book.key}.json`,
      contents: canonicalJsonFile(book),
    })),
    ...input.books.flatMap((book) => [
      ...(book.chapterDigests
        ? [
            {
              path: `${booksDir}/${book.manifest.bookKey}/chapter-coverage.json`,
              contents: canonicalJsonFile(book.chapterDigests.report),
            },
          ]
        : []),
      ...buildChapterDigestOutputs(book).map((digest) => ({
        path: `${booksDir}/${book.manifest.bookKey}/chapter-digests/${digest.chapterKey}.json`,
        contents: canonicalJsonFile(digest.runtime),
      })),
    ]),
    ...runtime.skill.files.map((file) => ({
      path: `${DIST_SKILLS_DIR}/${input.routeKey}/${file.path}`,
      contents: file.contents,
    })),
  ];
}

/** Seals a `collectionBuildManifestSchema` candidate: hashes the just-written authority, runtime,
 * and skill trees, plus each pinned book package, into one content-addressed `buildId`. */
async function sealBuildManifest(params: {
  readonly authorityRoot: string;
  readonly routeKey: string;
  readonly collectionId: string;
  readonly curationDescriptorFingerprint: string;
  readonly sourceInputs: readonly string[];
  readonly books: readonly {
    readonly bookKey: string;
    readonly sourceSha256: string;
    readonly relativePath: string;
    readonly sourceFormat: string;
    readonly parserProfile: string;
    readonly parserFingerprint: string;
    readonly packageId: string;
    readonly occurrenceId: string;
  }[];
  readonly runtimeRoot: string;
  readonly skillRoot: string;
}): Promise<{ readonly buildId: string; readonly manifest: CollectionBuildManifest; readonly manifestHash: string }> {
  const [authorityHash, runtimeHash, skillHash] = await Promise.all([
    treeHash(params.authorityRoot),
    treeHash(params.runtimeRoot),
    treeHash(params.skillRoot),
  ]);
  const manifest = collectionBuildManifestSchema.parse({
    schemaVersion: 1,
    collectionId: params.collectionId,
    routeKey: params.routeKey,
    curationDescriptorFingerprint: params.curationDescriptorFingerprint,
    sourceInputs: [...params.sourceInputs],
    books: [...params.books].sort((left, right) => left.bookKey.localeCompare(right.bookKey)),
    artifacts: { authority: authorityHash, runtime: runtimeHash, skill: skillHash },
    validation: { passed: true, checkedRules: ["runtime-schema", "skill-structure"] },
  });
  const manifestHash = hashCanonical(manifest);
  const buildId = `build_${manifestHash.slice("sha256:".length)}`;
  return { buildId, manifest, manifestHash };
}

/**
 * Promotes this run's own validated candidate curation into the shared, global `curation/`
 * authority tree — ADR 0005 requires Plan A to preserve existing curation semantics (a successful
 * publish has always made candidate curation the new authority); direct activation only replaces
 * how `dist`/`local-sources`/Skill/the current pointer are produced and swapped in, never this.
 * Placed before `beginActivation`: if this succeeds but activation itself later fails, authority
 * runs slightly ahead of the still-unpromoted dist/skill/pointer until a retry of this same run
 * completes them — self-healing, since `completeDirectBuild` always recompiles from this run's own
 * untouched candidate, never from authority. The reverse ordering would risk the opposite failure
 * (dist/skill/pointer already live, authority silently stuck on stale content, no retry path).
 *
 * Deliberately never touches `identity.lock.json`: identity ledgers are build-owned authority
 * (see `stageIdentityLedgerForSealing`/`sealBuildAuthority` below), not part of this shared,
 * mutable tree — writing one here would let two Collections curating the same route history
 * clobber each other's ledger the same way the old global ledger could.
 */

/**
 * Writes this build's own validated `identityCandidates` into the run's private candidate
 * curation tree (`runRoot/curation/...`) — never the shared `curation/` authority
 * `promoteCandidateCurationToAuthority` promotes above. Runs before `sealBuildManifest`
 * specifically so this content becomes part of what its `authority` tree hash (and therefore
 * `buildId` itself) covers: identity is build-owned, sealed alongside everything else this build
 * produced, not written eagerly to a location any other build could also be reading or writing.
 */
async function stageIdentityLedgerForSealing(
  authorityRoot: string,
  routeKey: string,
  identityCandidates: IdentityCandidates,
): Promise<void> {
  const collectionLockPath = join(authorityRoot, "collections", routeKey, "identity.lock.json");
  await mkdir(dirname(collectionLockPath), { recursive: true });
  await writeFile(collectionLockPath, canonicalJsonFile(identityCandidates.collection), "utf8");
  for (const [bookKey, bookIdentity] of Object.entries(identityCandidates.books).sort(([left], [right]) => left.localeCompare(right))) {
    const bookLockPath = join(authorityRoot, "books", bookKey, "identity.lock.json");
    await mkdir(dirname(bookLockPath), { recursive: true });
    await writeFile(bookLockPath, canonicalJsonFile(bookIdentity), "utf8");
  }
}

/**
 * Copies each book's parse occurrence diagnostics (`parse-report.json` — timing, generatedAt, a
 * parser-version-dependent shape) from this run's candidate `compiled/books/<bookKey>/` into the
 * candidate curation tree, so it becomes part of what `sealBuildManifest`'s `authority` hash covers
 * and rides along into `builds/<buildId>/authority/books/<bookKey>/` when `sealBuildAuthority` seals
 * the whole tree. `source-library.ts`'s canonicalization deliberately strips this same file from
 * the *shared* library package (it's occurrence-specific, not part of package identity) — this is
 * the other half of that: the file is never simply discarded, only kept out of the bookKey-agnostic
 * shared copy while still durably preserved here, scoped to the build that actually produced it.
 * Silently skips a book with no `parse-report.json` (an `unchanged`/reused book this run never
 * re-parsed) — this is diagnostic data, not required authority, so its absence is never corruption.
 */
async function stageOccurrenceDiagnosticsForSealing(
  authorityRoot: string,
  occurrences: ReadonlyMap<string, OccurrenceDiagnosticsReference>,
): Promise<void> {
  for (const [bookKey, occurrence] of [...occurrences].sort(([left], [right]) => left.localeCompare(right))) {
    const destination = join(
      authorityRoot,
      "books",
      bookKey,
      "occurrences",
      occurrence.occurrenceId,
      "parse-report.json",
    );
    await mkdir(dirname(destination), { recursive: true });
    const incoming = await readFile(occurrence.path);
    const existing = await readFile(destination).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (existing) {
      if (!existing.equals(incoming)) {
        throw new DirectActivationError(`${bookKey} 的 occurrence diagnostics 与已播种候选不一致`);
      }
      continue;
    }
    await writeFile(destination, incoming);
  }
}

export async function prepareAuthorityStaging(
  runRoot: string,
  authorityRoot: string,
  originalRouteKey: string,
  effectiveRouteKey: string,
): Promise<void> {
  await cp(join(runRoot, "curation"), authorityRoot, { recursive: true, errorOnExist: true, force: false });
  if (originalRouteKey === effectiveRouteKey) return;
  const collectionsRoot = join(authorityRoot, "collections");
  const projected = join(collectionsRoot, effectiveRouteKey);
  await rm(projected, { recursive: true, force: true });
  await cp(join(collectionsRoot, originalRouteKey), projected, { recursive: true });
  await rm(join(collectionsRoot, originalRouteKey), { recursive: true, force: true });
}

export async function assertRunPredecessorIsStillCurrent(
  workspaceRoot: string,
  run: WorkflowRun,
): Promise<void> {
  const active = (await listActiveCollectionContexts(workspaceRoot)).filter(
    (context) => context.collection.id === run.targetCollectionId,
  );
  if (!run.predecessor) {
    if (active.length !== 0) {
      throw new DirectActivationError(`首次 build 的 Collection 已被其他 run 激活；拒绝覆盖 current.json`);
    }
    return;
  }
  if (active.length !== 1) {
    throw new DirectActivationError(`predecessor 已不存在或存在重复 active route；run 已 stale`);
  }
  const current = active[0]!.build;
  if (current.buildId !== run.predecessor.buildId || current.manifestHash !== run.predecessor.manifestHash) {
    throw new DirectActivationError(
      `predecessor 已变化；期望 ${run.predecessor.buildId}/${run.predecessor.manifestHash}，` +
        `实际 ${current.buildId}/${current.manifestHash}`,
    );
  }
}

async function findAlreadyActivatedBuild(
  workspaceRoot: string,
  collectionId: string,
  routeKey: string,
  buildId: string,
  manifestHash: string,
): Promise<ActiveCollectionContext | null> {
  const matching = (await listActiveCollectionContexts(workspaceRoot)).filter(
    (context) => context.collection.id === collectionId,
  );
  if (matching.length !== 1) return null;
  const context = matching[0]!;
  return context.routeKey === routeKey &&
    context.build.buildId === buildId &&
    context.build.manifestHash === manifestHash
    ? context
    : null;
}

async function summaryFromActiveContext(context: Awaited<ReturnType<typeof listActiveCollectionContexts>>[number]): Promise<DistIndexCollectionSummary> {
  const collection = JSON.parse(
    await readFile(join(context.build.runtimeRoot, "data", "collections", context.routeKey, "collection.json"), "utf8"),
  ) as { name: string; description: string; bookKeys: string[] };
  const edges = JSON.parse(
    await readFile(join(context.build.runtimeRoot, "data", "collections", context.routeKey, "edges.json"), "utf8"),
  ) as { crossBook?: boolean }[];
  const viewIndex = viewIndexSchema.parse(
    JSON.parse(
      await readFile(
        join(context.build.runtimeRoot, "data", "collections", context.routeKey, "views", "index.json"),
        "utf8",
      ),
    ) as unknown,
  );
  const books = await Promise.all(
    context.build.manifest.books.map(async ({ bookKey }) => {
      const raw = await readFile(
        join(context.build.runtimeRoot, "data", "collections", context.routeKey, "books", `${bookKey}.json`),
        "utf8",
      );
      const book = JSON.parse(raw) as { title: string; displayIndex: number; colorToken: string };
      return { bookKey, title: book.title, displayIndex: book.displayIndex, colorToken: book.colorToken };
    }),
  );
  return {
    collectionId: context.collection.id,
    routeKey: context.routeKey,
    name: collection.name,
    description: collection.description,
    books,
    bookCount: books.length,
    presentationCount: viewIndex.entries.length,
    crossBookEdgeCount: edges.filter((edge) => edge.crossBook).length,
    hasSkill: true,
  };
}

/**
 * Compiles the candidate, seals it into an immutable build, and activates it — replacing the old
 * separate validation and publication steps with one direct step. Failure at any point
 * before the activation transaction's COMMITTED marker leaves the previous build and pointer
 * completely untouched (`runActivationSafely` recovers automatically); this function holds no
 * lock of its own, matching `activation/transaction.ts`'s own "one build at a time by
 * construction, not by contention control" contract.
 *
 * Loads the authoritative identity ledger before overwriting it, builds this build's own
 * candidates against it, and runs the same `validateOutputs` schema/identity checks `compile
 * staging` already does — a retired semantic key reused within this Collection fails here, before
 * anything is sealed or activated.
 *
 * Deliberately deferred (tracked, not silently dropped): a `no_changes` short-circuit (an
 * unchanged source still fully recompiles; wasteful but not unsafe, since content-addressing makes
 * a no-op rebuild produce byte-identical output).
 */
export async function completeDirectBuild(params: CompleteDirectBuildParams): Promise<CompleteDirectBuildResult> {
  const { run: initialRun, hash: initialHash } = await readRun(params.workspaceRoot, params.runId);
  if (initialRun.status === "completed" || initialRun.status === "blocked" || initialRun.status === "stale") {
    throw new DirectActivationError(`run 已处于终态 ${initialRun.status}，不能再次 activate`);
  }

  const effectiveRouteKey = params.targetRouteKey ?? initialRun.targetRouteKey;
  const runRoot = runScopedRoot(params.workspaceRoot, initialRun.candidateRoot);
  const bookFiles = initialRun.inputSnapshot.files
    .filter((file): file is typeof file & { bookKey: string } => file.bookKey !== null)
    .map((file) => ({ relativePath: file.relativePath, bookKey: file.bookKey }));
  await ensureCandidateBookPackagesPresent(
    runRoot,
    bookFiles.map((file) => file.bookKey),
  );
  const packageIdByBookKey = await ingestCandidateBooks(params.workspaceRoot, runRoot, bookFiles);
  // Always locate the candidate directory via the run's own (possibly pre-rename) targetRouteKey
  // — applyRenameToCandidateCuration rewrites that directory's collection.yaml in place, it never
  // moves the directory itself. The compile pipeline downstream is told the effective route key.
  const rawLoadedCuration = await loadCandidateCuration(runRoot, effectiveRouteKey, {
    anchorResolverFingerprint: params.anchorResolverFingerprint,
    collectionDirectoryRouteKey: initialRun.targetRouteKey,
  });
  const loadedCuration = rawLoadedCuration;
  const compileInput = curationToCompileInput(loadedCuration);
  const connectionClosure = await resolveRunBoundConnectionClosure(
    params.workspaceRoot,
    initialRun.runId,
    runRoot,
    join(runRoot, "curation"),
    initialRun.targetRouteKey,
  );
  const runtime = await buildCollectionRuntime(compileInput);

  const distIndexSummary: DistIndexCollectionSummary = {
    collectionId: initialRun.targetCollectionId,
    routeKey: effectiveRouteKey,
    name: runtime.data.collection.name,
    description: runtime.data.collection.description,
    books: runtime.data.books.map((book) => ({
      bookKey: book.key,
      title: book.title,
      displayIndex: book.displayIndex,
      colorToken: book.colorToken,
    })),
    bookCount: runtime.data.books.length,
    presentationCount: runtime.presentationKeys.length,
    crossBookEdgeCount: runtime.data.edges.filter((edge) => edge.crossBook).length,
    hasSkill: true,
  };

  // Reads the *currently active build's own* ledger (or the one-time legacy seed a caller like
  // migration/import-legacy-seeds.ts supplies for a Collection's very first isolated activation)
  // — never the shared curation/ tree. See loadAuthoritativeIdentity's own doc comment.
  const authoritativeIdentity = await loadDirectBuildIdentityBaseline(
    params.workspaceRoot,
    compileInput,
    params.legacyIdentitySeed,
    initialRun.predecessor || effectiveRouteKey !== initialRun.targetRouteKey
      ? { collectionId: initialRun.targetCollectionId, routeKey: initialRun.targetRouteKey }
      : undefined,
  );
  const promotionFinalizations = await loadRunPromotionFinalizations(runRoot, compileInput);
  const identityCandidates = buildIdentityCandidates(
    compileInput,
    runtime.data,
    authoritativeIdentity,
    runtime.presentationKeys,
    promotionFinalizations,
  );
  validateOutputs(
    runtime.data,
    runtime.localSources,
    runtime.bookRuntimes,
    runtime.overview,
    buildDistIndexFromSummaries([distIndexSummary]),
    identityCandidates,
    runtime.canvas,
    runtime.methodChains,
    runtime.viewIndex,
    { skill: runtime.skill, chapterDigests: runtime.chapterDigests, chapterCoverageReports: runtime.chapterCoverageReports },
  );

  const bookKeys = compileInput.books.map((book) => book.manifest.bookKey);
  const stagingRoot = join(resolve(params.workspaceRoot), ".work/activation-staging", params.runId);
  await rm(stagingRoot, { recursive: true, force: true });
  const authorityStagingRoot = join(stagingRoot, "authority");
  await prepareAuthorityStaging(
    runRoot,
    authorityStagingRoot,
    initialRun.targetRouteKey,
    effectiveRouteKey,
  );
  // Source-only rename/no-semantic-change paths skip Agent curation, so their seeded
  // collection.yaml still carries the predecessor paths. Bind sealed authority to this run's
  // effective source inventory before hashing it.
  await writeFile(
    join(authorityStagingRoot, "collections", effectiveRouteKey, "collection.yaml"),
    stringifyYaml({ ...rawLoadedCuration.collection, sourceInputs: [...initialRun.inputSnapshot.sourceInputs] }),
    "utf8",
  );
  await stageFinalConnectionClosure(
    authorityStagingRoot,
    initialRun.targetRouteKey,
    effectiveRouteKey,
    bookKeys.length,
    connectionClosure.lock,
  );
  // The private candidate was seeded from the predecessor build (or created by the importer).
  // Replace its ledgers with the validated candidates, then preserve occurrence diagnostics in
  // the same sealed authority tree. No global authority tree is read or written here.
  await stageIdentityLedgerForSealing(authorityStagingRoot, effectiveRouteKey, identityCandidates);
  await stageOccurrenceDiagnosticsForSealing(
    authorityStagingRoot,
    new Map([...packageIdByBookKey].map(([bookKey, value]) => [bookKey, value.occurrence])),
  );

  const runtimeStagingRoot = join(stagingRoot, "runtime");
  const skillStagingRoot = join(stagingRoot, "skill");
  // buildDistOutputFiles()'s paths already start with `dist/` (DIST_DATA_DIR / DIST_SKILLS_DIR),
  // which is exactly what writeAll()'s MANAGED_ROOTS promotion requires — no extra prefix needed.
  await writeAll(runtimeStagingRoot, buildDistOutputFiles(compileInput, runtime));
  await writeAll(
    skillStagingRoot,
    runtime.skill.files.map((file) => ({ path: `dist/${file.path}`, contents: file.contents })),
  );
  const stagedRuntimeRoot = join(runtimeStagingRoot, "dist");
  const stagedSkillRoot = join(skillStagingRoot, "dist");

  const bookManifestBooks = await Promise.all(
    compileInput.books.map(async (book) => ({
      bookKey: book.manifest.bookKey,
      relativePath: bookFiles.find((file) => file.bookKey === book.manifest.bookKey)!.relativePath,
      sourceSha256: book.manifest.sourceSha256,
      sourceFormat: book.manifest.sourceFormat,
      parserProfile: book.manifest.parserProfile,
      parserFingerprint: book.manifest.parserFingerprint,
      packageId: packageIdByBookKey.get(book.manifest.bookKey)!.packageId,
      packageTreeHash: packageIdByBookKey.get(book.manifest.bookKey)!.packageTreeHash,
      occurrenceId: packageIdByBookKey.get(book.manifest.bookKey)!.occurrence.occurrenceId,
    })),
  );
  const curationDescriptorFingerprint =
    loadedCuration.curationLock?.descriptor.fingerprint ?? hashCanonical(loadedCuration.collection);
  const sealed = await sealBuildManifest({
    authorityRoot: authorityStagingRoot,
    routeKey: effectiveRouteKey,
    collectionId: initialRun.targetCollectionId,
    curationDescriptorFingerprint,
    sourceInputs: initialRun.inputSnapshot.sourceInputs,
    books: bookManifestBooks,
    runtimeRoot: stagedRuntimeRoot,
    skillRoot: stagedSkillRoot,
  });
  // Optimistic concurrency boundary: all expensive generation may happen concurrently, but the
  // exact predecessor captured at prepare time must still be current immediately before this
  // candidate becomes a durable/activatable build.
  let alreadyActivated = await findAlreadyActivatedBuild(
    params.workspaceRoot,
    initialRun.targetCollectionId,
    effectiveRouteKey,
    sealed.buildId,
    sealed.manifestHash,
  );
  if (!alreadyActivated) await assertRunPredecessorIsStillCurrent(params.workspaceRoot, initialRun);
  // Persists the full authority/runtime/skill trees under builds/<buildId>/ and re-verifies their
  // hashes against sealed.manifest before anything below reads from them — materialization must
  // use this durable copy, not the ephemeral staging root above (see sealBuildAuthority's doc).
  const persistedBuild = await sealBuild({
    workspaceRoot: params.workspaceRoot,
    buildId: sealed.buildId,
    manifest: sealed.manifest,
    authorityRoot: authorityStagingRoot,
    runtimeRoot: stagedRuntimeRoot,
    skillRoot: stagedSkillRoot,
  });

  const skillTarget = await resolveSkillDestination(params.workspaceRoot, params.skillOutputPath, params.skillName);
  // The publication broker is the workspace-scoped, crash-safe cross-process mutex for every
  // live projection. Hold it continuously from recovery through roster snapshot, begin, seal and
  // COMMITTED: a competing process fails busy before it can create an operation or touch a target.
  await withWorkspaceWriteLock(params.workspaceRoot, async () => {
    await recoverActivation(params.workspaceRoot);
    alreadyActivated = await findAlreadyActivatedBuild(
      params.workspaceRoot,
      initialRun.targetCollectionId,
      effectiveRouteKey,
      sealed.buildId,
      sealed.manifestHash,
    );
    if (!alreadyActivated) {
    await assertRunPredecessorIsStillCurrent(params.workspaceRoot, initialRun);
    const contextsBeforeActivation = await listActiveCollectionContexts(params.workspaceRoot);
    if (connectionClosure.snapshot) {
      await assertRelevantPriorSnapshotCurrent(connectionClosure.snapshot, contextsBeforeActivation, bookKeys);
    }
    const previousContext = contextsBeforeActivation.find((context) => context.collection.id === initialRun.targetCollectionId);
    const activeRoster = contextsBeforeActivation.filter(
      (context) => context.collection.id !== initialRun.targetCollectionId,
    );
    const rosterSummaries = await Promise.all(activeRoster.map(summaryFromActiveContext));
    const targets: ActivationTarget[] = [
      { id: "collection-routes-target", kind: "collection-routes", relativePath: "collections" },
      { id: "dist-target", kind: "dist", relativePath: "dist" },
      { id: "local-sources-target", kind: "local-sources", relativePath: "local-sources" },
      { id: "skill-target", kind: "skill", relativePath: skillTarget.relativePath },
    ];
    if (previousContext && previousContext.collection.skill_name !== params.skillName) {
      const retiredSkill = await resolveSkillDestination(
        params.workspaceRoot,
        previousContext.collection.skillOutputPath,
        previousContext.collection.skill_name,
      );
      if (retiredSkill.relativePath !== skillTarget.relativePath) {
        targets.push({ id: "retired-skill-target", kind: "remove", relativePath: retiredSkill.relativePath });
      }
    }
    const handle = await beginActivation(params.workspaceRoot, targets);

    await materializeActivationCandidate({
    workspaceRoot: params.workspaceRoot,
    candidateRoot: handle.candidateRoot,
    routeKey: effectiveRouteKey,
    sealedRuntimeRoot: persistedBuild.runtimeRoot,
    sealedRuntimeTreeHash: persistedBuild.manifest.artifacts.runtime,
    sealedSkillRoot: persistedBuild.skillRoot,
    sealedSkillTreeHash: persistedBuild.manifest.artifacts.skill,
    skillTargetRelativePath: skillTarget.relativePath,
    books: bookManifestBooks.map((book) => ({ bookKey: book.bookKey, packageId: book.packageId, packageTreeHash: book.packageTreeHash })),
    distIndexSummaries: [...rosterSummaries, distIndexSummary],
    collectionProjections: [
      ...activeRoster.map((context) => ({
        routeKey: context.routeKey,
        sealedRuntimeRoot: context.build.runtimeRoot,
        sealedRuntimeTreeHash: context.build.manifest.artifacts.runtime,
        books: context.build.manifest.books.map((book) => ({ bookKey: book.bookKey, packageId: book.packageId, packageTreeHash: book.packageTreeHash })),
      })),
      {
        routeKey: effectiveRouteKey,
        sealedRuntimeRoot: persistedBuild.runtimeRoot,
        sealedRuntimeTreeHash: persistedBuild.manifest.artifacts.runtime,
        books: bookManifestBooks.map((book) => ({ bookKey: book.bookKey, packageId: book.packageId, packageTreeHash: book.packageTreeHash })),
      },
    ],
    });

    const routesCandidateRoot = join(handle.candidateRoot, "collections");
    for (const context of activeRoster) {
    const pointerPath = join(routesCandidateRoot, context.routeKey, "current.json");
    await mkdir(dirname(pointerPath), { recursive: true });
    await writeFile(
      pointerPath,
      canonicalJsonFile({
        schemaVersion: 1,
        collectionId: context.collection.id,
        routeKey: context.routeKey,
        buildId: context.build.buildId,
        manifestHash: context.build.manifestHash,
      }),
      "utf8",
    );
    }
    const currentPointerPath = join(routesCandidateRoot, effectiveRouteKey, "current.json");
    await mkdir(dirname(currentPointerPath), { recursive: true });
    await writeFile(
    currentPointerPath,
    canonicalJsonFile({
      schemaVersion: 1,
      collectionId: initialRun.targetCollectionId,
      routeKey: effectiveRouteKey,
      buildId: sealed.buildId,
      manifestHash: sealed.manifestHash,
    }),
    "utf8",
    );

    await sealActivationCandidate(params.workspaceRoot, handle);
    await runActivationSafely(params.workspaceRoot, handle);
      await params.testHooks?.afterActivationCommitted?.();
    }
  });
  await rm(stagingRoot, { recursive: true, force: true });
  await params.testHooks?.beforeRunCas?.();

  const now = params.clock ?? (() => new Date().toISOString());
  const finalized = await casAdvanceRun(params.workspaceRoot, {
    schemaVersion: initialRun.schemaVersion,
    runId: initialRun.runId,
    operation: initialRun.operation,
    revision: initialRun.revision + 1,
    previousHash: initialHash,
    createdAt: initialRun.createdAt,
    updatedAt: now(),
    targetCollectionId: initialRun.targetCollectionId,
    // Workflow identity remains bound to the originally requested route. A rename's effective
    // route is an activated output derived from the immutable choice + Collection UUID, not a
    // mutation of the resumable run's identity contract.
    targetRouteKey: initialRun.targetRouteKey,
    predecessor: initialRun.predecessor ?? null,
    candidateRoot: initialRun.candidateRoot,
    inputSnapshot: initialRun.inputSnapshot,
    changeSetHash: initialRun.changeSetHash,
    curationScope: initialRun.curationScope,
    guideRecurationAuthoritySnapshotHash: initialRun.guideRecurationAuthoritySnapshotHash,
    bookKeyAssignment: initialRun.bookKeyAssignment,
    removalDecision: initialRun.removalDecision,
    skillConflictChoice: initialRun.skillConflictChoice,
    generationDecision: params.generationDecision ?? initialRun.generationDecision,
    status: "completed",
    nextAction: null,
    requestPath: null,
    completedBuild: { buildId: sealed.buildId, routeKey: effectiveRouteKey },
  });
  return { outcome: "completed", run: finalized.run, buildId: sealed.buildId };
}
