import type { BookRuntime, CollectionOverview } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { RELATION_TYPE_KEYS } from "../i18n/relation-keys.js";

type OverviewConnection = CollectionOverview["connections"][number];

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

/**
 * P0-E1 没有连接目录或统一探索页（P0-E2），所以卡片不提供"查看详情"之类的按钮——那会指向
 * 一个当前仍是空白 Placeholder 的路由，属于规格禁止的假入口。
 */
export function ConnectionSummaryCard({
  connection,
  books,
}: {
  connection: OverviewConnection;
  books: ReadonlyMap<string, BookRuntime>;
}) {
  const { t } = useTranslation();
  const relationLabel = semanticRelationLabel(connection.type, t);
  const bookTitles = connection.bookKeys.map((bookKey) => books.get(bookKey)?.title ?? bookKey);

  return (
    <li className="connection-summary-card" data-testid="connection-summary-card">
      <p data-testid="connection-summary-explanation">{connection.explanation}</p>
      <p data-testid="connection-summary-meta">
        {t("relations:connectionMeta", {
          relation: relationLabel,
          bookA: bookTitles[0],
          bookB: bookTitles[1],
        })}
      </p>
    </li>
  );
}
