import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  parserConfigHash,
  parserDescriptorFingerprint,
  type GenerationDecision,
  type WorkflowRun,
} from "@bkg/schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { lockBook } from "../curation/lock-book.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import { type RunPublishDeps, runPublish } from "../publication/publish.js";
import type { FinalizeWorkflowRunResult } from "./finalize-run.js";
import type { TransactionStepHook } from "../publication/transaction.js";
import type { GenerationRequest } from "./generation-request.js";
import { resolveNewBookPackage } from "./parser-worker.js";
import { prepareBookLock } from "./prepare-anchor-locks.js";
import { casAdvanceRun, computeRunHash, readRun } from "./run-store.js";
import { resolveGenerationConfirmation, resolveUpdateSkillConflictChoice } from "./update-coordinator.js";
import { finalizeReadyRun } from "./workflow-publication.js";

export { finalizeReadyRun } from "./workflow-publication.js";

/**
 * Shared, real-file-level test fixtures for Gate 4's change matrix and fault-injection suite —
 * never fabricated JSON, never shortcuts that mock the Parser or the publication transaction.
 * Everything here spawns the real `analyze` subprocess and drives real coordinator/publication
 * code exactly the way an Agent-driven workflow run would. See
 * `packages/compiler/src/workflow/fixtures/README.md` for the design rationale, and this repo's
 * P0-F plan Task 18.
 */

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const PARSER_DIR = resolve(REPO_ROOT, "parser");

/**
 * Every bootstrapped Collection declares this one directory expression as its `sourceInputs` —
 * never a per-book exact file path — so `captureSourceSnapshot`'s expression expansion (Task 4)
 * naturally re-discovers a renamed or newly added file inside it on the next `prepareUpdate`
 * without requiring any explicit `inputExpressions` override or a `collection.yaml` sourceInputs
 * edit. This mirrors how a real Collection would realistically be declared (over a directory of
 * books, not one hardcoded path per book).
 */
export const SOURCE_BOOKS_DIR = "data/books";

// --- Real EPUB generation --------------------------------------------------------------------

/**
 * Builds a real, ready-verdict EPUB (clears `DEFAULT_PARSER_CONFIG`'s 50-paragraph/20,000-
 * character eligibility gate — see `parser/tests/test_cli.py`'s `_ready_book`). `bookKey` drives
 * chapter (nav label) titles — keep it fixed across re-generations of the *same* book so an
 * existing `book-map.yaml`'s `chapterHint` (which must exactly, uniquely match a real chapter
 * title — no fuzzy fallback, see `source_hints.py::resolve_source_hints`) keeps resolving after a
 * "modified" re-analysis. `variant` (defaults to `bookKey`) drives every paragraph's body content
 * *except* chapter 1's very first paragraph, which by default keeps `bookKey`'s exact original
 * text — that is the one anchor `bookMapYaml`'s fixed `rangeHint: "p001-p001"` declares, and the
 * real anchor-migration resolver only finds an `unchanged` match by exact byte-identical text.
 * Pass `breakConfirmedAnchor: true` to deliberately vary that first paragraph too — the anchor
 * migration/isolation matrix (task 18b2) needs exactly this to genuinely isolate a source, where a
 * plain "content changed elsewhere" scenario must not. Two books/variants still never collide on
 * whole-file content hash.
 */
export async function buildRealEpub(
  destinationAbsolutePath: string,
  bookKey: string,
  variant: string = bookKey,
  options?: { readonly breakConfirmedAnchor?: boolean },
): Promise<void> {
  const stableSeed = options?.breakConfirmedAnchor ? variant : bookKey;
  const script = `
import sys
sys.path.insert(0, "tests")
from fixtures.epub_builder import FixtureDoc, NavPoint, build_epub
from pathlib import Path
stable_paragraph = "这是${stableSeed}的占位正文，需要足够长以越过正文字符下限，且各书内容互不相同。" * 13 + "第1章第0段。"
paragraph = "这是${variant}的占位正文，需要足够长以越过正文字符下限，且各书内容互不相同。" * 13
def body(i, n):
    if i == 1 and n == 0:
        return stable_paragraph
    return f"{paragraph}第{i}章第{n}段。"
docs = [
    FixtureDoc(href=f"text/ch{i:02d}.xhtml", paragraphs=tuple(body(i, n) for n in range(20)))
    for i in range(1, 4)
]
nav = [NavPoint(label=f"第{i}章 ${bookKey}", target=f"text/ch{i:02d}.xhtml") for i in range(1, 4)]
build_epub(Path(${JSON.stringify(destinationAbsolutePath)}), docs=docs, nav_points=nav)
`;
  await execFileAsync("uv", ["run", "--directory", PARSER_DIR, "python3", "-c", script], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? "/private/tmp/bkg-p0f-uv-cache",
    },
  });
}

export async function sha256OfFile(absolutePath: string): Promise<string> {
  const bytes = await readFile(absolutePath);
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

// --- Toolchain identity (real resolver fingerprint; parser fingerprint pinned by a config seed) --

const TEST_PARSER_CONFIG = {
  unicode_normalization: "NFC",
  extraction_backend: "test-parser",
  min_paragraph_characters: 2,
  min_paragraph_count: 1,
  min_body_character_count: 2,
  min_nav_coverage_ratio: 0.6,
  min_chapter_paragraphs: 1,
  max_archive_entries: 1,
  max_entry_uncompressed_bytes: 1,
  max_total_uncompressed_bytes: 1,
  max_compression_ratio: 1,
};

/** A schema-valid, deterministic parser descriptor derived from `seed` — different seeds produce different fingerprints, useful for simulating toolchain drift. */
export function testParserDescriptor(seed: string) {
  const payload = {
    parserCodeVersion: seed,
    anchorSchemaVersion: 1,
    bookPackageSchemaVersion: 2 as const,
    parserConfigHash: parserConfigHash(TEST_PARSER_CONFIG),
    extractionBackend: "test-parser",
    normalizationConfig: TEST_PARSER_CONFIG,
    pythonVersion: "3.12.0",
    unicodeVersion: "15.0.0",
  };
  const fingerprint = parserDescriptorFingerprint(payload);
  return { descriptor: { ...payload, parserFingerprint: fingerprint }, fingerprint };
}

let cachedRealResolverFingerprint: string | null = null;

/** The real, current resolver fingerprint — `curate lock-internal` validates against this itself, never an injected value (see Task 15/16's discovery of this contract). */
export async function realAnchorResolverFingerprint(): Promise<string> {
  cachedRealResolverFingerprint ??= await getCurrentAnchorResolverFingerprint("");
  return cachedRealResolverFingerprint;
}

// --- Minimal, hand-authored candidate curation (stands in for what an Agent would write) --------

export type BookSpec = {
  readonly bookKey: string;
  readonly title: string;
  readonly relativePath: string;
};

/**
 * `chapterHint` must exactly match (after chapter-title normalization) a real chapter title in
 * the book, `rangeHint` must fall within that chapter's real anchor count, and `quoteHint` must be
 * a real substring of the paragraph text spanned — `resolve_source_hints`
 * (parser/books_to_kg/curation/source_hints.py) rejects any of these with no fuzzy fallback
 * ("提示错了就是错了"). `buildRealEpub`'s nav labels are `第{i}章 ${seed}` with `seed` = bookKey
 * (see its call site below), and its first chapter's first paragraph always contains the literal
 * substring "占位正文" — this book-map fixture must stay in lockstep with that EPUB generator.
 */
export function bookMapYaml(book: BookSpec) {
  return {
    book: book.bookKey,
    short_title: book.title,
    focus_summary: `${book.title} 的占位摘要。`,
    sources: { "some-source": { chapterHint: `第1章 ${book.bookKey}`, rangeHint: "p001-p001", quoteHint: "占位正文" } },
    themes: [{ key: "main-theme", title: "占位主题", sourceRefs: ["some-source"], itemRefs: [`${book.bookKey}-item`] }],
    items: [
      {
        key: `${book.bookKey}-item`,
        type: "claim",
        title: `${book.title}的占位节点`,
        summary: "占位节点摘要。",
        sourceRefs: ["some-source"],
        provenance: "author_explicit",
        titleSource: "curated_label",
      },
    ],
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  };
}

/** One connection linking the first two books' items, only meaningful when there are ≥2 books. */
function connectionsYaml(books: readonly BookSpec[]) {
  if (books.length < 2) return { connections: [] };
  const [first, second] = books;
  return {
    connections: [
      {
        key: `${first!.bookKey}-links-${second!.bookKey}`,
        title: "占位跨书关系",
        from: `${first!.bookKey}/${first!.bookKey}-item`,
        to: `${second!.bookKey}/${second!.bookKey}-item`,
        type: "shared_domain",
        explanation: "占位说明：两本书在同一主题域内互相补充。",
        evidenceSourceRefs: [`${first!.bookKey}/some-source`, `${second!.bookKey}/some-source`],
        recommendedPresetKey: "full-graph",
      },
    ],
  };
}

async function writeYaml(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
}

/**
 * Stands in for the real Agent's curation work when a run's change-set added a genuinely new
 * bookKey: declares it in the candidate `collection.yaml`'s `bookKeys` (which
 * `seedCandidateCurationForUpdate` never does — it only mirrors what authority *already* declares;
 * `sourceInputs` itself needs no edit, since every bootstrapped Collection already declares the
 * whole `SOURCE_BOOKS_DIR` directory and a newly added book's file already lives inside it), then
 * writes its `book-map.yaml` and creates its first anchor lock.
 *
 * The new Book Map and first anchor lock remain entirely in the run-local candidate tree. The
 * `create` lock plan reads that candidate Book Map explicitly; only the final publication
 * transaction may promote either file into authority.
 *
 * Meant to be called from `driveUpdateRunToPublish`'s `onAwaitingCuration` hook, using the same
 * `curationRoot`/`candidateCompiledRoot` it's given.
 */
export async function declareAddedBookInCandidateCuration(
  workspaceRoot: string,
  curationRoot: string,
  candidateCompiledRoot: string,
  routeKey: string,
  book: BookSpec,
  getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>,
): Promise<void> {
  const collectionYamlPath = join(curationRoot, "collections", routeKey, "collection.yaml");
  const raw = await readFile(collectionYamlPath, "utf8");
  const collection = parseYaml(raw) as { bookKeys: string[] };
  await writeYaml(collectionYamlPath, { ...collection, bookKeys: [...collection.bookKeys, book.bookKey].sort() });

  const candidateBookDir = join(curationRoot, "books", book.bookKey);
  await mkdir(candidateBookDir, { recursive: true });
  await writeYaml(join(candidateBookDir, "book-map.yaml"), bookMapYaml(book));
  await prepareBookLock(
    {
      workspaceRoot,
      candidateCompiledRoot,
      candidateCurationRoot: curationRoot,
      getAnchorResolverFingerprint,
    },
    { bookKey: book.bookKey, plan: "create" },
  );
}

/**
 * The removal counterpart of `declareAddedBookInCandidateCuration`: a `removed` bookKey is also
 * part of `computeAffectedBookKeys` (product-spec §8.1), so removing it from the Collection is
 * real curation work the Agent does during `awaiting_curation` — the coordinator only classified
 * the source as removed, it never edits `collection.yaml` itself, and dropping a book without
 * cleaning up whatever referenced it (any cross-book connection with an endpoint in that book)
 * would leave `connections.yaml` dangling — `assertConnectionsResolve` (`load-curation.ts`)
 * rejects a connection whose endpoint item key no longer exists in any declared book.
 *
 * Deliberately does *not* touch the book's own `curation/books/<bookKey>`/`compiled/books/<bookKey>`
 * directories: a removed book's Book Package and curation stay exactly as they are, becoming an
 * active orphan invisible to any Collection but safely reusable by a later build via the same
 * SHA/manifest (product-spec's removed-but-shared-or-orphaned pattern, task 18b5) — only the
 * declaring reference and any now-dangling connection are dropped.
 */
export async function removeBookFromCandidateCuration(
  curationRoot: string,
  routeKey: string,
  bookKey: string,
): Promise<void> {
  const collectionYamlPath = join(curationRoot, "collections", routeKey, "collection.yaml");
  const raw = await readFile(collectionYamlPath, "utf8");
  const collection = parseYaml(raw) as { bookKeys: string[] };
  await writeYaml(collectionYamlPath, {
    ...collection,
    bookKeys: collection.bookKeys.filter((key) => key !== bookKey),
  });

  const connectionsYamlPath = join(curationRoot, "collections", routeKey, "connections.yaml");
  const connectionsRaw = await readFile(connectionsYamlPath, "utf8");
  const connectionsDoc = parseYaml(connectionsRaw) as {
    connections: readonly { readonly from: string; readonly to: string }[];
  };
  const referencesRemovedBook = (endpoint: string) => endpoint.startsWith(`${bookKey}/`);
  await writeYaml(connectionsYamlPath, {
    ...connectionsDoc,
    connections: connectionsDoc.connections.filter(
      (connection) => !referencesRemovedBook(connection.from) && !referencesRemovedBook(connection.to),
    ),
  });
}

export type BootstrappedCollection = {
  readonly collectionId: string;
  readonly routeKey: string;
  readonly skillName: string;
  readonly books: readonly BookSpec[];
  readonly shaByBookKey: ReadonlyMap<string, string>;
};

export type BootstrapOptions = {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly skillName: string;
  /** e.g. `["advantage", "harvard"]` for a 2-book Collection, `["a"]` for 1, 4 labels for 4 — never hard-coded to a fixed count. */
  readonly bookLabels: readonly string[];
  /**
   * `getAnchorResolverFingerprint` MUST resolve to the real current fingerprint (use
   * `realAnchorResolverFingerprint` from this module, not a fixed test string) — this bootstrap's
   * `lockBook` call feeds it straight into the real `curate lock-internal` subprocess, which
   * rejects any value that doesn't match its own `resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)`.
   * `assertGate1PassedForPublish` should stay a permissive no-op test double, matching
   * `publish.test.ts`'s own `noopGate1` precedent — Gate 1 semantic evaluation is a separate,
   * already-tested concern (P0-C) that none of Task 18's bullets touch.
   */
  readonly runPublishDeps: RunPublishDeps;
};

/**
 * Bootstraps a real, fully-published N-book Collection from scratch: real EPUBs, a real `analyze`
 * subprocess per book, real anchor locks (via the same `lockBook` the manual `curate lock-book`
 * command uses — never a hand-rolled lock file, per this codebase's own hard-learned lesson that
 * fabricated fixtures drift from what the real Parser/lock-internal worker actually produces), and
 * a real `runPublish` — never build-coordinator.ts, since its own scope (Task 15) deliberately
 * stops at `awaiting_confirmation` and never reaches an actual publish. This becomes the authority
 * baseline every update/rebuild/rename/handoff scenario in the Gate 4 matrix starts from.
 */
export async function bootstrapPublishedCollection(options: BootstrapOptions): Promise<BootstrappedCollection> {
  const { workspaceRoot, collectionId, skillName, bookLabels } = options;
  const routeKey = `${skillName}--${collectionId.slice(0, 6)}`;

  const books: BookSpec[] = bookLabels.map((label) => ({
    bookKey: label,
    title: `占位书籍 ${label}`,
    relativePath: `data/books/${label}.epub`,
  }));

  const shaByBookKey = new Map<string, string>();
  for (const book of books) {
    const absoluteSourcePath = join(resolve(workspaceRoot), book.relativePath);
    await mkdir(dirname(absoluteSourcePath), { recursive: true });
    await buildRealEpub(absoluteSourcePath, book.bookKey);
    const sha256 = await sha256OfFile(absoluteSourcePath);
    shaByBookKey.set(book.bookKey, sha256);

    await resolveNewBookPackage({
      sourceAbsolutePath: absoluteSourcePath,
      bookKey: book.bookKey,
      candidateCompiledRoot: join(resolve(workspaceRoot), "compiled"),
      workspaceRoot,
    });
    await writeYaml(join(resolve(workspaceRoot), "curation/books", book.bookKey, "book-map.yaml"), bookMapYaml(book));
    await lockBook({
      workspaceRoot,
      bookKey: book.bookKey,
      getAnchorResolverFingerprint: options.runPublishDeps.getAnchorResolverFingerprint,
    });
  }

  await writeYaml(join(resolve(workspaceRoot), "curation/collections", routeKey, "collection.yaml"), {
    id: collectionId,
    name: `占位 Collection（${bookLabels.length} 本书）`,
    description: "Gate 4 测试用占位 Collection。",
    skill_name: skillName,
    slug: skillName,
    contentLocale: "zh-CN",
    bookKeys: books.map((book) => book.bookKey),
    sourceInputs: [SOURCE_BOOKS_DIR],
    skillOutputPath: `.agents/skills/${skillName}/`,
    purpose: "synthesis",
    depth: "study",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0 },
  });
  await writeYaml(join(resolve(workspaceRoot), "curation/collections", routeKey, "connections.yaml"), connectionsYaml(books));
  await writeYaml(join(resolve(workspaceRoot), "curation/collections", routeKey, "views/overview.yaml"), {
    type: "overview",
    recommendedConnectionKeys: books.length >= 2 ? [`${books[0]!.bookKey}-links-${books[1]!.bookKey}`] : [],
  });

  await writeMinimalWebDist(workspaceRoot);

  // A formal publish must atomically include every declared Collection in the workspace, not just
  // this one — bootstrapping a second Collection into a workspace that already has one published
  // (task 18b5's shared-reference scenarios) would otherwise fail runFormalPublish's own check.
  const declaredRouteKeys = (
    await readdir(join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR), { withFileTypes: true })
  )
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  // runPublish throws PublishError on any failure and never returns a status to check — reaching
  // this line at all means the bootstrap Collection is genuinely committed to authority.
  await runPublish({ routeKeys: declaredRouteKeys, allowFixture: false, dryRun: false }, options.runPublishDeps);

  return { collectionId, routeKey, skillName, books, shaByBookKey };
}

/** `finishPublish` captures `packages/web/dist` before building any candidate — every bootstrapped workspace needs one. Mirrors `publish.test.ts`'s own fixture. */
export async function writeMinimalWebDist(workspaceRoot: string): Promise<void> {
  const distRoot = join(resolve(workspaceRoot), "packages/web/dist");
  await mkdir(join(distRoot, ".vite"), { recursive: true });
  await mkdir(join(distRoot, "assets"), { recursive: true });
  await writeFile(
    join(distRoot, "index.html"),
    '<!doctype html><html><body><div id="root"></div>' +
      '<script type="module" crossorigin src="/assets/index-test.js"></script></body></html>',
    "utf8",
  );
  await writeFile(
    join(distRoot, ".vite/manifest.json"),
    JSON.stringify({ "src/main.tsx": { file: "assets/index-test.js", isEntry: true } }),
    "utf8",
  );
  await writeFile(join(distRoot, "assets/index-test.js"), "console.log('gate-4 test build');", "utf8");
}

// --- Bridging a ready_to_publish workflow run to an actual, atomically-committed publish ----------

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function baseFields(run: WorkflowRun) {
  return {
    schemaVersion: run.schemaVersion,
    runId: run.runId,
    operation: run.operation,
    revision: run.revision,
    previousHash: run.previousHash,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    targetCollectionId: run.targetCollectionId,
    targetRouteKey: run.targetRouteKey,
    candidateRoot: run.candidateRoot,
    inputSnapshot: run.inputSnapshot,
    changeSetHash: run.changeSetHash,
    bookKeyAssignment: run.bookKeyAssignment,
    removalDecision: run.removalDecision,
    skillConflictChoice: run.skillConflictChoice,
    generationDecision: run.generationDecision,
  };
}

/**
 * `awaiting_curation` → `ready_to_publish` has no coordinator function anywhere in this codebase —
 * by design, per product-spec §8.6 "Agent 语义自检": the Compiler never generates or patches
 * curation content itself, and confirming an Agent's real semantic edits is fundamentally an
 * interactive step `curation-handoff.ts` (Task 8) only validates the *contract* for
 * (`assertSubmissionMatchesRequest`/`assertCurationCompleteMatchesCandidateDiff`), never
 * CAS-advances a run. This mirrors `finalize-run.test.ts`'s own `createReadyToPublishRun` fixture,
 * which constructs a `ready_to_publish` run directly via `createRun` rather than through any
 * coordinator — the same test-support gap, at the previous state instead of the first one. Callers
 * that care about the handoff contract itself should exercise `curation-handoff.ts` directly before
 * calling this; callers that only need a real run to reach real publish can call this immediately
 * after `resolveGenerationConfirmation` lands at `awaiting_curation` with no further edits (the
 * candidate curation `seedCandidateCurationForUpdate` already copied is schema-valid as-is).
 */
export async function confirmCurationAndAdvanceToReadyToPublish(
  workspaceRoot: string,
  run: WorkflowRun,
  options?: { readonly clock?: () => string },
): Promise<Extract<WorkflowRun, { status: "ready_to_publish" }>> {
  if (run.status !== "awaiting_curation") {
    throw new Error(`confirmCurationAndAdvanceToReadyToPublish: run 必须处于 awaiting_curation，当前是 ${run.status}`);
  }
  const now = options?.clock ?? (() => new Date().toISOString());
  // CAS's previousHash must be the hash of `run` itself (its current on-disk revision) — not
  // `run.previousHash`, which already points one revision further back and would always lose the
  // race against whatever actually wrote this revision.
  const { run: advanced } = await casAdvanceRun(workspaceRoot, {
    ...baseFields(run),
    status: "ready_to_publish",
    nextAction: "publish",
    requestPath: null,
    revision: run.revision + 1,
    previousHash: computeRunHash(run),
    updatedAt: now(),
    precommitIntent: null,
  });
  if (advanced.status !== "ready_to_publish") {
    throw new Error(`confirmCurationAndAdvanceToReadyToPublish: 内部错误，advanced.status=${advanced.status}`);
  }
  return advanced;
}

/**
 * `<newSkillName>--<same collectionId prefix>` — the same `<slug>--<shortId>` shape every route
 * key in this fixture module uses (`routeKeySchema`), but deliberately keyed off the *existing*
 * Collection's own `collectionId`, never a fresh random suffix: this is exactly what "Rename 保留
 * 现有 Collection UUID" (product-spec §8.1) means for a route key that is itself partially derived
 * from that UUID — the identity survives a Rename, only the human-facing slug changes.
 */
export function deriveGate4RenameRouteKey(newSkillName: string, collectionId: string): string {
  return `${newSkillName}--${collectionId.slice(0, 6)}`;
}

/**
 * Ensures a Rename's confirmed new `skill_name`/`slug`/`skillOutputPath` actually lands in this
 * run's own candidate curation — even when the run's change-set affects no bookKey at all, so
 * `resolveGenerationConfirmation` sends it straight to `ready_to_publish` and
 * `seedCandidateCurationForUpdate` (`curation-handoff.ts`) — the *only* other thing that ever
 * populates `.work/collections/<runId>/curation/collections/<oldRouteKey>/` for an update — is
 * never called at all. Mirrors exactly what a real Agent's curation edit would do for a Rename:
 * seed a full copy from authority first if nothing seeded it yet, then apply the three renamed
 * fields on top. Must be called with the *old* route key — this run's own candidate curation, if
 * any exists yet, is always keyed by `run.targetRouteKey`, never by the not-yet-realized new route.
 */
export async function applyRenameToCandidateCuration(
  workspaceRoot: string,
  runId: string,
  oldRouteKey: string,
  newSkillName: string,
  newSkillOutputPath: string,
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
  const collection = parseYaml(await readFile(collectionYamlPath, "utf8")) as Record<string, unknown>;
  await writeYaml(collectionYamlPath, {
    ...collection,
    skill_name: newSkillName,
    slug: newSkillName,
    skillOutputPath: newSkillOutputPath,
  });
}

/**
 * Drives a `ready_to_publish` run (from `update-coordinator.ts`'s full chain, possibly via
 * `confirmCurationAndAdvanceToReadyToPublish` first) the rest of the way to a real, atomically
 * committed publish, using the actual production finalizer (`finalizeWorkflowRun`, Task 12/13) —
 * deliberately *not* `runPublicationOverlayUnderLock` (`publication/overlay.ts`) directly.
 *
 * That distinction is load-bearing, not stylistic: `runPublicationOverlayUnderLock` only ever
 * produces `dist/`+`local-sources/`+the Skill mirror — verified empirically here during this
 * fixture's own development, publishing a modified book through it left authority's
 * `compiled/books/<bookKey>/manifest.json` at its old bytes even though `dist/` correctly reflected
 * the new content. It never promotes a workflow run's own candidate `compiled/books/<bookKey>`,
 * `curation/books/<bookKey>`, or `curation/collections/<routeKey>` into authority's persistent
 * directories. `finalizeWorkflowRun`'s own target set (`computeWorkflowTransactionTargets`)
 * explicitly includes `compiled-book`/`book-curation`/`collection-curation` targets alongside
 * `dist` — it is the only mechanism that makes a workflow run's candidate content become the new
 * authority, atomically with `dist/`, in the same transaction. That atomicity is exactly what Task
 * 18's fault-injection matrix needs: a crash between "authority curation updated" and "dist
 * updated" must never be observable as a real inconsistency.
 *
 * `writeNonReceiptCandidateFiles` below re-derives, into the transaction handle's own candidate
 * directory, everything `runPublicationOverlayUnderLock` would derive into its *own* candidate
 * directory for a real candidate route: it copies every declared bookKey's compiled/curation
 * (preferring this run's own `.work/collections/<runId>/` copy, falling back to authority for
 * bookKeys the run never touched — a pure rename's `.work/.../curation/` is never populated at all,
 * so its collection-level curation falls back to authority wholesale too), loads the result via the
 * same `loadCandidateCuration` real candidate routes use, and calls the same `buildPublicationCandidate`
 * `finishPublish` calls internally — just targeting a caller-given directory instead of owning its
 * own transaction lifecycle. Does not itself CAS the run-store to `published`; assert on authority
 * content and transaction-journal state instead of on `run.status` after calling this.
 */
// --- Full tail: awaiting_skill_conflict_choice -> ... -> a real publish -------------------------

export type DriveUpdateToPublishOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly collectionName: string;
  readonly skillName: string;
  readonly skillOutputPath: string;
  /** The Collection's full, *post-update* book list — including any newly assigned or excluding any removed this run. */
  readonly allBookKeys: readonly string[];
  /** See `FinalizeReadyRunOptions.rewrittenBookKeys` — defaults to `allBookKeys` when omitted. */
  readonly rewrittenBookKeys?: readonly string[];
  readonly sourceInputs: readonly string[];
  readonly deps: RunPublishDeps;
  /**
   * Called with the run's candidate curation root and candidate compiled root (e.g.
   * `.work/collections/<runId>/curation` and `.work/collections/<runId>/compiled`) right before
   * confirming curation, whenever the run actually reaches `awaiting_curation` — i.e. never for a
   * pure rename. Stands in for the real Agent's curation edits: `seedCandidateCurationForUpdate`
   * only ever mirrors *existing* authority content, so anything genuinely new (a just-added book's
   * entry in `collection.yaml`'s `bookKeys`, its `book-map.yaml` and anchor lock, a new cross-book
   * connection) has to be written here, exactly as an Agent would during real curation — the
   * coordinator itself never invents Collection membership or semantic content.
   */
  readonly onAwaitingCuration?: (curationRoot: string, candidateCompiledRoot: string) => Promise<void>;
  /** See `FinalizeReadyRunOptions.onStep`. */
  readonly onStep?: TransactionStepHook;
};

/**
 * Every real `update` run reaches `awaiting_skill_conflict_choice` before `awaiting_confirmation`
 * (it always self-conflicts on its own already-declared Skill destination — see product-spec §8.1
 * "同名 Skill 处理"). This drives that universal tail: resolve Update/Fold-in (the choice that
 * never changes the run's operation, unlike a `build`'s handoff), build a minimal schema-valid
 * `GenerationDecision` referencing the persisted request's real hash, confirm it, advance through
 * `awaiting_curation` when the change-set actually affects a bookKey (skipped entirely for a pure
 * rename, whose `affectedBookKeys` is empty), and finally promote the result to a real publish via
 * `finalizeReadyRun`. Exists to keep individual Gate 4 matrix tests focused on the *classification*
 * they're proving rather than repeating this identical, uninteresting tail each time.
 */
/**
 * The non-finalizing prefix of `driveUpdateRunToPublish`: resolves Update/Fold-in and generation
 * confirmation, drives through `awaiting_curation` when the change-set affects a bookKey, and
 * returns the resulting `ready_to_publish` run *without* ever calling `finalizeReadyRun` — split
 * out so a fault-injection test can call `finalizeReadyRun` itself, potentially more than once
 * against the very same returned run (a genuine crash-then-resume never re-resolves Skill choice
 * or generation confirmation either — see `readReadyToPublishRun`'s own doc comment).
 */
export async function resolveUpdateRunToReadyToPublish(
  options: Omit<DriveUpdateToPublishOptions, "allBookKeys" | "rewrittenBookKeys" | "sourceInputs" | "onStep">,
): Promise<Extract<WorkflowRun, { status: "ready_to_publish" }>> {
  const { workspaceRoot, runId } = options;
  const afterSkillChoice = await resolveUpdateSkillConflictChoice({
    workspaceRoot,
    runId,
    choice: { kind: "update_fold_in", renamedSkillName: null },
    getAnchorResolverFingerprint: options.deps.getAnchorResolverFingerprint,
  });
  if (afterSkillChoice.run.status !== "awaiting_confirmation") {
    throw new Error(`resolveUpdateRunToReadyToPublish: 内部错误，期望 awaiting_confirmation，实际 ${afterSkillChoice.run.status}`);
  }

  const requestRaw = await readFile(join(resolve(workspaceRoot), afterSkillChoice.run.requestPath), "utf8");
  const request = JSON.parse(requestRaw) as GenerationRequest;
  const generationDecision: GenerationDecision = {
    bookKeys: request.candidateBooks.map((book) => book.bookKey),
    collectionName: options.collectionName,
    skillName: options.skillName,
    skillOutputPath: options.skillOutputPath,
    purpose: "synthesis",
    depth: "study",
    executionMode: "local",
    provider: null,
    remoteContentConsent: null,
    requestHash: request.requestHash,
  };

  const afterConfirmation = await resolveGenerationConfirmation({ workspaceRoot, runId, generationDecision });
  if (afterConfirmation.run.status === "awaiting_curation") {
    if (options.onAwaitingCuration) {
      await options.onAwaitingCuration(
        join(resolve(workspaceRoot), afterConfirmation.run.curationRoot),
        join(resolve(workspaceRoot), afterConfirmation.run.candidateRoot),
      );
    }
    return confirmCurationAndAdvanceToReadyToPublish(workspaceRoot, afterConfirmation.run);
  }
  if (afterConfirmation.run.status === "ready_to_publish") {
    return afterConfirmation.run;
  }
  throw new Error(`resolveUpdateRunToReadyToPublish: 内部错误，意外的 run.status=${afterConfirmation.run.status}`);
}

export async function driveUpdateRunToPublish(
  options: DriveUpdateToPublishOptions,
): Promise<FinalizeWorkflowRunResult> {
  const readyRun = await resolveUpdateRunToReadyToPublish(options);
  return finalizeReadyRun({
    workspaceRoot: options.workspaceRoot,
    run: readyRun,
    allBookKeys: options.allBookKeys,
    ...(options.rewrittenBookKeys ? { rewrittenBookKeys: options.rewrittenBookKeys } : {}),
    sourceInputs: options.sourceInputs,
    deps: options.deps,
    ...(options.onStep ? { onStep: options.onStep } : {}),
  });
}

/**
 * Re-reads a run that is still `ready_to_publish` on disk — the state a run is left in after a
 * simulated crash (an `onStep` hook throwing) aborts `finalizeWorkflowRun` before its terminal
 * CAS ever runs, since `finalizeWorkflowRun` itself always starts from a fresh `readRun`. Exists
 * so a fault-injection test can retry `finalizeReadyRun` for the *same* runId without redoing the
 * skill-conflict/confirmation steps a real resume would never repeat either.
 */
export async function readReadyToPublishRun(
  workspaceRoot: string,
  runId: string,
): Promise<Extract<WorkflowRun, { status: "ready_to_publish" }>> {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "ready_to_publish") {
    throw new Error(`readReadyToPublishRun: 内部错误，期望 ready_to_publish，实际 ${run.status}`);
  }
  return run;
}

export type DriveUpdateRenameToPublishOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly oldRouteKey: string;
  readonly collectionId: string;
  readonly collectionName: string;
  readonly newSkillName: string;
  readonly newSkillOutputPath: string;
  readonly allBookKeys: readonly string[];
  readonly rewrittenBookKeys?: readonly string[];
  readonly sourceInputs: readonly string[];
  readonly deps: RunPublishDeps;
};

/**
 * The Rename counterpart of `driveUpdateRunToPublish`: resolves the same universal
 * `awaiting_skill_conflict_choice` self-conflict with `{ kind: "rename" }` instead of
 * `update_fold_in`, confirms generation with the *new* skill identity (never the run's own
 * pre-rename `targetRouteKey`), applies that Rename into this run's own candidate curation
 * (`applyRenameToCandidateCuration` — unconditionally, since a Rename with no other affected
 * bookKey skips `awaiting_curation` entirely and nothing else would ever write it), and finalizes
 * with `finalizeReadyRun`'s `rename` option so the old route/Skill are tombstoned in the same
 * transaction that promotes the new ones. Returns the derived `newRouteKey` alongside the finalize
 * result, since nothing else surfaces it to the caller.
 */
export async function driveUpdateRenameToPublish(
  options: DriveUpdateRenameToPublishOptions,
): Promise<{ readonly newRouteKey: string; readonly result: FinalizeWorkflowRunResult }> {
  const { workspaceRoot, runId, oldRouteKey, collectionId } = options;
  const newRouteKey = deriveGate4RenameRouteKey(options.newSkillName, collectionId);

  const afterSkillChoice = await resolveUpdateSkillConflictChoice({
    workspaceRoot,
    runId,
    choice: { kind: "rename", renamedSkillName: options.newSkillName },
    getAnchorResolverFingerprint: options.deps.getAnchorResolverFingerprint,
  });
  if (afterSkillChoice.run.status !== "awaiting_confirmation") {
    throw new Error(`driveUpdateRenameToPublish: 内部错误，期望 awaiting_confirmation，实际 ${afterSkillChoice.run.status}`);
  }

  const requestRaw = await readFile(join(resolve(workspaceRoot), afterSkillChoice.run.requestPath), "utf8");
  const request = JSON.parse(requestRaw) as GenerationRequest;
  const generationDecision: GenerationDecision = {
    bookKeys: request.candidateBooks.map((book) => book.bookKey),
    collectionName: options.collectionName,
    skillName: options.newSkillName,
    skillOutputPath: options.newSkillOutputPath,
    purpose: "synthesis",
    depth: "study",
    executionMode: "local",
    provider: null,
    remoteContentConsent: null,
    requestHash: request.requestHash,
  };

  const afterConfirmation = await resolveGenerationConfirmation({ workspaceRoot, runId, generationDecision });
  let readyRun: Extract<WorkflowRun, { status: "ready_to_publish" }>;
  if (afterConfirmation.run.status === "awaiting_curation") {
    readyRun = await confirmCurationAndAdvanceToReadyToPublish(workspaceRoot, afterConfirmation.run);
  } else if (afterConfirmation.run.status === "ready_to_publish") {
    readyRun = afterConfirmation.run;
  } else {
    throw new Error(`driveUpdateRenameToPublish: 内部错误，意外的 run.status=${afterConfirmation.run.status}`);
  }

  await applyRenameToCandidateCuration(workspaceRoot, runId, oldRouteKey, options.newSkillName, options.newSkillOutputPath);

  const result = await finalizeReadyRun({
    workspaceRoot,
    run: readyRun,
    allBookKeys: options.allBookKeys,
    ...(options.rewrittenBookKeys ? { rewrittenBookKeys: options.rewrittenBookKeys } : {}),
    sourceInputs: options.sourceInputs,
    deps: options.deps,
    rename: { oldRouteKey, newRouteKey },
  });
  return { newRouteKey, result };
}
