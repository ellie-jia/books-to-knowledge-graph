import type { DistIndex } from "@bkg/schema";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { type LoaderFunctionArgs, useLoaderData, useSearchParams } from "react-router-dom";
import { filterAndSortCollections, parseCollectionListQuery } from "../collections/collection-list-model.js";
import { CollectionCard } from "../components/CollectionCard.js";
import { loadDistIndex } from "../data/runtime-data.js";

export type CollectionListLoaderData = { readonly index: DistIndex };

let indexCache: { readonly fetch: typeof globalThis.fetch; readonly promise: Promise<DistIndex> } | null = null;

export async function loader({ request }: LoaderFunctionArgs): Promise<CollectionListLoaderData> {
  const fetcher = globalThis.fetch;
  if (indexCache?.fetch !== fetcher) {
    const promise = loadDistIndex(request.signal);
    indexCache = { fetch: fetcher, promise };
    void promise.catch(() => {
      if (indexCache?.promise === promise) indexCache = null;
    });
  }
  const index = await indexCache!.promise;
  return { index };
}

/**
 * 页面只读取 `/data/index.json` 一次；卡片显示的 description/书名都已经在 index 里，
 * 不为列表 fan-out 请求任何 collection.json 或 book runtime（规格 §6.1）。
 */
export function CollectionListPage() {
  const { t, i18n } = useTranslation();
  const { index } = useLoaderData() as CollectionListLoaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const rawSearch = searchParams.toString();
  const query = useMemo(() => parseCollectionListQuery(searchParams), [rawSearch, searchParams]);
  const [searchText, setSearchText] = useState(query.q);
  const visibleQuery = useMemo(
    () => ({ ...query, q: searchText.trim() }),
    [query, searchText],
  );
  const collator = useMemo(
    () => new Intl.Collator(i18n.resolvedLanguage ?? i18n.language),
    [i18n.language, i18n.resolvedLanguage],
  );
  const collections = useMemo(
    () => filterAndSortCollections(index.collections, visibleQuery, collator),
    [collator, index.collections, visibleQuery],
  );
  const totals = useMemo(
    () =>
      collections.reduce(
        (summary, collection) => ({
          books: summary.books + collection.bookCount,
          connections: summary.connections + collection.crossBookEdgeCount,
        }),
        { books: 0, connections: 0 },
      ),
    [collections],
  );

  useEffect(() => {
    const canonical = new URLSearchParams(searchParams);
    if (query.q) canonical.set("q", query.q);
    else canonical.delete("q");
    if (query.sort === "name") canonical.delete("sort");
    else canonical.set("sort", query.sort);

    if (canonical.toString() !== rawSearch) {
      setSearchParams(canonical, { replace: true });
    }
  }, [query.q, query.sort, rawSearch, searchParams, setSearchParams]);

  return (
    <div className="collection-list-page" data-testid="page-collection-list">
      <header className="collection-list-header">
        <p className="collection-list-eyebrow">{t("common:collectionList.eyebrow")}</p>
        <h1>{t("common:collectionList.title")}</h1>
        <p className="collection-list-lede">{t("common:collectionList.lede")}</p>
      </header>

      <div className="collection-list-tools" role="search">
        <div className="field">
          <label htmlFor="collection-search">{t("common:collectionList.searchLabel")}</label>
          <input
            id="collection-search"
            type="search"
            value={searchText}
            placeholder={t("common:collectionList.searchPlaceholder")}
            onChange={(event) => {
              setSearchText(event.target.value);
              const next = new URLSearchParams(searchParams);
              if (event.target.value.trim().length === 0) next.delete("q");
              else next.set("q", event.target.value);
              setSearchParams(next, { replace: true, flushSync: true });
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="collection-sort">{t("common:collectionList.sortLabel")}</label>
          <select
            id="collection-sort"
            value={query.sort}
            onChange={(event) => {
              const next = new URLSearchParams(searchParams);
              if (event.target.value === "name") next.delete("sort");
              else next.set("sort", event.target.value);
              setSearchParams(next);
            }}
          >
            <option value="name">{t("common:collectionList.sortName")}</option>
            <option value="relations">{t("common:collectionList.sortRelations")}</option>
            <option value="books">{t("common:collectionList.sortBooks")}</option>
          </select>
        </div>
      </div>

      {/* 探索索引的等价位置用了 aria-live，这里没有——同一种交互（输入→筛选→计数变化）
          在一个页面会播报、另一个页面完全静默。 */}
      <p className="collection-list-tally" aria-live="polite">
        {t("common:collectionList.resultSummary", {
          collections: collections.length,
          books: totals.books,
          connections: totals.connections,
        })}
      </p>

      <ul className="collection-list" data-testid="collection-list">
        {index.collections.length === 0 ? (
          <li className="collection-list-empty collection-list-empty--published" data-testid="collection-list-published-empty">
            <h2>{t("common:collectionList.emptyTitle")}</h2>
            <p>{t("common:collectionList.emptyDescription")}</p>
          </li>
        ) : collections.length > 0 ? (
          collections.map((collection) => <CollectionCard key={collection.routeKey} collection={collection} />)
        ) : (
          <li className="collection-list-empty collection-list-empty--filtered" data-testid="collection-list-filtered-empty" aria-live="polite">
            <h2>{t("common:collectionList.filteredEmptyTitle")}</h2>
            <p>{t("common:collectionList.filteredEmptyDescription")}</p>
          </li>
        )}
      </ul>
    </div>
  );
}
