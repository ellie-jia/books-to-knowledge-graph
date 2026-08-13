import type { KnowledgeEdgeType, ViewIndex } from "@bkg/schema";

export type ExploreCategory = "question" | "cross-book" | "method";

export type ExploreCategorySearchTerms = Readonly<Record<ExploreCategory, readonly string[]>>;

export type ExploreIndexFilters = {
  readonly query: string;
  readonly kinds: ReadonlySet<ExploreCategory>;
  readonly bookKeys: ReadonlySet<string>;
};

export type ExploreIndexItem = {
  readonly key: string;
  readonly category: ExploreCategory;
  readonly title: string;
  readonly conclusion: string;
  readonly reason: string;
  readonly bookKeys: readonly string[];
  readonly bookTitles: readonly string[];
  readonly nodeIds: readonly string[];
  readonly nodeCount: number;
  readonly relationTypes: readonly KnowledgeEdgeType[];
  readonly priority: number;
  readonly href: string;
};

export type ExploreSurfaceStats = {
  readonly topicViewCount: number;
  readonly coveredNodeCount: number;
  readonly totalNodeCount: number;
};

const CATEGORY_BY_KIND: Readonly<Record<string, ExploreCategory | null>> = {
  "full-graph": null,
  "common-question": "question",
  layered: "cross-book",
  "multi-perspective": "question",
  "local-bridge": "cross-book",
};

function normalize(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase();
}

export function exploreEntryKey(entry: ViewIndex["entries"][number]): string {
  return entry.type === "canvas"
    ? `canvas:${entry.presetKey}`
    : `method-chain:${entry.viewKey}`;
}

export function classifyExploreEntry(entry: ViewIndex["entries"][number]): ExploreCategory | null {
  if (entry.type === "method-chain") return "method";
  return CATEGORY_BY_KIND[entry.kind ?? ""] ?? null;
}

export function exploreEntryHref(routeKey: string, entry: ViewIndex["entries"][number]): string {
  const base = `/collections/${encodeURIComponent(routeKey)}/explore`;
  return entry.type === "canvas"
    ? `${base}/knowledge-canvas?preset=${encodeURIComponent(entry.presetKey!)}`
    : `${base}/${encodeURIComponent(entry.viewKey)}`;
}

function toItem(
  routeKey: string,
  entry: ViewIndex["entries"][number],
  bookTitles: ReadonlyMap<string, string>,
  category: ExploreCategory,
): ExploreIndexItem {
  return {
    key: exploreEntryKey(entry),
    category,
    title: entry.title,
    conclusion: entry.conclusion!,
    reason: entry.reason,
    bookKeys: entry.bookKeys,
    bookTitles: entry.bookKeys.map((bookKey) => bookTitles.get(bookKey) ?? bookKey),
    nodeIds: entry.nodeIds,
    nodeCount: entry.nodeCount,
    relationTypes: entry.relationTypes,
    priority: entry.priority,
    href: exploreEntryHref(routeKey, entry),
  };
}

export function filterExploreEntries(
  index: ViewIndex,
  filters: ExploreIndexFilters,
  categorySearchTerms: ExploreCategorySearchTerms,
): readonly ExploreIndexItem[] {
  const query = normalize(filters.query);
  const bookTitles = new Map(index.books.map((book) => [book.bookKey, book.title]));
  return index.entries
    .map((entry) => {
      const category = classifyExploreEntry(entry);
      return category === null ? null : toItem(index.routeKey, entry, bookTitles, category);
    })
    .filter((item): item is ExploreIndexItem => item !== null)
    .filter((item) => {
      const queryText = normalize([
        item.title,
        item.conclusion,
        item.reason,
        ...item.bookTitles,
        ...categorySearchTerms[item.category],
      ].join(" "));
      const matchesQuery = query.length === 0 || queryText.includes(query);
      const matchesKinds = filters.kinds.size === 0 || filters.kinds.has(item.category);
      const matchesBooks = filters.bookKeys.size === 0 || item.bookKeys.some((bookKey) => filters.bookKeys.has(bookKey));
      return matchesQuery && matchesKinds && matchesBooks;
    })
    .sort((left, right) => left.priority - right.priority || left.key.localeCompare(right.key));
}

export function groupExploreEntries(
  items: readonly ExploreIndexItem[],
): Readonly<Record<ExploreCategory, readonly ExploreIndexItem[]>> {
  return {
    question: items.filter((item) => item.category === "question"),
    "cross-book": items.filter((item) => item.category === "cross-book"),
    method: items.filter((item) => item.category === "method"),
  };
}

export function coveredNodeCount(items: readonly ExploreIndexItem[]): number {
  return new Set(items.flatMap((item) => item.nodeIds)).size;
}

export function exploreSurfaceStats(index: ViewIndex): ExploreSurfaceStats {
  const topicEntries = index.entries.filter((entry) => classifyExploreEntry(entry) !== null);
  return {
    topicViewCount: topicEntries.length,
    coveredNodeCount: new Set(topicEntries.flatMap((entry) => entry.nodeIds)).size,
    totalNodeCount: index.totalNodeCount,
  };
}
