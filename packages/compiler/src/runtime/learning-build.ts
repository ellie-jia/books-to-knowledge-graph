import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import {
  bookMapSchema,
  collectionBuildManifestSchema,
  collectionCurationSchema,
  collectionLearningSynthesisSchema,
  collectionSynthesisSchema,
  connectionsSchema,
  type CollectionLearningSynthesis,
  type PortableExcerptPolicy,
} from "@bkg/schema";
import { z } from "zod";
import {
  assertPredecessorIsStillCurrent,
  findAlreadyActivatedBuild,
  type BuildPredecessor,
} from "../activation/predecessor-check.js";
import {
  beginActivation,
  recoverActivation,
  runActivationSafely,
  sealActivationCandidate,
  type ActivationStepHook,
  type ActivationTarget,
} from "../activation/transaction.js";
import { withWorkspaceWriteLock } from "../activation/workspace-lock.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { buildCollectionRuntime } from "../collection-storage/build-runtime.js";
import { buildDistOutputFiles } from "../collection-storage/dist-output-files.js";
import {
  buildDistIndexSummaryFromActiveContext,
  listActiveCollectionContexts,
  type ActiveCollectionContext,
} from "../collection-storage/active-collection.js";
import {
  planBIdentityLedgerSchema,
  type PlanBIdentityLedger,
} from "../collection-synthesis/identity-ledger.js";
import { materializeActivationCandidate } from "../collection-storage/materialize-current.js";
import { sealBuild, type VerifiedSealedBuild } from "../collection-storage/sealed-build.js";
import {
  stageOccurrenceDiagnosticsForSealing,
  treeHash,
  type OccurrenceDiagnosticsReference,
} from "../collection-storage/source-library.js";
import type { CompileInput } from "../compile-input.js";
import { buildDistIndexSummaryFromRuntime, type DistIndexCollectionSummary } from "../emit-dist-index.js";
import { hashCanonical } from "../fingerprint.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { writeAll } from "../write-outputs.js";
import { adaptSynthesisToCompileInput, type PinnedSynthesisBook } from "./synthesis-adapter.js";

/**
 * The Plan B ("complete book knowledge learning synthesis") counterpart to
 * `workflow/direct-activation.ts`'s `completeDirectBuild` — deliberately a separate, smaller path
 * rather than a mode grafted onto the legacy one (ADR 0005: isolation before synthesis). It shares
 * every low-level primitive that has nothing to do with candidate curation semantics (the
 * workspace write lock, `recoverActivation`, the predecessor/idempotency check, `sealBuild`, and
 * the activation transaction), but never touches `WorkflowRun`, the legacy per-scope identity
 * ledger, connection-closure locks, or promotion-finalization receipts — none of those concepts
 * exist for a Collection built straight from pinned, already-generated Book Knowledge.
 *
 * Split into two steps on purpose. `prepareLearningBuild` does every expensive part (adapting,
 * compiling, sealing) and is safe to run far ahead of activation, or run for a candidate that is
 * never activated at all — Task 9's one-time rebuild experiment calls exactly this half, then
 * activates the resulting sealed build only after a human reviews it. `activatePreparedBuild` does
 * only the cheap, lock-scoped swap. `buildLearningCollection` is the ordinary-build wrapper most
 * callers actually want: prepare immediately followed by activate.
 */

export class LearningBuildValidationError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "LearningBuildValidationError";
  }
}

/**
 * One pinned book plus the source-library identity a sealed build manifest must record for it.
 * `occurrenceDiagnostics` is exactly what `ingestSourcePackage` (already run for this book, since
 * generating its Book Knowledge required a real parsed package long before this pipeline runs)
 * returns as `.occurrenceDiagnostics` — this module only stages it into the new build's own
 * authority tree, it never re-ingests or re-parses anything.
 */
export type LearningBuildBookInput = {
  readonly book: PinnedSynthesisBook;
  readonly relativePath: string;
  readonly packageId: string;
  readonly packageTreeHash: string;
  readonly occurrenceDiagnostics: OccurrenceDiagnosticsReference;
  readonly sourceReuseDecision?: "reuse" | "reparse_and_regenerate" | "reuse_explicitly";
};

export type PrepareLearningBuildOptions = {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly routeKey: string;
  readonly collectionName: string;
  readonly description: string;
  readonly skillName: string;
  readonly skillOutputPath: string;
  readonly sourceInputs: readonly string[];
  readonly books: readonly LearningBuildBookInput[];
  readonly synthesis: CollectionLearningSynthesis;
  readonly curationFingerprint: string;
  /**
   * The active build observed when the workflow started. Supplying it binds activation to that
   * original predecessor across resumptions. Omit it only for callers that intentionally capture
   * the current predecessor when preparation begins.
   */
  readonly expectedPredecessor?: BuildPredecessor | null;
  readonly portableExcerptPolicy?: Partial<PortableExcerptPolicy>;
  /**
   * ADR 0007's Collection-local ledger. Optional because ordinary `prepareLearningBuild` tests
   * (Task 8) never needed it; Task 9's migration always supplies one — `initializePlanBIdentityLedger`
   * for a Collection's first-ever Plan B candidate, `advancePlanBIdentityLedger` (against
   * `readPlanBIdentityLedgerFromActiveContext`'s result) for every later one. Staged into the same
   * sealed build as everything else, so activating it is already atomic with everything else this
   * build changes — no separate ledger-activation step exists or is needed.
   */
  readonly planBIdentityLedger?: PlanBIdentityLedger;
};

const PLAN_B_LEDGER_FILENAME = "plan-b-identity-ledger.json";

/**
 * Reads the Plan B ledger staged in an already-active build's own authority tree, or `null` if
 * that Collection has never had a Plan B build (a legacy build, or one sealed before this field
 * existed). Never reads any other Collection's ledger and never falls back to the legacy ledger —
 * ADR 0007 requires exactly this isolation.
 */
export async function readPlanBIdentityLedgerFromActiveContext(
  context: ActiveCollectionContext,
): Promise<PlanBIdentityLedger | null> {
  const path = join(context.build.authorityRoot, "collections", context.routeKey, PLAN_B_LEDGER_FILENAME);
  const raw = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  return raw === null ? null : planBIdentityLedgerSchema.parse(JSON.parse(raw) as unknown);
}

export type PreparedLearningBuild = {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly routeKey: string;
  readonly skillName: string;
  readonly skillOutputPath: string;
  /** The active build for this Collection captured at prepare-time, or `null` if never activated. */
  readonly predecessor: BuildPredecessor | null;
  readonly persistedBuild: VerifiedSealedBuild;
  readonly distIndexSummary: DistIndexCollectionSummary;
};

export type ActivatedLearningBuild = {
  readonly buildId: string;
  readonly manifestHash: string;
};

/**
 * Validates both the true source-of-truth object (the generated `CollectionLearningSynthesis`
 * itself — checked first, and independent of whatever the adapter happens to route anywhere) and
 * every schema-shaped view the adapter derives from it. A field the adapter's own transformation
 * never forwards into a derived shape (e.g. a single-member theme's `summary`, which is never
 * promoted into a legacy synthesis item) would otherwise pass silently if only derived shapes were
 * checked — validating the source object directly closes that gap.
 */
function validateLearningCompileInput(synthesis: CollectionLearningSynthesis, input: CompileInput): void {
  try {
    collectionLearningSynthesisSchema.parse(synthesis);
    collectionCurationSchema.parse(input.collection);
    for (const book of input.books) bookMapSchema.parse(book.bookMap);
    connectionsSchema.parse(input.connections);
    collectionSynthesisSchema.parse(input.synthesis);
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new LearningBuildValidationError(`生成的 Plan B compile input 未通过 schema 校验：${error.message}`, {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * `sealBuild`'s own verification (`verifyBuildAtRoot`) is a shared, structural contract every
 * sealed build must satisfy, legacy or Plan B alike: a `collections/<routeKey>/collection.yaml`
 * `active-collection.ts` can read back, a v1 `identity.lock.json` for the Collection and for each
 * book, and each book's occurrence diagnostics staged at the exact path it checks. Plan B has no
 * per-key candidate/promotion tracking to record in those locks — its real identity model is the
 * Collection-scoped ledger of ADR 0007, wired in at Task 9 — so `EMPTY_IDENTITY_LOCK` is staged
 * verbatim everywhere one is required. That is a fixed structural placeholder satisfying storage
 * shape, not a synthesized legacy receipt: it never carries any published-key state to advance,
 * check, or contradict.
 *
 * Everything else here is this pipeline's own provenance layout: the generated
 * `BookKnowledge`/`CollectionLearningSynthesis` objects are the true durable authority (ADR
 * 0002/0003), so they are staged verbatim rather than only surviving as derived, adapted `dist`
 * output.
 */
const EMPTY_IDENTITY_LOCK = {
  schemaVersion: 1 as const,
  publishedKeys: { items: {}, relations: {}, sources: {}, presentations: {} },
};

async function stageLearningAuthority(
  authorityRoot: string,
  options: PrepareLearningBuildOptions,
  compileInput: CompileInput,
): Promise<void> {
  const collectionDir = join(authorityRoot, "collections", options.routeKey);
  await mkdir(collectionDir, { recursive: true });
  await writeFile(join(collectionDir, "collection.yaml"), stringifyYaml(compileInput.collection), "utf8");
  await writeFile(join(collectionDir, "synthesis.json"), canonicalJsonFile(options.synthesis), "utf8");
  await writeFile(join(collectionDir, "connections.json"), canonicalJsonFile(compileInput.connections), "utf8");
  await writeFile(join(collectionDir, "identity.lock.json"), canonicalJsonFile(EMPTY_IDENTITY_LOCK), "utf8");
  if (options.planBIdentityLedger) {
    await writeFile(
      join(collectionDir, PLAN_B_LEDGER_FILENAME),
      canonicalJsonFile(options.planBIdentityLedger),
      "utf8",
    );
  }

  for (const { book } of options.books) {
    const compiledBook = compileInput.books.find((entry) => entry.manifest.bookKey === book.bookSlug);
    if (!compiledBook) {
      throw new LearningBuildValidationError(`compileInput 中缺少书 ${book.bookSlug}`);
    }
    const bookRoot = join(authorityRoot, "books", book.bookSlug);
    await mkdir(bookRoot, { recursive: true });
    await writeFile(join(bookRoot, "knowledge.json"), canonicalJsonFile(book.knowledge), "utf8");
    await writeFile(join(bookRoot, "book-map.json"), canonicalJsonFile(compiledBook.bookMap), "utf8");
    if (compiledBook.chapterDigests) {
      await writeFile(join(bookRoot, "chapter-digests.json"), canonicalJsonFile(compiledBook.chapterDigests), "utf8");
    }
    await writeFile(join(bookRoot, "identity.lock.json"), canonicalJsonFile(EMPTY_IDENTITY_LOCK), "utf8");
  }

  await stageOccurrenceDiagnosticsForSealing(
    authorityRoot,
    new Map(options.books.map(({ book, occurrenceDiagnostics }) => [book.bookSlug, occurrenceDiagnostics])),
  );
}

/**
 * Adapts, compiles, validates, and seals a Plan B Collection build — but never activates it.
 * Captures the active-build predecessor up front, before any expensive work, so a candidate that
 * takes a long time to prepare (or is deliberately left unactivated for review, as Task 9's
 * rebuild experiment does) still detects a competing activation that landed in the meantime.
 */
export async function prepareLearningBuild(options: PrepareLearningBuildOptions): Promise<PreparedLearningBuild> {
  const activeBefore = (await listActiveCollectionContexts(options.workspaceRoot)).find(
    (context) => context.collection.id === options.collectionId,
  );
  const capturedPredecessor: BuildPredecessor | null = activeBefore
    ? { buildId: activeBefore.build.buildId, manifestHash: activeBefore.build.manifestHash }
    : null;
  const predecessor = options.expectedPredecessor !== undefined
    ? options.expectedPredecessor
    : capturedPredecessor;

  const compileInput = adaptSynthesisToCompileInput({
    routeKey: options.routeKey,
    collectionId: options.collectionId,
    collectionName: options.collectionName,
    description: options.description,
    skillName: options.skillName,
    skillOutputPath: options.skillOutputPath,
    sourceInputs: options.sourceInputs,
    books: options.books.map((entry) => entry.book),
    synthesis: options.synthesis,
    curationFingerprint: options.curationFingerprint,
  });
  validateLearningCompileInput(options.synthesis, compileInput);

  const runtime = await buildCollectionRuntime(compileInput, {
    ...(options.portableExcerptPolicy ? { portableExcerptPolicy: options.portableExcerptPolicy } : {}),
  });

  const stagingRoot = join(options.workspaceRoot, ".work/learning-build-staging", randomUUID());
  try {
    const authorityStagingRoot = join(stagingRoot, "authority");
    await stageLearningAuthority(authorityStagingRoot, options, compileInput);

    const runtimeStagingRoot = join(stagingRoot, "runtime");
    const skillStagingRoot = join(stagingRoot, "skill");
    await writeAll(runtimeStagingRoot, buildDistOutputFiles(compileInput, runtime));
    await writeAll(
      skillStagingRoot,
      runtime.skill.files.map((file) => ({ path: `dist/${file.path}`, contents: file.contents })),
    );
    const stagedRuntimeRoot = join(runtimeStagingRoot, "dist");
    const stagedSkillRoot = join(skillStagingRoot, "dist");

    const bookManifestBooks = options.books
      .map(({ book, relativePath, packageId, packageTreeHash, occurrenceDiagnostics, sourceReuseDecision }) => ({
        bookKey: book.bookSlug,
        relativePath,
        sourceSha256: book.loadedBook.manifest.sourceSha256,
        sourceFormat: book.loadedBook.manifest.sourceFormat,
        parserProfile: book.loadedBook.manifest.parserProfile,
        parserFingerprint: book.loadedBook.manifest.parserFingerprint,
        packageId,
        packageTreeHash,
        occurrenceId: occurrenceDiagnostics.occurrenceId,
        ...(sourceReuseDecision ? { sourceReuseDecision } : {}),
      }))
      .sort((left, right) => left.bookKey.localeCompare(right.bookKey));

    const [authorityHash, runtimeHash, skillHash] = await Promise.all([
      treeHash(authorityStagingRoot),
      treeHash(stagedRuntimeRoot),
      treeHash(stagedSkillRoot),
    ]);
    const manifest = collectionBuildManifestSchema.parse({
      schemaVersion: 1,
      collectionId: options.collectionId,
      routeKey: options.routeKey,
      curationDescriptorFingerprint: compileInput.curationFingerprint,
      sourceInputs: [...options.sourceInputs],
      books: bookManifestBooks,
      artifacts: { authority: authorityHash, runtime: runtimeHash, skill: skillHash },
      validation: { passed: true, checkedRules: ["runtime-schema", "skill-structure"] },
    });
    const manifestHash = hashCanonical(manifest);
    const buildId = `build_${manifestHash.slice("sha256:".length)}`;

    const persistedBuild = await sealBuild({
      workspaceRoot: options.workspaceRoot,
      buildId,
      manifest,
      authorityRoot: authorityStagingRoot,
      runtimeRoot: stagedRuntimeRoot,
      skillRoot: stagedSkillRoot,
    });

    const distIndexSummary = buildDistIndexSummaryFromRuntime(options.collectionId, options.routeKey, runtime);

    return {
      workspaceRoot: options.workspaceRoot,
      collectionId: options.collectionId,
      routeKey: options.routeKey,
      skillName: options.skillName,
      skillOutputPath: options.skillOutputPath,
      predecessor,
      persistedBuild,
      distIndexSummary,
    };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}

/**
 * Activates a build `prepareLearningBuild` already sealed. Safe to call more than once for the
 * same `prepared` value (idempotent — a second call recognizes the build is already active and
 * returns without re-materializing anything) and safe to call after a crash left a leftover
 * operation from a previous attempt (`recoverActivation` runs first, under the same lock).
 * `onStep` exists only for tests that need to simulate a crash at a specific activation step.
 */
export async function activatePreparedBuild(
  prepared: PreparedLearningBuild,
  options: { readonly onStep?: ActivationStepHook } = {},
): Promise<ActivatedLearningBuild> {
  const { workspaceRoot, collectionId, routeKey, skillName, skillOutputPath, persistedBuild, predecessor, distIndexSummary } =
    prepared;

  const alreadyActivatedBeforeLock = await findAlreadyActivatedBuild(
    workspaceRoot,
    collectionId,
    routeKey,
    persistedBuild.buildId,
    persistedBuild.manifestHash,
  );
  if (!alreadyActivatedBeforeLock) await assertPredecessorIsStillCurrent(workspaceRoot, collectionId, predecessor);

  const skillTarget = await resolveSkillDestination(workspaceRoot, skillOutputPath, skillName);

  await withWorkspaceWriteLock(workspaceRoot, async () => {
    await recoverActivation(workspaceRoot);
    const alreadyActivated = await findAlreadyActivatedBuild(
      workspaceRoot,
      collectionId,
      routeKey,
      persistedBuild.buildId,
      persistedBuild.manifestHash,
    );
    if (alreadyActivated) return;

    await assertPredecessorIsStillCurrent(workspaceRoot, collectionId, predecessor);
    const contextsBeforeActivation = await listActiveCollectionContexts(workspaceRoot);
    const previousContext = contextsBeforeActivation.find((context) => context.collection.id === collectionId);
    const activeRoster = contextsBeforeActivation.filter((context) => context.collection.id !== collectionId);
    const rosterSummaries = await Promise.all(activeRoster.map(buildDistIndexSummaryFromActiveContext));

    const targets: ActivationTarget[] = [
      { id: "collection-routes-target", kind: "collection-routes", relativePath: "collections" },
      { id: "dist-target", kind: "dist", relativePath: "dist" },
      { id: "local-sources-target", kind: "local-sources", relativePath: "local-sources" },
      { id: "skill-target", kind: "skill", relativePath: skillTarget.relativePath },
    ];
    if (previousContext && previousContext.collection.skill_name !== skillName) {
      const retiredSkill = await resolveSkillDestination(
        workspaceRoot,
        previousContext.collection.skillOutputPath,
        previousContext.collection.skill_name,
      );
      if (retiredSkill.relativePath !== skillTarget.relativePath) {
        targets.push({ id: "retired-skill-target", kind: "remove", relativePath: retiredSkill.relativePath });
      }
    }

    const handle = await beginActivation(workspaceRoot, targets);

    const bookProjection = persistedBuild.manifest.books.map((book) => ({
      bookKey: book.bookKey,
      packageId: book.packageId,
      packageTreeHash: book.packageTreeHash,
    }));
    await materializeActivationCandidate({
      workspaceRoot,
      candidateRoot: handle.candidateRoot,
      routeKey,
      sealedRuntimeRoot: persistedBuild.runtimeRoot,
      sealedRuntimeTreeHash: persistedBuild.manifest.artifacts.runtime,
      sealedSkillRoot: persistedBuild.skillRoot,
      sealedSkillTreeHash: persistedBuild.manifest.artifacts.skill,
      skillTargetRelativePath: skillTarget.relativePath,
      books: bookProjection,
      distIndexSummaries: [...rosterSummaries, distIndexSummary],
      collectionProjections: [
        ...activeRoster.map((context) => ({
          routeKey: context.routeKey,
          sealedRuntimeRoot: context.build.runtimeRoot,
          sealedRuntimeTreeHash: context.build.manifest.artifacts.runtime,
          books: context.build.manifest.books.map((book) => ({
            bookKey: book.bookKey,
            packageId: book.packageId,
            packageTreeHash: book.packageTreeHash,
          })),
        })),
        {
          routeKey,
          sealedRuntimeRoot: persistedBuild.runtimeRoot,
          sealedRuntimeTreeHash: persistedBuild.manifest.artifacts.runtime,
          books: bookProjection,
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
    const currentPointerPath = join(routesCandidateRoot, routeKey, "current.json");
    await mkdir(dirname(currentPointerPath), { recursive: true });
    await writeFile(
      currentPointerPath,
      canonicalJsonFile({
        schemaVersion: 1,
        collectionId,
        routeKey,
        buildId: persistedBuild.buildId,
        manifestHash: persistedBuild.manifestHash,
      }),
      "utf8",
    );

    await sealActivationCandidate(workspaceRoot, handle);
    await runActivationSafely(workspaceRoot, handle, {
      ...(options.onStep ? { onStep: options.onStep } : {}),
    });
  });

  return { buildId: persistedBuild.buildId, manifestHash: persistedBuild.manifestHash };
}

export type BuildLearningCollectionResult = {
  readonly status: "completed";
  readonly nextAction: null;
  readonly buildId: string;
};

/** The ordinary-build path: prepare immediately followed by activation, no review step. */
export async function buildLearningCollection(
  options: PrepareLearningBuildOptions,
): Promise<BuildLearningCollectionResult> {
  const prepared = await prepareLearningBuild(options);
  const activated = await activatePreparedBuild(prepared);
  return { status: "completed", nextAction: null, buildId: activated.buildId };
}
