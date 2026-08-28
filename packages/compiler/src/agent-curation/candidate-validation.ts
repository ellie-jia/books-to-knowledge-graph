import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  bookMapSchema,
  bookManifestSchema,
  anchorsFileSchema,
  anchorsLockSchema,
  collectionCurationSchema,
  collectionSynthesisSchema,
  connectionsSchema,
  chaptersFileSchema,
  paragraphRecordSchema,
  countGraphemes,
  MAX_CURATION_STAGE_INPUT_BYTES,
  routeKeySchema,
  semanticKeySchema,
  type BookMap,
  type BookManifest,
  type CollectionCuration,
  type CollectionSynthesis,
  type Connections,
  type ChaptersFile,
  type ChapterCoverageReport,
  type KnowledgeEdge,
  type KnowledgeNode,
} from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import {
  loadDurableChapterDigestCuration,
  crossValidateChapterDigestsWithBookPackage,
  type DurableChapterDigestCuration,
} from "../curation/load-chapter-digests.js";
import type { DistData } from "../emit-dist-data.js";
import { hashCanonical } from "../fingerprint.js";
import { deriveEdgeId, deriveNodeId } from "../ids.js";
import { withPublicationReadLock } from "../publication/publication-lock.js";
import type { AuthorityReader } from "../publication/authority-inventory.js";
import { loadViews, type LoadedViews } from "../views/load-views.js";
import { buildSynthesisNodes } from "../synthesis-nodes.js";
import { buildCanvas } from "../views/emit-canvas.js";
import { buildMethodChains } from "../views/emit-method-chain.js";
import {
  buildRefIndex,
  resolveEdgeRef,
  resolveNodeRef,
  resolveSourceRef,
  type RefIndex,
} from "../views/resolve-refs.js";
import type { LoadedCuration } from "../curation/load-curation.js";
import { assertNoSymlinkAncestors } from "../workflow/run-store.js";
import {
  preparePublicationConnectionClosureFromInputs,
  captureStageAuthorityConnectionFactsUnderPublicationLock,
  validatePublicationConnectionAuthorityLock,
  type CandidateConnectionFacts,
  type CandidateConnectionValidationInputs,
  type PublicationCandidateConnectionClosure,
} from "./connection-validation.js";

export type { CandidateConnectionFacts } from "./connection-validation.js";

export type CandidateBookMapFacts = {
  readonly bookKey: string;
  readonly bookMapSha256: string;
  readonly themeCount: number;
  readonly itemCount: number;
  readonly relationCount: number;
  readonly duplicateNodeCount: number;
  readonly unsupportedRelationCount: number;
  readonly unresolvedRefCount: number;
};

export type CandidateBookMapRead = {
  readonly bookKey: string;
  readonly bookMap: BookMap;
  readonly bookMapSha256: string;
};

export type StageCandidateInputs = CandidateConnectionValidationInputs & {
  readonly books: readonly {
    readonly bookKey: string;
    readonly manifest: BookManifest;
    readonly chapters: ChaptersFile;
    readonly chapterDigests: DurableChapterDigestCuration;
    readonly chapterCoverage: ChapterCoverageReport;
    readonly normalizedBodyGraphemeCount: number;
  }[];
  readonly synthesis: CollectionSynthesis;
  readonly views: LoadedViews;
  readonly manifest: Readonly<Record<string, string>>;
  readonly candidateHash: string;
};

export type CandidateViewsAndGuidesFacts = {
  readonly viewCount: number;
  readonly guideFieldCount: number;
  readonly unresolvedGuideRefCount: number;
};

function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const sharedLength = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const leftPoint = leftPoints[index]!.codePointAt(0)!;
    const rightPoint = rightPoints[index]!.codePointAt(0)!;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
  }
  return leftPoints.length - rightPoints.length;
}

function sha256Bytes(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function assertContained(rootReal: string, candidateReal: string, label: string): void {
  if (candidateReal !== rootReal && !candidateReal.startsWith(`${rootReal}${sep}`)) {
    throw new Error(`${label} 逃出 candidate root：${candidateReal}`);
  }
}

function assertSameIdentity(
  expected: Awaited<ReturnType<typeof lstat>>,
  actual: Awaited<ReturnType<typeof lstat>>,
  label: string,
): void {
  if (expected.dev !== actual.dev || expected.ino !== actual.ino || expected.size !== actual.size) {
    throw new Error(`${label} 在读取期间发生替换或变化`);
  }
}

async function assertCandidateRoot(root: string): Promise<void> {
  const info = await lstat(root);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error(`candidate root 必须是普通目录：${root}`);
  }
}

async function assertRootUnderAuthority(authorityRoot: string, candidateRoot: string): Promise<void> {
  const authority = resolve(authorityRoot);
  const candidate = resolve(candidateRoot);
  if (candidate !== authority && !candidate.startsWith(`${authority}${sep}`)) {
    throw new Error(`candidate root 逃出 workspace：${candidateRoot}`);
  }
  const relativeRoot = relative(authority, candidate).split(sep).join("/");
  if (relativeRoot) await assertNoSymlinkAncestors(authority, relativeRoot);
  const authorityReal = await realpath(authority);
  const candidateReal = await realpath(candidate);
  assertContained(authorityReal, candidateReal, "candidate root");
}

async function readBounded(handle: Awaited<ReturnType<typeof open>>, maxBytes: number, label: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1));
  let total = 0;
  while (total <= maxBytes) {
    const remaining = maxBytes + 1 - total;
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, remaining), null);
    if (bytesRead === 0) break;
    chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    total += bytesRead;
    if (total > maxBytes) throw new RangeError(`${label} exceeds ${maxBytes} UTF-8 bytes (actual ${total})`);
  }
  return Buffer.concat(chunks, total);
}

async function readCandidateText(
  candidateRoot: string,
  relativePath: string,
  label: string,
  authorityRoot?: string,
): Promise<{
  readonly raw: string;
  readonly sha256: string;
}> {
  const root = resolve(candidateRoot);
  const absolutePath = resolve(root, relativePath);
  if (absolutePath !== root && !absolutePath.startsWith(`${root}${sep}`)) {
    throw new Error(`${label} 路径逃出 candidate root：${relativePath}`);
  }
  if (authorityRoot) await assertRootUnderAuthority(authorityRoot, root);
  await assertCandidateRoot(root);
  await assertNoSymlinkAncestors(root, relativePath);
  const initial = await lstat(absolutePath);
  if (initial.isSymbolicLink() || !initial.isFile()) throw new Error(`${label} 必须是普通文件：${relativePath}`);
  if (initial.size > MAX_CURATION_STAGE_INPUT_BYTES) {
    throw new RangeError(`${label} exceeds ${MAX_CURATION_STAGE_INPUT_BYTES} UTF-8 bytes (actual ${initial.size})`);
  }
  const rootReal = await realpath(root);
  const initialReal = await realpath(absolutePath);
  assertContained(rootReal, initialReal, label);

  const handle = await open(absolutePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) throw new Error(`${label} 必须是普通文件：${relativePath}`);
    assertSameIdentity(initial, opened, label);
    const bytes = await readBounded(handle, MAX_CURATION_STAGE_INPUT_BYTES, label);
    const afterHandle = await handle.stat();
    const afterPath = await lstat(absolutePath);
    assertSameIdentity(opened, afterHandle, label);
    assertSameIdentity(initial, afterPath, label);
    await assertNoSymlinkAncestors(root, relativePath);
    if (authorityRoot) await assertRootUnderAuthority(authorityRoot, root);
    const afterReal = await realpath(absolutePath);
    assertContained(rootReal, afterReal, label);
    if (afterReal !== initialReal) throw new Error(`${label} 路径在读取期间发生变化：${relativePath}`);
    const raw = bytes.toString("utf8");
    if (Buffer.byteLength(raw, "utf8") > MAX_CURATION_STAGE_INPUT_BYTES) {
      throw new RangeError(`${label} exceeds ${MAX_CURATION_STAGE_INPUT_BYTES} UTF-8 bytes`);
    }
    return { raw, sha256: sha256Bytes(bytes) };
  } finally {
    await handle.close();
  }
}

async function pathKind(
  root: string,
  relativePath: string,
  authorityRoot?: string,
): Promise<"file" | "directory" | "missing"> {
  if (authorityRoot) await assertRootUnderAuthority(authorityRoot, root);
  await assertCandidateRoot(root);
  await assertNoSymlinkAncestors(root, relativePath);
  try {
    const info = await lstat(resolve(root, relativePath));
    if (info.isSymbolicLink()) throw new Error(`候选路径不得是符号链接：${relativePath}`);
    if (info.isFile()) return "file";
    if (info.isDirectory()) return "directory";
    throw new Error(`候选路径必须是普通文件或目录：${relativePath}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
}

async function listCandidateDirectory(
  root: string,
  relativePath: string,
  authorityRoot?: string,
): Promise<readonly string[]> {
  const kind = await pathKind(root, relativePath, authorityRoot);
  if (kind === "missing") return Object.freeze([]);
  if (kind !== "directory") throw new Error(`候选 views 路径必须是目录：${relativePath}`);
  const entries = (await readdir(resolve(root, relativePath))).sort(compareCodePoints);
  await assertNoSymlinkAncestors(root, relativePath);
  if (authorityRoot) await assertRootUnderAuthority(authorityRoot, root);
  return Object.freeze(entries);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

function rootContainingCuration(runCurationRoot: string): string {
  const resolved = resolve(runCurationRoot);
  return basename(resolved) === "curation" ? dirname(resolved) : resolved;
}

function sortedUniqueBookKeys(bookKeys: readonly string[]): string[] {
  const parsed = bookKeys.map((bookKey) => semanticKeySchema.parse(bookKey)).sort(compareCodePoints);
  if (new Set(parsed).size !== parsed.length) throw new Error("bookKeys 必须是唯一的 semantic keys");
  return parsed;
}

export async function readCandidateCollection(
  candidateRoot: string,
  routeKey: string,
): Promise<CollectionCuration> {
  const parsedRouteKey = routeKeySchema.parse(routeKey);
  const read = await readCandidateText(
    candidateRoot,
    `curation/collections/${parsedRouteKey}/collection.yaml`,
    `${parsedRouteKey}/collection.yaml`,
  );
  return collectionCurationSchema.parse(parseYaml(read.raw));
}

export async function readCandidateBookMaps(
  candidateRoot: string,
  bookKeys: readonly string[],
): Promise<readonly CandidateBookMapRead[]> {
  const sortedBookKeys = sortedUniqueBookKeys(bookKeys);
  const reads = await Promise.all(sortedBookKeys.map(async (bookKey) => {
    const read = await readCandidateText(
      candidateRoot,
      `curation/books/${bookKey}/book-map.yaml`,
      `${bookKey}/book-map.yaml`,
    );
    const bookMap = bookMapSchema.parse(parseYaml(read.raw));
    if (bookMap.book !== bookKey) throw new Error(`Book Map path/book mismatch: ${bookKey}`);
    return Object.freeze({ bookKey, bookMap, bookMapSha256: read.sha256 });
  }));
  return Object.freeze(reads);
}

function duplicateCount(values: readonly string[]): number {
  return values.length - new Set(values).size;
}

function unresolvedRefCount(bookMap: BookMap): number {
  const itemKeys = new Set(bookMap.items.map((item) => item.key));
  const sourceKeys = new Set(Object.keys(bookMap.sources));
  let count = 0;
  for (const item of bookMap.items) {
    for (const ref of item.sourceRefs) if (!sourceKeys.has(ref)) count += 1;
  }
  for (const theme of bookMap.themes) {
    for (const ref of theme.itemRefs) if (!itemKeys.has(ref)) count += 1;
    for (const ref of theme.sourceRefs) if (!sourceKeys.has(ref)) count += 1;
  }
  for (const relation of bookMap.relations) {
    if (!itemKeys.has(relation.from)) count += 1;
    if (!itemKeys.has(relation.to)) count += 1;
    for (const ref of relation.evidenceSourceRefs) if (!sourceKeys.has(ref)) count += 1;
  }
  return count;
}

function unsupportedRelationCount(bookMap: BookMap): number {
  return bookMap.relations.filter((relation) => relation.evidenceSourceRefs.length === 0).length;
}

export function computeCandidateBookMapFacts(
  bookKey: string,
  bookMap: BookMap,
  bookMapSha256: string,
): CandidateBookMapFacts {
  return Object.freeze({
    bookKey,
    bookMapSha256,
    themeCount: bookMap.themes.length,
    itemCount: bookMap.items.length,
    relationCount: bookMap.relations.length,
    duplicateNodeCount: duplicateCount(bookMap.items.map((item) => item.key)),
    unsupportedRelationCount: unsupportedRelationCount(bookMap),
    unresolvedRefCount: unresolvedRefCount(bookMap),
  });
}

export async function validateCandidateBookMaps(
  candidateRoot: string,
  routeKey: string,
): Promise<readonly CandidateBookMapFacts[]> {
  const collection = await readCandidateCollection(candidateRoot, routeKey);
  const bookMaps = await readCandidateBookMaps(candidateRoot, collection.bookKeys);
  return Object.freeze(bookMaps.map((entry) =>
    computeCandidateBookMapFacts(entry.bookKey, entry.bookMap, entry.bookMapSha256),
  ));
}

export async function validatePublicationCandidateConnections(
  candidateRoot: string,
  routeKey: string,
): Promise<CandidateConnectionFacts | null> {
  const collection = await readCandidateCollection(candidateRoot, routeKey);
  if (collection.bookKeys.length === 1) return null;
  const bookMaps = await readCandidateBookMaps(candidateRoot, collection.bookKeys);
  return validatePublicationConnectionAuthorityLock({
    candidateRoot,
    routeKey,
    collection,
    bookMaps,
  });
}

async function readCandidateConnections(candidateRoot: string, routeKey: string): Promise<{
  readonly connections: Connections;
  readonly connectionsSha256: string;
}> {
  const parsedRouteKey = routeKeySchema.parse(routeKey);
  const read = await readCandidateText(
    candidateRoot,
    `curation/collections/${parsedRouteKey}/connections.yaml`,
    `${parsedRouteKey}/connections.yaml`,
  );
  return Object.freeze({
    connections: connectionsSchema.parse(parseYaml(read.raw)),
    connectionsSha256: read.sha256,
  });
}

async function readCandidateSynthesis(candidateRoot: string, routeKey: string): Promise<{
  readonly synthesis: CollectionSynthesis;
  readonly sha256: string | null;
}> {
  const logicalPath = `curation/collections/${routeKeySchema.parse(routeKey)}/synthesis.yaml`;
  if (await pathKind(candidateRoot, logicalPath) === "missing") {
    return Object.freeze({ synthesis: collectionSynthesisSchema.parse({}), sha256: null });
  }
  const read = await readCandidateText(candidateRoot, logicalPath, logicalPath);
  return Object.freeze({
    synthesis: collectionSynthesisSchema.parse(parseYaml(read.raw)),
    sha256: read.sha256,
  });
}

async function loadSecureViews(root: string, routeKey: string): Promise<{
  readonly views: LoadedViews;
  readonly files: Readonly<Record<string, string>>;
}> {
  const viewsPath = `curation/collections/${routeKey}/views`;
  const names = (await listCandidateDirectory(root, viewsPath))
    .filter((name) => name.endsWith(".yaml"));
  const rawByPath = new Map<string, string>();
  const shaByPath: Record<string, string> = {};
  for (const name of names) {
    const logicalPath = `${viewsPath}/${name}`;
    const read = await readCandidateText(root, logicalPath, logicalPath);
    rawByPath.set(logicalPath, read.raw);
    shaByPath[logicalPath] = read.sha256;
  }
  const reader: AuthorityReader = {
    async list(path) {
      if (path !== viewsPath) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return names;
    },
    async readText(path) {
      const raw = rawByPath.get(path);
      if (raw === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return raw;
    },
  };
  return Object.freeze({
    views: await loadViews(root, routeKey, { reader }),
    files: Object.freeze(shaByPath),
  });
}

async function loadOverlayViews(input: {
  readonly authorityRoot: string;
  readonly runRoot: string;
  readonly routeKey: string;
}): Promise<{ readonly views: LoadedViews; readonly files: Readonly<Record<string, string>> }> {
  const viewsPath = `curation/collections/${input.routeKey}/views`;
  const authorityNames = await listCandidateDirectory(input.authorityRoot, viewsPath);
  const runNames = await listCandidateDirectory(input.runRoot, viewsPath, input.authorityRoot);
  const names = [...new Set([...authorityNames, ...runNames].filter((name) => name.endsWith(".yaml")))]
    .sort(compareCodePoints);
  const rawByPath = new Map<string, string>();
  const shaByPath: Record<string, string> = {};
  for (const name of names) {
    const logicalPath = `${viewsPath}/${name}`;
    const sourceRoot = await pathKind(input.runRoot, logicalPath, input.authorityRoot) === "file"
      ? input.runRoot
      : input.authorityRoot;
    const read = await readCandidateText(
      sourceRoot,
      logicalPath,
      logicalPath,
      sourceRoot === input.runRoot ? input.authorityRoot : undefined,
    );
    rawByPath.set(logicalPath, read.raw);
    shaByPath[logicalPath] = read.sha256;
  }
  const reader: AuthorityReader = {
    async list(path) {
      if (path !== viewsPath) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return names;
    },
    async readText(path) {
      const raw = rawByPath.get(path);
      if (raw === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return raw;
    },
  };
  return Object.freeze({
    views: await loadViews(input.authorityRoot, input.routeKey, { reader }),
    files: Object.freeze(shaByPath),
  });
}

async function loadOverlayBookProducts(input: {
  readonly authorityRoot: string;
  readonly runRoot: string;
  readonly bookKey: string;
  readonly bookMap: BookMap;
}): Promise<{
  readonly manifest: BookManifest;
  readonly chapters: ChaptersFile;
  readonly chapterDigests: DurableChapterDigestCuration;
  readonly chapterCoverage: ChapterCoverageReport;
  readonly normalizedBodyGraphemeCount: number;
  readonly files: Readonly<Record<string, string>>;
}> {
  const files: Record<string, string> = {};
  const rawByPath = new Map<string, string>();
  const selectFile = async (logicalPath: string, required: boolean, includeInProductHash = true): Promise<string | null> => {
    const runHasFile = await pathKind(input.runRoot, logicalPath, input.authorityRoot) === "file";
    const authorityHasFile = await pathKind(input.authorityRoot, logicalPath) === "file";
    if (!runHasFile && !authorityHasFile) {
      if (required) throw new Error(`stage candidate 缺少产品文件：${logicalPath}`);
      return null;
    }
    const sourceRoot = runHasFile ? input.runRoot : input.authorityRoot;
    const read = await readCandidateText(
      sourceRoot,
      logicalPath,
      logicalPath,
      sourceRoot === input.runRoot ? input.authorityRoot : undefined,
    );
    rawByPath.set(logicalPath, read.raw);
    if (includeInProductHash) files[logicalPath] = read.sha256;
    return read.raw;
  };

  const manifestPath = `compiled/books/${input.bookKey}/manifest.json`;
  const manifestRaw = await selectFile(manifestPath, true);
  const manifest = bookManifestSchema.parse(JSON.parse(manifestRaw!));
  if (manifest.bookKey !== input.bookKey) throw new Error(`compiled manifest path/book mismatch: ${input.bookKey}`);
  const chaptersRaw = await selectFile(`compiled/books/${input.bookKey}/chapters.json`, true);
  const chapters = chaptersFileSchema.parse(JSON.parse(chaptersRaw!));
  const anchorsRaw = await selectFile(`compiled/books/${input.bookKey}/anchors.json`, true, false);
  const anchors = anchorsFileSchema.parse(JSON.parse(anchorsRaw!));
  const paragraphsRaw = await selectFile(`compiled/books/${input.bookKey}/paragraphs.jsonl`, true, false);
  const paragraphs = paragraphsRaw!.split("\n").filter((line) => line.trim().length > 0)
    .map((line) => paragraphRecordSchema.parse(JSON.parse(line)));
  const normalizedBodyGraphemeCount = countGraphemes(
    paragraphs.map((paragraph) => paragraph.text).join("\n\n"),
  );
  const anchorsLockRaw = await selectFile(`curation/books/${input.bookKey}/anchors.lock.json`, true, false);
  const anchorsLock = anchorsLockSchema.parse(JSON.parse(anchorsLockRaw!));

  const digestDir = `curation/books/${input.bookKey}/chapter-digests`;
  const authorityNames = await listCandidateDirectory(input.authorityRoot, digestDir);
  const runNames = await listCandidateDirectory(input.runRoot, digestDir, input.authorityRoot);
  const digestNames = [...new Set([...authorityNames, ...runNames])].sort(compareCodePoints);
  for (const name of digestNames) await selectFile(`${digestDir}/${name}`, true);
  const digestLockPath = `curation/books/${input.bookKey}/chapter-digests.lock.json`;
  await selectFile(digestLockPath, false, false);

  const reader: AuthorityReader = {
    async list(path) {
      if (path === digestDir) return digestNames;
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    },
    async readText(path) {
      const raw = rawByPath.get(path);
      if (raw === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return raw;
    },
  };
  const chapterDigests = await loadDurableChapterDigestCuration(reader, input.bookKey, input.bookMap);
  const chapterCoverage = crossValidateChapterDigestsWithBookPackage(chapterDigests, {
    manifest,
    chapters,
    paragraphs,
    anchors,
    bookMap: input.bookMap,
    anchorsLock,
  }).report;
  return Object.freeze({
    manifest,
    chapters,
    chapterDigests,
    chapterCoverage,
    normalizedBodyGraphemeCount,
    files: Object.freeze(files),
  });
}

/** Loads a coherent candidate overlay while publication authority cannot change underneath it. */
export async function loadStageCandidateInputs(input: {
  readonly workspaceRoot: string;
  readonly runCurationRoot: string;
  readonly routeKey: string;
}): Promise<StageCandidateInputs> {
  const workspaceRoot = resolve(input.workspaceRoot);
  const suppliedRunRoot = resolve(workspaceRoot, input.runCurationRoot);
  if (suppliedRunRoot !== workspaceRoot && !suppliedRunRoot.startsWith(`${workspaceRoot}${sep}`)) {
    throw new Error(`run curation root 逃出 workspace：${input.runCurationRoot}`);
  }
  const runRoot = rootContainingCuration(suppliedRunRoot);
  await assertRootUnderAuthority(workspaceRoot, runRoot);
  return withPublicationReadLock(workspaceRoot, async () => {
    const routeKey = routeKeySchema.parse(input.routeKey);
    const collectionRead = await readCandidateText(
      runRoot,
      `curation/collections/${routeKey}/collection.yaml`,
      `${routeKey}/collection.yaml`,
      workspaceRoot,
    );
    const collection = collectionCurationSchema.parse(parseYaml(collectionRead.raw));
    const manifestEntries: Array<readonly [string, string]> = [[
      `curation/collections/${routeKey}/collection.yaml`,
      collectionRead.sha256,
    ]];
    const bookMaps: CandidateBookMapRead[] = [];
    for (const bookKey of sortedUniqueBookKeys(collection.bookKeys)) {
      const logicalPath = `curation/books/${bookKey}/book-map.yaml`;
      const sourceRoot = await pathKind(runRoot, logicalPath, workspaceRoot) === "file" ? runRoot : workspaceRoot;
      const read = await readCandidateText(
        sourceRoot,
        logicalPath,
        logicalPath,
        sourceRoot === runRoot ? workspaceRoot : undefined,
      );
      const bookMap = bookMapSchema.parse(parseYaml(read.raw));
      if (bookMap.book !== bookKey) throw new Error(`Book Map path/book mismatch: ${bookKey}`);
      bookMaps.push(Object.freeze({ bookKey, bookMap, bookMapSha256: read.sha256 }));
      manifestEntries.push([logicalPath, read.sha256]);
    }
    const books = [] as Array<StageCandidateInputs["books"][number]>;
    for (const entry of bookMaps) {
      const products = await loadOverlayBookProducts({
        authorityRoot: workspaceRoot,
        runRoot,
        bookKey: entry.bookKey,
        bookMap: entry.bookMap,
      });
      books.push(Object.freeze({
        bookKey: entry.bookKey,
        manifest: products.manifest,
        chapters: products.chapters,
        chapterDigests: products.chapterDigests,
        chapterCoverage: products.chapterCoverage,
        normalizedBodyGraphemeCount: products.normalizedBodyGraphemeCount,
      }));
      manifestEntries.push(...Object.entries(products.files)
        .filter(([path]) => !path.endsWith("/chapter-digests.lock.json")));
    }
    const connectionsPath = `curation/collections/${routeKey}/connections.yaml`;
    const connectionsRoot = await pathKind(runRoot, connectionsPath, workspaceRoot) === "file" ? runRoot : workspaceRoot;
    const connectionRead = await readCandidateText(
      connectionsRoot,
      connectionsPath,
      connectionsPath,
      connectionsRoot === runRoot ? workspaceRoot : undefined,
    );
    const connections = connectionsSchema.parse(parseYaml(connectionRead.raw));
    manifestEntries.push([connectionsPath, connectionRead.sha256]);
    const synthesisPath = `curation/collections/${routeKey}/synthesis.yaml`;
    const runHasSynthesis = await pathKind(runRoot, synthesisPath, workspaceRoot) === "file";
    const authorityHasSynthesis = await pathKind(workspaceRoot, synthesisPath) === "file";
    let synthesis = collectionSynthesisSchema.parse({});
    if (runHasSynthesis || authorityHasSynthesis) {
      const synthesisRoot = runHasSynthesis ? runRoot : workspaceRoot;
      const synthesisRead = await readCandidateText(
        synthesisRoot,
        synthesisPath,
        synthesisPath,
        synthesisRoot === runRoot ? workspaceRoot : undefined,
      );
      synthesis = collectionSynthesisSchema.parse(parseYaml(synthesisRead.raw));
      manifestEntries.push([synthesisPath, synthesisRead.sha256]);
    }
    const loadedViews = await loadOverlayViews({ authorityRoot: workspaceRoot, runRoot, routeKey });
    manifestEntries.push(...Object.entries(loadedViews.files));
    manifestEntries.sort(([left], [right]) => compareCodePoints(left, right));
    const manifest = Object.freeze(Object.fromEntries(manifestEntries));
    // A route rename changes the publication location, not the reviewed product bytes. Normalize
    // only that directory segment so a review prepared for the confirmed rename binds the exact
    // in-transaction candidate without treating the path move itself as semantic Book Map drift.
    const semanticManifest = Object.fromEntries(manifestEntries.map(([path, sha256]) => [
      path.startsWith(`curation/collections/${routeKey}/`)
        ? `curation/collections/$route/${path.slice(`curation/collections/${routeKey}/`.length)}`
        : path,
      sha256,
    ]));
    const connectionInputs: CandidateConnectionValidationInputs = {
      workspaceRoot,
      routeKey,
      collection,
      bookMaps: Object.freeze(bookMaps),
      connections,
      connectionsSha256: connectionRead.sha256,
    };
    const inheritedAuthorityFacts = collection.bookKeys.length <= 1
      ? null
      : await captureStageAuthorityConnectionFactsUnderPublicationLock(connectionInputs);
    return deepFreeze({
      ...connectionInputs,
      inheritedAuthorityFacts,
      authorityConnectionSnapshotCaptured: true,
      books: Object.freeze(books),
      synthesis,
      views: loadedViews.views,
      manifest,
      candidateHash: hashCanonical(semanticManifest),
    });
  });
}

export async function preparePublicationCandidateConnectionClosure(input: {
  readonly candidateRoot: string;
  readonly routeKey: string;
  readonly runRoot: string;
  readonly authorityRoot: string;
  readonly authorityRouteKey?: string;
}): Promise<PublicationCandidateConnectionClosure | null> {
  const collection = await readCandidateCollection(input.candidateRoot, input.routeKey);
  if (collection.bookKeys.length <= 1) return null;
  const bookMaps = await readCandidateBookMaps(input.candidateRoot, collection.bookKeys);
  const connections = await readCandidateConnections(input.candidateRoot, input.routeKey);
  return preparePublicationConnectionClosureFromInputs({
    ...input,
    candidateInputs: {
      workspaceRoot: resolve(input.authorityRoot),
      routeKey: routeKeySchema.parse(input.routeKey),
      collection,
      bookMaps,
      connections: connections.connections,
      connectionsSha256: connections.connectionsSha256,
    },
  });
}

function candidateCompileInput(
  routeKey: string,
  collection: CollectionCuration,
  bookMaps: readonly CandidateBookMapRead[],
  connections: Connections,
  synthesis: CollectionSynthesis,
  views: LoadedViews,
): CompileInput {
  return {
    dataOrigin: "formal_curation",
    routeKey,
    collection,
    books: bookMaps.map(({ bookKey, bookMap }) => ({
      manifest: { bookKey },
      bookMap,
    })) as unknown as CompileInput["books"],
    connections,
    synthesis,
    views,
    isolatedSourceRefs: [],
    curationFingerprint: "candidate-validation",
  };
}

function candidateSemanticData(input: CompileInput): DistData {
  const nodes: KnowledgeNode[] = input.books.flatMap((book) => book.bookMap.items.map((item) => ({
    id: deriveNodeId(book.manifest.bookKey, item.key),
    type: item.type,
    title: item.title,
    summary: item.summary,
    bookKey: book.manifest.bookKey,
    sourceKeys: item.sourceRefs.map((ref) => `${book.manifest.bookKey}/${ref}`),
    provenance: item.provenance,
    titleSource: item.titleSource,
  })));
  nodes.push(...buildSynthesisNodes(input));
  const nodeIdByRef = buildRefIndex(input).nodeIdByRef;
  const edges: KnowledgeEdge[] = [];
  for (const book of input.books) {
    for (const relation of book.bookMap.relations) {
      edges.push({
        id: deriveEdgeId(book.manifest.bookKey, relation.key),
        from: nodeIdByRef.get(`${book.manifest.bookKey}/${relation.from}`)!,
        to: nodeIdByRef.get(`${book.manifest.bookKey}/${relation.to}`)!,
        type: relation.type,
        explanation: relation.explanation,
        evidenceSourceKeys: relation.evidenceSourceRefs.map((ref) => `${book.manifest.bookKey}/${ref}`),
        provenance: relation.provenance,
        crossBook: false,
      });
    }
  }
  for (const connection of input.connections.connections) {
    edges.push({
      id: deriveEdgeId(input.collection.id, connection.key),
      from: nodeIdByRef.get(connection.from)!,
      to: nodeIdByRef.get(connection.to)!,
      type: connection.type,
      explanation: connection.explanation,
      evidenceSourceKeys: [...connection.evidenceSourceRefs],
      provenance: "agent_curated",
      crossBook: true,
    });
  }
  return {
    nodes,
    edges,
    books: input.books.map((book) => ({
      key: book.manifest.bookKey,
      title: book.bookMap.short_title,
    })),
  } as unknown as DistData;
}

function countUnresolvedGuideRefs(
  views: LoadedViews,
  refs: RefIndex,
): { readonly fields: number; readonly unresolved: number } {
  const guides = [
    ...views.presets.map((preset) => preset.guide),
    ...views.methodChains.map((chain) => chain.guide),
  ].filter((guide): guide is NonNullable<typeof guide> => guide !== null);
  let fields = 0;
  let unresolved = 0;
  const attempt = (fn: () => unknown): void => {
    try { fn(); } catch { unresolved += 1; }
  };
  for (const guide of guides) {
    for (const step of guide.steps) {
      fields += 1;
      for (const ref of step.nodeKeys) attempt(() => resolveNodeRef(refs, ref, `guide ${step.key}`));
      for (const ref of step.edgeKeys) attempt(() => resolveEdgeRef(refs, ref, `guide ${step.key}`));
      for (const ref of step.sourceRefs) attempt(() => resolveSourceRef(refs, ref, `guide ${step.key}`));
    }
    for (const statement of [...guide.conditions, ...guide.limitations]) {
      fields += 1;
      for (const ref of statement.sourceRefs) attempt(() => resolveSourceRef(refs, ref, "guide statement"));
    }
  }
  return { fields, unresolved };
}

export async function validateCandidateViewsAndGuides(
  candidateRoot: string,
  routeKey: string,
): Promise<CandidateViewsAndGuidesFacts> {
  const collection = await readCandidateCollection(candidateRoot, routeKey);
  const bookMaps = await readCandidateBookMaps(candidateRoot, collection.bookKeys);
  const connections = await readCandidateConnections(candidateRoot, routeKey);
  const synthesis = await readCandidateSynthesis(candidateRoot, routeKey);
  const loaded = await loadSecureViews(candidateRoot, routeKey);
  const compileInput = candidateCompileInput(
    routeKey,
    collection,
    bookMaps,
    connections.connections,
    synthesis.synthesis,
    loaded.views,
  );
  const data = candidateSemanticData(compileInput);
  return validateCompileInputViewsAndGuides(compileInput, loaded.views, data);
}

async function validateCompileInputViewsAndGuides(
  compileInput: CompileInput,
  views: LoadedViews,
  data: DistData = candidateSemanticData(compileInput),
): Promise<CandidateViewsAndGuidesFacts> {
  const refs = buildRefIndex(compileInput);
  const guideFacts = countUnresolvedGuideRefs(views, refs);
  try {
    await buildCanvas(compileInput, data);
    buildMethodChains(compileInput, data);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (guideFacts.unresolved === 0 || !/导读.*(?:不存在|未知|不是)/u.test(message)) throw error;
  }
  return Object.freeze({
    viewCount: views.presets.length + views.methodChains.length,
    guideFieldCount: guideFacts.fields,
    unresolvedGuideRefCount: guideFacts.unresolved,
  });
}

export async function validateLoadedViewsAndGuides(loaded: LoadedCuration): Promise<CandidateViewsAndGuidesFacts> {
  const compileInput = candidateCompileInput(
    loaded.routeKey,
    loaded.collection,
    loaded.books.map((book) => ({
      bookKey: book.manifest.bookKey,
      bookMap: book.bookMap,
      bookMapSha256: `sha256:${"0".repeat(64)}`,
    })),
    loaded.connections,
    loaded.synthesis,
    loaded.views,
  );
  return validateCompileInputViewsAndGuides(compileInput, loaded.views);
}
