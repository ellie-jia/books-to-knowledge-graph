import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { workspaceHomePath, type CollectionWorkspaceLoaderData } from "./CollectionWorkspaceNav.js";

export type CollectionBreadcrumbProps = CollectionWorkspaceLoaderData & {
  /** The open book's title while the current route is this workspace's Book Map page; `null` on every other page. */
  readonly bookTitle: string | null;
};

/**
 * 持续可见的"我在哪"锚点：工作区 tab 组刻意不重复 Collection 名称（见
 * CollectionWorkspaceLayout 顶部注释），但用户从概览点开书间关联、探索、Skill 或来源之后，
 * 页面上就再没有任何地方提到自己在哪个 Collection 里了。这一条独立的面包屑只负责补上这一层
 * 持续身份，不进 tab 组、不改变它原有"只显示 5 个固定入口"的合同。进入子页面后，Collection
 * 名称变成返回工作区主页的链接，第二段才是语义上的当前页面。
 *
 * 单书 Collection 的 Book Map 就是它的工作区主页（workspaceHomePath），此时 Collection 名称
 * 本身已经是当前页，不需要再叠一层同名的书名；只有多书 Collection 的 Book Map——它不在
 * tab 组里，只能从概览的书籍卡进入——才会在 Collection 名称后面追加当前书名这第二节，
 * 并把 Collection 名称变成指回概览的链接。
 */
export function CollectionBreadcrumb({
  routeKey,
  name,
  singleBookKey,
  isMultiBook,
  bookTitle,
}: CollectionBreadcrumbProps) {
  const { t } = useTranslation();
  const location = useLocation();
  const homePath = workspaceHomePath({ routeKey, singleBookKey, isMultiBook });
  const base = `/collections/${encodeURIComponent(routeKey)}`;
  const pathname = location.pathname.replace(/\/$/, "");

  let currentLabel: string | null = null;
  if (pathname !== homePath) {
    if (isMultiBook && pathname.startsWith(`${base}/books/`)) {
      currentLabel = bookTitle ?? t("navigation:page.book");
    } else if (pathname === `${base}/connections`) {
      currentLabel = t("navigation:page.connections");
    } else if (pathname === `${base}/graph` || pathname.startsWith(`${base}/explore/`)) {
      currentLabel = t("navigation:page.explore");
    } else if (pathname === `${base}/skill`) {
      currentLabel = t("navigation:page.skill");
    } else if (pathname === `${base}/sources`) {
      currentLabel = t("navigation:page.sources");
    }
  }
  const hasCurrentChild = currentLabel !== null;

  return (
    <nav className="collection-breadcrumb" aria-label={t("navigation:breadcrumb")}>
      <ol>
        <li>
          {hasCurrentChild ? (
            <Link to={homePath}>{name}</Link>
          ) : (
            <span aria-current="page">{name}</span>
          )}
        </li>
        {hasCurrentChild ? (
          <li>
            <span aria-current="page">{currentLabel}</span>
          </li>
        ) : null}
      </ol>
    </nav>
  );
}
