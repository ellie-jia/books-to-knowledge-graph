import type { BookRuntime, KnowledgeNode } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { exploreHref } from "../explore/explore-routing.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import type { ConnectionCatalogEntry } from "./connection-catalog-model.js";

export type ConnectionCatalogCardProps = {
  readonly connection: ConnectionCatalogEntry;
  readonly bookByKey: ReadonlyMap<string, BookRuntime>;
  readonly nodeById: ReadonlyMap<string, KnowledgeNode>;
  readonly routeKey: string;
};

/**
 * 目录卡片是 `ConnectionSummaryCard`（概览推荐卡）的姊妹组件，不是它的变体：目录额外显示
 * 两端节点标题，概览卡刻意保持精简——两者独立维护，只共享 `exploreHref` 这一段无风险的纯
 * URL 逻辑（规格 Task 12「每张卡显示...两端节点」）。
 */
export function ConnectionCatalogCard({ connection, bookByKey, nodeById, routeKey }: ConnectionCatalogCardProps) {
  const { t } = useTranslation();
  const relationLabel = relationTypeLabel(connection.type, t);
  const bookTitles = connection.bookKeys.map((bookKey) => bookByKey.get(bookKey)?.title ?? bookKey);
  const nodeTitles = connection.nodeIds.map((nodeId) => nodeById.get(nodeId)?.title ?? nodeId);
  const accessibleName = t("relations:connectionAccessibleName", {
    title: connection.title,
    relation: relationLabel,
    bookA: bookTitles[0],
    bookB: bookTitles[1],
    explanation: connection.explanation,
  });

  return (
    <li className="connection-catalog-card" data-testid="connection-catalog-card">
      <p className="connection-catalog-title" data-testid="connection-catalog-title">
        {connection.title}
      </p>
      <p data-testid="connection-catalog-nodes">
        {t("common:connectionCatalog.nodesLine", { nodeA: nodeTitles[0], nodeB: nodeTitles[1] })}
      </p>
      <p data-testid="connection-catalog-explanation">{connection.explanation}</p>
      <p data-testid="connection-catalog-meta">
        {t("relations:connectionMeta", { relation: relationLabel, bookA: bookTitles[0], bookB: bookTitles[1] })}
      </p>
      {connection.target ? (
        <Link
          className="connection-catalog-link"
          data-testid="connection-catalog-link"
          to={exploreHref(routeKey, connection.target)}
          aria-label={accessibleName}
        >
          {t("common:collectionOverview.viewConnectionDetails")}
        </Link>
      ) : (
        <p data-testid="connection-catalog-no-target">{t("common:collectionOverview.noExploreView")}</p>
      )}
    </li>
  );
}
