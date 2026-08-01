import { useTranslation } from "react-i18next";
import { Navigate, type RouteObject } from "react-router-dom";
import { AppShell } from "./components/AppShell.js";
import { Placeholder } from "./pages/Placeholder.js";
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
 * 路由表对应规格 §4.3。四条 E1 路由（collections、collections/:routeKey、
 * collections/:routeKey/books/:bookKey、collections/:routeKey/sources）接了真实
 * lazy-loaded 页面与 loader；E2 路由（graph/connections/explore/skill）继续
 * Placeholder，避免本阶段 bundle 或行为扩张。每条 E1 路由自带 errorElement，
 * 错误只替换 AppShell 的 Outlet 内容，不会连 header/nav 一起消失。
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
        path: "collections/:routeKey",
        errorElement: <RouteErrorPage />,
        HydrateFallback: RouteHydrateFallback,
        lazy: async () => {
          const { CollectionOverviewPage, loader } = await import("./pages/CollectionOverviewPage.js");
          return { Component: CollectionOverviewPage, loader };
        },
      },
      {
        path: "collections/:routeKey/books/:bookKey",
        errorElement: <RouteErrorPage />,
        HydrateFallback: RouteHydrateFallback,
        lazy: async () => {
          const { BookMapPage, loader } = await import("./pages/BookMapPage.js");
          return { Component: BookMapPage, loader };
        },
      },
      { path: "collections/:routeKey/graph", element: <Placeholder testId="page-graph" /> },
      { path: "collections/:routeKey/connections", element: <Placeholder testId="page-connections" /> },
      { path: "collections/:routeKey/explore/:viewKey", element: <Placeholder testId="page-explore" /> },
      { path: "collections/:routeKey/skill", element: <Placeholder testId="page-skill" /> },
      {
        path: "collections/:routeKey/sources",
        errorElement: <RouteErrorPage />,
        HydrateFallback: RouteHydrateFallback,
        lazy: async () => {
          const { SourceBrowserPage, loader } = await import("./pages/SourceBrowserPage.js");
          return { Component: SourceBrowserPage, loader };
        },
      },
      // Catch-all: renders inside AppShell's Outlet (not a sibling route) so an unmatched path
      // still keeps the header/nav chrome instead of a bare full-page swap.
      { path: "*", element: <RouteErrorPage /> },
    ],
  },
];
