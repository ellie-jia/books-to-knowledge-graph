import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation, useMatches, useNavigation } from "react-router-dom";
import { AppBar } from "./AppBar.js";
import { CollectionBreadcrumb } from "./CollectionBreadcrumb.js";
import type { CollectionWorkspaceLoaderData } from "./CollectionWorkspaceNav.js";
import { LanguageNotice } from "./LanguageNotice.js";
import { buildDocumentTitle } from "./document-title-model.js";
import {
  buildCollectionBreadcrumbItems,
  resolveExploreShellState,
  type ExploreMatchData,
} from "./collection-breadcrumb-model.js";

/** The one field AppShell needs off BookMapPage's loader data — a structural local type instead
 * of importing BookMapLoaderData, so the always-eager shell never risks pulling BookMapPage's
 * heavy Canvas chunk (react-flow) into the initial bundle (see build/bundle-policy.test.ts). */
type BookMapRouteData = { readonly book: { readonly title: string } };

/**
 * 共享的 application bar/breadcrumb/main 外壳。跳转导航链接是整页第一个可聚焦元素；标题层级从每个
 * 页面自己唯一的 h1 开始——AppShell 本身不渲染任何 heading，避免和页面 h1 冲突
 * （规格 §5.2/§6.1）。Loading 状态来自 Router 的 pending navigation，用
 * aria-live="polite" 播报，不需要每个页面各自实现。
 */
export function AppShell() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const matches = useMatches();
  const location = useLocation();
  const isNavigating = navigation.state !== "idle";
  const workspaceMatch = matches.find((match) => match.id === "collection-workspace");
  const workspace = workspaceMatch?.data as CollectionWorkspaceLoaderData | undefined;
  const bookMapMatch = matches.find((match) => match.id === "book-map");
  const bookTitle = (bookMapMatch?.data as BookMapRouteData | undefined)?.book.title ?? null;
  const exploreMatch = matches.find((match) => match.id === "explore");
  const exploreShellState = resolveExploreShellState(
    exploreMatch?.data as ExploreMatchData | undefined,
    exploreMatch?.params.viewKey,
    location.search,
  );
  // 标签页标题。放在 AppShell 而不是各个 loader：这里已经握有 workspace、书名和
  // explore 详情标题，一处实现覆盖全部路由。未匹配路径退回纯 app 名。
  const documentTitle = buildDocumentTitle({
    pathname: location.pathname,
    collection: workspace
      ? {
          routeKey: workspace.routeKey,
          name: workspace.name,
          isMultiBook: workspace.isMultiBook,
          singleBookKey: workspace.singleBookKey,
        }
      : null,
    bookTitle,
    exploreDetailTitle: exploreShellState.detailTitle,
    labels: {
      appName: t("common:appName"),
      collectionList: t("navigation:page.collectionList"),
      explore: t("navigation:page.explore"),
      skill: t("navigation:page.skill"),
      sources: t("navigation:page.sources"),
    },
  });

  useEffect(() => {
    document.title = documentTitle;
  }, [documentTitle]);

  const breadcrumbItems = workspace
    ? buildCollectionBreadcrumbItems({
        routeKey: workspace.routeKey,
        singleBookKey: workspace.singleBookKey,
        isMultiBook: workspace.isMultiBook,
        pathname: location.pathname,
        bookTitle,
        exploreDetailTitle: exploreShellState.detailTitle,
        collectionName: workspace.name,
        collectionListLabel: t("navigation:page.collectionList"),
        bookFallbackLabel: t("navigation:page.book"),
      })
    : [];

  return (
    <>
      <a className="skip-link visually-hidden" href="#main-content">
        {t("common:skipToContent")}
      </a>
      <AppBar {...(workspace ? { workspace } : {})} exploreIsNested={exploreShellState.isNested} />
      <LanguageNotice />
      <CollectionBreadcrumb items={breadcrumbItems} />
      <div aria-live="polite" className="visually-hidden">
        {isNavigating ? t("common:loading") : ""}
      </div>
      <main id="main-content">
        <Outlet />
      </main>
    </>
  );
}
