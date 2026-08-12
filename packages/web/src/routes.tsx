import { useTranslation } from "react-i18next";
import { Navigate, type RouteObject } from "react-router-dom";
import { AppShell } from "./components/AppShell.js";
import { RouteErrorPage } from "./pages/RouteErrorPage.js";

/** Shown only while a lazy route's module + loader resolve on the very first navigation to it. */
function RouteHydrateFallback() {
  const { t } = useTranslation();
  return (
    <p aria-live="polite" className="visually-hidden">
      {t("common:loading")}
    </p>
  );
}

/**
 * 路由表对应规格 §4.3。`collections/:routeKey` 是一个 pathless 之外的布局路由
 * （CollectionWorkspaceLayout），承载概览、连接、探索、Skill、来源共用的工作区导航；
 * 单书地图保留为子路由，但入口只在 Collection 概览书籍卡中显示，避免顶部重复导航。
 * 子路由用相对路径挂在它下面。graph/explore 已接入 GraphAliasPage/ExplorePage（Task 10），
 * connections 已接入 ConnectionCatalogPage（Task 12），skill 已接入 SkillBrowserPage
 * （Task 13）。每条路由自带 errorElement，错误只替换其父级 Outlet 的内容，不会连更上层的
 * chrome 一起消失。
 */
export const routes: RouteObject[] = [
  {
    path: "/",
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <Navigate to="/collections" replace /> },
      {
        path: "collections",
        errorElement: <RouteErrorPage />,
        HydrateFallback: RouteHydrateFallback,
        lazy: async () => {
          const { CollectionListPage, loader } = await import("./pages/CollectionListPage.js");
          return { Component: CollectionListPage, loader };
        },
      },
      {
        id: "collection-workspace",
        path: "collections/:routeKey",
        errorElement: <RouteErrorPage />,
        HydrateFallback: RouteHydrateFallback,
        lazy: async () => {
          const { CollectionWorkspaceLayout, loader } = await import("./components/CollectionWorkspaceLayout.js");
          return { Component: CollectionWorkspaceLayout, loader };
        },
        children: [
          {
            index: true,
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { CollectionOverviewPage, loader } = await import("./pages/CollectionOverviewPage.js");
              return { Component: CollectionOverviewPage, loader };
            },
          },
          {
            // AppShell reads this match by id to pull `book.title` into the nested breadcrumb's
            // second segment — it stays a plain id lookup (not a prop drilled down from here)
            // because AppShell sits above the Outlet and has no other route to this data.
            id: "book-map",
            path: "books/:bookKey",
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { BookMapPage, loader } = await import("./pages/BookMapPage.js");
              return { Component: BookMapPage, loader };
            },
          },
          {
            path: "graph",
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { GraphAliasPage, loader } = await import("./pages/GraphAliasPage.js");
              return { Component: GraphAliasPage, loader };
            },
          },
          {
            path: "connections",
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { ConnectionCatalogPage, loader } = await import("./pages/ConnectionCatalogPage.js");
              return { Component: ConnectionCatalogPage, loader };
            },
          },
          {
            id: "explore-index",
            path: "explore",
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { ExploreIndexPage, loader } = await import("./pages/ExploreIndexPage.js");
              return { Component: ExploreIndexPage, loader };
            },
          },
          {
            id: "explore",
            path: "explore/:viewKey",
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { ExplorePage, loader } = await import("./pages/ExplorePage.js");
              return { Component: ExplorePage, loader };
            },
          },
          {
            path: "skill",
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { SkillBrowserPage, loader } = await import("./pages/SkillBrowserPage.js");
              return { Component: SkillBrowserPage, loader };
            },
          },
          {
            path: "sources",
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { SourceBrowserPage, loader } = await import("./pages/SourceBrowserPage.js");
              return { Component: SourceBrowserPage, loader };
            },
          },
        ],
      },
      // Catch-all: renders inside AppShell's Outlet (not a sibling route) so an unmatched path
      // still keeps the header/nav chrome instead of a bare full-page swap.
      { path: "*", element: <RouteErrorPage /> },
    ],
  },
];
