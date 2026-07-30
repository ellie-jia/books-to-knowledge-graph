import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  anchorsLockSchema,
  bookMapSchema,
  collectionCurationSchema,
  connectionsSchema,
  type CollectionCuration,
} from "@bkg/schema";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "./paths.js";
import {
  assertCollectionBookKeysMatchLoadedBooks,
  assertConnectionsResolve,
  inspectLockSources,
  readBookPackageFiles,
  type LoadedBook,
} from "./curation/load-curation.js";
import { validateBookPackageConsistency } from "./validate-book-package.js";

export type { LoadedBook } from "./curation/load-curation.js";

export type LoadedFixture = {
  readonly dataOrigin: string;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: ReturnType<typeof connectionsSchema.parse>;
  /** P0-D1 用它计算依赖闭包；P0-B 不把维护状态伪装成结构错误。 */
  readonly isolatedSourceRefs: readonly string[];
};

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readYaml(path: string): Promise<unknown> {
  return parseYaml(await readFile(path, "utf8"));
}

export type LoadOptions = { readonly overrideConnections?: unknown };

/**
 * 仅供 UI 与组件开发使用的 synthetic fixture 加载路径：允许占位哈希，
 * 不做正式 curation 才要求的锚点身份重算与 lock 强校验（那些校验见
 * `curation/load-curation.ts::loadCuration`，只用于真实 Book Package）。
 */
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
    const { manifest, chapters, anchors, paragraphs } = await readBookPackageFiles(packageDir);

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
      chapters,
      anchors,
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
