import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { i18nReady } from "../i18n/index.js";
import { CollectionListPage, loader } from "./CollectionListPage.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

const MULTI_BOOK_COLLECTION = {
  collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  routeKey: "negotiation-strategy--a13f2c",
  name: "谈判策略",
  description: "比较两本谈判经典在策略节奏、利益分析、信息获取与决策结构上的互补方法。",
  books: [
    { bookKey: "advantage", title: "优势谈判" },
    { bookKey: "harvard", title: "哈佛商学院谈判课" },
  ],
  bookCount: 2,
  presentationCount: 5,
  crossBookEdgeCount: 8,
  hasSkill: true,
};

const SINGLE_BOOK_COLLECTION = {
  collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3cbb",
  routeKey: "solo-book--b00001",
  name: "单书示例",
  description: "只有一本书的 Collection，用于验证直达单书地图。",
  books: [{ bookKey: "solo", title: "孤本" }],
  bookCount: 1,
  presentationCount: 0,
  crossBookEdgeCount: 0,
  hasSkill: false,
};

// Wrapped in the real AppShell (not rendered bare) so the page always has its header/nav/main
// landmarks — matching how routes.tsx actually nests it, and making the axe checks below meaningful.
function renderPage() {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <AppShell />,
        children: [
          { path: "collections", Component: CollectionListPage, loader },
          { path: "collections/:routeKey", element: <div data-testid="dest-overview" /> },
          { path: "collections/:routeKey/books/:bookKey", element: <div data-testid="dest-book" /> },
        ],
      },
    ],
    { initialEntries: ["/collections"] },
  );
  render(<RouterProvider router={router} />);
}

beforeAll(async () => {
  await i18nReady;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CollectionListPage", () => {
  it("renders each collection's name, book/presentation/connection counts, and skill status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_COLLECTION] })),
    );
    renderPage();

    expect(await screen.findByText("谈判策略")).toBeTruthy();
    const stats = screen.getByTestId("collection-card-stats");
    expect(stats).toHaveTextContent("2 本书");
    expect(stats).toHaveTextContent("5 个知识展示");
    expect(stats).toHaveTextContent("8 个来源可追溯关联");
    expect(stats).toHaveTextContent("已生成 Collection Skill");
  });

  it("shows the unavailable skill message and zero counts honestly, not hidden", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [SINGLE_BOOK_COLLECTION] })),
    );
    renderPage();

    const stats = await screen.findByTestId("collection-card-stats");
    expect(stats).toHaveTextContent("0 个知识展示");
    expect(stats).toHaveTextContent("0 个来源可追溯关联");
    expect(stats).toHaveTextContent("暂无 Collection Skill");
  });

  it("shows the description published in index.json without any extra fetch", async () => {
    const fetchSpy = vi.fn(async () => okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_COLLECTION] }));
    vi.stubGlobal("fetch", fetchSpy);
    renderPage();

    expect(await screen.findByTestId("collection-card-description")).toHaveTextContent(
      MULTI_BOOK_COLLECTION.description,
    );
    // Only the one index.json request — no fan-out to collection.json/book runtime for the list.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("renders collections as a semantic list of real links", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_COLLECTION] })),
    );
    renderPage();

    const list = await screen.findByTestId("collection-list");
    expect(list.tagName).toBe("UL");
    const link = screen.getByRole("link", { name: /谈判策略/ });
    expect(link.tagName).toBe("A");
    expect(link).toHaveAccessibleName(/打开.*谈判策略/);
  });

  it("links a multi-book collection to its overview page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_COLLECTION] })),
    );
    renderPage();

    const link = await screen.findByRole("link", { name: /谈判策略/ });
    expect(link).toHaveAttribute("href", "/collections/negotiation-strategy--a13f2c");
  });

  it("links a single-book collection directly to its book map, using books[0].bookKey", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [SINGLE_BOOK_COLLECTION] })),
    );
    renderPage();

    const link = await screen.findByRole("link", { name: /单书示例/ });
    expect(link).toHaveAttribute("href", "/collections/solo-book--b00001/books/solo");
  });

  it("opens the destination on Enter while the card link is focused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_COLLECTION] })),
    );
    const user = userEvent.setup();
    renderPage();

    const link = await screen.findByRole("link", { name: /谈判策略/ });
    link.focus();
    await user.keyboard("{Enter}");

    expect(await screen.findByTestId("dest-overview")).toBeTruthy();
  });

  it("shows the empty state, not a blank page, when no collections are published", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [] })),
    );
    renderPage();

    expect(await screen.findByText("还没有 Collection")).toBeTruthy();
    expect(screen.queryByTestId("collection-list")).toBeNull();
  });

  it("has no axe violations with a populated list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_COLLECTION, SINGLE_BOOK_COLLECTION] })),
    );
    renderPage();
    await screen.findByTestId("collection-list");

    // toHaveNoViolations 在运行时由 test-setup.ts 的 expect.extend 注册，类型声明走局部断言
    // （见 a11y.test.tsx 同样的写法与注释）。
    (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void }).toHaveNoViolations();
  });

  it("has no axe violations in the empty state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: 1, collections: [] })),
    );
    renderPage();
    await screen.findByText("还没有 Collection");

    (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void }).toHaveNoViolations();
  });
});
