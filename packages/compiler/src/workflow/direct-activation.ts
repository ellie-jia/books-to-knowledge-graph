import { dirname, join, resolve } from "node:path";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import {
  collectionBuildManifestSchema,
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
import { buildIdentityCandidates, loadAuthoritativeIdentity, type Authoritative, type IdentityCandidates } from "../identity-ledger.js";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR, DIST_DATA_DIR, DIST_SKILLS_DIR } from "../paths.js";
import { buildCollectionRuntime, type CollectionRuntimeBuild } from "../publication/build-candidate.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { validateOutputs } from "../validate-outputs.js";
import { writeAll, type OutputFile } from "../write-outputs.js";
import {
  beginActivation,
  collectionCurrentRelativePath,
  recoverActivation,
  runActivationSafely,
  sealActivationCandidate,
  type ActivationTarget,
} from "../activation/transaction.js";
import { materializeActivationCandidate } from "../collection-storage/materialize-current.js";
import { sealBuild } from "../collection-storage/sealed-build.js";
import { ingestSourcePackage, treeHash, type OccurrenceDiagnosticsReference } from "../collection-storage/source-library.js";
import { casAdvanceRun, readRun } from "./run-store.js";

export class DirectActivationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DirectActivationError";
  }
}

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
): Promise<Authoritative> {
  const activeIdentity = await loadAuthoritativeIdentity(workspaceRoot, input);
  if (legacyIdentitySeed && activeIdentity.collection) {
    throw new DirectActivationError("legacyIdentitySeed 仅允许 current.json 不存在的首次 isolated activation");
  }
  return legacyIdentitySeed ?? activeIdentity;
}

/** `.work/collections/<runId>/` — the existing, pre-isolation candidate root that already holds
 * `curation/books/`, `curation/collections/`, and `compiled/books/` as siblings (build-coordinator.ts,
 * curation-handoff.ts, update-coordinator.ts all write there today). `loadCandidateCuration` reads
 * exactly this shape already, so activation needs no adapter for curation — only for library
 * ingestion, which this candidate shape has no notion of at all (see `ingestCandidateBooks`). */
function runScopedRoot(workspaceRoot: string, candidateRoot: string): string {
  return join(resolve(workspaceRoot), dirname(candidateRoot));
}

/**
 * `unchanged`/`renamed` bookKeys never get a candidate package written for them (mirrors
 * `update-coordinator.ts`'s own `resolveBookPackageDir`: nothing about their content changed) —
 * so both this run's own library ingestion and `loadCandidateCuration`'s compile-time read need
 * the candidate root to actually hold one. Materializes it from authority
 * (`COMPILED_BOOKS_DIR/<bookKey>`) the one time it's missing, rather than teaching every reader
 * its own fallback.
 */
async function ensureCandidateBookPackagesPresent(
  workspaceRoot: string,
  runRoot: string,
  bookKeys: readonly string[],
): Promise<void> {
  for (const bookKey of bookKeys) {
    const candidateDir = join(runRoot, "compiled", "books", bookKey);
    const hasCandidate = await readFile(join(candidateDir, "manifest.json"), "utf8").then(
      () => true,
      () => false,
    );
    if (hasCandidate) continue;
    await cp(join(resolve(workspaceRoot), COMPILED_BOOKS_DIR, bookKey), candidateDir, { recursive: true });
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
): Promise<ReadonlyMap<string, { readonly packageId: string; readonly occurrence: OccurrenceDiagnosticsReference }>> {
  const packageIdByBookKey = new Map<
    string,
    { readonly packageId: string; readonly occurrence: OccurrenceDiagnosticsReference }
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
      path: `${DIST_DATA_DIR}/books/${book.key}.json`,
      contents: canonicalJsonFile(book),
    })),
    ...input.books.flatMap((book) => [
      ...(book.chapterDigests
        ? [
            {
              path: `${DIST_DATA_DIR}/books/${book.manifest.bookKey}/chapter-coverage.json`,
              contents: canonicalJsonFile(book.chapterDigests.report),
            },
          ]
        : []),
      ...buildChapterDigestOutputs(book).map((digest) => ({
        path: `${DIST_DATA_DIR}/books/${book.manifest.bookKey}/chapter-digests/${digest.chapterKey}.json`,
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
  readonly books: readonly {
    readonly bookKey: string;
    readonly sourceSha256: string;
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
async function promoteCandidateCurationToAuthority(
  workspaceRoot: string,
  runRoot: string,
  originalRouteKey: string,
  effectiveRouteKey: string,
  bookKeys: readonly string[],
): Promise<void> {
  const authorityCollectionDir = join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR, effectiveRouteKey);
  await rm(authorityCollectionDir, { recursive: true, force: true });
  await cp(join(runRoot, "curation/collections", originalRouteKey), authorityCollectionDir, { recursive: true });
  for (const bookKey of bookKeys) {
    const authorityBookDir = join(resolve(workspaceRoot), CURATION_BOOKS_DIR, bookKey);
    await rm(authorityBookDir, { recursive: true, force: true });
    await cp(join(runRoot, "curation/books", bookKey), authorityBookDir, { recursive: true });
  }
}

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
  bookKeys: readonly string[],
  identityCandidates: IdentityCandidates,
): Promise<void> {
  const collectionLockPath = join(authorityRoot, "collections", routeKey, "identity.lock.json");
  await mkdir(dirname(collectionLockPath), { recursive: true });
  await writeFile(collectionLockPath, canonicalJsonFile(identityCandidates.collection), "utf8");
  for (const bookKey of bookKeys) {
    const bookIdentity = identityCandidates.books[bookKey];
    if (!bookIdentity) throw new DirectActivationError(`${bookKey} 缺少已计算的 identity candidate`);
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
    await cp(occurrence.path, destination, { errorOnExist: true, force: false });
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

/**
 * Promotes this run's own compiled Book Packages into the shared `compiled/books/` authority —
 * the read side every other reader of `COMPILED_BOOKS_DIR` already assumes is populated:
 * `ensureCandidateBookPackagesPresent`'s own unchanged-book fallback (this same file, above),
 * `build-coordinator.ts`'s `listActiveBookKeys`/`readActiveBookManifest` (what makes a bookKey
 * eligible for `reuse_active`), and `update-coordinator.ts`'s equivalents. Without this, a
 * genuinely new book compiled for the first time would only ever exist in this run's own
 * `.work/collections/<runId>/` candidate and in the content-addressed `library/` — never in the
 * one place every later build/update looks for "does this bookKey already exist" — so no build
 * after the first could ever reuse or update it. `ensureCandidateBookPackagesPresent` already
 * guarantees every bookKey has real content in the candidate (freshly parsed, or itself copied
 * from authority when unchanged), so promoting all of them here is always safe: a genuinely new
 * book is written to authority for the first time, and an already-unchanged book is a harmless
 * self-copy of identical bytes. Same before-`beginActivation` placement and self-healing
 * reasoning as `promoteCandidateCurationToAuthority` above.
 */
async function promoteCandidateBookPackagesToAuthority(
  workspaceRoot: string,
  runRoot: string,
  bookKeys: readonly string[],
): Promise<void> {
  for (const bookKey of bookKeys) {
    const authorityPackageDir = join(resolve(workspaceRoot), COMPILED_BOOKS_DIR, bookKey);
    await rm(authorityPackageDir, { recursive: true, force: true });
    await cp(join(runRoot, "compiled/books", bookKey), authorityPackageDir, { recursive: true });
  }
}

/**
 * Compiles the candidate, seals it into an immutable build, and activates it — replacing the old
 * `ready_to_publish` → separate `publish` two-step with one direct step. Failure at any point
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
    params.workspaceRoot,
    runRoot,
    bookFiles.map((file) => file.bookKey),
  );
  const packageIdByBookKey = await ingestCandidateBooks(params.workspaceRoot, runRoot, bookFiles);

  // Always locate the candidate directory via the run's own (possibly pre-rename) targetRouteKey
  // — applyRenameToCandidateCuration rewrites that directory's collection.yaml in place, it never
  // moves the directory itself. The compile pipeline downstream is told the effective route key.
  const rawLoadedCuration = await loadCandidateCuration(runRoot, initialRun.targetRouteKey, {
    anchorResolverFingerprint: params.anchorResolverFingerprint,
  });
  const loadedCuration =
    effectiveRouteKey === rawLoadedCuration.routeKey
      ? rawLoadedCuration
      : { ...rawLoadedCuration, routeKey: effectiveRouteKey };
  const compileInput = curationToCompileInput(loadedCuration);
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
  );
  const identityCandidates = buildIdentityCandidates(
    compileInput,
    runtime.data,
    authoritativeIdentity,
    runtime.presentationKeys,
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
  await promoteCandidateCurationToAuthority(params.workspaceRoot, runRoot, initialRun.targetRouteKey, effectiveRouteKey, bookKeys);
  await promoteCandidateBookPackagesToAuthority(params.workspaceRoot, runRoot, bookKeys);
  const stagingRoot = join(resolve(params.workspaceRoot), ".work/activation-staging", params.runId);
  await rm(stagingRoot, { recursive: true, force: true });
  const authorityStagingRoot = join(stagingRoot, "authority");
  await prepareAuthorityStaging(
    runRoot,
    authorityStagingRoot,
    initialRun.targetRouteKey,
    effectiveRouteKey,
  );
  // Must run after the two promotions above: they copy runRoot/curation/* into the shared
  // authority tree verbatim, and identity.lock.json must never end up in that shared tree (see
  // stageIdentityLedgerForSealing's own doc comment) — writing it into runRoot first would leak
  // it into that copy. Same reasoning for parse-report.json: it belongs in this build's own sealed
  // authority, not the shared curation/books/<bookKey>/ tree.
  await stageIdentityLedgerForSealing(authorityStagingRoot, effectiveRouteKey, bookKeys, identityCandidates);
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
      sourceSha256: book.manifest.sourceSha256,
      packageId: packageIdByBookKey.get(book.manifest.bookKey)!.packageId,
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
    books: bookManifestBooks,
    runtimeRoot: stagedRuntimeRoot,
    skillRoot: stagedSkillRoot,
  });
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
  const currentRelativePath = collectionCurrentRelativePath(effectiveRouteKey);
  const targets: ActivationTarget[] = [
    { id: "current-target", kind: "collection-current", relativePath: currentRelativePath },
    { id: "dist-target", kind: "dist", relativePath: "dist" },
    { id: "local-sources-target", kind: "local-sources", relativePath: "local-sources" },
    { id: "skill-target", kind: "skill", relativePath: skillTarget.relativePath },
  ];
  // Must run before beginActivation (activation/transaction.ts's own precondition) — and before
  // materializeActivationCandidate's snapshot of "currently live" dist/local-sources content,
  // since recovering a crashed prior activation can itself change what that snapshot would see.
  await recoverActivation(params.workspaceRoot);
  const handle = await beginActivation(params.workspaceRoot, targets);

  await materializeActivationCandidate({
    workspaceRoot: params.workspaceRoot,
    candidateRoot: handle.candidateRoot,
    routeKey: effectiveRouteKey,
    sealedRuntimeRoot: persistedBuild.runtimeRoot,
    sealedSkillRoot: persistedBuild.skillRoot,
    skillTargetRelativePath: skillTarget.relativePath,
    books: bookManifestBooks.map((book) => ({ bookKey: book.bookKey, packageId: book.packageId })),
    distIndexSummaries: [distIndexSummary],
  });

  const currentPointerPath = join(handle.candidateRoot, currentRelativePath);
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
  await rm(stagingRoot, { recursive: true, force: true });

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
    targetRouteKey: effectiveRouteKey,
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
    completedBuild: { buildId: sealed.buildId },
  });
  return { outcome: "completed", run: finalized.run, buildId: sealed.buildId };
}
