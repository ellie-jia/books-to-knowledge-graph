import { Navigate, type RouteObject } from "react-router-dom";
import { Placeholder } from "./pages/Placeholder.js";

/** 路由表对应规格 §4.3。P0-A 只建立占位页，真实页面在 P0-E1/E2。 */
export const routes: RouteObject[] = [
  {
    path: "/",
    children: [
      { index: true, element: <Navigate to="/collections" replace /> },
      { path: "collections", element: <Placeholder testId="page-collection-list" /> },
      { path: "collections/:routeKey", element: <Placeholder testId="page-overview" /> },
      { path: "collections/:routeKey/books/:bookKey", element: <Placeholder testId="page-book" /> },
      { path: "collections/:routeKey/graph", element: <Placeholder testId="page-graph" /> },
      { path: "collections/:routeKey/connections", element: <Placeholder testId="page-connections" /> },
      { path: "collections/:routeKey/explore/:viewKey", element: <Placeholder testId="page-explore" /> },
      { path: "collections/:routeKey/skill", element: <Placeholder testId="page-skill" /> },
      { path: "collections/:routeKey/sources", element: <Placeholder testId="page-sources" /> },
    ],
  },
];
