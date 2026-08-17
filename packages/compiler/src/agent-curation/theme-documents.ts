import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import {
  derivedThemeDocumentSchema,
  MAX_CONNECTION_RETRIEVAL_UTF8_BYTES,
  scopedThemeKey,
  themeDocumentCatalogSchema,
  type BookMap,
  type DerivedThemeDocument,
  type ThemeDocumentCatalog,
} from "@bkg/schema";
import { canonicalJson, canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";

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
  readonly priorConnections: ThemeDocumentCatalog["priorConnections"];
  readonly priorAuthoritySnapshotHash: string;
}): ThemeDocumentCatalog {
  const content = {
    schemaVersion: 1 as const,
    runId: input.runId,
    curationRequestHash: input.curationRequestHash,
    collectionBookKeys: [...input.collectionBookKeys],
    documents: [...input.documents],
    priorConnections: [...input.priorConnections],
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
  const relativePath = DERIVED_THEME_DOCUMENTS_RELATIVE_PATH.replace("{runId}", runId);
  const path = resolve(root, relativePath);
  if (path !== root && !path.startsWith(`${root}${sep}`)) throw new Error("派生主题文档路径逃出 workspace");
  const parsed = documents.map((document) => derivedThemeDocumentSchema.parse(document));
  const contents = canonicalJsonFile(parsed);
  assertUtf8ByteBudget(contents, "derived theme documents output");
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, contents, { encoding: "utf8", mode: 0o600 });
  return { path, bytes: Buffer.byteLength(contents, "utf8"), sha256: hashCanonical(parsed) };
}

export const derivedThemeDocumentsRelativePath = (runId: string): string =>
  DERIVED_THEME_DOCUMENTS_RELATIVE_PATH.replace("{runId}", runId);
