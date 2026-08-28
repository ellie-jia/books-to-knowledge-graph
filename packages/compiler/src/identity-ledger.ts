import { identityLockSchema, type IdentityLock, type IdentityLockV1 } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import { hashCanonical } from "./fingerprint.js";
import type { DistData } from "./emit-dist-data.js";
import {
  createFilesystemReader,
  isMissingPathError,
  type AuthorityReader,
} from "./publication/authority-inventory.js";

/**
 * identity ledger 候选。
 *
 * 逐书一份 + Collection 一份（规格 §7.2）。合成一份会让两本书的同名局部 key 互相覆盖：
 * `items` 的 key 是书内局部 key（`suspend-core-dispute`），两本书出现同名 key 完全合法，
 * 覆盖的后果是运行时 id 指向别的知识项。
 * `.next` 只进 staging，权威账本由 D3 在全部检查通过后原子替换——D1、D2、D3 任一失败都
 * 不得让账本前进。
 */
export type IdentityCandidates = {
  readonly books: Readonly<Record<string, IdentityLock>>;
  readonly collection: IdentityLock;
};

export type Authoritative = {
  readonly books?: Readonly<Record<string, IdentityLock>>;
  readonly collection?: IdentityLock;
};

async function readOptionalLedger(reader: AuthorityReader, path: string): Promise<IdentityLock | undefined> {
  let contents: string;
  try {
    contents = await reader.readText(path);
  } catch (error) {
    if (isMissingPathError(error)) return undefined;
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch (error) {
    throw new Error(
      `${path} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  return identityLockSchema.parse(parsed);
}

/**
 * 只读加载已发布的权威 ledger。D1 不修改这些文件，但必须以它们为基线生成候选：
 * 否则每次更新都会重置 firstPublishedManifestHash，也无法发现退休 key 被复用。
 *
 * 只通过 `options.reader` 读盘：省略时默认绑定 `workspaceRoot` 的文件系统行为；publish
 * 路径传入 immutable inventory reader 后，权威 ledger 基线与本次候选读到的是同一份字节。
 */
export async function loadAuthoritativeIdentity(
  workspaceRoot: string,
  input: CompileInput,
  options: { readonly reader?: AuthorityReader } = {},
): Promise<Authoritative> {
  const reader = options.reader ?? createFilesystemReader(workspaceRoot);
  const books: Record<string, IdentityLock> = {};
  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    const ledger = await readOptionalLedger(reader, `curation/books/${bookKey}/identity.lock.json`);
    if (ledger) books[bookKey] = ledger;
  }

  const collectionCandidate = await readOptionalLedger(
    reader,
    `curation/collections/${input.routeKey}/identity.lock.json`,
  );
  if (collectionCandidate?.schemaVersion === 2) {
    throw new Error(`Collection identity lock 不得使用 book-scoped v2：${input.routeKey}`);
  }
  const collection = collectionCandidate;
  return {
    ...(Object.keys(books).length > 0 ? { books } : {}),
    ...(collection ? { collection } : {}),
  };
}

type PublishedKeyEntry = { readonly status: "active" | "retired"; readonly firstPublishedManifestHash: string };
type ScopeKeys = Readonly<Record<string, PublishedKeyEntry>>;

function ordinaryScope(lock: IdentityLock | undefined, scope: "relations" | "sources" | "presentations"): ScopeKeys | undefined {
  return lock?.publishedKeys[scope];
}

/**
 * 一个作用域的 key 账本。
 *
 * 四种情形（规格 §7.2）：
 *   当前有 + 账本无      → active，本次为首发
 *   当前有 + 账本有 active → active，保留原首发 hash
 *   当前有 + 账本有 retired → **编译失败**，退休 key 不得静默指向新概念
 *   当前无 + 账本有      → 自动 retired，即使 Agent 忘了写 retiredKeys
 */
function buildScope(
  scopeName: string,
  currentKeys: readonly string[],
  declaredRetired: readonly string[],
  previous: ScopeKeys | undefined,
  manifestHash: string,
): ScopeKeys {
  const current = new Set(currentKeys);
  const entries: Record<string, PublishedKeyEntry> = {};

  for (const key of [...current].sort()) {
    const before = previous?.[key];
    if (before?.status === "retired") {
      throw new Error(
        `${scopeName} 中已退休的 key 重新出现：${key}。` +
          `V1 不允许退休 key 静默指向新概念；请换一个 key 或显式恢复。`,
      );
    }
    entries[key] = {
      status: "active",
      firstPublishedManifestHash: before?.firstPublishedManifestHash ?? manifestHash,
    };
  }

  // 显式声明的删除 + 账本里有但当前 YAML 已消失的，一律退休而不是删除
  const vanished = Object.keys(previous ?? {}).filter((key) => !current.has(key));
  for (const key of [...new Set([...declaredRetired, ...vanished])].sort()) {
    if (current.has(key)) continue;
    entries[key] = {
      status: "retired",
      firstPublishedManifestHash: previous?.[key]?.firstPublishedManifestHash ?? manifestHash,
    };
  }
  return entries;
}

/** 逐书身份不能绑定 Collection，否则同一本书加入第二个 Collection 会生成冲突账本。 */
function computeBookManifestHash(
  book: CompileInput["books"][number],
  data: DistData,
): string {
  return hashCanonical({
    bookKey: book.manifest.bookKey,
    sourceSha256: book.manifest.sourceSha256,
    parserFingerprint: book.manifest.parserFingerprint,
    bookPackageSchemaVersion: book.manifest.bookPackageSchemaVersion,
    bookMap: book.bookMap,
    anchorsLock: book.anchorsLock,
    publicationFingerprint: data.excerptRegistry.publicationFingerprint,
  });
}

function computeCollectionManifestHash(
  input: CompileInput,
  data: DistData,
  presentationKeys: readonly string[],
): string {
  return hashCanonical({
    collection: input.collection,
    connections: input.connections,
    synthesis: input.synthesis,
    views: input.views,
    presentationKeys: [...presentationKeys].sort(),
    publicationFingerprint: data.excerptRegistry.publicationFingerprint,
  });
}

export function buildIdentityCandidates(
  input: CompileInput,
  data: DistData,
  previous: Authoritative,
  presentationKeys: readonly string[] = [],
): IdentityCandidates {
  const books: Record<string, IdentityLock> = {};
  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    const manifestHash = computeBookManifestHash(book, data);
    const previousLedger = previous.books?.[bookKey];
    books[bookKey] = {
      schemaVersion: 1,
      publishedKeys: {
        items: buildScope(
          `${bookKey} 的 items`,
          book.bookMap.items.map((item) => item.key),
          book.bookMap.retiredKeys.items,
          previousLedger?.schemaVersion === 1 ? previousLedger.publishedKeys.items : undefined,
          manifestHash,
        ),
        relations: buildScope(
          `${bookKey} 的书内 relations`,
          book.bookMap.relations.map((relation) => relation.key),
          book.bookMap.retiredKeys.relations,
          ordinaryScope(previousLedger, "relations"),
          manifestHash,
        ),
        sources: buildScope(
          `${bookKey} 的 sources`,
          Object.keys(book.bookMap.sources),
          book.bookMap.retiredKeys.sources,
          ordinaryScope(previousLedger, "sources"),
          manifestHash,
        ),
        // 书籍级账本只管理书内知识身份；Collection 展示身份统一进入下方 Collection 账本。
        presentations: {},
      },
    };
  }

  const manifestHash = computeCollectionManifestHash(input, data, presentationKeys);
  const previousCollection = previous.collection?.schemaVersion === 1 ? previous.collection : undefined;
  const collection: IdentityLockV1 = {
    schemaVersion: 1,
    publishedKeys: {
      items: buildScope(
        "collection 的综合 items",
        input.synthesis.items.map((item) => item.key),
        [],
        previousCollection?.publishedKeys.items,
        manifestHash,
      ),
      relations: buildScope(
        "collection 的跨书 relations",
        input.connections.connections.map((connection) => connection.key),
        [],
        previousCollection?.publishedKeys.relations,
        manifestHash,
      ),
      // Collection 级没有自己的 source（来源永远归属某本书）。
      sources: {},
      presentations: buildScope(
        "collection 的 presentations",
        presentationKeys,
        [],
        previousCollection?.publishedKeys.presentations,
        manifestHash,
      ),
    },
  };

  return { books, collection };
}

