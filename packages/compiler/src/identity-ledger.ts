import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  identityLockSchema,
  type BookIdentityLockV2,
  type IdentityLock,
  type IdentityLockV1,
} from "@bkg/schema";
import { verifyActiveBuild } from "./collection-storage/active-build.js";
import type { CompileInput } from "./compile-input.js";
import { hashCanonical } from "./fingerprint.js";
import type { DistData } from "./emit-dist-data.js";
import { isMissingPathError, type AuthorityReader } from "./authority/reader.js";

export class IdentityLedgerCorruptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityLedgerCorruptionError";
  }
}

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
 * Reads a Collection's identity ledger baseline the way it looked under the old, pre-isolation
 * global `curation/` authority. Only `migration/import-legacy-seeds.ts` may call this now — it is
 * the *one-time* seed a pre-isolation Collection's very first isolated build reads, before that
 * Collection has ever gone through a real, `buildId`-addressed activation of its own (so it takes
 * plain `routeKey`/`bookKeys`, not a `CompileInput` — the importer has no compiled input yet at
 * the point it needs this). Every other caller uses `loadAuthoritativeIdentity` below, which never
 * touches this shared, mutable tree.
 */
export async function loadLegacyCurationIdentitySeed(
  routeKey: string,
  bookKeys: readonly string[],
  options: { readonly reader: AuthorityReader },
): Promise<Authoritative> {
  const reader = options.reader;
  const books: Record<string, IdentityLock> = {};
  for (const bookKey of bookKeys) {
    const ledger = await readOptionalLedger(reader, `curation/books/${bookKey}/identity.lock.json`);
    if (ledger) books[bookKey] = ledger;
  }

  const collectionCandidate = await readOptionalLedger(reader, `curation/collections/${routeKey}/identity.lock.json`);
  if (collectionCandidate?.schemaVersion === 2) {
    throw new Error(`Collection identity lock 不得使用 book-scoped v2：${routeKey}`);
  }
  const collection = collectionCandidate;
  return {
    ...(Object.keys(books).length > 0 ? { books } : {}),
    ...(collection ? { collection } : {}),
  };
}

/**
 * Reads a Collection's identity ledger baseline from the currently active build's own immutable
 * `builds/<buildId>/authority/` — never the shared, mutable `curation/` tree. Identity ledgers are
 * build-owned authority, not a replaceable activation mirror: each sealed build carries its own
 * ledger, and `current.json`'s `buildId` alone determines which one is authoritative right now.
 * Empty when the Collection has never been activated (`readCurrent` returns `null`) — a genuinely
 * new Collection has no prior identity to load, and `completeDirectBuild` computes candidates
 * against that empty baseline the same way it always has.
 *
 * Fails closed, never silently empty, once `current.json` exists: a missing build manifest, a
 * manifest hash that disagrees with what `current.json` recorded, an authority tree hash that no
 * longer matches the manifest, or a ledger the manifest's own `books` list says should be there but
 * isn't, all mean the sealed build this pointer names is corrupt. Returning `{}` in any of those
 * cases would silently reset every retired key's history — the exact failure `sealBuildAuthority`'s
 * own seal-time verification exists to prevent — so this re-verifies the same invariants at read
 * time instead of trusting that nothing has touched the build directory since.
 */
export async function loadAuthoritativeIdentity(
  workspaceRoot: string,
  input: CompileInput,
  predecessor?: { readonly collectionId: string; readonly routeKey: string },
): Promise<Authoritative> {
  const identity = predecessor ?? { collectionId: input.collection.id, routeKey: input.routeKey };
  let active;
  try {
    active = await verifyActiveBuild(workspaceRoot, {
      collectionId: identity.collectionId,
      routeKey: identity.routeKey,
    });
  } catch (error) {
    throw new IdentityLedgerCorruptionError(
      `active build identity baseline 验证失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!active) return {};

  // Current pinned books must always have ledgers. Removed books may also remain as sealed history
  // so a later re-add cannot reset retired-key protection; a genuinely new book has no such file.
  const previousBookKeys = new Set(active.manifest.books.map((book) => book.bookKey));
  const books: Record<string, IdentityLock> = {};
  const booksRoot = join(active.authorityRoot, "books");
  const entries = await readdir(booksRoot, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" && previousBookKeys.size === 0) return [];
    throw error;
  });
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory()) continue;
    const bookKey = entry.name;
    const bookLockPath = join(active.authorityRoot, "books", bookKey, "identity.lock.json");
    const raw = await readFile(bookLockPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" && !previousBookKeys.has(bookKey)) return null;
      throw error;
    });
    if (raw !== null) books[bookKey] = identityLockSchema.parse(JSON.parse(raw) as unknown);
  }
  for (const bookKey of previousBookKeys) {
    if (!books[bookKey]) {
      throw new IdentityLedgerCorruptionError(`active build 缺少 manifest-pinned book identity ledger：${bookKey}`);
    }
  }

  const collectionLockPath = join(active.authorityRoot, "collections", active.manifest.routeKey, "identity.lock.json");
  const collectionParsed = JSON.parse(await readFile(collectionLockPath, "utf8")) as unknown;
  const collectionCandidate = identityLockSchema.parse(collectionParsed);
  if (collectionCandidate.schemaVersion === 2) {
    throw new Error(`Collection identity lock 不得使用 book-scoped v2：${active.manifest.routeKey}`);
  }
  return {
    ...(Object.keys(books).length > 0 ? { books } : {}),
    collection: collectionCandidate,
  };
}

type PublishedKeyEntry = { readonly status: "active" | "retired"; readonly firstPublishedManifestHash: string };
type ScopeKeys = Readonly<Record<string, PublishedKeyEntry>>;

export type PromotionTransition = {
  readonly itemKey: string;
  readonly status: "active" | "profile_inactive";
  readonly promotionOriginHash: string | null;
  readonly nodeContentHash: string | null;
};

export type BookPromotionFinalization = {
  readonly bookKey: string;
  readonly identityTransitions: readonly PromotionTransition[];
};

function ordinaryScope(lock: IdentityLock | undefined, scope: "relations" | "sources" | "presentations"): ScopeKeys | undefined {
  return lock?.publishedKeys[scope];
}

function buildBookItemsV2(
  bookKey: string,
  finalItemKeys: readonly string[],
  previous: IdentityLock | undefined,
  finalization: BookPromotionFinalization,
  manifestHash: string,
): BookIdentityLockV2["publishedKeys"]["items"] {
  if (finalization.bookKey !== bookKey) throw new Error(`promotion finalization bookKey 不匹配：${bookKey}`);
  const finalKeys = new Set(finalItemKeys);
  const transitions = new Map(finalization.identityTransitions.map((transition) => [transition.itemKey, transition]));
  if (transitions.size !== finalization.identityTransitions.length) throw new Error(`${bookKey} identity transition 的 itemKey 重复`);
  for (const key of finalKeys) {
    if (transitions.get(key)?.status !== "active") throw new Error(`${bookKey} 的最终节点缺少 active identity transition：${key}`);
  }
  for (const transition of transitions.values()) {
    if (transition.status === "active" && !finalKeys.has(transition.itemKey)) {
      throw new Error(`${bookKey} active transition 没有最终节点：${transition.itemKey}`);
    }
    if (transition.status === "profile_inactive" && finalKeys.has(transition.itemKey)) {
      throw new Error(`${bookKey} profile_inactive 节点仍存在于最终 Book Map：${transition.itemKey}`);
    }
  }

  const previousItems = previous?.publishedKeys.items ?? {};
  const result: Record<string, BookIdentityLockV2["publishedKeys"]["items"][string]> = {};
  for (const transition of [...transitions.values()].sort((a, b) => a.itemKey.localeCompare(b.itemKey))) {
    const before = previousItems[transition.itemKey];
    if (before?.status === "retired") throw new Error(`${bookKey} 中已退休的 item key 不能恢复：${transition.itemKey}`);
    if (transition.status === "active") {
      if (!transition.promotionOriginHash || !transition.nodeContentHash) {
        throw new Error(`${bookKey} active transition 缺少 origin/content hash：${transition.itemKey}`);
      }
      if (before?.status === "profile_inactive" &&
          (before.promotionOriginHash !== transition.promotionOriginHash || before.nodeContentHash !== transition.nodeContentHash)) {
        throw new Error(`${bookKey} profile_inactive identity 只能按完全相同的 origin/content 恢复：${transition.itemKey}`);
      }
      if (before?.status === "active" && "promotionOriginHash" in before &&
          (before.promotionOriginHash !== transition.promotionOriginHash || before.nodeContentHash !== transition.nodeContentHash)) {
        throw new Error(`${bookKey} active identity 的 origin/content 已变化，必须分配新 key：${transition.itemKey}`);
      }
      result[transition.itemKey] = {
        status: "active",
        firstPublishedManifestHash: before?.firstPublishedManifestHash ?? manifestHash,
        promotionOriginHash: transition.promotionOriginHash,
        nodeContentHash: transition.nodeContentHash,
      };
      continue;
    }
    const previousHasContentIdentity = before !== undefined && "promotionOriginHash" in before;
    const previousOrigin = previousHasContentIdentity ? before.promotionOriginHash : null;
    const previousContent = previousHasContentIdentity ? before.nodeContentHash : null;
    const origin = transition.promotionOriginHash ?? previousOrigin;
    const content = transition.nodeContentHash ?? previousContent;
    if (!before || !origin || !content) {
      throw new Error(`${bookKey} 只能把已有且具备 origin/content 的 identity 标记为 profile_inactive：${transition.itemKey}`);
    }
    const changesKnownIdentity = previousHasContentIdentity && (
      (transition.promotionOriginHash !== null && transition.promotionOriginHash !== previousOrigin) ||
      (transition.nodeContentHash !== null && transition.nodeContentHash !== previousContent)
    );
    if (changesKnownIdentity) {
      throw new Error(`${bookKey} profile deactivation 不得改变 origin/content：${transition.itemKey}`);
    }
    result[transition.itemKey] = {
      status: "profile_inactive",
      firstPublishedManifestHash: before.firstPublishedManifestHash,
      promotionOriginHash: origin,
      nodeContentHash: content,
    };
  }
  for (const [key, before] of Object.entries(previousItems).sort(([a], [b]) => a.localeCompare(b))) {
    if (result[key] || finalKeys.has(key)) continue;
    result[key] = {
      status: "retired",
      firstPublishedManifestHash: before.firstPublishedManifestHash,
      promotionOriginHash: "promotionOriginHash" in before ? before.promotionOriginHash : null,
      nodeContentHash: "nodeContentHash" in before ? before.nodeContentHash : null,
    };
  }
  return result;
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

/**
 * A book whose previous ledger is already `schemaVersion: 2` (book-scoped, promotion-aware) must
 * never be silently downgraded to v1 — that would discard `promotionOriginHash`/`nodeContentHash`
 * history for every key already recorded, exactly the "history reset" ADR 0007 reserves for Plan
 * B's cutover, not an ordinary build. This function only ever *carries the v2 ledger forward
 * unchanged*: valid whenever nothing about the book's own declared active item set has moved
 * since that ledger was written (true for `migration/import-legacy-seeds.ts`'s mechanical replay,
 * which changes nothing). A book whose active item set genuinely changed needs a real v2 update —
 * computing fresh `promotionOriginHash`/`nodeContentHash` values from a run-bound promotion
 * finalization (see `agent-curation/finalize-promotions.ts`) — which this function deliberately
 * does not attempt; it fails loudly instead of guessing, since a wrong guess here is exactly the
 * kind of silent identity corruption the v2 schema exists to prevent.
 *
 * This carry-forward-or-fail behavior is Plan A's *complete*, intended scope for v2 — not a
 * placeholder for evolution work still to come. ADR 0005 scopes Plan A to preserving existing
 * curation semantics while isolation lands, deferring semantic changes to Plan B; ADR 0007 then
 * settles what v2 continuity actually needs across that boundary: Plan B's `rebuild-experiment`
 * never reads the prior ledger at all; it seeds a *fresh* Collection-local tombstone ledger with no
 * predecessor. So no code path in either plan ever needs this function to compute a genuinely new
 * v2 ledger — only a real Agent-driven promotion-finalization flow (which owns the run-bound
 * `promotionOriginHash`/`nodeContentHash` inputs this function deliberately refuses to guess) could
 * ever produce one, and neither plan calls this function from that flow. If a future plan does need
 * v2 to evolve under direct build, that is new work — extending this function, not a gap in it.
 */
function resolveV2BookIdentityLock(bookKey: string, book: CompileInput["books"][number], previousLedger: BookIdentityLockV2): IdentityLock {
  const currentItems = new Map(book.bookMap.items.map((item) => [item.key, item]));
  const itemStateMatches = Object.entries(previousLedger.publishedKeys.items).every(([key, entry]) => {
    const item = currentItems.get(key);
    if (entry.status !== "active") return item === undefined;
    return item !== undefined && entry.nodeContentHash === hashCanonical(item);
  }) && book.bookMap.items.every((item) => {
    const previous = previousLedger.publishedKeys.items[item.key];
    return previous?.status === "active";
  });

  const scopeMatches = (
    scope: "relations" | "sources" | "presentations",
    currentKeys: readonly string[],
  ): boolean => {
    const current = new Set(currentKeys);
    const previous = previousLedger.publishedKeys[scope];
    return (
      Object.entries(previous).every(([key, entry]) =>
        entry.status === "active" ? current.has(key) : !current.has(key),
      ) && currentKeys.every((key) => previous[key]?.status === "active")
    );
  };
  const relationKeys = book.bookMap.relations.map((relation) => relation.key);
  const sourceKeys = Object.keys(book.bookMap.sources);
  const unchanged =
    itemStateMatches &&
    scopeMatches("relations", relationKeys) &&
    scopeMatches("sources", sourceKeys) &&
    scopeMatches("presentations", []);
  if (!unchanged) {
    throw new Error(
      `${bookKey} 已使用 identity v2；Book Map 的 identity-relevant state 已变化，` +
        `这种变化需要真实的 run-bound promotion finalization 才能生成新的 v2 账本，` +
        `direct build 本身不猜测新的 promotionOriginHash/nodeContentHash`,
    );
  }
  return previousLedger;
}

export function buildIdentityCandidates(
  input: CompileInput,
  data: DistData,
  previous: Authoritative,
  presentationKeys: readonly string[] = [],
  promotionFinalizations: Readonly<Record<string, BookPromotionFinalization>> = {},
): IdentityCandidates {
  // Carry removed-book ledgers forward inside sealed authority. They are not part of the current
  // manifest roster, but preserve Collection-local retired-key history for a later re-add.
  const books: Record<string, IdentityLock> = { ...(previous.books ?? {}) };
  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    const manifestHash = computeBookManifestHash(book, data);
    const previousLedger = previous.books?.[bookKey];
    const finalization = promotionFinalizations[bookKey];
    if (finalization) {
      books[bookKey] = {
        schemaVersion: 2,
        scope: "book",
        publishedKeys: {
          items: buildBookItemsV2(
            bookKey,
            book.bookMap.items.map((item) => item.key),
            previousLedger,
            finalization,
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
          presentations: {},
        },
      };
      continue;
    }
    if (previousLedger?.schemaVersion === 2) {
      books[bookKey] = resolveV2BookIdentityLock(bookKey, book, previousLedger);
      continue;
    }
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
