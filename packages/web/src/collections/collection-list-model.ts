import type { DistIndex } from "@bkg/schema";

export type CollectionListSort = "name" | "relations" | "books";
export type CollectionListQuery = { readonly q: string; readonly sort: CollectionListSort };

type Entry = DistIndex["collections"][number];

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

function queryTokens(value: string): readonly string[] {
  const normalized = normalize(value);
  return normalized.length === 0 ? [] : normalized.split(" ");
}

function compareRouteKey(left: Entry, right: Entry): number {
  return left.routeKey < right.routeKey ? -1 : left.routeKey > right.routeKey ? 1 : 0;
}

export function parseCollectionListQuery(params: URLSearchParams): CollectionListQuery {
  const q = normalize(params.get("q") ?? "");
  const candidate = params.get("sort");
  return { q, sort: candidate === "relations" || candidate === "books" ? candidate : "name" };
}

export function filterAndSortCollections(
  collections: readonly Entry[],
  query: CollectionListQuery,
  collator: Intl.Collator,
): Entry[] {
  const tokens = queryTokens(query.q);
  const filtered = collections.filter((entry) => {
    if (tokens.length === 0) return true;
    const haystack = normalize([entry.name, entry.description, ...entry.books.map((book) => book.title)].join(" "));
    return tokens.every((token) => haystack.includes(token));
  });
  const compareNameThenKey = (left: Entry, right: Entry): number =>
    collator.compare(left.name, right.name) || compareRouteKey(left, right);
  return [...filtered].sort((left, right) => {
    if (query.sort === "relations") return right.crossBookEdgeCount - left.crossBookEdgeCount || compareNameThenKey(left, right);
    if (query.sort === "books") return right.bookCount - left.bookCount || compareNameThenKey(left, right);
    return compareNameThenKey(left, right);
  });
}
