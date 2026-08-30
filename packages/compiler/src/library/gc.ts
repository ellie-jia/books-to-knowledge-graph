import { mkdir, readFile, readdir, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { VerifiedSealedBuild } from "../collection-storage/sealed-build.js";
import { computeContentId } from "../semantic-library/store.js";
import {
  isLiveOperation,
  OperationRecoveryRequiredError,
  type OperationLiveness,
} from "../workflow/operation-liveness.js";
import type { RetainedBuildDescriptor, RetentionRoots } from "./retention.js";

/**
 * Mark-sweep GC for the shared, content-addressed library — `library/book-packages/`,
 * `library/book-knowledge/`, `library/collection-synthesis/`. Deliberately never touches
 * `library/sources/` anywhere in this module (plan Task 10, Step 4): an original source file is
 * never a GC decision this module is trusted to make at all, automatic or otherwise.
 *
 * Split into a pure computation (`computeGcReport`, fully unit-testable against directly
 * constructed fixtures — no real sealed build ever needs to exist to prove the set logic) and a
 * thin real-filesystem layer (`inventoryLibrary`, `gcDryRun`, `applyGc`) that only ever *reads*
 * during dry-run and only *deletes* in `applyGc`, which a caller must invoke as an explicit,
 * separate second step (plan Step 3).
 */

export type RequestMapping = { readonly requestKey: string; readonly contentId: string };

export type LibraryInventory = {
  readonly packageIds: readonly string[];
  readonly bookKnowledgeObjectIds: readonly string[];
  readonly bookKnowledgeRequests: readonly RequestMapping[];
  readonly collectionSynthesisObjectIds: readonly string[];
  readonly collectionSynthesisRequests: readonly RequestMapping[];
};

export type GcMarkSweepReport = {
  readonly deletablePackageIds: readonly string[];
  readonly deletableKnowledgeIds: readonly string[];
  readonly deletableKnowledgeRequestKeys: readonly string[];
  readonly deletableSynthesisIds: readonly string[];
  readonly deletableSynthesisRequestKeys: readonly string[];
  readonly rootOperationIds: readonly string[];
  readonly blockedOperationIds: readonly [];
};

/** Pure mark-sweep: everything in `inventory` not named by `roots` is deletable. No I/O, no
 * operation-liveness gating — a caller (`gcDryRun`) is responsible for both. */
export function computeGcReport(roots: RetentionRoots, inventory: LibraryInventory): GcMarkSweepReport {
  const deletablePackageIds = inventory.packageIds.filter((id) => !roots.packageIds.has(id));
  const deletableKnowledgeIds = inventory.bookKnowledgeObjectIds.filter((id) => !roots.bookKnowledgeIds.has(id));
  const deletableSynthesisIds = inventory.collectionSynthesisObjectIds.filter((id) => !roots.collectionSynthesisIds.has(id));
  const deletableKnowledgeIdSet = new Set(deletableKnowledgeIds);
  const deletableSynthesisIdSet = new Set(deletableSynthesisIds);
  return {
    deletablePackageIds,
    deletableKnowledgeIds,
    deletableKnowledgeRequestKeys: inventory.bookKnowledgeRequests
      .filter((mapping) => deletableKnowledgeIdSet.has(mapping.contentId))
      .map((mapping) => mapping.requestKey),
    deletableSynthesisIds,
    deletableSynthesisRequestKeys: inventory.collectionSynthesisRequests
      .filter((mapping) => deletableSynthesisIdSet.has(mapping.contentId))
      .map((mapping) => mapping.requestKey),
    rootOperationIds: [],
    blockedOperationIds: [],
  };
}

/**
 * Derives what one real sealed build contributes to GC's roots. `bookKnowledgeIds`/
 * `collectionSynthesisIds` are re-derived from the authority tree's own bytes via
 * `computeContentId` (the same derivation `SemanticLibraryStore` uses to seal them) rather than
 * trusted from any stored id — a legacy build's authority tree simply has no `knowledge.json`/
 * `synthesis.json` files, so it always and correctly contributes empty arrays for both.
 */
export async function describeSealedBuildForRetention(build: VerifiedSealedBuild): Promise<RetainedBuildDescriptor> {
  const bookKnowledgeIds: string[] = [];
  for (const book of build.manifest.books) {
    const knowledgePath = join(build.authorityRoot, "books", book.bookKey, "knowledge.json");
    const raw = await readFile(knowledgePath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (raw !== null) bookKnowledgeIds.push(computeContentId("bk", JSON.parse(raw) as unknown));
  }
  const collectionSynthesisIds: string[] = [];
  const synthesisPath = join(build.authorityRoot, "collections", build.manifest.routeKey, "synthesis.json");
  const synthesisRaw = await readFile(synthesisPath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (synthesisRaw !== null) collectionSynthesisIds.push(computeContentId("cs", JSON.parse(synthesisRaw) as unknown));

  return {
    collectionId: build.manifest.collectionId,
    buildId: build.buildId,
    packageIds: build.manifest.books.map((book) => book.packageId),
    bookKnowledgeIds,
    collectionSynthesisIds,
  };
}

async function listDirNames(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

async function readRequestMappings(dir: string): Promise<RequestMapping[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const mappings: RequestMapping[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const raw = JSON.parse(await readFile(join(dir, entry.name), "utf8")) as RequestMapping;
    mappings.push(raw);
  }
  return mappings;
}

/** Real, read-only enumeration of everything currently in the shared library (never `sources/`). */
export async function inventoryLibrary(workspaceRoot: string): Promise<LibraryInventory> {
  const [packageIds, bookKnowledgeObjectIds, collectionSynthesisObjectIds, bookKnowledgeRequests, collectionSynthesisRequests] =
    await Promise.all([
      listDirNames(join(workspaceRoot, "library/book-packages")),
      listDirNames(join(workspaceRoot, "library/book-knowledge/objects")),
      listDirNames(join(workspaceRoot, "library/collection-synthesis/objects")),
      readRequestMappings(join(workspaceRoot, "library/book-knowledge/requests")),
      readRequestMappings(join(workspaceRoot, "library/collection-synthesis/requests")),
    ]);
  return { packageIds, bookKnowledgeObjectIds, collectionSynthesisObjectIds, bookKnowledgeRequests, collectionSynthesisRequests };
}

/**
 * The real entry point: gates on operation liveness first (an operation whose lease has expired
 * must be recovered or explicitly abandoned before any report can be produced at all — this
 * throws rather than silently excluding it), then reports what mark-sweep would remove. Never
 * deletes anything itself.
 */
export async function gcDryRun(
  workspaceRoot: string,
  roots: RetentionRoots,
  operations: readonly OperationLiveness[],
  now: () => Date = () => new Date(),
): Promise<GcMarkSweepReport> {
  const rootOperationIds: string[] = [];
  const blockedOperationIds: string[] = [];
  for (const operation of operations) {
    try {
      if (isLiveOperation(operation, now)) rootOperationIds.push(operation.operationId);
    } catch (error) {
      if (!(error instanceof OperationRecoveryRequiredError)) throw error;
      blockedOperationIds.push(operation.operationId);
    }
  }
  if (blockedOperationIds.length > 0) {
    throw new OperationRecoveryRequiredError(`operation_recovery_required: ${blockedOperationIds.join(", ")}`);
  }
  const inventory = await inventoryLibrary(workspaceRoot);
  return { ...computeGcReport(roots, inventory), rootOperationIds };
}

/**
 * The second, explicit command deletion requires (plan Step 3) — never called from `gcDryRun`.
 * Removes each unreferenced object's request mapping in the same pass as the object itself, so a
 * mapping can never outlive the object it points to.
 */
export async function applyGc(workspaceRoot: string, report: GcMarkSweepReport): Promise<void> {
  await Promise.all(report.deletablePackageIds.map((id) => rm(join(workspaceRoot, "library/book-packages", id), { recursive: true, force: true })));
  await Promise.all(
    report.deletableKnowledgeIds.map((id) => rm(join(workspaceRoot, "library/book-knowledge/objects", id), { recursive: true, force: true })),
  );
  await Promise.all(
    report.deletableKnowledgeRequestKeys.map((key) =>
      unlink(join(workspaceRoot, "library/book-knowledge/requests", `${key}.json`)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      }),
    ),
  );
  await Promise.all(
    report.deletableSynthesisIds.map((id) => rm(join(workspaceRoot, "library/collection-synthesis/objects", id), { recursive: true, force: true })),
  );
  await Promise.all(
    report.deletableSynthesisRequestKeys.map((key) =>
      unlink(join(workspaceRoot, "library/collection-synthesis/requests", `${key}.json`)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      }),
    ),
  );
}

/** Ensures the directories `inventoryLibrary` reads exist — convenience for tests that seed a
 * fresh workspace and want `readdir`'s ENOENT branches exercised realistically either way. */
export async function ensureLibraryDirsExist(workspaceRoot: string): Promise<void> {
  await Promise.all(
    [
      "library/book-packages",
      "library/book-knowledge/objects",
      "library/book-knowledge/requests",
      "library/collection-synthesis/objects",
      "library/collection-synthesis/requests",
    ].map((relative) => mkdir(join(workspaceRoot, relative), { recursive: true })),
  );
}

export { computeContentId };
