import { cp, lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DistIndexCollectionSummary } from "../emit-dist-index.js";
import { buildDistIndexFromSummaries } from "../emit-dist-index.js";
import { buildBook, type ParsedBookForLocalSources } from "../emit-local-sources.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { libraryBookPackageRoot } from "./paths.js";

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
  /** Absolute path to the sealed Collection build's own `runtime/` subtree (already-compiled, real files). */
  readonly sealedRuntimeRoot: string;
  /** Absolute path to the sealed Collection build's own `skill/` subtree (already-built). */
  readonly sealedSkillRoot: string;
  /** Where the Skill target belongs — `.agents/skills/<name>` or another approved root; resolved by the caller. */
  readonly skillTargetRelativePath: string;
  /** This Collection build's pinned book packages, exactly as recorded in its build manifest. */
  readonly books: readonly { readonly bookKey: string; readonly packageId: string }[];
  /**
   * Every currently-active Collection's own portable index summary, including this one's —
   * gathering them is the caller's job (it alone knows which other Collections are active); this
   * function only aggregates and writes what it is given.
   */
  readonly distIndexSummaries: readonly DistIndexCollectionSummary[];
};

async function assertNoSymlinks(root: string): Promise<void> {
  const stat = await lstat(root).catch(() => null);
  if (!stat) return;
  if (stat.isSymbolicLink()) {
    throw new MaterializeCandidateError(`候选目录不得包含 symbolic link：${root}`);
  }
  if (!stat.isDirectory()) return;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    await assertNoSymlinks(join(root, entry.name));
  }
}

/** Copies `source` into `destination` as real files — never a symlink, dereferencing any found. */
async function copyReal(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  await cp(source, destination, { recursive: true, dereference: true });
  await assertNoSymlinks(destination);
}

async function writeLocalSourcesForBook(
  localSourcesRoot: string,
  bookKey: string,
  book: ParsedBookForLocalSources,
): Promise<void> {
  const built = buildBook(book);
  const bookRoot = join(localSourcesRoot, "books", bookKey);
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
async function materializeLocalSources(
  workspaceRoot: string,
  localSourcesRoot: string,
  books: MaterializeActivationCandidateInput["books"],
): Promise<void> {
  const sortedBooks = [...books].sort((left, right) => left.bookKey.localeCompare(right.bookKey));
  for (const book of sortedBooks) {
    const packageDir = libraryBookPackageRoot(workspaceRoot, book.packageId);
    const parsed = await readBookPackageFiles(packageDir);
    await writeLocalSourcesForBook(localSourcesRoot, book.bookKey, parsed);
  }
  const rootIndex = { books: sortedBooks.map((book) => ({ bookKey: book.bookKey, path: `books/${book.bookKey}/index.json` })) };
  await writeFile(join(localSourcesRoot, "index.json"), canonicalJsonFile(rootIndex), "utf8");
}

/**
 * Populates one activation candidate's `dist`, `local-sources`, and Skill target subtrees.
 * `dist` and Skill are real-file copies of the already-sealed build's own output — nothing here
 * recompiles runtime data. `local-sources` is the one target this function derives itself,
 * fresh from the immutable library, because it is deliberately never part of the sealed build.
 */
export async function materializeActivationCandidate(input: MaterializeActivationCandidateInput): Promise<void> {
  const distRoot = join(input.candidateRoot, DIST_TARGET_RELATIVE_PATH);
  await copyReal(input.sealedRuntimeRoot, distRoot);
  await mkdir(join(distRoot, "data"), { recursive: true });
  await writeFile(
    join(distRoot, "data", "index.json"),
    canonicalJsonFile(buildDistIndexFromSummaries(input.distIndexSummaries)),
    "utf8",
  );

  const localSourcesRoot = join(input.candidateRoot, LOCAL_SOURCES_TARGET_RELATIVE_PATH);
  await mkdir(localSourcesRoot, { recursive: true });
  await materializeLocalSources(input.workspaceRoot, localSourcesRoot, input.books);

  const skillRoot = join(input.candidateRoot, input.skillTargetRelativePath);
  await copyReal(input.sealedSkillRoot, skillRoot);
}
