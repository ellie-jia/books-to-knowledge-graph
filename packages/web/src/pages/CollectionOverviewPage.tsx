import type { BookRuntime, Collection, CollectionOverview, KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { Link, type LoaderFunctionArgs, redirect, useLoaderData } from "react-router-dom";
import { BookSummaryCard } from "../components/BookSummaryCard.js";
import { ConnectionSummaryCard } from "../components/ConnectionSummaryCard.js";
import { PageStatus } from "../components/PageStatus.js";
import { ThemeCoverage, type ThemeCoverageEntry, type ThemeCoverageGroup } from "../components/ThemeCoverage.js";
import { loadBook, loadCollection, loadDistIndex, loadEdges, loadNodes, loadOverview } from "../data/runtime-data.js";

export type CollectionOverviewLoaderData = {
  readonly collection: Collection;
  readonly overview: CollectionOverview;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly books: readonly BookRuntime[];
  readonly hasSkill: boolean;
};

const RECOMMENDED_CONNECTION_LIMIT = 3;

export async function loader({ params, request }: LoaderFunctionArgs): Promise<CollectionOverviewLoaderData | Response> {
  const routeKey = params.routeKey!;
  const signal = request.signal;

  const [collection, overview, nodes, edges, distIndex] = await Promise.all([
    loadCollection(routeKey, signal),
    loadOverview(routeKey, signal),
    loadNodes(routeKey, signal),
    loadEdges(routeKey, signal),
    loadDistIndex(signal),
  ]);

  // 单书 Collection 从列表流直接进入单书地图；本页面组件只处理多书 Collection。承接手写/
  // 旧书签 URL 时仍要能落到正确的单书页面（规格 §6.2 决定六）。
  if (collection.bookKeys.length === 1) {
    return redirect(`/collections/${routeKey}/books/${collection.bookKeys[0]}`);
  }

  const books = await Promise.all(collection.bookKeys.map((bookKey) => loadBook(bookKey, signal)));

  const nodeIds = new Set(nodes.map((node) => node.id));
  const edgeIds = new Set(edges.map((edge) => edge.id));
  const bookKeys = new Set(collection.bookKeys);

  for (const theme of overview.themeCoverage) {
    for (const nodeId of theme.nodeIds) {
      if (!nodeIds.has(nodeId)) {
        throw new Error(`Collection 概览的主题覆盖引用了不存在的节点：${theme.bookKey}/${theme.key}`);
      }
    }
  }
  for (const connection of overview.connections) {
    if (!edgeIds.has(connection.edgeId)) {
      throw new Error(`Collection 概览的连接引用了不存在的边：${connection.connectionKey}`);
    }
    for (const nodeId of connection.nodeIds) {
      if (!nodeIds.has(nodeId)) {
        throw new Error(`Collection 概览的连接引用了不存在的节点：${connection.connectionKey}`);
      }
    }
    for (const bookKey of connection.bookKeys) {
      if (!bookKeys.has(bookKey)) {
        throw new Error(`Collection 概览的连接引用了不属于本 Collection 的书籍：${connection.connectionKey}`);
      }
    }
  }

  const hasSkill = distIndex.collections.find((entry) => entry.routeKey === routeKey)?.hasSkill ?? false;

  return { collection, overview, nodes, edges, books, hasSkill };
}

function groupThemeCoverage(
  overview: CollectionOverview,
  books: readonly BookRuntime[],
): ThemeCoverageGroup[] {
  const bookByKey = new Map(books.map((book) => [book.key, book]));
  const entriesByTitle = new Map<string, readonly ThemeCoverageEntry[]>();
  for (const theme of overview.themeCoverage) {
    const book = bookByKey.get(theme.bookKey);
    if (!book) continue;
    const entry: ThemeCoverageEntry = { bookKey: book.key, displayIndex: book.displayIndex, nodeCount: theme.nodeCount };
    const existing = entriesByTitle.get(theme.title);
    entriesByTitle.set(theme.title, existing ? [...existing, entry] : [entry]);
  }
  return [...entriesByTitle.entries()].map(([title, entries]) => ({ title, entries }));
}

/** Collection 概览：书籍卡、主题覆盖、推荐连接卡；诚实反映 degraded 与无可靠关联状态（规格 §6.2）。 */
export function CollectionOverviewPage() {
  const { t } = useTranslation();
  const { collection, overview, books, hasSkill } = useLoaderData() as CollectionOverviewLoaderData;

  const connectionsByKey = new Map(overview.connections.map((connection) => [connection.connectionKey, connection]));
  const bookByKey = new Map(books.map((book) => [book.key, book]));
  const recommended = overview.recommendedConnectionKeys
    .slice(0, RECOMMENDED_CONNECTION_LIMIT)
    .map((key) => connectionsByKey.get(key))
    .filter((connection): connection is NonNullable<typeof connection> => connection !== undefined);

  const themeGroups = groupThemeCoverage(overview, books);

  return (
    <div data-testid="page-overview">
      <h1>{collection.name}</h1>
      <p data-testid="collection-description">{collection.description}</p>
      <div className="collection-overview-actions">
        {hasSkill ? (
          <Link to={`/collections/${encodeURIComponent(collection.routeKey)}/skill`}>
            {t("common:collectionOverview.browseSkill")}
          </Link>
        ) : null}
        <Link to={`/collections/${encodeURIComponent(collection.routeKey)}/graph`}>
          {t("common:collectionOverview.showKnowledgeGraph")}
        </Link>
        <Link to={`/collections/${encodeURIComponent(collection.routeKey)}/connections`}>
          {t("common:collectionOverview.viewAllConnections")}
        </Link>
      </div>

      {collection.sourceMaintenanceStatus ? (
        <PageStatus
          variant="error"
          title={t(`common:${collection.sourceMaintenanceStatus.messageKey}`, {
            count: collection.sourceMaintenanceStatus.isolatedNodeCount,
          })}
        />
      ) : null}

      <h2>{t("common:collectionOverview.booksHeading")}</h2>
      <ul className="book-summary-list" data-testid="book-summary-list">
        {collection.bookKeys.map((bookKey) => {
          const book = bookByKey.get(bookKey);
          return book ? (
            <BookSummaryCard key={bookKey} book={book} routeKey={collection.routeKey} showFullTitle />
          ) : null;
        })}
      </ul>

      {themeGroups.length > 0 ? (
        <>
          <h2>{t("common:collectionOverview.themeCoverageHeading")}</h2>
          <ThemeCoverage groups={themeGroups} />
        </>
      ) : null}

      <h2>{t("common:collectionOverview.connectionsHeading")}</h2>
      {overview.connections.length === 0 ? (
        <p data-testid="no-reliable-connections">{t("common:collectionOverview.noReliableConnections")}</p>
      ) : recommended.length > 0 ? (
        <ul className="connection-summary-list" data-testid="connection-summary-list">
          {recommended.map((connection) => (
            <ConnectionSummaryCard
              key={connection.connectionKey}
              connection={connection}
              books={bookByKey}
              routeKey={collection.routeKey}
            />
          ))}
        </ul>
      ) : (
        <p data-testid="connections-unrecommended-total">
          {t("common:collectionOverview.connectionsAwaitingDirectory", { count: overview.connections.length })}
        </p>
      )}
    </div>
  );
}
