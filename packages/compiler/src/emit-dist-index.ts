import type { DistIndex } from "@bkg/schema";
import type { CollectionRuntimeBuild } from "./collection-storage/build-runtime.js";
import type { CompileInput } from "./compile-input.js";
import type { DistData } from "./emit-dist-data.js";

export type DistIndexEntry = {
  readonly input: CompileInput;
  readonly data: DistData;
  readonly presentationCount?: number;
  /** True only once a Skill candidate has passed every publication check (Decision 2). */
  readonly hasSkill?: boolean;
};

export type DistIndexCollectionSummary = DistIndex["collections"][number];

/**
 * Projects one collection's portable index summary. Needs only that collection's own compiled
 * data — never another collection's — so it is safe to call while materializing a single
 * isolated Collection build, with no other Collection's data in memory.
 */
export function buildDistIndexEntry({
  input,
  data,
  presentationCount = 0,
  hasSkill = false,
}: DistIndexEntry): DistIndexCollectionSummary {
  return {
    collectionId: input.collection.id,
    routeKey: input.routeKey,
    name: data.collection.name,
    description: data.collection.description,
    // data.books 已经是 buildDistData() 按 Collection bookKeys/displayIndex 顺序排好的结果；
    // 这里只投影最小 portable 字段（含 displayIndex/colorToken），不重新读取策展 YAML。
    books: data.books.map((book) => ({
      bookKey: book.key,
      title: book.title,
      displayIndex: book.displayIndex,
      colorToken: book.colorToken,
    })),
    bookCount: data.books.length,
    presentationCount,
    crossBookEdgeCount: data.edges.filter((edge) => edge.crossBook).length,
    hasSkill,
  };
}

/**
 * Same projection as `buildDistIndexEntry`, but callers (activation paths) already hold explicit
 * `collectionId`/`routeKey` values that must win over whatever a compiled `CollectionRuntimeBuild`
 * would otherwise imply — e.g. a route rename in flight, where the effective route key differs
 * from what the freshly-compiled input still carries. `hasSkill` is always true here: every caller
 * of this helper only reaches it after a Skill has already been built as part of `runtime`.
 */
export function buildDistIndexSummaryFromRuntime(
  collectionId: string,
  routeKey: string,
  runtime: CollectionRuntimeBuild,
): DistIndexCollectionSummary {
  return {
    collectionId,
    routeKey,
    name: runtime.data.collection.name,
    description: runtime.data.collection.description,
    books: runtime.data.books.map((book) => ({
      bookKey: book.key,
      title: book.title,
      displayIndex: book.displayIndex,
      colorToken: book.colorToken,
    })),
    bookCount: runtime.data.books.length,
    presentationCount: runtime.presentationKeys.length,
    crossBookEdgeCount: runtime.data.edges.filter((edge) => edge.crossBook).length,
    hasSkill: true,
  };
}

/**
 * Aggregates already-computed per-collection summaries into the workspace index. Takes only the
 * summaries, never a collection's full compiled data, so building the whole-workspace index never
 * requires any one Collection's data to be in memory at the same time as another's.
 */
export function buildDistIndexFromSummaries(summaries: readonly DistIndexCollectionSummary[]): DistIndex {
  const collections = [...summaries].sort((left, right) =>
    left.routeKey < right.routeKey ? -1 : left.routeKey > right.routeKey ? 1 : 0,
  );
  return { schemaVersion: 1, collections };
}

/** D2 传入展示数量；未传时兼容没有视图的最小 fixture。 */
export function buildDistIndex(entries: readonly DistIndexEntry[]): DistIndex {
  return buildDistIndexFromSummaries(entries.map(buildDistIndexEntry));
}
