import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  BookRuntime,
  ChapterCoverageReport,
  ChapterDigestRuntime,
  CollectionOverview,
  KnowledgePresentation,
  MethodChainRuntime,
  PortableExcerptPolicy,
  PublicationDecision,
  PublicationSourceManifest,
  ViewIndex,
} from "@bkg/schema";
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import type { CompileInput, PublicationProjection } from "../compile-input.js";
import { buildBookRuntimes } from "../emit-book-runtime.js";
import { buildChapterDigestOutputs } from "../emit-chapter-digests.js";
import { buildDistData, type DistData } from "../emit-dist-data.js";
import { buildDistIndex } from "../emit-dist-index.js";
import { buildLocalSources, type LocalSources } from "../emit-local-sources.js";
import { buildOverview } from "../emit-overview.js";
import {
  buildPublicationIdentityCandidates,
  type Authoritative,
  type IdentityCandidates,
} from "../identity-ledger.js";
import { DIST_DATA_DIR, DIST_DIR, DIST_SKILLS_DIR, LOCAL_SOURCES_DIR } from "../paths.js";
import { buildCollectionSkill, type SkillBuild } from "../skill/build-skill.js";
import { validateOutputs } from "../validate-outputs.js";
import { buildCanvas } from "../views/emit-canvas.js";
import { buildMethodChains } from "../views/emit-method-chain.js";
import { buildViewIndex, presentationKeys } from "../views/emit-view-index.js";
import {
  mergeArtifactScanReports,
  scanArtifactTree,
  scanPortableAuthority,
  type ArtifactScanLimits,
  type PortableAuthorityDocument,
} from "./artifact-scan.js";
import { buildIsolationPlan, projectCompileInput } from "./isolation.js";
import { assertPortablePublication, registerSkillExcerptUsage } from "./portable-budget.js";
import { applyPublicationStatus, evaluateRelease } from "./release-gate.js";
import type { TransactionTarget } from "./transaction.js";
import { hashCanonical } from "../fingerprint.js";
import type { WebAssetInventory } from "./web-assets.js";
import type { BookPromotionFinalization } from "../identity-ledger.js";

export class BuildCandidateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BuildCandidateError";
  }
}

export type CollectionRuntimeBuild = {
  readonly localSources: LocalSources;
  readonly data: DistData;
  readonly bookRuntimes: readonly BookRuntime[];
  readonly canvas: KnowledgePresentation;
  readonly methodChains: readonly MethodChainRuntime[];
  readonly viewIndex: ViewIndex;
  readonly overview: CollectionOverview;
  readonly skill: SkillBuild;
  readonly presentationKeys: readonly string[];
  readonly chapterDigests: readonly { readonly bookKey: string; readonly digest: ChapterDigestRuntime }[];
  readonly chapterCoverageReports: readonly ChapterCoverageReport[];
};

/**
 * Everything D1/D2/the Skill renderer compute purely from a `CompileInput`, shared by `compile
 * staging` and `compile publish` so neither can silently diverge from a copy of the same chain.
 */
export async function buildCollectionRuntime(
  input: CompileInput,
  options: { readonly portableExcerptPolicy?: Partial<PortableExcerptPolicy> } = {},
): Promise<CollectionRuntimeBuild> {
  const localSources = buildLocalSources(input);
  const localSourceFingerprints = Object.fromEntries(
    localSources.books.map((book) => [book.bookKey, book.fingerprint]),
  );
  const initialData = buildDistData(input, {
    localSourceFingerprints,
    ...(options.portableExcerptPolicy ? { portableExcerptPolicy: options.portableExcerptPolicy } : {}),
  });
  const bookRuntimes = await buildBookRuntimes(input, initialData);
  const canvas = await buildCanvas(input, initialData);
  const methodChains = buildMethodChains(input, initialData);
  const viewIndex = buildViewIndex(initialData, canvas, methodChains);
  const keys = presentationKeys(canvas, methodChains);
  const overview = buildOverview(input, initialData, viewIndex);
  const chapterDigests = input.books.flatMap((book) =>
    buildChapterDigestOutputs(book).map((entry) => ({ bookKey: book.manifest.bookKey, digest: entry.runtime })),
  );
  const chapterCoverageReports = input.books
    .map((book) => book.chapterDigests?.report)
    .filter((report): report is ChapterCoverageReport => report !== undefined);
  const skill = buildCollectionSkill({
    input,
    data: initialData,
    books: bookRuntimes,
    canvas,
    methodChains,
    viewIndex,
    chapterDigests,
    chapterCoverageReports,
  });
  const data: DistData = {
    ...initialData,
    excerptRegistry: registerSkillExcerptUsage(initialData.excerptRegistry, skill, input.collection.id, input.routeKey),
  };
  return {
    localSources,
    data,
    bookRuntimes,
    canvas,
    methodChains,
    viewIndex,
    overview,
    skill,
    presentationKeys: keys,
    chapterDigests,
    chapterCoverageReports,
  };
}

export type BuildCandidateCollectionInput = {
  readonly original: CompileInput;
  /** Validated, workspace-relative POSIX path (e.g. `.agents/skills/negotiation-strategy`). */
  readonly skillRelativePath: string;
  readonly previousIdentity: Authoritative;
  readonly sourceManifest: PublicationSourceManifest;
  /** Exact run-bound receipts, already verified against the candidate curation lock. */
  readonly promotionFinalizations?: Readonly<Record<string, BookPromotionFinalization>>;
};

type TargetMetadata = {
  readonly routeKey: string;
  readonly collectionId: string;
  readonly bookKeys: readonly string[];
  readonly skillRelativePath: string;
};

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/** Mirrors release-gate.ts's own floor-check count; used only for a blocked collection's summary, never built into a runtime. */
function rawKnowledgeNodeCount(input: CompileInput): number {
  return input.books.reduce((count, book) => count + book.bookMap.items.length, 0) + input.synthesis.items.length;
}

/**
 * Derives the full transaction target set from collection metadata alone (routeKey, bookKeys,
 * skillRelativePath) — it never needs the built runtime, so a caller can compute it before
 * beginning the transaction, independent of whatever the release gate later decides.
 */
export function computeTransactionTargets(collections: readonly TargetMetadata[]): TransactionTarget[] {
  const bookKeys = sortedUnique(collections.flatMap((collection) => collection.bookKeys));
  const sortedCollections = [...collections].sort((left, right) =>
    left.routeKey < right.routeKey ? -1 : left.routeKey > right.routeKey ? 1 : 0,
  );

  const targets: TransactionTarget[] = [
    { id: "dist", kind: "dist", relativePath: "dist" },
    { id: "local-sources", kind: "local-sources", relativePath: "local-sources" },
  ];
  for (const bookKey of bookKeys) {
    targets.push({
      id: `book-identity:${bookKey}`,
      kind: "book-identity",
      relativePath: `curation/books/${bookKey}/identity.lock.json`,
    });
  }
  for (const collection of sortedCollections) {
    targets.push({
      id: `collection-identity:${collection.routeKey}`,
      kind: "collection-identity",
      relativePath: `curation/collections/${collection.routeKey}/identity.lock.json`,
    });
    targets.push({
      id: `source-manifest:${collection.collectionId}`,
      kind: "source-manifest",
      relativePath: `compiled/collections/${collection.collectionId}/source-manifest.json`,
    });
    targets.push({
      id: `skill:${collection.routeKey}`,
      kind: "skill",
      relativePath: collection.skillRelativePath,
    });
  }
  targets.push({ id: "build-report", kind: "build-report", relativePath: "build-report.json" });
  return targets;
}

/**
 * Workflow (P0-F) variant of `computeTransactionTargets`. Two differences from the D1-D3 target
 * set: (1) `rewrittenBookKeys` is a caller-filtered list — pass only books whose compiled/curation
 * bytes actually need to move; `unchanged` and pure-`renamed` books (see `workflow/change-set.ts`)
 * are simply absent from this list, so their Book Package and curation bytes are never touched by
 * this transaction. (2) each rewritten book gets one `compiled-book` and one `book-curation`
 * *directory* target instead of the old single-file `book-identity` target, and each collection
 * gets one `collection-curation` directory target instead of `collection-identity` — carrying
 * `book-map.yaml`/`anchors.lock.json`/`identity.lock.json` (or the Collection equivalent) as one
 * non-overlapping unit. The old `book-identity`/`collection-identity` *file* kinds are never
 * declared alongside these — see `assertNoTargetOverlaps` in `transaction.test.ts`.
 */
export function computeWorkflowTransactionTargets(
  collections: readonly TargetMetadata[],
  rewrittenBookKeys: readonly string[],
): TransactionTarget[] {
  const bookKeys = sortedUnique(rewrittenBookKeys);
  const sortedCollections = [...collections].sort((left, right) =>
    left.routeKey < right.routeKey ? -1 : left.routeKey > right.routeKey ? 1 : 0,
  );

  const targets: TransactionTarget[] = [
    { id: "dist", kind: "dist", relativePath: "dist" },
    { id: "local-sources", kind: "local-sources", relativePath: "local-sources" },
  ];
  for (const bookKey of bookKeys) {
    targets.push({
      id: `compiled-book:${bookKey}`,
      kind: "compiled-book",
      relativePath: `compiled/books/${bookKey}`,
    });
    targets.push({
      id: `book-curation:${bookKey}`,
      kind: "book-curation",
      relativePath: `curation/books/${bookKey}`,
    });
  }
  for (const collection of sortedCollections) {
    targets.push({
      id: `collection-curation:${collection.routeKey}`,
      kind: "collection-curation",
      relativePath: `curation/collections/${collection.routeKey}`,
    });
    targets.push({
      id: `source-manifest:${collection.collectionId}`,
      kind: "source-manifest",
      relativePath: `compiled/collections/${collection.collectionId}/source-manifest.json`,
    });
    targets.push({
      id: `skill:${collection.routeKey}`,
      kind: "skill",
      relativePath: collection.skillRelativePath,
    });
  }
  targets.push({ id: "build-report", kind: "build-report", relativePath: "build-report.json" });
  return targets;
}

/**
 * A Collection curation directory or Skill directory a rename has already superseded. The caller
 * (a rename flow) is responsible for determining which old paths are genuinely obsolete — this
 * function's job is limited to shaping them into valid `obsolete-directory` targets with stable
 * ids; `beginPublicationTransaction`'s own `assertTombstoneAllowlisted` still re-validates every
 * path before any transaction may begin, so this function granting no authority of its own.
 * Never a book kind: a confirmed-removed book keeps its Book Package as an active orphan
 * (`curation/books/<bookKey>` and `compiled/books/<bookKey>` are never tombstoned — see
 * `assertTombstoneAllowlisted` in transaction.ts) — dropping a book from a Collection is simply
 * omitting its bookKey from that Collection's own `computeWorkflowTransactionTargets` inputs.
 */
export type ObsoleteWorkflowDirectory =
  | { readonly kind: "collection-curation"; readonly routeKey: string }
  | { readonly kind: "skill"; readonly skillRelativePath: string };

export function computeWorkflowTombstoneTargets(
  obsolete: readonly ObsoleteWorkflowDirectory[],
): TransactionTarget[] {
  return obsolete.map((entry) =>
    entry.kind === "collection-curation"
      ? {
          id: `obsolete-collection-curation:${entry.routeKey}`,
          kind: "obsolete-directory",
          relativePath: `curation/collections/${entry.routeKey}`,
        }
      : {
          id: `obsolete-skill:${entry.skillRelativePath}`,
          kind: "obsolete-directory",
          relativePath: entry.skillRelativePath,
        },
  );
}

/**
 * The single `workflow-receipt` transaction target for a Collection —
 * `compiled/collections/<collectionId>/workflow-receipt.json`. See `workflow/publication-
 * receipt.ts` for the self-reference-free sequence that builds and seals one of these; this
 * function is purely the target-shape half, kept alongside the other `computeWorkflow*Targets`
 * helpers rather than in that module so every workflow target kind is discoverable from one place.
 */
export function computeWorkflowReceiptTarget(collectionId: string): TransactionTarget {
  return {
    id: `workflow-receipt:${collectionId}`,
    kind: "workflow-receipt",
    relativePath: `compiled/collections/${collectionId}/workflow-receipt.json`,
  };
}

export type CollectionCandidateSummary = {
  readonly collectionId: string;
  readonly routeKey: string;
  readonly decision: PublicationDecision;
  readonly nodeCount: number;
  readonly crossBookEdgeCount: number;
  readonly presentationCount: number;
  readonly skillManifestHash: string;
};

export type BuildCandidateResult = {
  readonly status: "published" | "degraded" | "blocked";
  readonly collections: readonly CollectionCandidateSummary[];
  readonly identityCandidates: Readonly<Record<string, IdentityCandidates>>;
  readonly excerptBudget: { readonly bookCount: number; readonly usedGraphemes: number; readonly maxGraphemes: number };
  readonly scanReport: ReturnType<typeof mergeArtifactScanReports>;
};

export type BuildCandidateOptions = {
  readonly candidateRoot: string;
  readonly portableAuthorityDocuments: readonly PortableAuthorityDocument[];
  /** Immutable bytes captured by `captureWebAssetInventory`; never re-read from disk here. */
  readonly webAssets: WebAssetInventory;
  readonly portableExcerptPolicy?: Partial<PortableExcerptPolicy>;
  readonly scanLimits?: ArtifactScanLimits;
  /**
   * Publication-only finalization for bytes that the runtime builder had to consume through a
   * temporary compatibility view. Runs after every candidate file has been written and strictly
   * before the security scan, so the scanned tree is always the exact tree later hashed/promoted.
   */
  readonly finalizeCandidateTreeBeforeScan?: () => Promise<void>;
};

async function writeCandidateFile(candidateRoot: string, relativePath: string, contents: string): Promise<void> {
  const target = join(candidateRoot, ...relativePath.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, contents, "utf8");
}

/**
 * Hashes every file currently under `candidateRoot` (sorted by path, content-addressed), for the
 * build report's `outputManifestHash`. Must run before `build-report.json` itself is written —
 * covering it would make the report hash part of what it reports, an unbreakable self-reference.
 * Deliberately excludes nothing else: portable dist/, local-sources/, the Skill mirrors, and every
 * identity/source-manifest candidate all participate.
 */
export async function computeCandidateOutputManifestHash(candidateRoot: string): Promise<string> {
  const files: { path: string; sha256: string }[] = [];
  async function walk(dir: string, relative: string): Promise<void> {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    for (const entry of entries) {
      const absoluteChild = join(dir, entry.name);
      const relativeChild = relative ? `${relative}/${entry.name}` : entry.name;
      const info = await lstat(absoluteChild);
      if (info.isDirectory()) {
        await walk(absoluteChild, relativeChild);
      } else if (info.isFile()) {
        files.push({ path: relativeChild, sha256: hashCanonical(await readFile(absoluteChild, "utf8")) });
      }
    }
  }
  await walk(candidateRoot, "");
  return hashCanonical(files);
}

/**
 * Builds a complete, scanned publication candidate for one or more collections into an
 * already-created (mode `0700`) candidate directory. Follows the fixed sequence from Decision 4:
 * isolate → project → evaluate release → build D1/D2/Skill runtime → apply maintenance status →
 * merge workspace excerpt usage → build identity → validate schemas → write candidate → scan.
 * A `blocked` decision for any collection still finishes building/writing/scanning everything (a
 * dry-run preview needs the full picture); the caller is responsible for never calling
 * `commitPublicationTransaction` when `status !== "published" && status !== "degraded"`... this
 * function never renames anything itself, so that guarantee costs the caller nothing to keep.
 */
export async function buildPublicationCandidate(
  collections: readonly BuildCandidateCollectionInput[],
  options: BuildCandidateOptions,
): Promise<BuildCandidateResult> {
  if (collections.length === 0) throw new BuildCandidateError("候选至少需要一个 Collection");
  if (!options.webAssets.assets.some((asset) => asset.path === "index.html")) {
    throw new BuildCandidateError("webAssets 缺少 index.html：候选不能在没有可部署 Web shell 的情况下提交");
  }
  // assertPortablePublication (unlike buildDistData) requires a fully-populated policy: a
  // caller-supplied partial override must be merged onto the default, never used bare.
  const policy: PortableExcerptPolicy = { ...DEFAULT_PORTABLE_EXCERPT_POLICY, ...options.portableExcerptPolicy };

  const built = collections.map((collection) => {
    const plan = buildIsolationPlan(collection.original);
    const projected: PublicationProjection = projectCompileInput(collection.original, plan);
    const decision = evaluateRelease(collection.original, projected, plan);
    return { collection, plan, projected, decision };
  });

  // A blocked projection can be structurally unbuildable (its own required default Canvas preset
  // may have been isolated away) — buildCanvas/buildMethodChains assume a self-consistent input
  // and throw rather than degrade gracefully; buildDistData also outright refuses `original`
  // as-is whenever isolatedSourceRefs is non-empty (Decision 4). Since nothing from a blocked
  // collection is ever committed, skip the D1/D2/Skill pipeline for it entirely rather than
  // feeding it an input neither branch can safely accept.
  const buildable = built.filter((entry) => entry.decision.status !== "blocked");
  const blocked = built.filter((entry) => entry.decision.status === "blocked");

  const runtimes = await Promise.all(
    buildable.map(async ({ collection, projected, decision }) => {
      const runtime = await buildCollectionRuntime(projected, { portableExcerptPolicy: policy });
      const data = applyPublicationStatus(runtime.data, decision);
      return { collection, projected, decision, runtime: { ...runtime, data } };
    }),
  );

  let workspaceExcerptBudget: { bookCount: number; usedGraphemes: number; maxGraphemes: number };
  let excerptBudgetBlockedReason: string | null = null;
  if (runtimes.length > 0) {
    try {
      const budget = assertPortablePublication(
        runtimes.map(({ collection, runtime }) => ({
          collectionId: collection.original.collection.id,
          routeKey: collection.original.routeKey,
          registry: runtime.data.excerptRegistry,
          sources: runtime.data.sources,
          skill: runtime.skill,
        })),
        policy,
      );
      const maxGraphemes = budget.books.reduce((sum, book) => sum + book.maxPortableGraphemes, 0);
      const usedGraphemes = budget.books.reduce((sum, book) => sum + book.totalUniqueGraphemes, 0);
      workspaceExcerptBudget = { bookCount: budget.books.length, usedGraphemes, maxGraphemes };
    } catch (error) {
      excerptBudgetBlockedReason = error instanceof Error ? error.message : String(error);
      workspaceExcerptBudget = { bookCount: 0, usedGraphemes: 0, maxGraphemes: 0 };
    }
  } else {
    workspaceExcerptBudget = { bookCount: 0, usedGraphemes: 0, maxGraphemes: 0 };
  }

  const identityByRoute: Record<string, IdentityCandidates> = {};
  const summaries: CollectionCandidateSummary[] = [];
  const distIndex = buildDistIndex(
    runtimes.map(({ collection, runtime }) => ({
      input: collection.original,
      data: runtime.data,
      presentationCount: runtime.canvas.presets.length + runtime.methodChains.length,
      hasSkill: true,
    })),
  );

  for (const { collection, projected, decision, runtime } of runtimes) {
    const identityCandidates = buildPublicationIdentityCandidates(
      collection.original,
      projected,
      runtime.data,
      collection.previousIdentity,
      runtime.presentationKeys,
      collection.promotionFinalizations ?? {},
    );
    identityByRoute[collection.original.routeKey] = identityCandidates;

    validateOutputs(
      runtime.data,
      runtime.localSources,
      runtime.bookRuntimes,
      runtime.overview,
      distIndex,
      identityCandidates,
      runtime.canvas,
      runtime.methodChains,
      runtime.viewIndex,
      {
        skill: runtime.skill,
        sourceManifest: collection.sourceManifest,
        chapterDigests: runtime.chapterDigests,
        chapterCoverageReports: runtime.chapterCoverageReports,
      },
    );

    summaries.push({
      collectionId: collection.original.collection.id,
      routeKey: collection.original.routeKey,
      decision,
      nodeCount: runtime.data.nodes.length,
      crossBookEdgeCount: runtime.data.edges.filter((edge) => edge.crossBook).length,
      presentationCount: runtime.canvas.presets.length + runtime.methodChains.length,
      skillManifestHash: runtime.skill.manifest.manifestHash,
    });
  }

  for (const { collection, decision } of blocked) {
    identityByRoute[collection.original.routeKey] = emptyIdentityCandidates(collection.previousIdentity);
    summaries.push({
      collectionId: collection.original.collection.id,
      routeKey: collection.original.routeKey,
      decision,
      // Nothing was built for a blocked collection (see above); these describe its current,
      // unchanged state from the raw curation input, not a real candidate runtime.
      nodeCount: rawKnowledgeNodeCount(collection.original),
      crossBookEdgeCount: collection.original.connections.connections.length,
      presentationCount: 0,
      skillManifestHash: hashCanonical({ blocked: true, collectionId: collection.original.collection.id }),
    });
  }

  const overallStatus: "published" | "degraded" | "blocked" =
    excerptBudgetBlockedReason || blocked.length > 0
      ? "blocked"
      : summaries.some((summary) => summary.decision.status === "degraded")
        ? "degraded"
        : "published";

  await writeCandidateTree(options.candidateRoot, distIndex, runtimes, identityByRoute, collections, options.webAssets);
  await options.finalizeCandidateTreeBeforeScan?.();

  const treeScan = await scanArtifactTree(options.candidateRoot, options.scanLimits);
  const authorityScan = scanPortableAuthority(options.portableAuthorityDocuments);
  const scanReport = mergeArtifactScanReports([treeScan, authorityScan]);

  const finalStatus: "published" | "degraded" | "blocked" =
    scanReport.blockingFindingCount > 0 ? "blocked" : overallStatus;

  return {
    status: finalStatus,
    collections: summaries,
    identityCandidates: identityByRoute,
    excerptBudget: workspaceExcerptBudget,
    scanReport,
  };
}

function emptyIdentityCandidates(previous: Authoritative): IdentityCandidates {
  // A blocked collection's identity must never advance; echo the previous ledger unchanged so
  // downstream code has a well-typed value without pretending anything new was published.
  const emptyLedger = { schemaVersion: 1 as const, publishedKeys: { items: {}, relations: {}, sources: {}, presentations: {} } };
  return {
    books: Object.fromEntries(Object.entries(previous.books ?? {})),
    collection: previous.collection ?? emptyLedger,
  };
}

async function writeCandidateTree(
  candidateRoot: string,
  distIndex: ReturnType<typeof buildDistIndex>,
  runtimes: readonly {
    readonly collection: BuildCandidateCollectionInput;
    readonly runtime: CollectionRuntimeBuild;
  }[],
  identityByRoute: Readonly<Record<string, IdentityCandidates>>,
  originalCollections: readonly BuildCandidateCollectionInput[],
  webAssets: WebAssetInventory,
): Promise<void> {
  // Decision 4: the Web shell is immutable captured bytes, written as-is — never re-read from
  // `packages/web/dist` here, so a build that changes mid-publish can never silently leak in.
  for (const asset of webAssets.assets) {
    await writeCandidateFile(candidateRoot, `${DIST_DIR}/${asset.path}`, asset.contents);
  }

  await writeCandidateFile(candidateRoot, `${DIST_DATA_DIR}/index.json`, canonicalJsonFile(distIndex));

  const localBooks = new Map<string, { bookKey: string; fingerprint: string; index: unknown; chapters: readonly { path: string; contents: string }[] }>();
  for (const { runtime } of runtimes) {
    for (const book of runtime.localSources.books) {
      const existing = localBooks.get(book.bookKey);
      if (existing && existing.fingerprint !== book.fingerprint) {
        throw new BuildCandidateError(`多个 Collection 使用了内容不同的同名书籍：${book.bookKey}`);
      }
      localBooks.set(book.bookKey, book);
    }
  }
  await writeCandidateFile(
    candidateRoot,
    `${LOCAL_SOURCES_DIR}/index.json`,
    canonicalJsonFile({
      books: [...localBooks.values()]
        .sort((left, right) => left.bookKey.localeCompare(right.bookKey))
        .map((book) => ({ bookKey: book.bookKey, path: `books/${book.bookKey}/index.json` })),
    }),
  );
  for (const book of localBooks.values()) {
    await writeCandidateFile(candidateRoot, `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/index.json`, canonicalJsonFile(book.index));
    for (const chapter of book.chapters) {
      await writeCandidateFile(candidateRoot, `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/${chapter.path}`, chapter.contents);
    }
  }

  for (const { collection, runtime } of runtimes) {
    const input = collection.original;
    const collectionDir = `${DIST_DATA_DIR}/collections/${input.routeKey}`;
    const files: { readonly path: string; readonly contents: string }[] = [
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
      ...runtime.chapterCoverageReports.map((report) => ({
        path: `${DIST_DATA_DIR}/books/${report.bookKey}/chapter-coverage.json`,
        contents: canonicalJsonFile(report),
      })),
      ...runtime.chapterDigests.map((entry) => ({
        path: `${DIST_DATA_DIR}/books/${entry.bookKey}/chapter-digests/${entry.digest.chapterKey}.json`,
        contents: canonicalJsonFile(entry.digest),
      })),
      // Decision 2: one renderer, the exact same bytes land in both outlets. Never re-derive.
      ...runtime.skill.files.map((file) => ({
        path: `${DIST_SKILLS_DIR}/${input.routeKey}/${file.path}`,
        contents: file.contents,
      })),
      ...runtime.skill.files.map((file) => ({
        path: `${collection.skillRelativePath}/${file.path}`,
        contents: file.contents,
      })),
    ];
    for (const file of files) await writeCandidateFile(candidateRoot, file.path, file.contents);

    const identityCandidates = identityByRoute[input.routeKey]!;
    for (const [bookKey, ledger] of Object.entries(identityCandidates.books)) {
      await writeCandidateFile(candidateRoot, `curation/books/${bookKey}/identity.lock.json`, canonicalJsonFile(ledger));
    }
    await writeCandidateFile(
      candidateRoot,
      `curation/collections/${input.routeKey}/identity.lock.json`,
      canonicalJsonFile(identityCandidates.collection),
    );
  }

  for (const collection of originalCollections) {
    await writeCandidateFile(
      candidateRoot,
      `compiled/collections/${collection.original.collection.id}/source-manifest.json`,
      canonicalJsonFile(collection.sourceManifest),
    );
  }
}
