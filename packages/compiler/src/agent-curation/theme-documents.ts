import { randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { link, lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import {
  derivedThemeDocumentSchema,
  MAX_CONNECTION_RETRIEVAL_UTF8_BYTES,
  runIdSchema,
  scopedThemeKey,
  themeDocumentCatalogSchema,
  type BookMap,
  type DerivedThemeDocument,
  type ThemeDocumentCatalog,
} from "@bkg/schema";
import { canonicalJson, canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { assertNoSymlinkAncestors } from "../workflow/run-store.js";

const DERIVED_THEME_DOCUMENTS_RELATIVE_PATH =
  ".work/collections/{runId}/agent-curation/connections/requests/derived-theme-documents.json";

function assertUtf8ByteBudget(value: string, label: string): void {
  const bytes = Buffer.byteLength(value, "utf8");
  if (bytes > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
    throw new RangeError(`${label} exceeds ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES} UTF-8 bytes (actual ${bytes})`);
  }
}

function assertCanonicalByteBudget(value: unknown, label: string): void {
  assertUtf8ByteBudget(canonicalJson(value), label);
}

function assertContained(rootReal: string, candidateReal: string): void {
  if (candidateReal !== rootReal && !candidateReal.startsWith(`${rootReal}${sep}`)) {
    throw new Error(`derived theme document path escapes workspace: ${candidateReal}`);
  }
}

async function fsyncDirectory(path: string): Promise<void> {
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function readExistingOutput(path: string): Promise<Buffer | null> {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (info.isSymbolicLink()) throw new Error(`derived theme document target is a symlink: ${path}`);
  if (!info.isFile()) throw new Error(`derived theme document target is not a file: ${path}`);
  if (info.size > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
    throw new RangeError(`derived theme document target exceeds ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES} bytes`);
  }
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size) {
      throw new Error(`derived theme document target changed during read: ${path}`);
    }
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size) {
      throw new Error(`derived theme document target changed during read: ${path}`);
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

async function writeDerivedThemeDocumentsAtomically(
  workspaceRoot: string,
  relativePath: string,
  contents: string,
): Promise<string> {
  const root = resolve(workspaceRoot);
  const path = resolve(root, relativePath);
  if (path !== root && !path.startsWith(`${root}${sep}`)) throw new Error("派生主题文档路径逃出 workspace");
  await assertNoSymlinkAncestors(root, relativePath);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await assertNoSymlinkAncestors(root, relativePath);
  const rootReal = await realpath(root);
  const parentReal = await realpath(dirname(path));
  assertContained(rootReal, parentReal);

  const existing = await readExistingOutput(path);
  const expected = Buffer.from(contents, "utf8");
  if (existing) {
    await assertNoSymlinkAncestors(root, relativePath);
    const existingReal = await realpath(path).catch((error: unknown) => {
      throw new Error(`derived theme document target disappeared during validation: ${path}`, { cause: error });
    });
    assertContained(rootReal, existingReal);
    if (Buffer.compare(existing, expected) === 0) return path;
    throw new Error(`derived theme document target already exists with different bytes: ${path}`);
  }

  const tempPath = resolve(dirname(path), `.${relativePath.split("/").pop()!}.${randomBytes(8).toString("hex")}.tmp`);
  await assertNoSymlinkAncestors(root, `${relativePath.split("/").slice(0, -1).join("/")}/${tempPath.split(sep).pop()!}`);
  const handle = await open(tempPath, "wx", 0o600);
  try {
    await handle.writeFile(expected);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await link(tempPath, path);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      const raced = await readExistingOutput(path);
      if (raced && Buffer.compare(raced, expected) === 0) return path;
      throw new Error(`derived theme document target raced with different bytes: ${path}`, { cause: error });
    }
    throw error;
  }
  try {
    await assertNoSymlinkAncestors(root, relativePath);
    const finalInfo = await lstat(path);
    if (finalInfo.isSymbolicLink() || !finalInfo.isFile()) throw new Error(`derived theme document target changed: ${path}`);
    const finalReal = await realpath(path);
    assertContained(rootReal, finalReal);
    await fsyncDirectory(dirname(path));
  } finally {
    await unlink(tempPath).catch(() => undefined);
  }
  return path;
}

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

function scoped(bookKey: string, localKey: string): string {
  return `${bookKey}/${localKey}`;
}

function itemSearchFields(item: BookMap["items"][number]): string[] {
  return [
    item.type,
    item.title,
    item.summary,
    item.when_to_use,
    item.limitations,
    ...(item.steps ?? []),
  ].filter((value): value is string => value !== undefined && value.length > 0);
}

function sortThemeDocuments(documents: readonly DerivedThemeDocument[]): DerivedThemeDocument[] {
  return [...documents].sort((left, right) =>
    compareCodePoints(left.themeRef.bookKey, right.themeRef.bookKey)
    || compareCodePoints(left.themeRef.themeKey, right.themeRef.themeKey),
  );
}

function assertUniqueThemeDocuments(documents: readonly DerivedThemeDocument[]): void {
  const keys = new Set<string>();
  for (const document of documents) {
    const key = scopedThemeKey(document.themeRef);
    if (keys.has(key)) throw new Error(`主题文档重复：${key}`);
    keys.add(key);
  }
}

function deriveOneThemeDocument(bookMap: BookMap, theme: BookMap["themes"][number]): DerivedThemeDocument {
  const itemByKey = new Map(bookMap.items.map((item) => [item.key, item] as const));
  const items = theme.itemRefs.map((itemKey) => {
    const item = itemByKey.get(itemKey);
    if (!item) throw new Error(`${bookMap.book}/${theme.key} 引用了不存在的 item：${itemKey}`);
    return item;
  });
  const itemRefs = items.map((item) => scoped(bookMap.book, item.key));
  const sourceRefs = [...new Set(theme.sourceRefs.map((source) => scoped(bookMap.book, source)))];
  const searchText = [
    bookMap.focus_summary,
    theme.title,
    theme.summary,
    ...items.flatMap(itemSearchFields),
  ].join("\n");
  assertUtf8ByteBudget(searchText, `${bookMap.book}/${theme.key} searchText`);
  const content: Omit<DerivedThemeDocument, "documentHash"> = {
    themeRef: { bookKey: bookMap.book, themeKey: theme.key },
    title: theme.title,
    summary: theme.summary,
    itemRefs,
    sourceRefs,
    searchText,
  };
  assertCanonicalByteBudget(content, `${bookMap.book}/${theme.key} derived theme document`);
  return derivedThemeDocumentSchema.parse({ ...content, documentHash: hashCanonical(content) });
}

/** Derive one retrieval document for every theme, independently of cross-book pair planning. */
export function deriveThemeDocuments(bookMaps: readonly BookMap[]): readonly DerivedThemeDocument[] {
  const sortedBookMaps = [...bookMaps].sort((left, right) => compareCodePoints(left.book, right.book));
  const documents = sortedBookMaps.flatMap((bookMap) =>
    [...bookMap.themes]
      .sort((left, right) => compareCodePoints(left.key, right.key))
      .map((theme) => deriveOneThemeDocument(bookMap, theme)),
  );
  const keys = new Set<string>();
  for (const document of documents) {
    const key = scopedThemeKey(document.themeRef);
    if (keys.has(key)) throw new Error(`主题文档重复：${key}`);
    keys.add(key);
  }
  assertCanonicalByteBudget(documents, "derived theme documents");
  return documents;
}

export function buildThemeDocumentCatalog(input: {
  readonly runId: string;
  readonly curationRequestHash: string;
  readonly collectionBookKeys: readonly string[];
  readonly documents: readonly DerivedThemeDocument[];
  readonly priorConnections: ReadonlyArray<ThemeDocumentCatalog["priorConnections"][number]>;
  readonly priorAuthoritySnapshotHash: string;
}): ThemeDocumentCatalog {
  const sortedCollectionBookKeys = [...input.collectionBookKeys].sort(compareCodePoints);
  if (new Set(sortedCollectionBookKeys).size !== sortedCollectionBookKeys.length) {
    throw new Error("collectionBookKeys 不得重复");
  }
  const sortedDocuments = sortThemeDocuments(input.documents);
  const sortedPriorConnections = [...input.priorConnections].sort((left, right) =>
    compareCodePoints(left.ref.routeKey, right.ref.routeKey)
    || compareCodePoints(left.ref.connectionKey, right.ref.connectionKey)
    || compareCodePoints(left.ref.connectionHash, right.ref.connectionHash),
  );
  const content = {
    schemaVersion: 1 as const,
    runId: input.runId,
    curationRequestHash: input.curationRequestHash,
    collectionBookKeys: sortedCollectionBookKeys,
    documents: sortedDocuments,
    priorConnections: sortedPriorConnections,
    priorAuthoritySnapshotHash: input.priorAuthoritySnapshotHash,
  };
  assertCanonicalByteBudget(content, "theme document catalog");
  return themeDocumentCatalogSchema.parse({ ...content, catalogHash: hashCanonical(content) });
}

export async function writeDerivedThemeDocuments(
  workspaceRoot: string,
  runId: string,
  documents: readonly DerivedThemeDocument[],
): Promise<{ readonly path: string; readonly bytes: number; readonly sha256: string }> {
  const root = resolve(workspaceRoot);
  const relativePath = derivedThemeDocumentsRelativePath(runId);
  const parsed = sortThemeDocuments(documents).map((document) => derivedThemeDocumentSchema.parse(document));
  assertUniqueThemeDocuments(parsed);
  const contents = canonicalJsonFile(parsed);
  assertUtf8ByteBudget(contents, "derived theme documents output");
  const path = await writeDerivedThemeDocumentsAtomically(root, relativePath, contents);
  return { path, bytes: Buffer.byteLength(contents, "utf8"), sha256: hashCanonical(parsed) };
}

export const derivedThemeDocumentsRelativePath = (runId: string): string =>
  DERIVED_THEME_DOCUMENTS_RELATIVE_PATH.replace("{runId}", runIdSchema.parse(runId));
