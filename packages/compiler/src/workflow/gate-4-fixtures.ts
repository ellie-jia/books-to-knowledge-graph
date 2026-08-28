import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  bookMapSchema,
  curationLockSchema,
  parserConfigHash,
  parserDescriptorFingerprint,
  type BookMap,
} from "@bkg/schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { prepareBookLock } from "./prepare-anchor-locks.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import {
  promotionFinalizationReceiptSchema,
} from "../agent-curation/finalize-promotions.js";

/**
 * Shared, real-file-level test fixture builders — never fabricated JSON, never shortcuts that
 * mock the Parser. Everything here spawns the real `analyze` subprocess and writes candidate
 * curation the way an Agent-driven workflow run would.
 *
 * This module used to also drive full end-to-end runs through the old `ready_to_publish` ->
 * `publish` flow (Gate 4's change matrix and fault-injection suite) — direct activation
 * (`workflow/direct-activation.ts`) replaced that mechanism, and that driving code (and the
 * gate-4/multi-format-publication test suites it served) went with it. What remains is the
 * generic EPUB/book-map/candidate-curation-edit fixture layer other tests (currently
 * `legacy-v3-authority.test-support.ts`) still build on.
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

