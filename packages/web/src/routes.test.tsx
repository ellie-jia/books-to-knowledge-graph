import { render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { routes } from "./routes.js";
import { DIST_DATA_BASE, LOCAL_SOURCES_BASE } from "./data-paths.js";

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

describe("routes", () => {
  it("lands on the collection list", () => {
    renderAt("/collections");
    expect(screen.getByTestId("page-collection-list")).toBeTruthy();
  });

  it("redirects the root to the collection list", () => {
    renderAt("/");
    expect(screen.getByTestId("page-collection-list")).toBeTruthy();
  });

  it("routes the canvas through the unified explore page", () => {
    renderAt("/collections/fixture-collection--f00001/explore/knowledge-canvas?preset=full-graph");
    expect(screen.getByTestId("page-explore")).toBeTruthy();
  });

  it("exposes every spec route", () => {
    const paths = routes.flatMap((route) => route.children?.map((child) => child.path) ?? []);
    expect(paths).toEqual(
      expect.arrayContaining([
        "collections",
        "collections/:routeKey",
        "collections/:routeKey/books/:bookKey",
        "collections/:routeKey/graph",
        "collections/:routeKey/connections",
        "collections/:routeKey/explore/:viewKey",
        "collections/:routeKey/skill",
        "collections/:routeKey/sources",
      ]),
    );
  });
});

describe("data paths", () => {
  it("separates publishable data from local-only sources", () => {
    expect(DIST_DATA_BASE).toBe("/data");
    expect(LOCAL_SOURCES_BASE).toBe("/local-sources");
    expect(LOCAL_SOURCES_BASE.startsWith(DIST_DATA_BASE)).toBe(false);
  });
});
