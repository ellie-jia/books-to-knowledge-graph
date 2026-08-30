import {
  rebuildExperimentAcceptedResultSchema,
  rebuildExperimentPendingResultSchema,
  REBUILD_EXPERIMENT_NEXT_ACTION,
  type BookKnowledge,
  type CollectionLearningSynthesis,
  type PortableExcerptPolicy,
  type RebuildExperimentAcceptedResult,
  type RebuildExperimentPendingResult,
} from "@bkg/schema";
import { loadActiveCollectionContext } from "../collection-storage/active-collection.js";
import { occurrenceDiagnosticsPath, readProjectedBookPackage } from "../collection-storage/source-library.js";
import {
  initializePlanBIdentityLedger,
  type PlanBIdentityBinding,
} from "../collection-synthesis/identity-ledger.js";
import { deriveNodeId } from "../ids.js";
import {
  activatePreparedBuild,
  prepareLearningBuild,
  readPlanBIdentityLedgerFromActiveContext,
  type LearningBuildBookInput,
  type PreparedLearningBuild,
} from "../runtime/learning-build.js";
import type { PinnedSynthesisBook } from "../runtime/synthesis-adapter.js";

/**
 * TEMPORARY (plan Task 9). One-time migration of an existing Collection from the legacy pipeline
 * onto Plan B: rebuilds it as a new sealed candidate under the *same* `collectionId`/`routeKey`
 * without touching `current.json`, so a human can review the candidate before an explicit accept
 * atomically swaps it in as the new active build. Delete alongside `rebuild-experiment.ts`
 * (schema) and the CLI wrapper once every existing Collection has gone through this once.
 *
 * Deliberately does not generate Book Knowledge or synthesis itself — Tasks 4 and 6 already own
 * that (their own injected-callback seam is where a model or a human curator supplies content);
 * this module only owns the migration-specific plumbing: reusing the legacy build's already-
 * ingested book packages (no re-parsing), and seeding a fresh, empty-history Plan B ledger from
 * the candidate's own complete node identity set (ADR 0007 — the legacy ledger is never consulted).
 */

export class RebuildExperimentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RebuildExperimentError";
  }
}

export type RebuildExperimentBook = {
  /** The Plan B bookKey. Ordinarily equal to `legacyBookKey`; the adapter itself rebinds every
   * manifest/chapter/anchor reference to this value regardless of what the legacy package used. */
  readonly bookSlug: string;
  readonly legacyBookKey: string;
  readonly title: string;
  readonly author: string;
  readonly language: string;
  readonly knowledgeId: string;
  readonly knowledge: BookKnowledge;
};

export type PrepareRebuildExperimentOptions = {
  readonly workspaceRoot: string;
  /** UUID or routeKey of the *currently active* (legacy) Collection being migrated. */
  readonly legacyCollectionRef: string;
  readonly collectionName: string;
  readonly description: string;
  readonly skillName: string;
  readonly skillOutputPath: string;
  readonly books: readonly RebuildExperimentBook[];
  readonly synthesis: CollectionLearningSynthesis;
  readonly curationFingerprint: string;
  readonly portableExcerptPolicy?: Partial<PortableExcerptPolicy>;
};

export type PreparedRebuildExperiment = {
  readonly prepared: PreparedLearningBuild;
  readonly result: RebuildExperimentPendingResult;
};

function activeBindingsFor(
  books: readonly RebuildExperimentBook[],
): Readonly<Record<string, PlanBIdentityBinding>> {
  return Object.fromEntries(
    books.flatMap((book) =>
      book.knowledge.nodes.map((node) => [
        deriveNodeId(book.bookSlug, node.itemKey),
        { knowledgeId: book.knowledgeId, itemKey: node.itemKey },
      ]),
    ),
  );
}

/**
 * Seals a migration candidate without activating it. Reuses each book's already-ingested package
 * straight from the legacy active build's own manifest (`packageId`/`packageTreeHash`/
 * `occurrenceId`) — the source hasn't changed, so ADR 0001 says reuse, not re-parse.
 */
export async function prepareRebuildExperimentCandidate(
  options: PrepareRebuildExperimentOptions,
): Promise<PreparedRebuildExperiment> {
  const legacy = await loadActiveCollectionContext(options.workspaceRoot, options.legacyCollectionRef);

  const learningBooks: LearningBuildBookInput[] = await Promise.all(
    options.books.map(async (book) => {
      const manifestBook = legacy.build.manifest.books.find((entry) => entry.bookKey === book.legacyBookKey);
      if (!manifestBook) {
        throw new RebuildExperimentError(`legacy build manifest 中缺少书 ${book.legacyBookKey}`);
      }
      const projected = await readProjectedBookPackage(
        options.workspaceRoot,
        manifestBook.packageId,
        book.legacyBookKey,
        manifestBook.packageTreeHash,
      );
      const pinned: PinnedSynthesisBook = {
        bookSlug: book.bookSlug,
        title: book.title,
        author: book.author,
        language: book.language,
        knowledgeId: book.knowledgeId,
        knowledge: book.knowledge,
        loadedBook: projected,
      };
      return {
        book: pinned,
        relativePath: manifestBook.relativePath,
        packageId: manifestBook.packageId,
        packageTreeHash: manifestBook.packageTreeHash,
        occurrenceDiagnostics: {
          occurrenceId: manifestBook.occurrenceId,
          path: occurrenceDiagnosticsPath(options.workspaceRoot, manifestBook.packageId, manifestBook.occurrenceId),
        },
      };
    }),
  );

  // ADR 0007: a migration candidate always starts fresh history — no predecessor, no retired
  // keys — and never loads or compares against the legacy ledger attached to `legacy.build`.
  const planBIdentityLedger = initializePlanBIdentityLedger(activeBindingsFor(options.books));

  const prepared = await prepareLearningBuild({
    workspaceRoot: options.workspaceRoot,
    collectionId: legacy.collection.id,
    routeKey: legacy.routeKey,
    collectionName: options.collectionName,
    description: options.description,
    skillName: options.skillName,
    skillOutputPath: options.skillOutputPath,
    sourceInputs: legacy.collection.sourceInputs,
    books: learningBooks,
    synthesis: options.synthesis,
    curationFingerprint: options.curationFingerprint,
    planBIdentityLedger,
    ...(options.portableExcerptPolicy ? { portableExcerptPolicy: options.portableExcerptPolicy } : {}),
  });

  return {
    prepared,
    result: rebuildExperimentPendingResultSchema.parse({
      status: "needs_input",
      nextAction: REBUILD_EXPERIMENT_NEXT_ACTION,
      candidateBuildId: prepared.persistedBuild.buildId,
    }),
  };
}

/** Explicit acceptance: atomically activates the candidate and, riding along in the same sealed
 * build, its fresh Plan B ledger. There is no separate ledger-activation step. */
export async function acceptRebuildExperimentCandidate(
  prepared: PreparedLearningBuild,
): Promise<RebuildExperimentAcceptedResult> {
  const activated = await activatePreparedBuild(prepared);
  return rebuildExperimentAcceptedResultSchema.parse({
    status: "completed",
    nextAction: null,
    buildId: activated.buildId,
  });
}

export { readPlanBIdentityLedgerFromActiveContext };
