import { render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { routes } from "./routes.js";
import { DIST_DATA_BASE, LOCAL_SOURCES_BASE } from "./data-paths.js";
import { i18nReady } from "./i18n/index.js";

beforeAll(async () => {
  await i18nReady;
});

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function notFoundResponse(): FakeResponse {
  return { ok: false, status: 404, json: () => Promise.reject(new Error("should not be called")) };
}

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("routes", () => {
  it("lands on the collection list, backed by a real loader against /data/index.json", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [] })),
    );
    renderAt("/collections");
    expect(await screen.findByTestId("page-collection-list")).toBeTruthy();
    // Empty collections list renders the shared empty state (Task 6), not a blank page.
    expect(await screen.findByText("还没有 Collection")).toBeTruthy();
  });

  it("redirects the root to the collection list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [] })),
    );
    renderAt("/");
    expect(await screen.findByTestId("page-collection-list")).toBeTruthy();
  });

  it("routes the canvas through the unified explore page (still Placeholder, no loader)", () => {
    renderAt("/collections/fixture-collection--f00001/explore/knowledge-canvas?preset=full-graph");
    expect(screen.getByTestId("page-explore")).toBeTruthy();
  });

  it("renders RouteErrorPage inside the AppShell chrome when a loader gets a 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => notFoundResponse()),
    );
    renderAt("/collections/does-not-exist--000000");
    expect(await screen.findByRole("link", { name: "返回 Collections" })).toBeTruthy();
    // AppShell chrome (its own nav landmark) must still be present — the error only replaced Outlet content.
    expect(screen.getByRole("navigation")).toBeTruthy();
  });

  it("renders RouteErrorPage for a completely unmatched path, still inside AppShell", () => {
    renderAt("/this-path-does-not-exist");
    expect(screen.getByRole("link", { name: "返回 Collections" })).toBeTruthy();
    expect(screen.getByRole("navigation")).toBeTruthy();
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
