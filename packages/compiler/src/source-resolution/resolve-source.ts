import {
  bookRuntimeSchema,
  collectionSchema,
  distIndexSchema,
  localSourceBookIndexSchema,
  localSourceChapterSchema,
  localSourceRootIndexSchema,
  sourceResolutionResultSchema,
  sourceSpanSchema,
  type SourceResolutionResult,
} from "@bkg/schema";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { withPublicationReadLock } from "../publication/publication-lock.js";
import { hashCanonical } from "../fingerprint.js";

export const MAX_LOCAL_CHAPTER_BYTES = 16_777_216;

export type ResolveSourceOptions = {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly sourceKey: string;
  readonly context: "span" | "chapter";
};

function isSafeRelativePath(path: string): boolean {
  return path.length > 0 && !isAbsolute(path) && !path.includes("\\") &&
    path.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}

function containedPath(root: string, child: string): string {
  if (!isSafeRelativePath(child)) throw new Error(`unsafe local source path: ${child}`);
  const rootPath = resolve(root);
  const childPath = resolve(rootPath, child);
  const rest = relative(rootPath, childPath);
  if (rest === ".." || rest.startsWith(`..${sep}`) || isAbsolute(rest)) {
    throw new Error(`local source path escapes workspace: ${child}`);
  }
  return childPath;
}

async function readRegularFile(path: string, maxBytes?: number): Promise<Buffer | null> {
  try {
    const segments = resolve(path).split(sep);
    let current = segments[0] === "" ? sep : segments[0]!;
    for (const segment of segments.slice(segments[0] === "" ? 1 : 1)) {
      current = current === sep ? `${current}${segment}` : `${current}${sep}${segment}`;
      const entry = await lstat(current);
      if (entry.isSymbolicLink()) throw new Error(`unsafe local source symlink: ${current}`);
    }
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isFile()) throw new Error(`unsafe local source entry: ${path}`);
    if (maxBytes !== undefined && metadata.size > maxBytes) {
      throw new Error(`local source file exceeds ${maxBytes} bytes: ${path}`);
    }

    // O_NOFOLLOW binds the read to the same non-symlink file we inspect below. The second size
    // check closes the lstat/open race: a replacement between those calls is still rejected before
    // any bytes are buffered or parsed.
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const openedMetadata = await handle.stat();
      if (!openedMetadata.isFile()) throw new Error(`unsafe local source entry: ${path}`);
      if (maxBytes !== undefined && openedMetadata.size > maxBytes) {
        throw new Error(`local source file exceeds ${maxBytes} bytes: ${path}`);
      }
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function readJson<T>(path: string, parse: (value: unknown) => T): Promise<T | null> {
  const bytes = await readRegularFile(path);
  if (bytes === null) return null;
  try {
    return parse(JSON.parse(bytes.toString("utf8")));
  } catch (error) {
    throw new Error(`corrupt JSON: ${path}`, { cause: error });
  }
}

function missing(collectionId: string, sourceKey: string): SourceResolutionResult {
  return { schemaVersion: 1, status: "unavailable", collectionId, sourceKey, reasonCode: "local_sources_missing" };
}

/** Read a verified local source projection. This function never writes or copies source text. */
export async function resolveSource(options: ResolveSourceOptions): Promise<SourceResolutionResult> {
  return withPublicationReadLock(options.workspaceRoot, async () => {
    const workspaceRoot = await realpath(resolve(options.workspaceRoot));
    const distIndexPath = containedPath(workspaceRoot, "dist/data/index.json");
    const distIndex = await readJson(distIndexPath, (value) => distIndexSchema.parse(value));
    if (!distIndex) throw new Error(`missing publication index: ${distIndexPath}`);
    const collectionIndex = distIndex.collections.find((entry) => entry.collectionId === options.collectionId);
    if (!collectionIndex) throw new Error(`unknown collection: ${options.collectionId}`);

    const collection = await readJson(
      containedPath(workspaceRoot, `dist/data/collections/${collectionIndex.routeKey}/collection.json`),
      (value) => collectionSchema.parse(value),
    );
    if (!collection) throw new Error(`missing collection runtime: ${collectionIndex.routeKey}`);
    if (collection.id !== collectionIndex.collectionId || collection.routeKey !== collectionIndex.routeKey) {
      throw new Error(`collection identity mismatch: ${collectionIndex.collectionId}/${collectionIndex.routeKey}`);
    }
    const sources = await readJson(
      containedPath(workspaceRoot, `dist/data/collections/${collectionIndex.routeKey}/sources.json`),
      (value) => Array.isArray(value) ? value.map((item) => sourceSpanSchema.parse(item)) : (() => { throw new Error("sources must be an array"); })(),
    );
    if (!sources) throw new Error(`missing source runtime: ${collectionIndex.routeKey}`);
    const source = sources.find((candidate) => candidate.key === options.sourceKey);
    if (!source || !collection.bookKeys.includes(source.bookKey)) throw new Error(`unknown source: ${options.sourceKey}`);

    const runtimeBook = await readJson(
      containedPath(workspaceRoot, `dist/data/collections/${collectionIndex.routeKey}/books/${source.bookKey}.json`),
      (value) => bookRuntimeSchema.parse(value),
    );
    if (!runtimeBook) throw new Error(`missing book runtime: ${source.bookKey}`);
    if (runtimeBook.key !== source.bookKey) throw new Error(`book runtime identity mismatch: ${source.bookKey}`);

    const localRootBytes = await readRegularFile(containedPath(workspaceRoot, `local-sources/collections/${collectionIndex.routeKey}/index.json`));
    if (localRootBytes === null) return missing(options.collectionId, options.sourceKey);
    let localRoot;
    try {
      localRoot = localSourceRootIndexSchema.parse(JSON.parse(localRootBytes.toString("utf8")));
    } catch (error) {
      throw new Error("corrupt local-sources/index.json", { cause: error });
    }
    const rootBook = localRoot.books.find((entry) => entry.bookKey === source.bookKey);
    if (!rootBook) return { schemaVersion: 1, status: "unavailable", collectionId: options.collectionId, sourceKey: options.sourceKey, reasonCode: "book_index_missing" };
    const localBookBytes = await readRegularFile(containedPath(workspaceRoot, `local-sources/collections/${collectionIndex.routeKey}/${rootBook.path}`));
    if (localBookBytes === null) return { schemaVersion: 1, status: "unavailable", collectionId: options.collectionId, sourceKey: options.sourceKey, reasonCode: "book_index_missing" };
    let localBook;
    try {
      localBook = localSourceBookIndexSchema.parse(JSON.parse(localBookBytes.toString("utf8")));
    } catch (error) {
      throw new Error(`corrupt local source book index: ${source.bookKey}`, { cause: error });
    }
    if (localBook.bookKey !== source.bookKey) throw new Error(`local source book identity mismatch: ${source.bookKey}`);
    if (runtimeBook.localSourceFingerprint !== localBook.localSourceFingerprint) {
      return { schemaVersion: 1, status: "mismatch", collectionId: options.collectionId, sourceKey: options.sourceKey, reasonCode: "fingerprint_mismatch" };
    }
    const chapter = localBook.chapters.find((entry) => entry.chapterKey === source.chapterKey);
    if (!chapter) return { schemaVersion: 1, status: "unavailable", collectionId: options.collectionId, sourceKey: options.sourceKey, reasonCode: "chapter_missing" };
    if (chapter.title !== runtimeBook.outline.find((entry) => entry.chapterKey === source.chapterKey)?.title) {
      return { schemaVersion: 1, status: "mismatch", collectionId: options.collectionId, sourceKey: options.sourceKey, reasonCode: "fingerprint_mismatch" };
    }

    const shardPath = containedPath(workspaceRoot, `local-sources/collections/${collectionIndex.routeKey}/books/${source.bookKey}/${chapter.path}`);
    const shardBytes = await readRegularFile(shardPath, MAX_LOCAL_CHAPTER_BYTES);
    if (shardBytes === null) return { schemaVersion: 1, status: "unavailable", collectionId: options.collectionId, sourceKey: options.sourceKey, reasonCode: "chapter_missing" };
    let shard;
    try {
      shard = localSourceChapterSchema.parse(JSON.parse(shardBytes.toString("utf8")));
    } catch (error) {
      throw new Error(`corrupt local chapter shard: ${shardPath}`, { cause: error });
    }
    if (hashCanonical(shard) !== chapter.sha256) throw new Error(`local chapter shard hash mismatch: ${shardPath}`);
    if (shard.bookKey !== source.bookKey || shard.chapterKey !== source.chapterKey || shard.title !== chapter.title) {
      throw new Error(`local chapter identity mismatch: ${source.bookKey}/${source.chapterKey}`);
    }
    if (new Set(shard.paragraphs.map((paragraph) => paragraph.anchorId)).size !== shard.paragraphs.length ||
        new Set(shard.paragraphs.map((paragraph) => paragraph.order)).size !== shard.paragraphs.length) {
      throw new Error(`local chapter has duplicate paragraph identity: ${source.bookKey}/${source.chapterKey}`);
    }
    const evidenceAnchors = new Set(source.anchorIds);
    if (source.anchorIds.some((anchorId) => !shard.paragraphs.some((paragraph) => paragraph.anchorId === anchorId))) {
      throw new Error(`source anchor is missing from local chapter shard: ${options.sourceKey}`);
    }
    const paragraphs = (options.context === "span" ? shard.paragraphs.filter((paragraph) => evidenceAnchors.has(paragraph.anchorId)) : shard.paragraphs)
      .slice()
      .sort((left, right) => left.order - right.order)
      .map((paragraph) => ({
        anchorId: paragraph.anchorId,
        order: paragraph.order,
        text: paragraph.text,
        evidence: evidenceAnchors.has(paragraph.anchorId),
      }));
    if (paragraphs.length === 0) throw new Error(`source has no matching local paragraphs: ${options.sourceKey}`);
    return sourceResolutionResultSchema.parse({
      schemaVersion: 1,
      status: "ready",
      collectionId: options.collectionId,
      routeKey: collectionIndex.routeKey,
      sourceKey: options.sourceKey,
      bookKey: source.bookKey,
      chapterKey: source.chapterKey,
      chapterTitle: chapter.title,
      context: options.context,
      paragraphs,
    });
  });
}
