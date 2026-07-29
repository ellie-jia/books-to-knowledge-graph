import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  anchorsFileSchema,
  anchorsLockSchema,
  bookManifestSchema,
  bookMapSchema,
  chaptersFileSchema,
  collectionCurationSchema,
  connectionsSchema,
  paragraphRecordSchema,
  type AnchorsFile,
  type AnchorsLock,
  type BookManifest,
  type BookMap,
  type ChaptersFile,
  type CollectionCuration,
  type ParagraphRecord,
} from "@bkg/schema";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "./paths.js";
import { validateBookPackageConsistency } from "./validate-book-package.js";

export type LoadedBook = {
  readonly manifest: BookManifest;
  readonly chapters: ChaptersFile;
  readonly anchors: AnchorsFile;
  readonly paragraphs: readonly ParagraphRecord[];
  readonly bookMap: BookMap;
  readonly anchorsLock: AnchorsLock;
};

export type LoadedFixture = {
  readonly dataOrigin: string;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: ReturnType<typeof connectionsSchema.parse>;
  /** P0-D1 用它计算依赖闭包；P0-B 不把维护状态伪装成结构错误。 */
  readonly isolatedSourceRefs: readonly string[];
};

const ISOLATED_MIGRATION_STATUSES = new Set(["changed", "ambiguous", "missing"]);

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readYaml(path: string): Promise<unknown> {
  return parseYaml(await readFile(path, "utf8"));
}

export type LoadOptions = { readonly overrideConnections?: unknown };

export async function loadFixture(root: string, options: LoadOptions = {}): Promise<LoadedFixture> {
  const marker = (await readJson(join(root, "fixture.json"))) as {
    dataOrigin: string;
    routeKey: string;
  };

  const bookDirs = await readdir(join(root, COMPILED_BOOKS_DIR));
  const books: LoadedBook[] = [];
  const seenManifestBookKeys = new Set<string>();
  for (const dirName of bookDirs.sort()) {
    const packageDir = join(root, COMPILED_BOOKS_DIR, dirName);
    const paragraphsRaw = await readFile(join(packageDir, "paragraphs.jsonl"), "utf8");
    const paragraphs = paragraphsRaw
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => paragraphRecordSchema.parse(JSON.parse(line)));

    const manifest = bookManifestSchema.parse(await readJson(join(packageDir, "manifest.json")));

    // compiled/books/ 下的目录名就是消费方（load-fixture 自身、编译输出路径）拿来当
    // bookKey 用的字符串；manifest.json 内部还各自记录了一份 bookKey。两者一旦不一致，
    // 说明目录被改名或复制过，但内容没跟着更新。目录名天然互不相同（readdir 不会返回
    // 重复项），所以这条检查同时保证了 manifest.bookKey 在全部书籍间也互不相同。
    if (manifest.bookKey !== dirName) {
      throw new Error(
        `compiled/books/${dirName}：目录名（${dirName}）与 manifest.json 的 bookKey（${manifest.bookKey}）不一致`,
      );
    }
    if (seenManifestBookKeys.has(manifest.bookKey)) {
      throw new Error(`compiled/books/ 下有多本书声明了相同的 bookKey：${manifest.bookKey}`);
    }
    seenManifestBookKeys.add(manifest.bookKey);

    books.push({
      manifest,
      chapters: chaptersFileSchema.parse(await readJson(join(packageDir, "chapters.json"))),
      anchors: anchorsFileSchema.parse(await readJson(join(packageDir, "anchors.json"))),
      paragraphs,
      bookMap: bookMapSchema.parse(
        await readYaml(join(root, CURATION_BOOKS_DIR, dirName, "book-map.yaml")),
      ),
      anchorsLock: anchorsLockSchema.parse(
        await readJson(join(root, CURATION_BOOKS_DIR, dirName, "anchors.lock.json")),
      ),
    });
  }

  for (const book of books) {
    validateBookPackageConsistency(book);
  }
  const isolatedSourceRefs = books.flatMap(inspectLockSources).sort();

  const collectionDir = join(root, CURATION_COLLECTIONS_DIR, marker.routeKey);
  const collection = collectionCurationSchema.parse(
    await readYaml(join(collectionDir, "collection.yaml")),
  );
  const connections = connectionsSchema.parse(
    options.overrideConnections ?? (await readYaml(join(collectionDir, "connections.yaml"))),
  );

  assertCollectionBookKeysMatchLoadedBooks(collection, books);
  assertConnectionsResolve(books, connections.connections);

  return {
    dataOrigin: marker.dataOrigin,
    routeKey: marker.routeKey,
    collection,
    books,
    connections,
    isolatedSourceRefs,
  };
}

/** 校验可用来源，并返回需要依赖隔离的 scoped source ref。 */
function inspectLockSources(book: LoadedBook): string[] {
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

/**
 * collection.yaml 的 bookKeys 是 Collection 对"这个 Collection 包含哪些书"的权威声明，
 * 必须与 compiled/books/ 下实际被加载的书籍集合完全一致（互为子集）：
 * 声明了但没加载，产物会带着指向不存在书籍的悬空引用；加载了却没声明，
 * 说明有一本书在编译时被静默排除在 Collection 之外。两种情况都必须显式拒绝。
 */
function assertCollectionBookKeysMatchLoadedBooks(
  collection: CollectionCuration,
  books: readonly LoadedBook[],
): void {
  const declared = new Set(collection.bookKeys);
  const loaded = new Set(books.map((book) => book.manifest.bookKey));

  for (const bookKey of declared) {
    if (!loaded.has(bookKey)) {
      throw new Error(
        `collection.yaml 的 bookKeys 引用了未加载的书籍：${bookKey}（compiled/books/ 下不存在对应目录）`,
      );
    }
  }
  for (const bookKey of loaded) {
    if (!declared.has(bookKey)) {
      throw new Error(
        `书籍 ${bookKey} 已从 compiled/books/ 加载，但 collection.yaml 的 bookKeys 未声明它`,
      );
    }
  }
}

function assertConnectionsResolve(
  books: readonly LoadedBook[],
  connections: ReturnType<typeof connectionsSchema.parse>["connections"],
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
