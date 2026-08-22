import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { bookMapSchema, connectionsSchema, parserConfigHash, parserDescriptorFingerprint } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { deriveThemeDocuments } from "../agent-curation/theme-documents.js";
import { generateConnectionCandidates } from "../agent-curation/connection-candidates.js";
import { buildConnectionDispositionReceipt } from "../agent-curation/connection-disposition.js";
import { buildConnectionClosureLock, writeConnectionClosureLock } from "../agent-curation/connection-closure-lock.js";

/**
 * 供 curation 相关测试共用的真实、可复现两书 workspace 构造器。不是产品代码——只有
 * `*.test.ts` 会 import 它。哈希计算独立于 validate-book-package.ts 的私有实现，
 * 但已在该文件的黄金向量测试中与 Python parser/books_to_kg/anchors.py 逐字节比对过。
 */

export const ROUTE_KEY = "curation-test--a00001";
// 必须匹配 `resolver_[0-9a-f]{12}`（Python 与 TypeScript 两侧共用同一正则）——
// lock-book.test.ts 会把它送进真实的 uv 子进程，那里做的是格式校验，不是占位比较。
export const RESOLVER_FINGERPRINT = "resolver_deadbeef0000";
export const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";

/** Rebinds a copied formal fixture's strict curation lock to its new Collection identity. */
export async function rewriteFormalCurationLockIdentity(
  root: string,
  routeKey: string,
  collectionId: string,
): Promise<void> {
  const lockPath = join(root, `curation/collections/${routeKey}/curation.lock.json`);
  const lock = JSON.parse(await readFile(lockPath, "utf8")) as {
    schemaVersion: 1;
    descriptor: Record<string, unknown> & { fingerprint: string };
    promotionCommitments: readonly unknown[];
  };
  const { fingerprint: _fingerprint, ...descriptorContent } = lock.descriptor;
  const rebound = { ...descriptorContent, collectionId, routeKey };
  await writeJson(lockPath, {
    ...lock,
    descriptor: { ...rebound, fingerprint: hashCanonical(rebound) },
  });
}
const TEST_PARSER_CONFIG = {
  sourceFormat: "epub" as const,
  unicode_normalization: "NFC", extraction_backend: "test-parser", min_paragraph_characters: 2,
  min_paragraph_count: 1, min_body_character_count: 2, min_nav_coverage_ratio: 0.6,
  min_chapter_paragraphs: 1, max_archive_entries: 1, max_entry_uncompressed_bytes: 1,
  max_total_uncompressed_bytes: 1, max_compression_ratio: 1,
  text_unit_contract: "unicode-scalar-v1" as const, max_paragraph_unicode_scalars: 12_000 as const,
  max_paragraph_utf8_bytes: 36_000 as const,
};
const TEST_PARSER_DESCRIPTOR_PAYLOAD = {
  parserCodeVersion: "test-1", anchorSchemaVersion: 1, bookPackageSchemaVersion: 4 as const,
  sourceFormat: "epub" as const, parserProfile: "epub-v1",
  parserConfigHash: parserConfigHash(TEST_PARSER_CONFIG), extractionBackend: "test-parser",
  formatConfig: TEST_PARSER_CONFIG, pythonVersion: "3.12.0", unicodeVersion: "15.0.0",
};
export const TEST_PARSER_FINGERPRINT = parserDescriptorFingerprint(TEST_PARSER_DESCRIPTOR_PAYLOAD);
export const TEST_PARSER_DESCRIPTOR = {
  ...TEST_PARSER_DESCRIPTOR_PAYLOAD,
  parserFingerprint: TEST_PARSER_FINGERPRINT,
};

function sha256OfText(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

function computeAnchorId(documentRef: string, textHash: string, occurrenceIndex: number): string {
  const payload = [documentRef, textHash, String(occurrenceIndex)].join("\0");
  return `pa_${createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 12)}`;
}

export type BuiltAnchor = {
  readonly anchorId: string;
  readonly documentRef: string;
  readonly textHash: string;
  readonly occurrenceIndexAmongSameHash: number;
  readonly previousHash: string | null;
  readonly nextHash: string | null;
  readonly chapterKey: string;
  readonly paragraphOrder: number;
  readonly text: string;
};

export function buildAnchors(
  paragraphs: readonly { readonly documentRef: string; readonly chapterKey: string; readonly text: string }[],
): BuiltAnchor[] {
  const hashes = paragraphs.map((p) => sha256OfText(p.text));
  const seen = new Map<string, number>();
  const occurrences = paragraphs.map((p, index) => {
    const key = `${p.documentRef}\0${hashes[index]}`;
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    return occurrence;
  });
  return paragraphs.map((p, index) => {
    const previousSameDoc = index > 0 && paragraphs[index - 1]!.documentRef === p.documentRef;
    const nextSameDoc = index + 1 < paragraphs.length && paragraphs[index + 1]!.documentRef === p.documentRef;
    return {
      anchorId: computeAnchorId(p.documentRef, hashes[index]!, occurrences[index]!),
      documentRef: p.documentRef,
      textHash: hashes[index]!,
      occurrenceIndexAmongSameHash: occurrences[index]!,
      previousHash: previousSameDoc ? hashes[index - 1]! : null,
      nextHash: nextSameDoc ? hashes[index + 1]! : null,
      chapterKey: p.chapterKey,
      paragraphOrder: index + 1,
      text: p.text,
    };
  });
}

export const BOOK_A_ANCHORS = buildAnchors([
  { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "第一段正文，介绍核心概念。" },
  { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "第二段正文，给出具体方法。" },
]);
export const BOOK_B_ANCHORS = buildAnchors([
  { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "第一段正文，讨论应用场景。" },
  { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "第二段正文，给出补充建议。" },
]);

type ManifestOverrides = Partial<Record<string, unknown>>;

function manifestPayload(bookKey: string, title: string, overrides: ManifestOverrides = {}) {
  return {
    bookKey,
    title,
    author: "Test Author",
    language: "zh-CN",
    sourceFile: `data/books/${bookKey}.epub`,
    sourceSha256: `sha256:${"7".repeat(64)}`,
    sourceFormat: "epub",
    parserProfile: "epub-v1",
    parserFingerprint: TEST_PARSER_FINGERPRINT,
    parserDescriptor: TEST_PARSER_DESCRIPTOR,
    bookPackageSchemaVersion: 4,
    sourceGranularity: "paragraph",
    traceabilityStatus: "ready",
    contentType: "text",
    ...overrides,
  };
}

/** `summarizeCandidateBook` (Task 8) reads this alongside manifest.json — a real authority Book
 * Package always has one (books_to_kg.report.write_report runs unconditionally for every ready
 * book), so every fixture book here needs one too, even though these test books are all EPUB and
 * don't otherwise exercise multi-format facts. */
function parseReportPhysicalFactsPayload() {
  return { physicalUnitCount: 1, structureSource: "nav" };
}

function chaptersPayload(bookKey: string, anchors: readonly BuiltAnchor[]) {
  return {
    bookKey,
    chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: anchors.map((a) => a.anchorId) }],
  };
}

function anchorsPayload(bookKey: string, anchors: readonly BuiltAnchor[]) {
  return {
    bookKey,
    anchors: anchors.map((a) => ({
      anchorId: a.anchorId,
      documentRef: a.documentRef,
      sourcePosition: { kind: "epub", href: a.documentRef, fragment: null },
      textHash: a.textHash,
      occurrenceIndexAmongSameHash: a.occurrenceIndexAmongSameHash,
      previousHash: a.previousHash,
      nextHash: a.nextHash,
      chapterKey: a.chapterKey,
      paragraphOrder: a.paragraphOrder,
    })),
  };
}

function paragraphsPayload(anchors: readonly BuiltAnchor[]): string {
  return anchors
    .map((a) =>
      JSON.stringify({ anchorId: a.anchorId, chapterKey: a.chapterKey, order: a.paragraphOrder, text: a.text }),
    )
    .join("\n");
}

export function lockEntry(
  anchors: readonly BuiltAnchor[],
  overrides: Partial<{
    status: string;
    resolverFingerprint: string;
    sourceSha256: string;
    parserFingerprint: string;
  }> = {},
) {
  const status = overrides.status ?? "unchanged";
  const confirmedAnchors = anchors.map((a) => ({
    anchorId: a.anchorId,
    textHash: a.textHash,
    previousHash: a.previousHash,
    nextHash: a.nextHash,
  }));
  return {
    confirmed: {
      anchors: confirmedAnchors,
      sourceSha256: overrides.sourceSha256 ?? `sha256:${"7".repeat(64)}`,
      parserFingerprint: overrides.parserFingerprint ?? TEST_PARSER_FINGERPRINT,
    },
    migration: {
      status,
      anchorOutcomes: anchors.map((a) => ({
        anchorId: a.anchorId,
        status,
        candidateAnchorIds: [a.anchorId],
        candidateBasis: "exact_hash",
        candidatesTruncated: false,
      })),
      sourceSha256: overrides.sourceSha256 ?? `sha256:${"7".repeat(64)}`,
      parserFingerprint: overrides.parserFingerprint ?? TEST_PARSER_FINGERPRINT,
      anchorResolverFingerprint: overrides.resolverFingerprint ?? RESOLVER_FINGERPRINT,
    },
  };
}

function bookMapYaml(bookKey: string, sourceLabel: string, itemKey: string, quoteHint: string) {
  return {
    book: bookKey,
    short_title: bookKey,
    focus_summary: "测试用占位摘要。",
    sources: { [sourceLabel]: { chapterHint: "第一章", rangeHint: "p001-p001", quoteHint } },
    themes: [{ key: "main-theme", title: "主题", summary: "这个主题把测试节点组织成一个稳定的阅读分组。它用于验证主题摘要在编译流程中被原样保留。", sourceRefs: [sourceLabel], itemRefs: [itemKey] }],
    items: [
      {
        key: itemKey,
        type: "claim",
        title: "测试节点",
        summary: "用于测试的占位节点。",
        sourceRefs: [sourceLabel],
        provenance: "author_explicit",
        titleSource: "curated_label",
      },
    ],
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  };
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value)}\n`, "utf8");
}

async function writeYaml(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, stringifyYaml(value), "utf8");
}

export type WorkspaceOptions = {
  readonly bookAManifestOverrides?: ManifestOverrides;
  readonly bookBManifestOverrides?: ManifestOverrides;
  readonly bookALockOverrides?: Parameters<typeof lockEntry>[1];
  readonly bookBLockOverrides?: Parameters<typeof lockEntry>[1];
  readonly skipBookBLock?: boolean;
  readonly extraLockLabel?: boolean;
  readonly bookAAnchors?: readonly BuiltAnchor[];
  readonly bookBAnchors?: readonly BuiltAnchor[];
  readonly bookAQuoteHint?: string;
  readonly bookAItemTitleSource?: "author_term" | "curated_label";
  readonly bookAItemTitle?: string;
  readonly bookAGranularity?: string;
  readonly bookATraceability?: string;
  readonly includeUnrelatedBook?: boolean;
  readonly collectionBookKeys?: readonly string[];
  readonly routeKey?: string;
  /**
   * 额外写出 data/books/book-a.epub、book-b.epub 两份内容确定的哑文件，并把两本书的
   * manifest.sourceSha256 与 lock 的 confirmed/migration.sourceSha256 一并改写成与它们
   * 真正匹配的哈希（覆盖 lockEntry() 自身的固定占位值）。只有会调用
   * captureAuthorityInventory/buildPublicationSourceManifest 的测试（例如 compile publish）
   * 才需要它——formal_curation 的 loadCuration/curate CLI 系列测试从不读这两个文件。
   */
  readonly writeSourceFiles?: boolean;
};

const SOURCE_FILE_BYTES: Readonly<Record<"book-a" | "book-b", string>> = {
  "book-a": "book-a 占位原始输入。",
  "book-b": "book-b 占位原始输入。",
};

/** 写出一个真实、可复现的两书正式 curation workspace；覆盖项用于逐个构造反例。 */
export async function writeFormalWorkspace(root: string, options: WorkspaceOptions = {}): Promise<void> {
  const bookAAnchors = options.bookAAnchors ?? BOOK_A_ANCHORS;
  const bookBAnchors = options.bookBAnchors ?? BOOK_B_ANCHORS;
  const routeKey = options.routeKey ?? ROUTE_KEY;
  const sourceHashes = options.writeSourceFiles
    ? {
        "book-a": sha256OfText(SOURCE_FILE_BYTES["book-a"]),
        "book-b": sha256OfText(SOURCE_FILE_BYTES["book-b"]),
      }
    : null;

  await mkdir(join(root, "compiled/books/book-a"), { recursive: true });
  await mkdir(join(root, "compiled/books/book-b"), { recursive: true });
  await mkdir(join(root, "curation/books/book-a"), { recursive: true });
  await mkdir(join(root, "curation/books/book-b"), { recursive: true });
  await mkdir(join(root, `curation/collections/${routeKey}`), { recursive: true });

  if (sourceHashes) {
    await mkdir(join(root, "data/books"), { recursive: true });
    await writeFile(join(root, "data/books/book-a.epub"), SOURCE_FILE_BYTES["book-a"], "utf8");
    await writeFile(join(root, "data/books/book-b.epub"), SOURCE_FILE_BYTES["book-b"], "utf8");
  }

  await writeJson(
    join(root, "compiled/books/book-a/manifest.json"),
    manifestPayload("book-a", "Book A", {
      sourceGranularity: options.bookAGranularity ?? "paragraph",
      traceabilityStatus: options.bookATraceability ?? "ready",
      ...(sourceHashes ? { sourceSha256: sourceHashes["book-a"] } : {}),
      ...options.bookAManifestOverrides,
    }),
  );
  await writeJson(join(root, "compiled/books/book-a/chapters.json"), chaptersPayload("book-a", bookAAnchors));
  await writeJson(join(root, "compiled/books/book-a/anchors.json"), anchorsPayload("book-a", bookAAnchors));
  await writeFile(join(root, "compiled/books/book-a/paragraphs.jsonl"), paragraphsPayload(bookAAnchors), "utf8");
  await writeJson(join(root, "compiled/books/book-a/parse-report.json"), parseReportPhysicalFactsPayload());

  await writeJson(
    join(root, "compiled/books/book-b/manifest.json"),
    manifestPayload("book-b", "Book B", {
      ...(sourceHashes ? { sourceSha256: sourceHashes["book-b"] } : {}),
      ...options.bookBManifestOverrides,
    }),
  );
  await writeJson(join(root, "compiled/books/book-b/chapters.json"), chaptersPayload("book-b", bookBAnchors));
  await writeJson(join(root, "compiled/books/book-b/anchors.json"), anchorsPayload("book-b", bookBAnchors));
  await writeFile(
    join(root, "compiled/books/book-b/paragraphs.jsonl"),
    paragraphsPayload(bookBAnchors),
    "utf8",
  );
  await writeJson(join(root, "compiled/books/book-b/parse-report.json"), parseReportPhysicalFactsPayload());

  if (options.includeUnrelatedBook) {
    await mkdir(join(root, "compiled/books/book-unrelated"), { recursive: true });
    await writeJson(
      join(root, "compiled/books/book-unrelated/manifest.json"),
      manifestPayload("book-unrelated", "Unrelated"),
    );
    await writeJson(
      join(root, "compiled/books/book-unrelated/chapters.json"),
      chaptersPayload("book-unrelated", BOOK_B_ANCHORS),
    );
    await writeJson(
      join(root, "compiled/books/book-unrelated/anchors.json"),
      anchorsPayload("book-unrelated", BOOK_B_ANCHORS),
    );
    await writeFile(
      join(root, "compiled/books/book-unrelated/paragraphs.jsonl"),
      paragraphsPayload(BOOK_B_ANCHORS),
      "utf8",
    );
    await writeJson(join(root, "compiled/books/book-unrelated/parse-report.json"), parseReportPhysicalFactsPayload());
  }

  const bookAMap = bookMapYaml("book-a", "core-concept", "core-concept-item", options.bookAQuoteHint ?? "核心概念");
  if (options.bookAItemTitleSource) {
    (bookAMap.items[0] as { titleSource: string }).titleSource = options.bookAItemTitleSource;
  }
  if (options.bookAItemTitle) {
    (bookAMap.items[0] as { title: string }).title = options.bookAItemTitle;
  }
  await writeYaml(join(root, "curation/books/book-a/book-map.yaml"), bookAMap);
  await writeYaml(
    join(root, "curation/books/book-b/book-map.yaml"),
    bookMapYaml("book-b", "application-scenario", "application-scenario-item", "应用场景"),
  );

  const bookALockOverrides = {
    ...(sourceHashes ? { sourceSha256: sourceHashes["book-a"] } : {}),
    ...options.bookALockOverrides,
  };
  const bookBLockOverrides = {
    ...(sourceHashes ? { sourceSha256: sourceHashes["book-b"] } : {}),
    ...options.bookBLockOverrides,
  };
  const bookALock: Record<string, unknown> = {
    "core-concept": lockEntry([bookAAnchors[0]!], bookALockOverrides),
  };
  if (options.extraLockLabel) {
    bookALock["undeclared-label"] = lockEntry([bookAAnchors[0]!], bookALockOverrides);
  }
  await writeJson(join(root, "curation/books/book-a/anchors.lock.json"), bookALock);

  if (!options.skipBookBLock) {
    await writeJson(join(root, "curation/books/book-b/anchors.lock.json"), {
      "application-scenario": lockEntry([bookBAnchors[0]!], bookBLockOverrides),
    });
  }

  const collection = {
    id: COLLECTION_ID,
    name: "Curation Test Collection",
    description: "用于正式策展工作区加载测试的合成 fixture Collection。",
    skill_name: "curation-test",
    slug: "curation-test",
    contentLocale: "zh-CN",
    bookKeys: options.collectionBookKeys ?? ["book-a", "book-b"],
    sourceInputs: ["data/books/book-a.epub", "data/books/book-b.epub"],
    skillOutputPath: ".agents/skills/curation-test/",
    purpose: "synthesis",
    depth: "study",
    curationProfile: "deep",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  } as const;
  await writeYaml(join(root, `curation/collections/${routeKey}/collection.yaml`), collection);
  const descriptorBase = {
    schemaVersion: 1 as const,
    collectionId: COLLECTION_ID,
    routeKey,
    profile: collection.curationProfile,
    agentSkill: { name: "curate-book-collection" as const, skillVersion: "1.0.0", treeHash: `sha256:${"1".repeat(64)}` },
    contracts: { curationProfile: "2.0.0", chapterDigest: "1.0.0", bookMap: "1.0.0", connections: "2.0.0", presentations: "1.0.0", viewGuide: "1.0.0", qualityReview: "3.0.0" },
    promptVersions: { chapterDigest: "1.0.0", bookMap: "1.0.0", connections: "2.0.0", presentations: "1.0.0", viewGuide: "1.0.0", qualityReview: "3.0.0" },
    dependencyScopes: {
      curationProfile: ["book-maps", "connections", "presentations", "guides", "quality-review"],
      chapterDigest: ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"],
      bookMap: ["book-maps", "connections", "presentations", "guides", "quality-review"],
      connections: ["connections", "presentations", "guides", "quality-review"],
      presentations: ["presentations", "guides", "quality-review"],
      viewGuide: ["guides", "quality-review"],
      qualityReview: ["quality-review"],
    },
  };
  await writeJson(join(root, `curation/collections/${routeKey}/curation.lock.json`), {
    schemaVersion: 1,
    descriptor: { ...descriptorBase, fingerprint: hashCanonical(descriptorBase) },
    promotionCommitments: [],
  });
  const connections = connectionsSchema.parse({
    connections: [
      {
        key: "core-concept-enables-scenario",
        title: "核心概念如何应用",
        from: "book-a/core-concept-item",
        to: "book-b/application-scenario-item",
        type: "knowledge_to_action",
        explanation: "前者给出核心概念，后者说明该概念在具体场景下如何应用。",
        evidenceSourceRefs: ["book-a/core-concept", "book-b/application-scenario"],
        recommendedPresetKey: "full-graph",
      },
    ],
  });
  await writeYaml(join(root, `curation/collections/${routeKey}/connections.yaml`), connections);
  if (collection.bookKeys.length > 1 && collection.bookKeys.includes("book-a") && collection.bookKeys.includes("book-b")) {
    const maps = [bookMapSchema.parse(bookAMap), bookMapSchema.parse(bookMapYaml("book-b", "application-scenario", "application-scenario-item", "应用场景"))];
    const candidateSet = generateConnectionCandidates({ documents: deriveThemeDocuments(maps) });
    const acceptedCandidate = candidateSet.candidates.find((candidate) =>
      candidate.themeRefs.some((ref) => ref.bookKey === "book-a") && candidate.themeRefs.some((ref) => ref.bookKey === "book-b"),
    );
    if (!acceptedCandidate) throw new Error("formal workspace fixture missing expected candidate");
    const dispositions = candidateSet.candidates.map((candidate) => ({
      candidateKey: candidate.candidateKey,
      priorRef: null,
      supplementThemeRefs: null,
      disposition: candidate.candidateKey === acceptedCandidate.candidateKey ? "accepted" as const : "rejected" as const,
      proposedConnection: candidate.candidateKey === acceptedCandidate.candidateKey ? connections.connections[0]! : null,
      reason: "formal workspace fixture closure disposition",
    }));
    const receipt = buildConnectionDispositionReceipt({
      candidates: candidateSet.candidates,
      mode: candidateSet.mode,
      deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
      agentSupplementThemePairs: [], priorConnections: [], priorAuthoritySnapshotHash: hashCanonical([]),
      dispositions, acceptedConnections: connections.connections,
    });
    const mapHashes = Object.fromEntries(await Promise.all(collection.bookKeys.map(async (bookKey) => {
      const raw = await readFile(join(root, `curation/books/${bookKey}/book-map.yaml`), "utf8");
      return [bookKey, `sha256:${createHash("sha256").update(raw, "utf8").digest("hex")}`] as const;
    })));
    const connectionsRaw = await readFile(join(root, `curation/collections/${routeKey}/connections.yaml`), "utf8");
    await writeConnectionClosureLock(root, routeKey, buildConnectionClosureLock({
      routeKey, collectionBookKeys: collection.bookKeys, bookMapSha256: mapHashes,
      connectionsSha256: `sha256:${createHash("sha256").update(connectionsRaw, "utf8").digest("hex")}`,
      sourceRunId: `run_${"2".repeat(32)}`, receipt, candidates: candidateSet.candidates,
      priorConnections: [], acceptedConnections: connections.connections,
    }));
  }
  await writeYaml(join(root, `curation/collections/${routeKey}/views/overview.yaml`), {
    type: "overview",
    recommendedConnectionKeys: ["core-concept-enables-scenario"],
  });
}
