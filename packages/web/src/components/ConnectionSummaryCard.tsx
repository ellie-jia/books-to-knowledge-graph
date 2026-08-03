import type { BookRuntime, CollectionOverview } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { RELATION_TYPE_KEYS } from "../i18n/relation-keys.js";

type OverviewConnection = CollectionOverview["connections"][number];
type ConnectionTarget = NonNullable<OverviewConnection["target"]>;

/**
 * `overview.connections` 只包含跨书连接，语义上不可能是结构关系（followed_by/branches_to
 * 不得跨书，见 knowledgeEdgeSchema 的 superRefine）；这里仍显式校验而不是断言，因为这条数据
 * 来自网络请求，不是编译期已知的字面量。
 */
function semanticRelationLabel(type: OverviewConnection["type"], t: (key: string) => string): string {
  if (type in RELATION_TYPE_KEYS) {
    // RELATION_TYPE_KEYS values are "relations.<key>" (a namespace name joined with "." instead
    // of i18next's ":" separator) — strip that prefix and address the "relations" namespace
    // explicitly, matching relation-keys.ts's own test (i18n.test.ts: key.replace("relations.", "")).
    const key = RELATION_TYPE_KEYS[type as keyof typeof RELATION_TYPE_KEYS];
    return t(`relations:${key.replace("relations.", "")}`);
  }
  throw new Error(`Collection 概览的连接使用了非语义关系类型：${type}`);
}

/** Canvas 目标固定走 knowledge-canvas 视图 + preset 查询参数；MethodChain 目标就是它自己的 viewKey。 */
function exploreHref(routeKey: string, target: ConnectionTarget): string {
  const base = `/collections/${encodeURIComponent(routeKey)}/explore`;
  return target.type === "canvas"
    ? `${base}/knowledge-canvas?preset=${encodeURIComponent(target.presetKey)}`
    : `${base}/${encodeURIComponent(target.viewKey)}`;
}

/**
 * `target` 为空时（推荐 key 缺失或指向已失效 preset/chain）卡片仍完整展示关系信息，但不
 * 渲染伪链接——概览推荐卡与连接目录卡共享同一份 Compiler 投影，两处的空目标处理必须一致
 * （规格 §6.2/§6.5）。
 */
export function ConnectionSummaryCard({
  connection,
  books,
  routeKey,
}: {
  connection: OverviewConnection;
  books: ReadonlyMap<string, BookRuntime>;
  routeKey: string;
}) {
  const { t } = useTranslation();
  const relationLabel = semanticRelationLabel(connection.type, t);
  const bookTitles = connection.bookKeys.map((bookKey) => books.get(bookKey)?.title ?? bookKey);
  const accessibleName = t("relations:connectionAccessibleName", {
    title: connection.title,
    relation: relationLabel,
    bookA: bookTitles[0],
    bookB: bookTitles[1],
    explanation: connection.explanation,
  });

  return (
    <li className="connection-summary-card" data-testid="connection-summary-card">
      <p className="connection-summary-title" data-testid="connection-summary-title">
        {connection.title}
      </p>
      <p data-testid="connection-summary-explanation">{connection.explanation}</p>
      <p data-testid="connection-summary-meta">
        {t("relations:connectionMeta", {
          relation: relationLabel,
          bookA: bookTitles[0],
          bookB: bookTitles[1],
        })}
      </p>
      {connection.target ? (
        <Link
          className="connection-summary-link"
          data-testid="connection-summary-link"
          to={exploreHref(routeKey, connection.target)}
          aria-label={accessibleName}
        >
          {t("common:collectionOverview.viewConnectionDetails")}
        </Link>
      ) : (
        <p data-testid="connection-summary-no-target">{t("common:collectionOverview.noExploreView")}</p>
      )}
    </li>
  );
}
