import { useTranslation } from "react-i18next";
import { Link, NavLink, useLocation } from "react-router-dom";

export type CollectionWorkspaceLoaderData = {
  readonly routeKey: string;
  readonly name: string;
  readonly singleBookKey: string | null;
  readonly isMultiBook: boolean;
  readonly hasExploration: boolean;
  readonly hasSkill: boolean;
};

/**
 * 多书 Collection 的工作区主页是概览；单书 Collection 没有独立概览页，主页就是它唯一那本书
 * 的 Book Map。CollectionBreadcrumb 需要同一个目标（把 Collection 名链接回主页），
 * 因此提取成共享函数，不在两处各自重算一遍。
 */
export function workspaceHomePath({
  routeKey,
  singleBookKey,
  isMultiBook,
}: Pick<CollectionWorkspaceLoaderData, "routeKey" | "singleBookKey" | "isMultiBook">): string {
  const base = `/collections/${encodeURIComponent(routeKey)}`;
  return isMultiBook ? base : `${base}/books/${encodeURIComponent(singleBookKey!)}`;
}

export function CollectionWorkspaceNav({
  routeKey,
  singleBookKey,
  isMultiBook,
  hasExploration,
  hasSkill,
}: CollectionWorkspaceLoaderData) {
  const { t } = useTranslation();
  const location = useLocation();
  const base = `/collections/${encodeURIComponent(routeKey)}`;
  const homePath = workspaceHomePath({ routeKey, singleBookKey, isMultiBook });
  // 多书 Collection 的 Book Map（`/books/:bookKey`）不是 5 个 tab 之一，只能从概览的书籍卡
  // 进入——但它仍然是概览下的一个具体书籍详情页，不是独立的第六个目的地。CollectionBreadcrumb
  // 已经把它的第一段链接回概览，这里让"概览"保持所属区域的视觉高亮，但用 location 而不是
  // page 表达层级，避免辅助技术把概览误报为当前页面。单书 Collection 的主页就是这唯一一本
  // 书自己的地图，本来就精确匹配 homePath，不需要额外的前缀匹配。
  const bookMapBelongsToOverview = isMultiBook && location.pathname.startsWith(`${base}/books/`);
  const overviewIsCurrent = location.pathname === homePath || bookMapBelongsToOverview;
  const overviewAriaCurrent = location.pathname === homePath
    ? "page"
    : bookMapBelongsToOverview
      ? "location"
      : undefined;
  const explorationIsCurrent = location.pathname.startsWith(`${base}/explore/`)
    || location.pathname === `${base}/graph`;

  return (
    <div
      className="collection-workspace-nav"
      role="group"
      aria-label={t("navigation:workspace.label")}
    >
      <Link
        to={homePath}
        aria-current={overviewAriaCurrent}
        className={overviewIsCurrent ? "active" : undefined}
      >
        {t(isMultiBook ? "navigation:page.overview" : "navigation:page.book")}
      </Link>
      {isMultiBook ? <NavLink to={`${base}/connections`}>{t("navigation:page.connections")}</NavLink> : null}
      {hasExploration ? (
        <Link
          to={`${base}/graph`}
          aria-current={explorationIsCurrent ? "page" : undefined}
          className={explorationIsCurrent ? "active" : undefined}
        >
          {t("navigation:page.explore")}
        </Link>
      ) : null}
      {hasSkill ? <NavLink to={`${base}/skill`}>{t("navigation:page.skill")}</NavLink> : null}
      <NavLink to={`${base}/sources`}>{t("navigation:page.sources")}</NavLink>
    </div>
  );
}
