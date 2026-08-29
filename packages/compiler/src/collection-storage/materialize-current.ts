import { cp, lstat, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DistIndexCollectionSummary } from "../emit-dist-index.js";
import { buildDistIndexFromSummaries } from "../emit-dist-index.js";
import { buildBook, type ParsedBookForLocalSources } from "../emit-local-sources.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { readProjectedBookPackage, treeHash } from "./source-library.js";

const DIST_TARGET_RELATIVE_PATH = "dist";
const LOCAL_SOURCES_TARGET_RELATIVE_PATH = "local-sources";

export class MaterializeCandidateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MaterializeCandidateError";
  }
}

export type MaterializeActivationCandidateInput = {
  readonly workspaceRoot: string;
  /** `ActivationHandle.candidateRoot` from `beginActivation` — files land at `<candidateRoot>/<target.relativePath>`. */
  readonly candidateRoot: string;
  /** This build's own route key — the only subtree of the shared `dist` target this call may clear before overlay. */
  readonly routeKey: string;
  /** Absolute path to the sealed Collection build's own `runtime/` subtree (already-compiled, real files). */
  readonly sealedRuntimeRoot: string;
  readonly sealedRuntimeTreeHash: string;
  /** Absolute path to the sealed Collection build's own `skill/` subtree (already-built). */
  readonly sealedSkillRoot: string;
  readonly sealedSkillTreeHash: string;
  /** Where the Skill target belongs — `.agents/skills/<name>` or another approved root; resolved by the caller. */
  readonly skillTargetRelativePath: string;
  /** This Collection build's pinned book packages, exactly as recorded in its build manifest. */
  readonly books: readonly { readonly bookKey: string; readonly packageId: string; readonly packageTreeHash: string }[];
  /** Complete verified active roster after this activation (candidate replaces the same id). */
  readonly collectionProjections?: readonly {
    readonly routeKey: string;
    readonly sealedRuntimeRoot: string;
    readonly sealedRuntimeTreeHash: string;
    readonly books: readonly { readonly bookKey: string; readonly packageId: string; readonly packageTreeHash: string }[];
  }[];
  /**
   * Every currently-active Collection's own portable index summary, including this one's —
   * gathering them is the caller's job (it alone knows which other Collections are active); this
   * function only aggregates and writes what it is given.
   */
  readonly distIndexSummaries: readonly DistIndexCollectionSummary[];
};

async function assertNoSymlinks(root: string): Promise<void> {
  const stat = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return;
  if (stat.isSymbolicLink()) {
    throw new MaterializeCandidateError(`候选目录不得包含 symbolic link：${root}`);
  }
  if (!stat.isDirectory()) return;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    await assertNoSymlinks(join(root, entry.name));
  }
}

/** Copies a verified real-file tree; source symlinks are rejected rather than dereferenced. */
async function copyReal(source: string, destination: string): Promise<void> {
  await assertNoSymlinks(source);
  await mkdir(destination, { recursive: true });
  await cp(source, destination, { recursive: true, dereference: false, verbatimSymlinks: true });
  await assertNoSymlinks(destination);
}

/** Verifies every copied projection entry in the union destination without requiring unrelated entries to match. */
async function assertOverlayMatches(source: string, destination: string): Promise<void> {
  const sourceStat = await lstat(source);
  const destinationStat = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!destinationStat || sourceStat.isSymbolicLink() || destinationStat.isSymbolicLink()) {
    throw new MaterializeCandidateError(`runtime overlay 缺失或包含 symbolic link：${destination}`);
  }
  if (sourceStat.isDirectory()) {
    if (!destinationStat.isDirectory()) {
      throw new MaterializeCandidateError(`runtime overlay 类型不匹配：${destination}`);
    }
    for (const entry of await readdir(source, { withFileTypes: true })) {
      await assertOverlayMatches(join(source, entry.name), join(destination, entry.name));
    }
    return;
  }
  if (!sourceStat.isFile() || !destinationStat.isFile() || (await treeHash(source)) !== (await treeHash(destination))) {
    throw new MaterializeCandidateError(`runtime overlay hash 不匹配：${destination}`);
  }
}

async function pathExists(path: string): Promise<boolean> {
  return (await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  })) !== null;
}

/**
 * Seeds `destination` from whatever is currently live at `workspaceRoot/relativePath`, or an empty
 * directory when nothing has ever activated there yet (this Collection's first build).
 */
async function seedFromCurrentLive(workspaceRoot: string, relativePath: string, destination: string): Promise<void> {
  const liveRoot = join(resolve(workspaceRoot), relativePath);
  if (await pathExists(liveRoot)) {
    await copyReal(liveRoot, destination);
  } else {
    await mkdir(destination, { recursive: true });
  }
}

async function writeLocalSourcesForBook(
  localSourcesRoot: string,
  routeKey: string,
  bookKey: string,
  book: ParsedBookForLocalSources,
): Promise<void> {
  const built = buildBook(book);
  const bookRoot = join(localSourcesRoot, "collections", routeKey, "books", bookKey);
  await mkdir(join(bookRoot, "chapters"), { recursive: true });
  await writeFile(join(bookRoot, "index.json"), canonicalJsonFile(built.index), "utf8");
  for (const chapter of built.chapters) {
    await writeFile(join(bookRoot, chapter.path), chapter.contents, "utf8");
  }
}

/**
 * Rebuilds the current `local-sources/` contract fresh from each book's immutable, content-
 * addressed package — never carried through from the sealed build, which retains no full-text
 * copy at all (`collectionBuildManifestSchema` owns no `local-sources` hash; see its own doc
 * comment). Two Collections that pin the same `packageId` regenerate byte-identical shards.
 */
/**
 * Writes this build's own books, then re-derives `index.json` from the resulting `books/`
 * directory listing rather than from `books` alone — `localSourcesRoot` was already seeded from
 * whatever is currently live (`seedFromCurrentLive`), so other active Collections' book folders
 * are already sitting there; reading the directory back is the simplest correct union, with no
 * second cross-Collection list for the caller to assemble (unlike `distIndexSummaries`, which has
 * no local directory of its own to read back from).
 */
async function materializeLocalSources(
  workspaceRoot: string,
  localSourcesRoot: string,
  projections: NonNullable<MaterializeActivationCandidateInput["collectionProjections"]>,
  preserveExistingLegacyAliases = false,
): Promise<void> {
  const owners = new Map<string, { routeKey: string; packageId: string; parsed: ParsedBookForLocalSources }[]>();
  for (const projection of [...projections].sort((a, b) => a.routeKey.localeCompare(b.routeKey))) {
    const routeBooks = [] as { bookKey: string; path: string }[];
    for (const book of [...projection.books].sort((a, b) => a.bookKey.localeCompare(b.bookKey))) {
      const parsed = await readProjectedBookPackage(workspaceRoot, book.packageId, book.bookKey, book.packageTreeHash);
      await writeLocalSourcesForBook(localSourcesRoot, projection.routeKey, book.bookKey, parsed);
      routeBooks.push({ bookKey: book.bookKey, path: `books/${book.bookKey}/index.json` });
      const entries = owners.get(book.bookKey) ?? [];
      entries.push({ routeKey: projection.routeKey, packageId: book.packageId, parsed });
      owners.set(book.bookKey, entries);
    }
    const routeRoot = join(localSourcesRoot, "collections", projection.routeKey);
    await mkdir(routeRoot, { recursive: true });
    await writeFile(join(routeRoot, "index.json"), canonicalJsonFile({ books: routeBooks }), "utf8");
  }
  // Legacy aliases are safe only when one active route owns a bookKey. Ambiguous keys are absent,
  // even when package bytes happen to match, so no caller can silently cross Collection scope.
  for (const [bookKey, entries] of owners) {
    if (entries.length === 1) await writeLocalSourcesForBook(localSourcesRoot, "..", bookKey, entries[0]!.parsed);
  }
  const legacyKeys = [...owners.entries()]
    .filter(([, entries]) => entries.length === 1)
    .map(([bookKey]) => bookKey);
  if (preserveExistingLegacyAliases) {
    const existing = await readdir(join(localSourcesRoot, "books"), { withFileTypes: true }).catch(() => []);
    legacyKeys.push(...existing.filter((entry) => entry.isDirectory()).map((entry) => entry.name));
  }
  const rootIndex = {
    books: [...new Set(legacyKeys)]
      .sort()
      .map((bookKey) => ({ bookKey, path: `books/${bookKey}/index.json` })),
  };
  await writeFile(join(localSourcesRoot, "index.json"), canonicalJsonFile(rootIndex), "utf8");
}

/**
 * Populates one activation candidate's `dist`, `local-sources`, and Skill target subtrees.
 *
 * `dist` and `local-sources` are shared, multi-Collection roots, but `activation/transaction.ts`
 * promotes each as a single atomic directory swap (whole-tree replace, not a merge) — so the
 * candidate built here must already be the full union of every other active Collection's existing
 * output plus this one's fresh build, or activating this Collection would silently delete every
 * other Collection's dist/local-sources content. Both start from a `seedFromCurrentLive` copy of
 * whatever is live at `workspaceRoot` right now; only this build's own `routeKey` subtree of
 * `dist` is cleared before the sealed build's output is overlaid, so a view or chapter-digest this
 * build actually removed doesn't survive as a stale leftover. `local-sources` needs no such clear
 * — its per-book folders are content-addressed by `packageId`, so rewriting this build's own books
 * is already an exact, idempotent replacement.
 *
 * Skill is a real-file copy of the already-sealed build's own output, always this Collection's own
 * exclusive target — no seeding, no merge. Nothing here recompiles runtime data.
 */
export async function materializeActivationCandidate(input: MaterializeActivationCandidateInput): Promise<void> {
  const hasCompleteRoster = input.collectionProjections !== undefined;
  const projections = input.collectionProjections ?? [{ routeKey: input.routeKey, sealedRuntimeRoot: input.sealedRuntimeRoot, sealedRuntimeTreeHash: input.sealedRuntimeTreeHash, books: input.books }];
  const distRoot = join(input.candidateRoot, DIST_TARGET_RELATIVE_PATH);
  await seedFromCurrentLive(input.workspaceRoot, DIST_TARGET_RELATIVE_PATH, distRoot);
  if (hasCompleteRoster) {
    await rm(join(distRoot, "data", "collections"), { recursive: true, force: true });
    await rm(join(distRoot, "data", "books"), { recursive: true, force: true });
    await rm(join(distRoot, "skills"), { recursive: true, force: true });
  } else {
    await rm(join(distRoot, "data", "collections", input.routeKey), { recursive: true, force: true });
    await rm(join(distRoot, "skills", input.routeKey), { recursive: true, force: true });
  }
  for (const projection of projections) {
    if (await treeHash(projection.sealedRuntimeRoot) !== projection.sealedRuntimeTreeHash) {
      throw new MaterializeCandidateError(`sealed runtime hash 不匹配：${projection.routeKey}`);
    }
    const snapshotRoot = join(input.candidateRoot, ".materialize-snapshots", projection.routeKey, "runtime");
    await copyReal(projection.sealedRuntimeRoot, snapshotRoot);
    if (await treeHash(snapshotRoot) !== projection.sealedRuntimeTreeHash) {
      throw new MaterializeCandidateError(`operation-private runtime snapshot hash 不匹配：${projection.routeKey}`);
    }
    if (await treeHash(projection.sealedRuntimeRoot) !== projection.sealedRuntimeTreeHash) {
      throw new MaterializeCandidateError(`sealed runtime 在复制期间发生变化：${projection.routeKey}`);
    }
    await copyReal(snapshotRoot, distRoot);
    await assertOverlayMatches(snapshotRoot, distRoot);
    await rm(join(input.candidateRoot, ".materialize-snapshots", projection.routeKey), { recursive: true, force: true });
  }
  // Rebuild legacy portable aliases only for uniquely-owned bookKeys.
  const distOwners = new Map<string, { routeKey: string }[]>();
  for (const projection of projections) {
    for (const book of projection.books) {
      const entries = distOwners.get(book.bookKey) ?? [];
      entries.push({ routeKey: projection.routeKey });
      distOwners.set(book.bookKey, entries);
    }
  }
  for (const [bookKey, owners] of distOwners) {
    if (owners.length !== 1) continue;
    const source = join(distRoot, "data", "collections", owners[0]!.routeKey, "books", `${bookKey}.json`);
    if (!(await pathExists(source))) continue;
    const destination = join(distRoot, "data", "books", `${bookKey}.json`);
    await mkdir(join(distRoot, "data", "books"), { recursive: true });
    await cp(source, destination);
    const sourceDir = join(distRoot, "data", "collections", owners[0]!.routeKey, "books", bookKey);
    if (await pathExists(sourceDir)) await copyReal(sourceDir, join(distRoot, "data", "books", bookKey));
  }
  await assertNoSymlinks(distRoot);
  await mkdir(join(distRoot, "data"), { recursive: true });
  await writeFile(
    join(distRoot, "data", "index.json"),
    canonicalJsonFile(buildDistIndexFromSummaries(input.distIndexSummaries)),
    "utf8",
  );

  const localSourcesRoot = join(input.candidateRoot, LOCAL_SOURCES_TARGET_RELATIVE_PATH);
  if (hasCompleteRoster) await mkdir(localSourcesRoot, { recursive: true });
  else await seedFromCurrentLive(input.workspaceRoot, LOCAL_SOURCES_TARGET_RELATIVE_PATH, localSourcesRoot);
  await materializeLocalSources(input.workspaceRoot, localSourcesRoot, projections, !hasCompleteRoster);

  const skillRoot = join(input.candidateRoot, input.skillTargetRelativePath);
  if (await treeHash(input.sealedSkillRoot) !== input.sealedSkillTreeHash) {
    throw new MaterializeCandidateError("sealed skill hash 不匹配");
  }
  await copyReal(input.sealedSkillRoot, skillRoot);
  if (await treeHash(skillRoot) !== input.sealedSkillTreeHash) {
    throw new MaterializeCandidateError("operation-private skill snapshot hash 不匹配");
  }
  if (await treeHash(input.sealedSkillRoot) !== input.sealedSkillTreeHash) {
    throw new MaterializeCandidateError("sealed skill 在复制期间发生变化");
  }
}
