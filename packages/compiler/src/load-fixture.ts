import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  anchorsLockSchema,
  bookMapSchema,
  collectionCurationSchema,
  collectionSynthesisSchema,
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
import { computeBookPackageContentFingerprint } from "./curation/book-package-content.js";
import { computeCurationFingerprint } from "./curation/fingerprint.js";
import {
  crossValidateChapterDigestsWithBookPackage,
  loadDurableChapterDigestCuration,
} from "./curation/load-chapter-digests.js";
import { createFilesystemReader } from "./publication/authority-inventory.js";
import { validateBookPackageConsistency } from "./validate-book-package.js";
import { loadViews, type LoadedViews } from "./views/load-views.js";

export type { LoadedBook } from "./curation/load-curation.js";

/**
 * fixture 不校验 Resolver 迁移状态（`inspectLockSources` 是宽松路径，见下），
 * 因此没有真实的 Resolver 身份可用。固定值只是给 `curationFingerprint` 一个稳定输入，
 * 不代表任何真实的 Resolver 版本。
 */
const FIXTURE_ANCHOR_RESOLVER_FINGERPRINT = "resolver_fixture0000";

export type LoadedFixture = {
  readonly dataOrigin: string;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: ReturnType<typeof connectionsSchema.parse>;
  readonly synthesis: ReturnType<typeof collectionSynthesisSchema.parse>;
  readonly views: LoadedViews;
  /** P0-D1 用它计算依赖闭包；P0-B 不把维护状态伪装成结构错误。 */
  readonly isolatedSourceRefs: readonly string[];
  /** 与正式路径共用 computeCurationFingerprint；见 compile-input.ts 的 CompileInput。 */
  readonly curationFingerprint: string;
};

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readYaml(path: string): Promise<unknown> {
  return parseYaml(await readFile(path, "utf8"));
}

/** `synthesis.yaml` 是可选文件：没有综合节点的 Collection 不需要它，缺失不是错误。 */
async function readOptionalYaml(path: string): Promise<unknown> {
  try {
    return await readYaml(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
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
  const bookPackageContentFingerprints: Record<string, string> = {};
  const reader = createFilesystemReader(root);
  for (const dirName of bookDirs.sort()) {
    const packageDir = join(root, COMPILED_BOOKS_DIR, dirName);
    const { manifest, chapters, anchors, paragraphs, rawBytes } = await readBookPackageFiles(packageDir);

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
    bookPackageContentFingerprints[manifest.bookKey] = computeBookPackageContentFingerprint(rawBytes);

    const bookMap = bookMapSchema.parse(await readYaml(join(root, CURATION_BOOKS_DIR, dirName, "book-map.yaml")));
    const anchorsLock = anchorsLockSchema.parse(
      await readJson(join(root, CURATION_BOOKS_DIR, dirName, "anchors.lock.json")),
    );
    const durableChapterDigests = await loadDurableChapterDigestCuration(reader, dirName, bookMap);

    books.push({
      manifest,
      chapters,
      anchors,
      paragraphs,
      bookMap,
      anchorsLock,
      chapterDigests: crossValidateChapterDigestsWithBookPackage(durableChapterDigests, {
        manifest,
        chapters,
        paragraphs,
        anchors,
        bookMap,
        anchorsLock,
      }),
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
  const synthesis = collectionSynthesisSchema.parse(
    await readOptionalYaml(join(collectionDir, "synthesis.yaml")),
  );
  const views = await loadViews(root, marker.routeKey);

  assertCollectionBookKeysMatchLoadedBooks(collection, books);
  assertConnectionsResolve(books, connections.connections);
  const bookByKey = new Map(books.map((book) => [book.manifest.bookKey, book]));
  const orderedBooks = collection.bookKeys.map((bookKey) => bookByKey.get(bookKey)!);

  const curationFingerprint = computeCurationFingerprint({
    routeKey: marker.routeKey,
    collection,
    books: orderedBooks,
    connections,
    synthesis,
    views,
    isolatedSourceRefs,
    anchorResolverFingerprint: FIXTURE_ANCHOR_RESOLVER_FINGERPRINT,
    bookPackageContentFingerprints,
  });

  return {
    dataOrigin: marker.dataOrigin,
    routeKey: marker.routeKey,
    collection,
    books: orderedBooks,
    connections,
    synthesis,
    views,
    isolatedSourceRefs,
    curationFingerprint,
  };
}
