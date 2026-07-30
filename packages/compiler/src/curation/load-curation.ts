import { access, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  anchorsFileSchema,
  anchorsLockSchema,
  bookManifestSchema,
  bookMapSchema,
  chaptersFileSchema,
  collectionCurationSchema,
  collectionSynthesisSchema,
  connectionsSchema,
  paragraphRecordSchema,
  routeKeySchema,
  semanticKeySchema,
  type AnchorRecord,
  type AnchorsFile,
  type AnchorsLock,
  type BookManifest,
  type BookMap,
  type ChaptersFile,
  type CollectionCuration,
  type CollectionSynthesis,
  type Connections,
  type ParagraphRecord,
} from "@bkg/schema";
import {
  computeBookPackageContentFingerprint,
  type BookPackageContentBytes,
} from "./book-package-content.js";
import { computeCurationFingerprint } from "./fingerprint.js";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";
import { validateBookPackageConsistency, verifyAnchorIdentityReproducible } from "../validate-book-package.js";
import { loadViews, type LoadedViews } from "../views/load-views.js";

export type LoadedBook = {
  readonly manifest: BookManifest;
  readonly chapters: ChaptersFile;
  readonly anchors: AnchorsFile;
  readonly paragraphs: readonly ParagraphRecord[];
  readonly bookMap: BookMap;
  readonly anchorsLock: AnchorsLock;
};

export type CurationSnapshot = {
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: Connections;
  readonly synthesis: CollectionSynthesis;
  readonly views: LoadedViews;
  readonly isolatedSourceRefs: readonly string[];
  readonly anchorResolverFingerprint: string;
  readonly bookPackageContentFingerprints: Readonly<Record<string, string>>;
};

export type LoadedCuration = CurationSnapshot & {
  readonly curationFingerprint: string;
};

const ISOLATED_MIGRATION_STATUSES = new Set(["changed", "ambiguous", "missing"]);

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readYaml(path: string): Promise<unknown> {
  return parseYaml(await readFile(path, "utf8"));
}

/**
 * 第二道防线：`routeKey`/`bookKey` 已经先过 Schema 的字符集校验（不含 `/`、`.`），
 * 理论上不可能逃出根目录；这里仍显式复核解析后的绝对路径，不假设正则永远不会被改宽。
 */
function resolveContained(root: string, segment: string): string {
  const target = resolve(root, segment);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error(`路径逃出了预期根目录：${target}`);
  }
  return target;
}

/** 底层文件读取 + Zod 解析，不做任何跨文件一致性或强校验；fixture 与正式路径共用。 */
export async function readBookPackageFiles(packageDir: string): Promise<{
  readonly manifest: BookManifest;
  readonly chapters: ChaptersFile;
  readonly anchors: AnchorsFile;
  readonly paragraphs: readonly ParagraphRecord[];
  readonly rawBytes: BookPackageContentBytes;
}> {
  const [manifestRaw, chaptersRaw, anchorsRaw, paragraphsRaw] = await Promise.all([
    readFile(join(packageDir, "manifest.json"), "utf8"),
    readFile(join(packageDir, "chapters.json"), "utf8"),
    readFile(join(packageDir, "anchors.json"), "utf8"),
    readFile(join(packageDir, "paragraphs.jsonl"), "utf8"),
  ]);
  const paragraphs = paragraphsRaw
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => paragraphRecordSchema.parse(JSON.parse(line)));

  return {
    manifest: bookManifestSchema.parse(JSON.parse(manifestRaw)),
    chapters: chaptersFileSchema.parse(JSON.parse(chaptersRaw)),
    anchors: anchorsFileSchema.parse(JSON.parse(anchorsRaw)),
    paragraphs,
    rawBytes: {
      chaptersJsonBytes: chaptersRaw,
      anchorsJsonBytes: anchorsRaw,
      paragraphsJsonlBytes: paragraphsRaw,
    },
  };
}

export type LoadedBookPackage = {
  readonly manifest: BookManifest;
  readonly chapters: ChaptersFile;
  readonly anchors: AnchorsFile;
  readonly paragraphs: readonly ParagraphRecord[];
  readonly bookMap: BookMap;
  readonly bookPackageContentFingerprint: string;
};

/**
 * 加载并交叉校验一本书的 Book Package + Book Map，**不**涉及 anchors.lock.json。
 * `validate-book --allow-missing-lock` 与 `loadCuration` 都以它为基础，
 * 前者允许在第一次生成 lock 之前调用，后者随后单独加载 lock 并做强校验。
 */
export async function loadBookForCuration(
  workspaceRoot: string,
  bookKey: string,
): Promise<LoadedBookPackage> {
  semanticKeySchema.parse(bookKey);

  const packageDir = resolveContained(resolve(workspaceRoot, COMPILED_BOOKS_DIR), bookKey);
  if (!(await pathExists(join(packageDir, "manifest.json")))) {
    throw new Error(`${COMPILED_BOOKS_DIR}/${bookKey} 不存在或尚未编译`);
  }
  const { manifest, chapters, anchors, paragraphs, rawBytes } = await readBookPackageFiles(packageDir);
  if (manifest.bookKey !== bookKey) {
    throw new Error(
      `${COMPILED_BOOKS_DIR}/${bookKey}：manifest.json 的 bookKey（${manifest.bookKey}）与目录名不一致`,
    );
  }
  if (manifest.sourceGranularity !== "paragraph") {
    throw new Error(
      `${bookKey}：正式 curation 只接受 paragraph 粒度的 Book Package（当前 ${manifest.sourceGranularity}）`,
    );
  }
  if (manifest.traceabilityStatus !== "ready") {
    throw new Error(
      `${bookKey}：正式 curation 只接受 ready 状态的 Book Package（当前 ${manifest.traceabilityStatus}）`,
    );
  }

  const bookMapDir = resolveContained(resolve(workspaceRoot, CURATION_BOOKS_DIR), bookKey);
  const bookMap = bookMapSchema.parse(await readYaml(join(bookMapDir, "book-map.yaml")));
  if (bookMap.book !== bookKey) {
    throw new Error(
      `curation/books/${bookKey}/book-map.yaml 的 book 字段（${bookMap.book}）与目录名不一致`,
    );
  }

  // validateBookPackageConsistency / verifyAnchorIdentityReproducible 都不读 anchorsLock，
  // 这里用空对象占位，避免在 lock 存在之前虚构一份假数据。
  const draftBook: LoadedBook = { manifest, chapters, anchors, paragraphs, bookMap, anchorsLock: {} };
  validateBookPackageConsistency(draftBook);
  verifyAnchorIdentityReproducible(draftBook);

  return {
    manifest,
    chapters,
    anchors,
    paragraphs,
    bookMap,
    bookPackageContentFingerprint: computeBookPackageContentFingerprint(rawBytes),
  };
}

/** 返回 `null` 表示 lock 尚不存在——`create_lock` 之前的合法状态，由调用方决定是否允许。 */
export async function loadBookLock(
  workspaceRoot: string,
  bookKey: string,
): Promise<AnchorsLock | null> {
  semanticKeySchema.parse(bookKey);
  const bookMapDir = resolveContained(resolve(workspaceRoot, CURATION_BOOKS_DIR), bookKey);
  const lockPath = join(bookMapDir, "anchors.lock.json");
  if (!(await pathExists(lockPath))) return null;
  return anchorsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
}

/** 双向核对：Book Map 声明的每个 source label 都有且只有一条对应的 lock 记录。 */
export function checkLockLabelsMatchBookMap(
  bookKey: string,
  bookMap: BookMap,
  anchorsLock: AnchorsLock,
): void {
  for (const label of Object.keys(bookMap.sources)) {
    if (!anchorsLock[label]) {
      throw new Error(`${bookKey}：source label ${label} 在 anchors.lock.json 中缺失`);
    }
  }
  for (const label of Object.keys(anchorsLock)) {
    if (!(label in bookMap.sources)) {
      throw new Error(`${bookKey}：anchors.lock.json 中的 source label ${label} 在 book-map.yaml 中不存在`);
    }
  }
}

/** fixture 路径复用的基础校验：来源存在、隔离状态识别，不做强内容比对。 */
export function inspectLockSources(book: LoadedBook): readonly string[] {
  const knownAnchors = new Set(book.anchors.anchors.map((anchor) => anchor.anchorId));
  const isolated: string[] = [];
  for (const label of Object.keys(book.bookMap.sources)) {
    const entry = book.anchorsLock[label];
    if (!entry) {
      throw new Error(`${book.manifest.bookKey}：source label ${label} 在 anchors.lock.json 中缺失`);
    }
    if (ISOLATED_MIGRATION_STATUSES.has(entry.migration.status)) {
      isolated.push(`${book.manifest.bookKey}/${label}`);
      continue;
    }
    for (const anchor of entry.confirmed.anchors) {
      if (!knownAnchors.has(anchor.anchorId)) {
        throw new Error(
          `${book.manifest.bookKey}：source label ${label} 解析到不存在的 anchorId ${anchor.anchorId}`,
        );
      }
    }
  }
  return isolated;
}

const PUNCTUATION = /[^\p{L}\p{N}_\s]/gu;
const WHITESPACE = /\s+/g;

/**
 * TypeScript 镜像 parser/books_to_kg/resolver/config.py::normalize_for_matching。
 * 只用于交叉校验 quoteHint/author_term，不用于存储规范化（那会改写原文）。
 * `.toLowerCase()` 是 Python `.casefold()` 的近似——两者在本项目实际处理的中文/基础
 * 拉丁字符范围内行为一致，只在极少数西文特殊字符上可能出现差异。
 */
function normalizeForMatching(text: string): string {
  const folded = text.normalize("NFKC").toLowerCase();
  const withoutPunctuation = folded.replace(PUNCTUATION, " ");
  return withoutPunctuation.replace(WHITESPACE, " ").trim();
}

/** parser/books_to_kg/resolver/lock.py::_span_is_contiguous 的 TypeScript 镜像。 */
function isSpanContiguous(
  confirmedAnchorIds: readonly string[],
  anchorRecordById: ReadonlyMap<string, AnchorRecord>,
  positionById: ReadonlyMap<string, number>,
): boolean {
  if (confirmedAnchorIds.length === 0) return false;
  const chapterKeys = new Set(
    confirmedAnchorIds.map((anchorId) => anchorRecordById.get(anchorId)?.chapterKey),
  );
  if (chapterKeys.size !== 1) return false;
  const positions = confirmedAnchorIds.map((anchorId) => positionById.get(anchorId));
  if (positions.some((position) => position === undefined)) return false;
  const first = positions[0]!;
  return positions.every((position, index) => position === first + index);
}

function resolveSpanText(
  confirmedAnchorIds: readonly string[],
  paragraphByAnchorId: ReadonlyMap<string, ParagraphRecord>,
): string {
  // 段落之间必须有分隔符，否则前一段结尾与后一段开头会粘成不存在的字符串
  // （与 parser/books_to_kg/resolver/lock.py::_span_text 保持一致）。
  return confirmedAnchorIds
    .map((anchorId) => paragraphByAnchorId.get(anchorId)?.text ?? "")
    .join("\n\n");
}

/**
 * 正式 curation 的强 lock 校验：非隔离条目的 confirmed 锚点必须与当前 anchors.json
 * 逐字段吻合、连续同章，quoteHint 必须是解析范围内的连续子串；隔离条目允许保留旧
 * confirmed，但其 migration 元数据仍必须对齐当前 Book Package / Resolver 配置，
 * 否则过期的迁移尝试会被静默当作仍然有效。
 */
export function inspectFormalLockSources(
  book: LoadedBook,
  options: { readonly anchorResolverFingerprint: string },
): readonly string[] {
  const bookKey = book.manifest.bookKey;
  const anchorRecordById = new Map(book.anchors.anchors.map((anchor) => [anchor.anchorId, anchor]));
  const orderedAnchors = [...book.anchors.anchors].sort(
    (left, right) => left.paragraphOrder - right.paragraphOrder,
  );
  const positionById = new Map(orderedAnchors.map((anchor, index) => [anchor.anchorId, index]));
  const paragraphByAnchorId = new Map(book.paragraphs.map((paragraph) => [paragraph.anchorId, paragraph]));

  const isolated: string[] = [];

  for (const label of Object.keys(book.bookMap.sources)) {
    const entry = book.anchorsLock[label];
    if (!entry) {
      throw new Error(`${bookKey}：source label ${label} 在 anchors.lock.json 中缺失`);
    }

    if (entry.migration.sourceSha256 !== book.manifest.sourceSha256) {
      throw new Error(`${bookKey}/${label}：lock 的 migration.sourceSha256 与当前 Book Package 不一致`);
    }
    if (entry.migration.parserFingerprint !== book.manifest.parserFingerprint) {
      throw new Error(`${bookKey}/${label}：lock 的 migration.parserFingerprint 与当前 Book Package 不一致`);
    }
    if (entry.migration.anchorResolverFingerprint !== options.anchorResolverFingerprint) {
      throw new Error(`${bookKey}/${label}：lock 的 anchorResolverFingerprint 已过期，需要重新迁移`);
    }

    if (ISOLATED_MIGRATION_STATUSES.has(entry.migration.status)) {
      isolated.push(`${bookKey}/${label}`);
      continue;
    }

    if (entry.confirmed.sourceSha256 !== book.manifest.sourceSha256) {
      throw new Error(`${bookKey}/${label}：lock 的 confirmed.sourceSha256 与当前 Book Package 不一致`);
    }
    if (entry.confirmed.parserFingerprint !== book.manifest.parserFingerprint) {
      throw new Error(`${bookKey}/${label}：lock 的 confirmed.parserFingerprint 与当前 Book Package 不一致`);
    }

    const confirmedAnchorIds = entry.confirmed.anchors.map((anchor) => anchor.anchorId);
    if (new Set(confirmedAnchorIds).size !== confirmedAnchorIds.length) {
      throw new Error(`${bookKey}/${label}：confirmed.anchors 中存在重复的 anchorId`);
    }

    for (const confirmedAnchor of entry.confirmed.anchors) {
      const current = anchorRecordById.get(confirmedAnchor.anchorId);
      if (!current) {
        throw new Error(
          `${bookKey}/${label}：confirmed 引用的 anchorId ${confirmedAnchor.anchorId} 在当前 anchors.json 中不存在`,
        );
      }
      if (current.textHash !== confirmedAnchor.textHash) {
        throw new Error(`${bookKey}/${label}：anchorId ${confirmedAnchor.anchorId} 的 textHash 与当前 anchors.json 不一致`);
      }
      if (current.previousHash !== confirmedAnchor.previousHash) {
        throw new Error(`${bookKey}/${label}：anchorId ${confirmedAnchor.anchorId} 的 previousHash 与当前 anchors.json 不一致`);
      }
      if (current.nextHash !== confirmedAnchor.nextHash) {
        throw new Error(`${bookKey}/${label}：anchorId ${confirmedAnchor.anchorId} 的 nextHash 与当前 anchors.json 不一致`);
      }
    }

    if (!isSpanContiguous(confirmedAnchorIds, anchorRecordById, positionById)) {
      throw new Error(`${bookKey}/${label}：confirmed.anchors 必须同章节、顺序正确且连续`);
    }

    const normalizedSpan = normalizeForMatching(resolveSpanText(confirmedAnchorIds, paragraphByAnchorId));
    const normalizedQuoteHint = normalizeForMatching(book.bookMap.sources[label]!.quoteHint);
    if (!normalizedQuoteHint || !normalizedSpan.includes(normalizedQuoteHint)) {
      throw new Error(`${bookKey}/${label}：quoteHint 不是当前解析范围内的连续原文摘录`);
    }
  }

  for (const item of book.bookMap.items) {
    if (item.titleSource !== "author_term") continue;
    const normalizedTitle = normalizeForMatching(item.title);
    const matchesAtLeastOneOwnSource =
      normalizedTitle.length > 0 &&
      item.sourceRefs.some((label) => {
        if (isolated.includes(`${bookKey}/${label}`)) return false;
        const entry = book.anchorsLock[label];
        if (!entry) return false;
        const confirmedAnchorIds = entry.confirmed.anchors.map((anchor) => anchor.anchorId);
        const normalizedSpan = normalizeForMatching(
          resolveSpanText(confirmedAnchorIds, paragraphByAnchorId),
        );
        return normalizedSpan.includes(normalizedTitle);
      });
    if (!matchesAtLeastOneOwnSource) {
      throw new Error(
        `${bookKey}：item ${item.key} 的 titleSource=author_term，但标题未在任何自身来源范围中连续出现`,
      );
    }
  }

  return isolated;
}

/**
 * collection.yaml 的 bookKeys 是 Collection 对"这个 Collection 包含哪些书"的权威声明，
 * 必须与实际被加载的书籍集合完全一致（互为子集）：声明了但没加载，产物会带着指向
 * 不存在书籍的悬空引用；加载了却没声明，说明有一本书在编译时被静默排除在 Collection 之外。
 */
export function assertCollectionBookKeysMatchLoadedBooks(
  collection: CollectionCuration,
  books: readonly LoadedBook[],
): void {
  const declared = new Set(collection.bookKeys);
  const loaded = new Set(books.map((book) => book.manifest.bookKey));

  for (const bookKey of declared) {
    if (!loaded.has(bookKey)) {
      throw new Error(`collection.yaml 的 bookKeys 引用了未加载的书籍：${bookKey}`);
    }
  }
  for (const bookKey of loaded) {
    if (!declared.has(bookKey)) {
      throw new Error(`书籍 ${bookKey} 已加载，但 collection.yaml 的 bookKeys 未声明它`);
    }
  }
}

export function assertConnectionsResolve(
  books: readonly LoadedBook[],
  connections: Connections["connections"],
): void {
  const itemKeys = new Set<string>();
  const sourceLabels = new Set<string>();
  for (const book of books) {
    for (const item of book.bookMap.items) itemKeys.add(`${book.manifest.bookKey}/${item.key}`);
    for (const label of Object.keys(book.bookMap.sources)) {
      sourceLabels.add(`${book.manifest.bookKey}/${label}`);
    }
  }

  for (const connection of connections) {
    for (const endpoint of [connection.from, connection.to]) {
      if (!itemKeys.has(endpoint)) {
        throw new Error(`连接 ${connection.key} 引用了不存在的 item key：${endpoint}`);
      }
    }
    for (const ref of connection.evidenceSourceRefs) {
      if (!sourceLabels.has(ref)) {
        throw new Error(`连接 ${connection.key} 引用了不存在的 source label：${ref}`);
      }
    }
  }
}

/**
 * 加载并校验一个完整的 route：Collection + 其声明的全部书籍 + connections。
 * 不读取 `fixture.json`，只信任 `collection.bookKeys`；不扫描 `compiled/books/` 目录，
 * 因此属于其他 Collection 的已编译书籍天然被忽略。
 */
export async function loadCuration(
  workspaceRoot: string,
  routeKey: string,
  options: { readonly anchorResolverFingerprint: string },
): Promise<LoadedCuration> {
  routeKeySchema.parse(routeKey);

  const collectionDir = resolveContained(resolve(workspaceRoot, CURATION_COLLECTIONS_DIR), routeKey);
  const collection = collectionCurationSchema.parse(
    await readYaml(join(collectionDir, "collection.yaml")),
  );

  const books: LoadedBook[] = [];
  const bookPackageContentFingerprints: Record<string, string> = {};

  // Collection 声明顺序决定稳定的 displayIndex 与书籍色。新增书必须追加，
  // 不能因词典序重排而让已有书的视觉身份漂移。
  for (const bookKey of collection.bookKeys) {
    const loaded = await loadBookForCuration(workspaceRoot, bookKey);
    const anchorsLock = await loadBookLock(workspaceRoot, bookKey);
    if (!anchorsLock) {
      throw new Error(`curation/books/${bookKey}/anchors.lock.json 不存在；请先运行 curate lock-book`);
    }
    checkLockLabelsMatchBookMap(bookKey, loaded.bookMap, anchorsLock);

    books.push({
      manifest: loaded.manifest,
      chapters: loaded.chapters,
      anchors: loaded.anchors,
      paragraphs: loaded.paragraphs,
      bookMap: loaded.bookMap,
      anchorsLock,
    });
    bookPackageContentFingerprints[bookKey] = loaded.bookPackageContentFingerprint;
  }

  assertCollectionBookKeysMatchLoadedBooks(collection, books);

  const isolatedSourceRefs = books
    .flatMap((book) => inspectFormalLockSources(book, options))
    .sort();

  const connections = connectionsSchema.parse(
    await readYaml(join(collectionDir, "connections.yaml")),
  );
  assertConnectionsResolve(books, connections.connections);

  const synthesisPath = join(collectionDir, "synthesis.yaml");
  const synthesis = collectionSynthesisSchema.parse(
    (await pathExists(synthesisPath)) ? await readYaml(synthesisPath) : {},
  );
  const views = await loadViews(workspaceRoot, routeKey);

  const snapshot: CurationSnapshot = {
    routeKey,
    collection,
    books,
    connections,
    synthesis,
    views,
    isolatedSourceRefs,
    anchorResolverFingerprint: options.anchorResolverFingerprint,
    bookPackageContentFingerprints,
  };

  return { ...snapshot, curationFingerprint: computeCurationFingerprint(snapshot) };
}
