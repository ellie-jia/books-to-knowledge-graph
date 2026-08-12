import type { Collection, ViewIndex } from "@bkg/schema";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, type LoaderFunctionArgs, Link, useLoaderData, useSearchParams } from "react-router-dom";
import { ExploreModeSwitch } from "../components/ExploreModeSwitch.js";
import { loadCollection, loadViewIndex } from "../data/runtime-data.js";
import {
  coveredNodeCount,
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
        <ExploreModeSwitch routeKey={data.routeKey} />
        <header className="explore-index-hero">
          <p className="explore-index-kicker">{t("common:exploreIndex.eyebrow")}</p>
          <h1>{t("common:exploreIndex.heading")}</h1>
          <p className="explore-index-intro">{t("common:exploreIndex.description")}</p>
          <div className="explore-index-total">
            <span className="explore-index-total-number" data-testid="explore-index-view-count">{items.length}</span>
            <span>{t("common:exploreIndex.viewCountLabel")}</span>
            <span className="explore-index-total-divider">/</span>
            <span className="explore-index-total-number" data-testid="explore-index-covered-count">{coveredNodeCount(items)} / {data.viewIndex.totalNodeCount}</span>
            <span>{t("common:exploreIndex.coveredLabel")}</span>
          </div>
        </header>

        <section className="explore-index-controls" aria-label={t("common:exploreIndex.filtersLabel")}>
          <label className="explore-index-search">
            <span className="visually-hidden">{t("common:exploreIndex.searchLabel")}</span>
            <span className="explore-index-search-icon" aria-hidden="true">⌕</span>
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
            <fieldset>
              <legend>{t("common:exploreIndex.kindFilterLabel")}</legend>
              {categories.map((category) => (
                <label key={category} className={`explore-index-chip explore-index-chip--${category}`}>
                  <input type="checkbox" checked={kinds.has(category)} onChange={(event) => updateFacet("kind", category, event.target.checked)} />
                  <span>{categoryLabels[category]}</span>
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>{t("common:exploreIndex.bookFilterLabel")}</legend>
              {data.viewIndex.books.map((book) => (
                <label key={book.bookKey} className="explore-index-chip explore-index-chip--book">
                  <input type="checkbox" checked={bookKeys.has(book.bookKey)} onChange={(event) => updateFacet("book", book.bookKey, event.target.checked)} />
                  <span>{book.title}</span>
                </label>
              ))}
            </fieldset>
            {query || kinds.size > 0 || bookKeys.size > 0 ? <button type="button" className="explore-index-reset" onClick={reset}>{t("common:exploreIndex.resetFilters")}</button> : null}
          </div>
        </section>

        <p className="explore-index-results" role="status">{t("common:exploreIndex.resultCount", { count: items.length })}</p>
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
              const remaining = categoryItems.length - visible.length;
              return (
                <section className={`explore-index-category explore-index-category--${category}`} key={category}>
                  <div className="explore-index-category-heading">
                    <div>
                      <p className="explore-index-category-index">0{categories.indexOf(category) + 1}</p>
                      <h2>{categoryLabels[category]}</h2>
                    </div>
                    <span>{categoryItems.length}</span>
                  </div>
                  <div className="explore-index-list">
                    {visible.map((item) => (
                      <Link className="explore-index-card" to={item.href} key={item.key}>
                        <span className="explore-index-card-topline"><span>{item.bookTitles.join(" · ")}</span><span>{item.nodeCount} {t("common:exploreIndex.nodesShort")}</span></span>
                        <strong>{item.title}</strong>
                        <span className="explore-index-card-conclusion">{item.conclusion}</span>
                        <span className="explore-index-card-reason">{item.reason}</span>
                        <span className="explore-index-card-arrow" aria-hidden="true">↗</span>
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
