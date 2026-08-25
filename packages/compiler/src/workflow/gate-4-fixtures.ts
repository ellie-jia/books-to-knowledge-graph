import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  collectionCurationSchema,
  bookMapSchema,
  chapterDigestCurationSchema,
  connectionsSchema,
  curationLockSchema,
  generationRequestSchema,
  parserConfigHash,
  parserDescriptorFingerprint,
  type GenerationDecision,
  type ConnectionDisposition,
  type WorkflowRun,
  qualityReviewSchema,
  promotionAssessmentFileSchema,
  themeSummaryAssessmentFileSchema,
  type BookMap,
} from "@bkg/schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { lockBook } from "../curation/lock-book.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import { type RunPublishDeps, runPublish } from "../publication/publish.js";
import {
  completeCurationHandoff,
  diffCurationSnapshots,
  hashCurationTreeSnapshot,
  parseAndVerifyCurationBaseline,
  parseAndVerifyCurationRequest,
  snapshotCurationTree,
} from "./curation-handoff.js";
import type { FinalizeWorkflowRunResult } from "./finalize-run.js";
import type { TransactionStepHook } from "../publication/transaction.js";
import { resolveNewBookPackage } from "./parser-worker.js";
import { prepareBookLock } from "./prepare-anchor-locks.js";
import { readRun } from "./run-store.js";
import { resolveGenerationConfirmation, resolveUpdateSkillConflictChoice } from "./update-coordinator.js";
import { presentConfirmation } from "./generation-request-cli.js";
import { applyRenameToCandidateCuration, deriveRenameRouteKey, finalizeReadyRun } from "./workflow-publication.js";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { deriveThemeDocuments } from "../agent-curation/theme-documents.js";
import { generateConnectionCandidates } from "../agent-curation/connection-candidates.js";
import {
  buildConnectionDispositionReceipt,
  connectionDispositionRelativePath,
} from "../agent-curation/connection-disposition.js";
import { buildConnectionClosureLock, writeConnectionClosureLock } from "../agent-curation/connection-closure-lock.js";
import { hashCanonical } from "../fingerprint.js";
import { loadRelevantPriorConnections } from "../agent-curation/prior-connections.js";
import {
  finalizePromotions,
  promotionFinalizationReceiptSchema,
} from "../agent-curation/finalize-promotions.js";
import { collectQualityInputs } from "../agent-curation/quality-inputs.js";
import { assertQualityFactsPass, computeQualityFacts } from "../agent-curation/quality-facts.js";

export { applyRenameToCandidateCuration, deriveRenameRouteKey, finalizeReadyRun } from "./workflow-publication.js";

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
  sourceFormat: "epub" as const,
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
  text_unit_contract: "unicode-scalar-v1" as const,
  max_paragraph_unicode_scalars: 12_000 as const,
  max_paragraph_utf8_bytes: 36_000 as const,
};

/** A schema-valid, deterministic parser descriptor derived from `seed` — different seeds produce different fingerprints, useful for simulating toolchain drift. */
export function testParserDescriptor(seed: string) {
  const payload = {
    parserCodeVersion: seed,
    anchorSchemaVersion: 1,
    bookPackageSchemaVersion: 4 as const,
    sourceFormat: "epub" as const,
    parserProfile: "epub-v1",
    parserConfigHash: parserConfigHash(TEST_PARSER_CONFIG),
    extractionBackend: "test-parser",
    formatConfig: TEST_PARSER_CONFIG,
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
    themes: [{ key: "main-theme", title: "占位主题", summary: "该主题汇集用于验证工作流、来源闭包和运行时投影的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。", sourceRefs: ["some-source"], itemRefs: [`${book.bookKey}-item`] }],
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
  const [first] = books;
  return {
    connections: books.slice(1).map((second) => ({
        key: `${first!.bookKey}-links-${second.bookKey}`,
        title: "占位跨书关系",
        from: `${first!.bookKey}/${first!.bookKey}-item`,
        to: `${second.bookKey}/${second.bookKey}-item`,
        type: "shared_domain",
        explanation: "占位说明：两本书在同一主题域内互相补充。",
        evidenceSourceRefs: [`${first!.bookKey}/some-source`, `${second.bookKey}/some-source`],
        recommendedPresetKey: "full-graph",
      })),
  };
}

async function writeYaml(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
}

async function writeJsonFile(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, `${JSON.stringify(value)}\n`, "utf8");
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

  // A newly published Book Map must carry one exact finalization commitment. The Gate 4 fixture
  // models that Agent output explicitly so publication exercises the real promotion gate.
  const bookMap = bookMapSchema.parse(parseYaml(await readFile(join(candidateBookDir, "book-map.yaml"), "utf8")));
  const assessmentSetHash = hashCanonical({ fixture: "promotion-assessment-set", bookKey: book.bookKey });
  const bookMapHash = hashCanonical(bookMap);
  const digestSetHash = hashCanonical([]);
  const receiptContent = {
    schemaVersion: 1 as const,
    bookKey: book.bookKey,
    assessmentSetHash,
    bookMapHash,
    digestSetHash,
    mappings: [],
    identityTransitions: bookMap.items.map((item) => ({
      itemKey: item.key,
      status: "active" as const,
      promotionOriginHash: hashCanonical({ fixture: "promotion-origin", bookKey: book.bookKey, itemKey: item.key }),
      nodeContentHash: hashCanonical(item),
    })),
  };
  const receipt = promotionFinalizationReceiptSchema.parse({
    ...receiptContent,
    receiptHash: hashCanonical(receiptContent),
  });
  const runRoot = dirname(resolve(curationRoot));
  const receiptPath = join(runRoot, "agent-curation/candidates/promotion-finalizations", `${book.bookKey}.json`);
  await mkdir(dirname(receiptPath), { recursive: true });
  await writeFile(receiptPath, canonicalJsonFile(receipt), "utf8");

  const lockPath = join(curationRoot, "collections", routeKey, "curation.lock.json");
  const lock = curationLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
  const promotionCommitments = [...lock.promotionCommitments, {
    bookKey: book.bookKey,
    assessmentSetHash,
    finalizationReceiptHash: receipt.receiptHash,
    bookMapHash,
    digestSetHash,
  }].sort((left, right) => left.bookKey.localeCompare(right.bookKey));
  await writeFile(lockPath, canonicalJsonFile({ ...lock, promotionCommitments }), "utf8");
}

/**
 * The edit counterpart of `declareAddedBookInCandidateCuration`: legitimately changes an *existing*
 * bookKey's candidate Book Map content rather than creating a new one. `quality-facts.ts`'s
 * `finalization-completeness` check requires every bookKey whose candidate Book Map bytes differ
 * from authority to have a matching promotion-finalization receipt and `curation.lock.json`
 * commitment — a bare `writeFile` of `book-map.yaml` alone (skipping this bookkeeping) is exactly
 * the unaudited edit that check exists to catch. Collection membership and the book's own Book
 * Package/anchor lock are left untouched, since the underlying source never changed — only the
 * curated content did, exactly as an Agent's own book-maps-stage edit would leave it.
 */
export async function declareBookMapChangeInCandidateCuration(
  curationRoot: string,
  routeKey: string,
  bookKey: string,
  mutate: (bookMap: BookMap) => BookMap,
): Promise<void> {
  const bookMapPath = join(curationRoot, "books", bookKey, "book-map.yaml");
  const before = bookMapSchema.parse(parseYaml(await readFile(bookMapPath, "utf8")));
  const bookMap = bookMapSchema.parse(mutate(before));
  await writeYaml(bookMapPath, bookMap);

  const assessmentSetHash = hashCanonical({ fixture: "promotion-assessment-set", bookKey });
  const bookMapHash = hashCanonical(bookMap);
  const digestSetHash = hashCanonical([]);
  const receiptContent = {
    schemaVersion: 1 as const,
    bookKey,
    assessmentSetHash,
    bookMapHash,
    digestSetHash,
    mappings: [],
    identityTransitions: bookMap.items.map((item) => ({
      itemKey: item.key,
      status: "active" as const,
      promotionOriginHash: hashCanonical({ fixture: "promotion-origin", bookKey, itemKey: item.key }),
      nodeContentHash: hashCanonical(item),
    })),
  };
  const receipt = promotionFinalizationReceiptSchema.parse({
    ...receiptContent,
    receiptHash: hashCanonical(receiptContent),
  });
  const runRoot = dirname(resolve(curationRoot));
  const receiptPath = join(runRoot, "agent-curation/candidates/promotion-finalizations", `${bookKey}.json`);
  await mkdir(dirname(receiptPath), { recursive: true });
  await writeFile(receiptPath, canonicalJsonFile(receipt), "utf8");

  const lockPath = join(curationRoot, "collections", routeKey, "curation.lock.json");
  const lock = curationLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
  const promotionCommitments = [
    ...lock.promotionCommitments.filter((entry) => entry.bookKey !== bookKey),
    { bookKey, assessmentSetHash, finalizationReceiptHash: receipt.receiptHash, bookMapHash, digestSetHash },
  ].sort((left, right) => left.bookKey.localeCompare(right.bookKey));
  await writeFile(lockPath, canonicalJsonFile({ ...lock, promotionCommitments }), "utf8");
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
  /** Test-only hook for assembling multi-route authority invariants before the real publish. */
  readonly beforePublish?: (routeKey: string) => Promise<void>;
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
  await cp(
    join(REPO_ROOT, ".agents/skills/curate-book-collection"),
    join(resolve(workspaceRoot), ".agents/skills/curate-book-collection"),
    { recursive: true },
  );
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

  const collection = collectionCurationSchema.parse({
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
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  });
  await writeYaml(join(resolve(workspaceRoot), "curation/collections", routeKey, "collection.yaml"), collection);
  await writeFile(
    join(resolve(workspaceRoot), "curation/collections", routeKey, "curation.lock.json"),
    canonicalJsonFile(buildCurationLock(buildCurationDescriptor({ workspaceRoot, collection, routeKey }), [])),
    "utf8",
  );
  await writeYaml(join(resolve(workspaceRoot), "curation/collections", routeKey, "connections.yaml"), connectionsYaml(books));
  if (books.length >= 2) {
    const bookMaps = books.map((book) => bookMapSchema.parse(bookMapYaml(book)));
    const candidateSet = generateConnectionCandidates({ documents: deriveThemeDocuments(bookMaps) });
    const accepted = connectionsSchema.parse(connectionsYaml(books)).connections;
    const dispositions = candidateSet.candidates.map((candidate) => {
      const candidateBooks = new Set(candidate.themeRefs.map((ref) => ref.bookKey));
      const proposedConnection = accepted.find((connection) => {
        const endpointBooks = [connection.from, connection.to].map((ref) => ref.split("/", 1)[0]!);
        return endpointBooks.every((bookKey) => candidateBooks.has(bookKey));
      }) ?? null;
      return {
        candidateKey: candidate.candidateKey,
        priorRef: null,
        supplementThemeRefs: null,
        disposition: proposedConnection ? "accepted" as const : "rejected" as const,
        proposedConnection,
        reason: "Gate 4 fixture closure disposition",
      };
    });
    const receipt = buildConnectionDispositionReceipt({
      candidates: candidateSet.candidates,
      mode: candidateSet.mode,
      deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
      agentSupplementThemePairs: [],
      priorConnections: [],
      priorAuthoritySnapshotHash: hashCanonical([]),
      dispositions,
      acceptedConnections: accepted,
    });
    const bookMapSha256 = Object.fromEntries(await Promise.all(books.map(async (book) => {
      const raw = await readFile(join(resolve(workspaceRoot), "curation/books", book.bookKey, "book-map.yaml"), "utf8");
      return [book.bookKey, `sha256:${createHash("sha256").update(raw, "utf8").digest("hex")}`] as const;
    })));
    const connectionsRaw = await readFile(join(resolve(workspaceRoot), "curation/collections", routeKey, "connections.yaml"), "utf8");
    const lock = buildConnectionClosureLock({
      routeKey,
      collectionBookKeys: books.map((book) => book.bookKey),
      bookMapSha256,
      connectionsSha256: `sha256:${createHash("sha256").update(connectionsRaw, "utf8").digest("hex")}`,
      sourceRunId: `run_${"1".repeat(32)}`,
      receipt,
      candidates: candidateSet.candidates,
      priorConnections: [],
      acceptedConnections: accepted,
    });
    await writeConnectionClosureLock(resolve(workspaceRoot), routeKey, lock);
  }
  await writeYaml(join(resolve(workspaceRoot), "curation/collections", routeKey, "views/overview.yaml"), {
    type: "overview",
    recommendedConnectionKeys: books.length >= 2 ? [`${books[0]!.bookKey}-links-${books[1]!.bookKey}`] : [],
  });

  await writeMinimalWebDist(workspaceRoot);
  await options.beforePublish?.(routeKey);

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

async function writeCurrentConnectionDispositionReceipt(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>): Promise<void> {
  const root = resolve(workspaceRoot);
  const collectionRoot = join(root, run.curationRoot, "collections", run.targetRouteKey);
  const collection = collectionCurationSchema.parse(parseYaml(await readFile(join(collectionRoot, "collection.yaml"), "utf8")));
  if (collection.bookKeys.length < 2) return;

  const bookMaps = await Promise.all(collection.bookKeys.map(async (bookKey) =>
    bookMapSchema.parse(parseYaml(await readFile(join(root, run.curationRoot, "books", bookKey, "book-map.yaml"), "utf8"))),
  ));
  const candidateSet = generateConnectionCandidates({ documents: deriveThemeDocuments(bookMaps) });
  const acceptedConnections = connectionsSchema.parse(parseYaml(await readFile(join(collectionRoot, "connections.yaml"), "utf8"))).connections;
  const prior = await loadRelevantPriorConnections(root, collection.bookKeys);
  const claimedConnectionKeys = new Set<string>();
  const candidateDispositions: ConnectionDisposition[] = candidateSet.candidates.map((candidate) => {
    const candidateBooks = new Set(candidate.themeRefs.map((ref) => ref.bookKey));
    const proposedConnection = acceptedConnections.find((connection) => {
      if (claimedConnectionKeys.has(connection.key)) return false;
      const endpointBooks = [connection.from, connection.to].map((ref) => ref.split("/", 1)[0]!);
      return endpointBooks.every((bookKey) => candidateBooks.has(bookKey));
    }) ?? null;
    if (proposedConnection) claimedConnectionKeys.add(proposedConnection.key);
    return {
      candidateKey: candidate.candidateKey,
      priorRef: null,
      supplementThemeRefs: null,
      disposition: proposedConnection ? "accepted" : "rejected",
      proposedConnection,
      reason: "Gate 4 fixture current-run disposition",
    };
  });
  if (claimedConnectionKeys.size !== acceptedConnections.length) {
    throw new Error("Gate 4 fixture could not map every accepted connection to a deterministic candidate");
  }
  const priorDispositions: ConnectionDisposition[] = prior.priorConnections.map((connection) => ({
    candidateKey: null,
    priorRef: { routeKey: connection.ref.routeKey, connectionKey: connection.ref.connectionKey },
    supplementThemeRefs: null,
    disposition: "rejected",
    proposedConnection: null,
    reason: "Gate 4 fixture supersedes prior relation with the current candidate closure",
  }));
  const receipt = buildConnectionDispositionReceipt({
    candidates: candidateSet.candidates,
    mode: candidateSet.mode,
    deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
    agentSupplementThemePairs: [],
    priorConnections: prior.priorConnections,
    priorAuthoritySnapshotHash: prior.priorAuthoritySnapshotHash,
    dispositions: [...candidateDispositions, ...priorDispositions],
    acceptedConnections,
  });
  const receiptPath = join(root, connectionDispositionRelativePath(run.runId));
  await mkdir(dirname(receiptPath), { recursive: true });
  await writeFile(receiptPath, canonicalJsonFile(receipt), "utf8");
}

async function writeFixtureThemeSummaryAssessment(
  root: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
  requestHash: string,
): Promise<void> {
  const entries = [];
  const candidateCollection = collectionCurationSchema.parse(parseYaml(await readFile(
    join(root, run.curationRoot, "collections", run.targetRouteKey, "collection.yaml"),
    "utf8",
  )));
  for (const bookKey of run.affectedBookKeys.filter((key) => candidateCollection.bookKeys.includes(key))) {
    const bookMap = bookMapSchema.parse(parseYaml(await readFile(
      join(root, run.curationRoot, "books", bookKey, "book-map.yaml"),
      "utf8",
    )));
    for (const theme of bookMap.themes) entries.push({
      bookKey,
      themeKey: theme.key,
      summaryHash: hashCanonical(theme.summary),
      sourceRefs: theme.sourceRefs,
      scopeExplained: true as const,
      unifyingLogicExplained: true as const,
      boundaryReviewed: true as const,
      grounded: true as const,
      notes: `${bookKey}/${theme.key} fixture verifies scope, unifying logic, source grounding, and explicit semantic boundaries without copying source text.`,
    });
  }
  const assessment = themeSummaryAssessmentFileSchema.parse({
    schemaVersion: 1,
    runId: run.runId,
    requestHash,
    entries: entries.sort((left, right) => `${left.bookKey}\0${left.themeKey}`.localeCompare(`${right.bookKey}\0${right.themeKey}`)),
  });
  await writeJsonFile(join(root, `.work/collections/${run.runId}/agent-curation/candidates/theme-summary-assessments.json`), assessment);
}

/**
 * The production book-maps stage finalizes every affected book, even when its authored Book Map
 * bytes remain unchanged. Gate-4 helpers sometimes edit only one book and otherwise bypass the
 * stage driver, so mirror that full affected-book closure before computing quality facts.
 */
async function ensureFixturePromotionFinalizations(
  root: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
): Promise<void> {
  const privateRoot = join(root, `.work/collections/${run.runId}/agent-curation/candidates`);
  const hasFinalizationPlan = await readFile(join(privateRoot, "promotion-finalization-plan.json"), "utf8")
    .then(() => true, (error: NodeJS.ErrnoException) => error.code === "ENOENT" ? false : Promise.reject(error));
  if (!hasFinalizationPlan) {
    // A few older Gate-4 setup helpers create a minimal receipt solely to model the pre-quality
    // commitment gate. Once this helper takes ownership it must replace that fixture-only receipt
    // with the real, source-digest-bound finalization; otherwise writeIdempotent correctly treats
    // the two different contracts as an attempted overwrite. A persisted plan, by contrast, is a
    // real Compiler checkpoint and must remain immutable on resume.
    await Promise.all(run.affectedBookKeys.map((bookKey) =>
      unlink(join(privateRoot, "promotion-finalizations", `${bookKey}.json`))
        .catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? undefined : Promise.reject(error)),
    ));
  }
  for (const bookKey of run.affectedBookKeys) {
    {
      const candidateBookRoot = join(root, run.curationRoot, "books", bookKey);
      const authorityBookRoot = join(root, "curation/books", bookKey);
      const assessmentRoot = join(root, `.work/collections/${run.runId}/agent-curation/candidates/promotion-assessments`);
      await mkdir(assessmentRoot, { recursive: true });
      const candidateDigestRoot = join(candidateBookRoot, "chapter-digests");
      const authorityDigestRoot = join(authorityBookRoot, "chapter-digests");
      const digestRoot = await readdir(candidateDigestRoot)
        .then(() => candidateDigestRoot)
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") return Promise.reject(error);
          return readdir(authorityDigestRoot)
            .then(() => authorityDigestRoot)
            .catch((authorityError: NodeJS.ErrnoException) =>
              authorityError.code === "ENOENT" ? null : Promise.reject(authorityError),
            );
        });
      const digestNames = digestRoot === null
        ? []
        : (await readdir(digestRoot)).filter((name) => name.endsWith(".yaml")).sort();
      const projectedDigests = await Promise.all(digestNames.map(async (name) =>
        chapterDigestCurationSchema.parse(parseYaml(await readFile(join(digestRoot!, name), "utf8"))),
      ));
      const assessmentNames = (await readdir(assessmentRoot)).filter((name) => name.endsWith(".json")).sort();
      const assessmentFiles = await Promise.all(assessmentNames.map(async (name) =>
        promotionAssessmentFileSchema.parse(JSON.parse(await readFile(join(assessmentRoot, name), "utf8"))),
      ));
      let assessment = assessmentFiles.find((entry) => entry.bookKey === bookKey);
      if (!assessment) {
        const candidates = projectedDigests.flatMap((digest) => {
          const topLevel = [...digest.concepts, ...digest.methods, ...digest.mechanisms, ...digest.conditions, ...digest.limitations];
          const topLevelCandidates = topLevel.map((unit) => ({
            candidateRef: `${bookKey}/${digest.chapterKey}/${unit.key}`,
            promotedNodeRefs: unit.promotedNodeRefs,
            evidenceSourceRefs: unit.sourceRefs.map((ref) => `${bookKey}/${ref}`).sort(),
          }));
          const nestedCandidates = digest.methods.flatMap((method) => method.limitations.map((unit) => ({
            candidateRef: `${bookKey}/${digest.chapterKey}/${method.key}/${unit.key}`,
            promotedNodeRefs: unit.promotedNodeRefs,
            evidenceSourceRefs: unit.sourceRefs.map((ref) => `${bookKey}/${ref}`).sort(),
          })));
          return [...topLevelCandidates, ...nestedCandidates];
        }).sort((left, right) => left.candidateRef.localeCompare(right.candidateRef));
        const ownerByNode = new Map<string, string>();
        for (const candidate of candidates) {
          if (candidate.promotedNodeRefs.length > 1) throw new Error(`Gate 4 fixture 不支持一项 Digest 映射多个节点：${candidate.candidateRef}`);
          const nodeRef = candidate.promotedNodeRefs[0];
          if (nodeRef && !ownerByNode.has(nodeRef)) ownerByNode.set(nodeRef, candidate.candidateRef);
        }
        const supportingByOwner = new Map<string, string[]>();
        for (const candidate of candidates) {
          const nodeRef = candidate.promotedNodeRefs[0];
          const owner = nodeRef ? ownerByNode.get(nodeRef) : undefined;
          if (owner && owner !== candidate.candidateRef) {
            supportingByOwner.set(owner, [...(supportingByOwner.get(owner) ?? []), candidate.candidateRef].sort());
          }
        }
        assessment = promotionAssessmentFileSchema.parse({
          schemaVersion: 1,
          bookKey,
          digestSetHash: hashCanonical(projectedDigests),
          assessments: candidates.map((candidate) => {
            const nodeRef = candidate.promotedNodeRefs[0];
            const owner = nodeRef ? ownerByNode.get(nodeRef) : undefined;
            const selected = owner === candidate.candidateRef;
            return {
              schemaVersion: 1,
              candidateRef: candidate.candidateRef,
              decision: selected ? "reuse_node" : "keep_in_digest",
              eligiblePromotion: selected ? { kind: "reuse_node", targetNodeRef: `${bookKey}/${nodeRef}` } : null,
              targetNodeRef: selected ? `${bookKey}/${nodeRef}` : null,
              proposedNodeRef: null,
              proposedNodeContentHash: null,
              evidenceSourceRefs: selected ? candidate.evidenceSourceRefs : [],
              comparedNodeRefs: [],
              supportingCandidateRefs: selected ? (supportingByOwner.get(candidate.candidateRef) ?? []) : [],
              convergenceCandidateRefs: [],
              valueSignals: {
                standalone: selected,
                actionableOrExplanatory: selected,
                reusableAcrossContexts: selected,
                supportedAcrossChapters: false,
                supportedAcrossBooks: false,
              },
              reasonCode: selected ? "reuses_existing_identity" : "chapter_specific_detail",
              rationale: selected ? "Gate 4 fixture 复用现有节点身份。" : "Gate 4 fixture 将章节细节保留在 Digest。",
            };
          }),
        });
        await writeFile(join(assessmentRoot, `${bookKey}.json`), canonicalJsonFile(assessment), "utf8");
      }
    }
  }
  await finalizePromotions(root, run.runId, run.curationRoot, run.targetRouteKey, run.affectedBookKeys);
}

export async function writeFixtureQualityReview(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "ready_to_publish" }>,
): Promise<void> {
  const root = resolve(workspaceRoot);
  const runRoot = join(root, `.work/collections/${run.runId}`);
  const candidateHasCollection = await readFile(
    join(runRoot, "curation/collections", run.targetRouteKey, "collection.yaml"),
    "utf8",
  ).then(() => true, (error: NodeJS.ErrnoException) => error.code === "ENOENT" ? false : Promise.reject(error));
  const lockRoot = candidateHasCollection ? runRoot : root;
  const lock = curationLockSchema.parse(JSON.parse(await readFile(
    join(lockRoot, "curation/collections", run.targetRouteKey, "curation.lock.json"),
    "utf8",
  )));
  const facts = computeQualityFacts(await (candidateHasCollection
    ? collectQualityInputs({
        mode: "stage_candidate",
        workspaceRoot: root,
        runCurationRoot: `.work/collections/${run.runId}/curation`,
        runRoot: `.work/collections/${run.runId}`,
        routeKey: run.targetRouteKey,
        profile: lock.descriptor.profile,
      })
    : collectQualityInputs({
        mode: "publication_candidate",
        candidateRoot: root,
        runRoot,
        routeKey: run.targetRouteKey,
        profile: lock.descriptor.profile,
      })));
  assertQualityFactsPass(facts);
  const review = qualityReviewSchema.parse({
    schemaVersion: 2,
    profile: lock.descriptor.profile,
    factsHash: facts.factsHash,
    notes: [],
  });
  await writeJsonFile(join(runRoot, "agent-curation/candidates/quality-review.json"), review);
}

/**
 * Stands in for the real Agent's `curation-complete.json` submission — writes exactly what a
 * compliant Agent would (every required self-check reported as passed, `modifiedFiles` set to the
 * real, freshly computed candidate diff so under-reporting can never trip
 * `assertCurationCompleteMatchesCandidateDiff`) — then drives through the real
 * `completeCurationHandoff`, never a synthetic bypass. Per product-spec §8.6 "Agent 语义自检", the
 * Compiler never generates or patches curation content itself; this only ever confirms whatever the
 * candidate curation already contains at the point it's called (either untouched from
 * `seedCandidateCurationForUpdate`, or already edited by an `onAwaitingCuration` callback).
 */
export async function confirmCurationAndAdvanceToReadyToPublish(
  workspaceRoot: string,
  run: WorkflowRun,
  options?: {
    readonly clock?: () => string;
    readonly omitFixtureQualityReview?: boolean;
    /** Test-only attack hook: runs after valid finalizations exist but before curation is attested. */
    readonly afterFixturePromotionFinalizations?: (curationRoot: string) => Promise<void>;
  },
): Promise<Extract<WorkflowRun, { status: "ready_to_publish" }>> {
  if (run.status !== "awaiting_curation") {
    throw new Error(`confirmCurationAndAdvanceToReadyToPublish: run 必须处于 awaiting_curation，当前是 ${run.status}`);
  }
  const root = resolve(workspaceRoot);
  const requestRaw = await readFile(join(root, run.requestPath), "utf8");
  const request = parseAndVerifyCurationRequest(requestRaw, run.curationRequestHash);

  await writeCurrentConnectionDispositionReceipt(workspaceRoot, run);
  await writeFixtureThemeSummaryAssessment(root, run, request.requestHash);
  await ensureFixturePromotionFinalizations(root, run);
  await options?.afterFixturePromotionFinalizations?.(join(root, run.curationRoot));

  const baselineRaw = await readFile(join(root, `.work/collections/${run.runId}/curation-baseline.json`), "utf8");
  const baseline = parseAndVerifyCurationBaseline(baselineRaw, run.curationBaselineHash);
  const before = new Map(Object.entries(baseline));
  const after = await snapshotCurationTree(join(root, run.curationRoot));
  const diff = diffCurationSnapshots(before, after);
  const modifiedFiles = [...diff.changed, ...diff.added, ...diff.removed].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  await writeJsonFile(join(root, `.work/collections/${run.runId}/curation-complete.json`), {
    requestHash: request.requestHash,
    executionMode: "local",
    provider: null,
    candidateCurationHash: hashCurationTreeSnapshot(after),
    modifiedFiles,
    selfCheckResults: request.requiredSelfChecks.map((checkId) => ({
      checkId,
      passed: true,
      notes: "Gate 4 fixture: real diff verified above, self-check assumed passing",
    })),
  });

  const ready = await completeCurationHandoff(workspaceRoot, run.runId, options ?? {});
  if (!options?.omitFixtureQualityReview) await writeFixtureQualityReview(workspaceRoot, ready);
  return ready;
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
  /** Test-only attack-fixture control; production still requires the review unconditionally. */
  readonly omitFixtureQualityReview?: boolean;
  /** Test-only attack hook; see confirmCurationAndAdvanceToReadyToPublish. */
  readonly afterFixturePromotionFinalizations?: (curationRoot: string) => Promise<void>;
  /** See `FinalizeReadyRunOptions.onStep`. */
  readonly onStep?: TransactionStepHook;
  /**
   * Forwarded to the internal `resolveUpdateSkillConflictChoice`'s own change-set re-verification
   * (Task 8's per-book descriptor drift). Omitted by every caller that doesn't care about parser
   * drift — passing it changes what `classifyChanges` considers `rebuildRequired`, so it must be
   * the *same* function `prepareUpdate` was given, or the re-verified change-set hash won't match
   * the one `prepareUpdate` already bound to this run.
   */
  readonly getCurrentParserFingerprint?: (sourceFormat: string, parserProfile: string) => Promise<string | null>;
};

/**
 * Every real `update` run reaches `awaiting_skill_conflict_choice` before `awaiting_generation_review`
 * (it always self-conflicts on its own already-declared Skill destination — see product-spec §8.1
 * "同名 Skill 处理"). This drives that universal tail: resolve Update/Fold-in (the choice that
 * never changes the run's operation, unlike a `build`'s handoff), build a minimal schema-valid
 * `GenerationDecision` referencing the persisted request's real hash, present and confirm it, advance through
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
    ...(options.getCurrentParserFingerprint ? { getCurrentParserFingerprint: options.getCurrentParserFingerprint } : {}),
  });
  if (afterSkillChoice.run.status !== "awaiting_generation_review") {
    throw new Error(`resolveUpdateRunToReadyToPublish: 内部错误，期望 awaiting_generation_review，实际 ${afterSkillChoice.run.status}`);
  }

  const presented = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
  if (presented.run.status !== "awaiting_confirmation") throw new Error("resolveUpdateRunToReadyToPublish: presentation 未推进到 awaiting_confirmation");
  const requestRaw = await readFile(join(resolve(workspaceRoot), presented.run.requestPath), "utf8");
  const request = generationRequestSchema.parse(JSON.parse(requestRaw));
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
    chapterTransferEstimate: null, curationTransferEstimate: null,
    requestHash: request.requestHash,
    presentationHash: presented.shown.shownHash, presentationRevision: presented.shown.revision,
  };

  const afterConfirmation = await resolveGenerationConfirmation({
    workspaceRoot,
    runId,
    generationDecision,
    ...(options.getCurrentParserFingerprint ? { getCurrentParserFingerprint: options.getCurrentParserFingerprint } : {}),
  });
  if (afterConfirmation.run.status === "awaiting_curation") {
    if (options.onAwaitingCuration) {
      await options.onAwaitingCuration(
        join(resolve(workspaceRoot), afterConfirmation.run.curationRoot),
        join(resolve(workspaceRoot), afterConfirmation.run.candidateRoot),
      );
    }
    return confirmCurationAndAdvanceToReadyToPublish(workspaceRoot, afterConfirmation.run, {
      ...(options.omitFixtureQualityReview ? { omitFixtureQualityReview: true } : {}),
      ...(options.afterFixturePromotionFinalizations
        ? { afterFixturePromotionFinalizations: options.afterFixturePromotionFinalizations }
        : {}),
    });
  }
  if (afterConfirmation.run.status === "ready_to_publish") {
    if (!options.omitFixtureQualityReview) await writeFixtureQualityReview(workspaceRoot, afterConfirmation.run);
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
  const newRouteKey = deriveRenameRouteKey(options.newSkillName, collectionId);

  const afterSkillChoice = await resolveUpdateSkillConflictChoice({
    workspaceRoot,
    runId,
    choice: { kind: "rename", renamedSkillName: options.newSkillName },
    getAnchorResolverFingerprint: options.deps.getAnchorResolverFingerprint,
  });
  if (afterSkillChoice.run.status !== "awaiting_generation_review") {
    throw new Error(`driveUpdateRenameToPublish: 内部错误，期望 awaiting_generation_review，实际 ${afterSkillChoice.run.status}`);
  }

  const presented = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
  if (presented.run.status !== "awaiting_confirmation") throw new Error("driveUpdateRenameToPublish: presentation 未推进到 awaiting_confirmation");
  const requestRaw = await readFile(join(resolve(workspaceRoot), presented.run.requestPath), "utf8");
  const request = generationRequestSchema.parse(JSON.parse(requestRaw));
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
    chapterTransferEstimate: null, curationTransferEstimate: null,
    requestHash: request.requestHash,
    presentationHash: presented.shown.shownHash, presentationRevision: presented.shown.revision,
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
  await writeFixtureQualityReview(workspaceRoot, readyRun);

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
