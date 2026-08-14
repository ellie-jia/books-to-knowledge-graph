import type { BookRuntime, Collection, KnowledgeNode } from "@bkg/schema";
import { semanticRelationTypeSchema, type SemanticRelationType } from "@bkg/schema/src/primitives.js";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, type LoaderFunctionArgs, useLoaderData, useSearchParams } from "react-router-dom";
import { ConnectionCatalogCard } from "../connections/ConnectionCatalogCard.js";
import {
  collectFilterOptions,
  filterConnections,
  validateConnectionCatalog,
  type ConnectionCatalogEntry,
} from "../connections/connection-catalog-model.js";
import { loadBook, loadCollection, loadEdges, loadNodes, loadOverview } from "../data/runtime-data.js";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { relationTypeLabel } from "../i18n/relation-label.js";

export type ConnectionCatalogLoaderData =
  | { readonly kind: "redirect"; readonly targetPath: string }
  | {
      readonly kind: "dataset";
      readonly routeKey: string;
      readonly collection: Collection;
      readonly books: readonly BookRuntime[];
      readonly nodes: readonly KnowledgeNode[];
      readonly connections: readonly ConnectionCatalogEntry[];
    };

/**
 * 连接目录（规格 Task 12）。单书 Collection 没有第二套探索入口，直接 replace 到它自己的
 * Book Map。目录条目直接来自 `overview.connections`（Compiler 已策展），只做referential
 * 校验，从不自行扫描全量 edges.json 生成条目。
 */
export async function loader({ params, request }: LoaderFunctionArgs): Promise<ConnectionCatalogLoaderData> {
  const routeKey = params.routeKey!;
  const signal = request.signal;

  const collection = await loadCollection(routeKey, signal);
  if (collection.bookKeys.length === 1) {
    return {
      kind: "redirect",
      targetPath: `/collections/${encodeURIComponent(routeKey)}/books/${encodeURIComponent(collection.bookKeys[0]!)}`,
    };
  }

  const [overview, nodes, edges, books] = await Promise.all([
    loadOverview(routeKey, signal),
    loadNodes(routeKey, signal),
    loadEdges(routeKey, signal),
    Promise.all(collection.bookKeys.map((bookKey) => loadBook(bookKey, signal))),
  ]);

  validateConnectionCatalog(overview.connections, {
    nodeIds: new Set(nodes.map((node) => node.id)),
    edgeIds: new Set(edges.map((edge) => edge.id)),
    bookKeys: new Set(collection.bookKeys),
  });

  return { kind: "dataset", routeKey, collection, books, nodes, connections: overview.connections };
}

/** Rebuilds `type=`/`book=` as sorted, deduplicated, schema/membership-valid values. */
function normalizedFilterParams(previous: URLSearchParams, validBookKeys: ReadonlySet<string>): URLSearchParams {
  const types = [
    ...new Set(previous.getAll("type").filter((value) => semanticRelationTypeSchema.safeParse(value).success)),
  ].sort();
  const books = [...new Set(previous.getAll("book").filter((value) => validBookKeys.has(value)))].sort();
  const next = new URLSearchParams(previous);
  next.delete("type");
  next.delete("book");
  for (const type of types) next.append("type", type);
  for (const book of books) next.append("book", book);
  return next;
}

export function ConnectionCatalogPage() {
  const { t } = useTranslation();
  const data = useLoaderData() as ConnectionCatalogLoaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const nodeById = useMemo(
    () => (data.kind === "dataset" ? new Map(data.nodes.map((node) => [node.id, node])) : new Map<string, KnowledgeNode>()),
    [data],
  );
  const bookByKey = useMemo(
    () => (data.kind === "dataset" ? new Map(data.books.map((book) => [book.key, book])) : new Map<string, BookRuntime>()),
    [data],
  );
  const validBookKeys = useMemo(
    () => (data.kind === "dataset" ? new Set(data.collection.bookKeys) : new Set<string>()),
    [data],
  );
  const options = useMemo(
    () => (data.kind === "dataset" ? collectFilterOptions(data.connections) : { types: [], bookKeys: [] }),
    [data],
  );

  const rawTypes = searchParams.getAll("type");
  const rawBooks = searchParams.getAll("book");
  const selectedTypes = new Set(
    rawTypes.filter((value): value is SemanticRelationType => semanticRelationTypeSchema.safeParse(value).success),
  );
  const selectedBooks = new Set(rawBooks.filter((value) => validBookKeys.has(value)));
  const hasInvalidParams = rawTypes.length !== selectedTypes.size || rawBooks.length !== selectedBooks.size;

  // 无效值（不认识的 type、不属于本 Collection 的 book）一律 replace 清除，不产生可回退的
  // 历史记录，也不让筛选静默匹配不到任何东西却看起来像是用户自己选的。
  useEffect(() => {
    if (!hasInvalidParams) return;
    setSearchParams((previous) => normalizedFilterParams(previous, validBookKeys), { replace: true });
  }, [hasInvalidParams, validBookKeys, setSearchParams]);

  // 每次切换用 push，使 Back 能够逐步恢复上一次筛选状态。
  function toggleFilterValue(key: "type" | "book", value: string): void {
    setSearchParams((previous) => {
      const current = new Set(previous.getAll(key));
      if (current.has(value)) current.delete(value);
      else current.add(value);
      const next = new URLSearchParams(previous);
      next.delete(key);
      for (const entry of [...current].sort()) next.append(key, entry);
      return next;
    });
  }

  function clearFilters(): void {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("type");
      next.delete("book");
      return next;
    });
  }

  if (data.kind === "redirect") return <Navigate to={data.targetPath} replace />;

  const filtered = filterConnections(data.connections, { types: selectedTypes, bookKeys: selectedBooks });
  const hasAnyConnections = data.connections.length > 0;
  const showFilterControls = hasAnyConnections && (isDesktop || filtersOpen);

  return (
    <div data-testid="page-connections">
      <h1>{t("common:connectionCatalog.heading")}</h1>

      {hasAnyConnections && !isDesktop ? (
        <button type="button" className="connection-catalog-toggle" onClick={() => setFiltersOpen((value) => !value)}>
          {t("common:connectionCatalog.toggleFilters")}
        </button>
      ) : null}

      {showFilterControls ? (
        <div className="connection-catalog-filters">
          <fieldset className="connection-catalog-filter-group">
            <legend>{t("common:connectionCatalog.filterTypeLegend")}</legend>
            {options.types.map((type) => (
              <label key={type}>
                <input type="checkbox" checked={selectedTypes.has(type)} onChange={() => toggleFilterValue("type", type)} />
                {relationTypeLabel(type, t)}
              </label>
            ))}
          </fieldset>
          <fieldset className="connection-catalog-filter-group">
            <legend>{t("common:connectionCatalog.filterBookLegend")}</legend>
            {options.bookKeys.map((bookKey) => (
              <label key={bookKey}>
                <input
                  type="checkbox"
                  checked={selectedBooks.has(bookKey)}
                  onChange={() => toggleFilterValue("book", bookKey)}
                />
                {bookByKey.get(bookKey)?.title ?? bookKey}
              </label>
            ))}
          </fieldset>
          <button type="button" onClick={clearFilters}>
            {t("common:connectionCatalog.clearFilters")}
          </button>
        </div>
      ) : null}

      {!hasAnyConnections ? (
        <>
          <p data-testid="connection-catalog-empty">{t("common:connectionCatalog.noConnections")}</p>
          <ul className="book-summary-list">
            {data.books.map((book) => <CatalogBookLink key={book.key} book={book} routeKey={data.routeKey} />)}
          </ul>
        </>
      ) : filtered.length === 0 ? (
        <p data-testid="connection-catalog-no-matches">{t("common:connectionCatalog.noMatches")}</p>
      ) : (
        <ul className="connection-catalog-list" data-testid="connection-catalog-list">
          {filtered.map((connection) => (
            <ConnectionCatalogCard
              key={connection.connectionKey}
              connection={connection}
              bookByKey={bookByKey}
              nodeById={nodeById}
              routeKey={data.routeKey}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function CatalogBookLink({
  book,
  routeKey,
}: {
  readonly book: BookRuntime;
  readonly routeKey: string;
}) {
  const { t } = useTranslation();
  return (
    <li className="book-summary-card-item" data-testid="book-summary-card-item">
      <Link className={`book-summary-card book-summary-card--${book.colorToken}`} to={`/collections/${routeKey}/books/${encodeURIComponent(book.key)}`}>
        <span className={`book-summary-label book-summary-label--${book.colorToken}`} data-testid={`book-summary-label-${book.key}`}>
          {t("common:collectionOverview.bookLabel", { index: book.displayIndex })}
        </span>
        <h3 data-testid="book-summary-title">{book.title}</h3>
        <p data-testid="book-summary-focus">{book.focusSummary}</p>
        <p data-testid="book-summary-node-count">{t("common:collectionOverview.bookNodeCount", { count: book.nodeIds.length })}</p>
        <span className="visually-hidden">{t("common:collectionOverview.viewBookMap")}</span>
      </Link>
    </li>
  );
}
