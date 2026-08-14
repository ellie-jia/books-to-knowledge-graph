import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { RELATION_TYPE_KEYS } from "../i18n/relation-keys.js";
import type { OverviewConnectionModel } from "./collection-overview-model.js";

const INITIAL_VISIBLE_COUNT = 4;

function relationLabel(type: OverviewConnectionModel["type"], t: (key: string) => string): string {
  const translationKey = RELATION_TYPE_KEYS[type as keyof typeof RELATION_TYPE_KEYS];
  if (!translationKey) {
    throw new Error(`Collection 概览的连接使用了非语义关系类型：${type}`);
  }
  return t(`relations:${translationKey.replace("relations.", "")}`);
}

function ConnectionRow({ connection }: { readonly connection: OverviewConnectionModel }) {
  const { t } = useTranslation();
  const label = relationLabel(connection.type, t);

  return (
    <li className="connection-summary-card overview-connection-row" data-testid="overview-connection-row" data-connection-key={connection.key}>
      <div className="overview-connection-heading">
        <span className="overview-connection-relation" data-testid="overview-connection-relation">{label}</span>
        <h3 className="connection-summary-title">{connection.title}</h3>
      </div>
      <div
        className="overview-connection-nodes"
        data-testid="overview-connection-nodes"
        role="group"
        aria-label={t("common:overviewConnectionList.nodePairLabel", {
          nodeA: connection.nodeTitles[0],
          nodeB: connection.nodeTitles[1],
        })}
      >
        <span>{connection.nodeTitles[0]}</span>
        <span aria-hidden="true"> ↔ </span>
        <span>{connection.nodeTitles[1]}</span>
      </div>
      <div
        className="connection-summary-meta"
        data-testid="overview-connection-books"
        role="group"
        aria-label={t("common:overviewConnectionList.bookPairLabel", {
          bookA: connection.bookTitles[0],
          bookB: connection.bookTitles[1],
        })}
      >
        <span>{connection.bookTitles[0]}</span>
        <span aria-hidden="true"> × </span>
        <span>{connection.bookTitles[1]}</span>
      </div>
      <p className="connection-summary-explanation" data-testid="overview-connection-explanation">{connection.explanation}</p>
      {connection.href !== null ? (
        <Link
          className="connection-summary-link overview-connection-link"
          to={connection.href}
          aria-label={t("relations:connectionAccessibleName", {
            title: connection.title,
            relation: label,
            bookA: connection.bookTitles[0],
            bookB: connection.bookTitles[1],
            explanation: connection.explanation,
          })}
        >
          {t("common:overviewConnectionList.viewExplore")}
        </Link>
      ) : (
        <span className="overview-connection-no-target" data-testid="overview-connection-no-target">
          {t("common:overviewConnectionList.noExploreView")}
        </span>
      )}
    </li>
  );
}

export function OverviewConnectionList({ connections }: { readonly connections: readonly OverviewConnectionModel[] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const listId = `overview-connection-list-${useId()}`;
  const hasOverflow = connections.length > INITIAL_VISIBLE_COUNT;
  const visibleConnections = expanded ? connections : connections.slice(0, INITIAL_VISIBLE_COUNT);
  const remainingCount = connections.length - INITIAL_VISIBLE_COUNT;

  useEffect(() => {
    setExpanded(false);
  }, [connections]);

  return (
    <div className="overview-connection-list-shell" data-testid="overview-connection-list-shell">
      {connections.length === 0 ? <p data-testid="overview-connection-empty">{t("common:overviewConnectionList.empty")}</p> : null}
      <ol id={listId} className="connection-summary-list overview-connection-list" data-testid="overview-connection-list">
        {visibleConnections.map((connection) => <ConnectionRow key={connection.key} connection={connection} />)}
      </ol>
      {hasOverflow ? (
        <button
          type="button"
          className="overview-connection-toggle"
          aria-controls={listId}
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded
            ? t("common:overviewConnectionList.collapse")
            : t("common:overviewConnectionList.expandMore", { count: remainingCount })}
        </button>
      ) : null}
    </div>
  );
}
