import type { Collection, ViewIndex } from "@bkg/schema";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, type LoaderFunctionArgs, Link, useLoaderData, useSearchParams } from "react-router-dom";
import { ExploreSurfaceHeader } from "../components/ExploreSurfaceHeader.js";
import { loadCollection, loadViewIndex } from "../data/runtime-data.js";
import {
  coveredNodeCount,
  exploreSurfaceStats,
  filterExploreEntries,
  groupExploreEntries,
  type ExploreCategory,
  type ExploreCategorySearchTerms,
} from "../explore/explore-index-model.js";
import { singleBookRedirectTarget } from "../explore/explore-routing.js";

export type ExploreIndexLoaderData =
  | { readonly kind: "redirect"; readonly targetPath: string }
  | { readonly kind: "index"; readonly routeKey: string; readonly collection: Collection; readonly viewIndex: ViewIndex };

export async function loader({ params, request }: LoaderFunctionArgs): Promise<ExploreIndexLoaderData> {
  const routeKey = params.routeKey!;
  const collection = await loadCollection(routeKey, request.signal);
  if (collection.routeKey !== routeKey) {
    throw new Error(`collection.json：routeKey 与 URL 不一致：${collection.routeKey} ≠ ${routeKey}`);
  }
  const singleBookTarget = singleBookRedirectTarget(collection);
  if (singleBookTarget) return { kind: "redirect", targetPath: singleBookTarget };
  const viewIndex = await loadViewIndex(routeKey, request.signal);
  if (viewIndex.routeKey !== routeKey) {
    throw new Error(`views/index.json：routeKey 与 URL 不一致：${viewIndex.routeKey} ≠ ${routeKey}`);
  }
  const collectionBooks = [...collection.bookKeys].sort();
  const indexBooks = viewIndex.books.map((book) => book.bookKey).sort();
  if (JSON.stringify(collectionBooks) !== JSON.stringify(indexBooks)) {
    throw new Error(`views/index.json：ViewIndex books 与 Collection ${routeKey} 的 bookKeys 不一致`);
  }
  return { kind: "index", routeKey, collection, viewIndex };
}

const categories: readonly ExploreCategory[] = ["question", "cross-book", "method"];

function parseSet(values: readonly string[], valid: ReadonlySet<string>): Set<string> {
  return new Set(values.filter((value) => valid.has(value)));
}

export function ExploreIndexPage() {
  const data = useLoaderData() as ExploreIndexLoaderData;
  if (data.kind === "redirect") return <Navigate to={data.targetPath} replace />;
  return <ExploreIndexContent data={data} />;
}

function ExploreIndexContent({ data }: { readonly data: Extract<ExploreIndexLoaderData, { readonly kind: "index" }> }) {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<ExploreCategory>>(new Set());

  const categoryLabels: Record<ExploreCategory, string> = {
    question: t("common:explore.questionExplorationLabel"),
    "cross-book": t("common:explore.crossBookTopicsLabel"),
    method: t("common:explore.methodPathsLabel"),
  };
  const categorySearchTerms: ExploreCategorySearchTerms = {
    question: [categoryLabels.question, "问题探索", "question exploration"],
    "cross-book": [categoryLabels["cross-book"], "跨书主题", "cross-book"],
    method: [categoryLabels.method, "方法路径", "method path"],
  };
  const validKinds = new Set<string>(categories);
  const validBooks = new Set(data.viewIndex.books.map((book) => book.bookKey));
  const rawKinds = searchParams.getAll("kind");
  const rawBooks = searchParams.getAll("book");
  const kinds = parseSet(rawKinds, validKinds) as Set<ExploreCategory>;
  const bookKeys = parseSet(rawBooks, validBooks);
  const query = searchParams.get("q") ?? "";
  const items = filterExploreEntries(data.viewIndex, { query, kinds, bookKeys }, categorySearchTerms);
  const grouped = groupExploreEntries(items);
  const bookByKey = new Map(data.viewIndex.books.map((book) => [book.bookKey, book]));
  const invalidParams = rawKinds.some((value) => !validKinds.has(value)) || rawBooks.some((value) => !validBooks.has(value));

  useEffect(() => {
    if (!invalidParams) return;
    const next = new URLSearchParams();
    if (query) next.set("q", query);
    for (const kind of kinds) next.append("kind", kind);
    for (const bookKey of bookKeys) next.append("book", bookKey);
    setSearchParams(next, { replace: true });
  }, [bookKeys, invalidParams, kinds, query, setSearchParams]);

  const updateFacet = (name: "kind" | "book", value: string, checked: boolean) => {
    const next = new URLSearchParams(searchParams);
    const current = new Set(next.getAll(name));
    if (checked) current.add(value); else current.delete(value);
    next.delete(name);
    for (const currentValue of current) next.append(name, currentValue);
    setSearchParams(next);
  };

  const reset = () => {
    setSearchParams(new URLSearchParams(), { replace: true });
    setExpanded(new Set());
    searchRef.current?.focus();
  };

  return (
    <div className="explore-index-page" data-testid="page-explore-index">
      <div className="explore-index-shell">
        <ExploreSurfaceHeader
          routeKey={data.routeKey}
          collectionTitle={data.collection.name}
          collectionDescription={data.collection.description}
          activeMode="topics"
          bookCount={data.viewIndex.books.length}
          {...exploreSurfaceStats(data.viewIndex)}
        />
        <div className="explore-index-filtered-summary" aria-live="polite">
          <span data-testid="explore-index-view-count">{items.length}</span>
          <span>{t("common:exploreIndex.viewCountLabel")}</span>
          <span aria-hidden="true">·</span>
          <span>{t("common:exploreIndex.coveragePrefix")}</span>
          <span data-testid="explore-index-covered-count">{coveredNodeCount(items)} / {data.viewIndex.totalNodeCount}</span>
          <span>{t("common:exploreIndex.coveredLabel")}</span>
        </div>
        <p className="explore-index-note">{t("common:exploreIndex.indexNote")}</p>

        <section className="explore-index-controls" aria-label={t("common:exploreIndex.filtersLabel")}>
          <label className="explore-index-search">
            <span className="explore-index-search-icon">{t("common:exploreIndex.searchLabel")}</span>
            <input
              ref={searchRef}
              value={query}
              placeholder={t("common:exploreIndex.searchPlaceholder")}
              onChange={(event) => {
                const next = new URLSearchParams(searchParams);
                if (event.target.value) next.set("q", event.target.value); else next.delete("q");
                setSearchParams(next);
              }}
            />
            {query ? <button type="button" className="explore-index-clear-search" onClick={() => { const next = new URLSearchParams(searchParams); next.delete("q"); setSearchParams(next); searchRef.current?.focus(); }} aria-label={t("common:exploreIndex.clearSearch")}>×</button> : null}
          </label>
          <div className="explore-index-facets">
            <div className="explore-index-facet-group" role="group" aria-label={t("common:exploreIndex.kindFilterAriaLabel")}>
              <span className="explore-index-facet-label">{t("common:exploreIndex.kindFilterLabel")}</span>
              <div className="explore-index-facet-options">
                {categories.map((category) => (
                  <label key={category} className={`explore-index-chip explore-index-chip--${category}`}>
                    <input type="checkbox" checked={kinds.has(category)} onChange={(event) => updateFacet("kind", category, event.target.checked)} />
                    <span>{categoryLabels[category]}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="explore-index-facet-group" role="group" aria-label={t("common:exploreIndex.bookFilterAriaLabel")}>
              <span className="explore-index-facet-label">{t("common:exploreIndex.bookFilterLabel")}</span>
              <div className="explore-index-facet-options">
                {data.viewIndex.books.map((book) => (
                  <label key={book.bookKey} className="explore-index-chip explore-index-chip--book">
                    <input type="checkbox" checked={bookKeys.has(book.bookKey)} onChange={(event) => updateFacet("book", book.bookKey, event.target.checked)} />
                    <i className={`book-index book-index--${((book.displayIndex - 1) % 6) + 1}`} aria-hidden="true">{book.displayIndex}</i>
                    <span>{book.title}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="explore-index-resultbar">
            <span role="status"><b>{items.length}</b> {t("common:exploreIndex.resultViewCountLabel")}</span>
            <button type="button" className="explore-index-reset" onClick={reset}>{t("common:exploreIndex.resetFilters")}</button>
          </div>
        </section>

        {items.length === 0 ? (
          <section className="explore-index-empty" aria-live="polite">
            <span className="explore-index-empty-mark" aria-hidden="true">∅</span>
            <h2>{t("common:exploreIndex.emptyTitle")}</h2>
            <p>{t("common:exploreIndex.emptyDescription")}</p>
            <button type="button" onClick={reset}>{t("common:exploreIndex.resetFilters")}</button>
          </section>
        ) : (
          <div className="explore-index-categories">
            {categories.map((category) => {
              const categoryItems = grouped[category];
              if (categoryItems.length === 0) return null;
              const isExpanded = expanded.has(category);
              const visible = isExpanded ? categoryItems : categoryItems.slice(0, 5);
              return (
                <section className={`explore-index-category explore-index-category--${category}`} key={category}>
                  <div className="explore-index-category-heading">
                    <h2>{categoryLabels[category]}</h2>
                    <span>{categoryItems.length} {t("common:exploreIndex.categoryCountSuffix")}</span>
                  </div>
                  <div className="explore-index-list">
                    {visible.map((item, itemIndex) => (
                      <Link className="explore-topic-row" to={item.href} key={item.key}>
                        <span className="explore-topic-row-number" aria-hidden="true">{String(itemIndex + 1).padStart(3, "0")}</span>
                        <span className="explore-topic-row-main">
                          <strong>{item.title}</strong>
                          <span className="explore-topic-row-conclusion">{item.conclusion ?? item.reason}</span>
                        </span>
                        <span className="explore-topic-row-books" aria-label={item.bookTitles.join("、")}>
                          {item.bookKeys.map((bookKey) => {
                            const book = bookByKey.get(bookKey);
                            return book ? <i className={`book-index book-index--${((book.displayIndex - 1) % 6) + 1}`} key={bookKey} title={book.title}>{book.displayIndex}</i> : null;
                          })}
                        </span>
                        <span className="explore-topic-row-nodes">{item.nodeCount} {t("common:exploreIndex.nodesShort")}</span>
                      </Link>
                    ))}
                  </div>
                  {categoryItems.length > 5 ? <button type="button" className="explore-index-expand" onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(category)) next.delete(category); else next.add(category); return next; })}>{isExpanded ? t("common:exploreIndex.collapse") : t("common:exploreIndex.expandMore", { count: categoryItems.length - 5 })}</button> : null}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
