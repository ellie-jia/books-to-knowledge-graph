import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import i18next, { i18nReady } from "../i18n/index.js";
import { LOCALE_STORAGE_KEY } from "../i18n/locale-preference.js";
import { AppShell } from "./AppShell.js";

beforeAll(async () => {
  await i18nReady;
});

beforeEach(async () => {
  await i18next.changeLanguage("zh-CN");
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const workspace = {
  routeKey: "negotiation-strategy--a13f2c",
  name: "谈判策略",
  singleBookKey: null,
  isMultiBook: true,
  hasExploration: true,
  hasSkill: true,
};

const exploreData = {
  kind: "dataset" as const,
  collection: { defaultCanvasPresetKey: "decision-authority" },
  knowledgePresentation: {
    presets: [
      { key: "full-graph", title: "知识全景" },
      { key: "decision-authority", title: "决策权专题" },
    ],
  },
  viewIndex: {
    entries: [
      { type: "canvas", presetKey: "full-graph" },
      { type: "canvas", presetKey: "decision-authority" },
    ],
  },
  chain: null,
};

function renderAppShell(initialPath = "/") {
  const router = createMemoryRouter(
    [{
      path: "/",
      element: <AppShell />,
      children: [
        { index: true, element: <div>content</div> },
        {
          id: "collection-workspace",
          path: "collections/:routeKey",
          loader: () => workspace,
          children: [
            { index: true, element: <div>content</div> },
            {
              id: "explore",
              path: "explore/:viewKey",
              loader: () => exploreData,
              element: <div>content</div>,
            },
          ],
        },
      ],
    }],
    { initialEntries: [initialPath] },
  );
  render(<RouterProvider router={router} />);
}

describe("AppShell", () => {
  it("shows the language-content notice as a transient toast after switching", async () => {
    const timeoutSpy = vi.spyOn(window, "setTimeout");
    const user = userEvent.setup();
    renderAppShell();

    expect(screen.queryByRole("status")).toBeNull();
    await user.click(screen.getByRole("button", { name: "English" }));

    expect(screen.getByRole("status")).toHaveTextContent("Book content is shown in its original language.");
    await vi.waitFor(() => expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2000));
    const dismissNotice = timeoutSpy.mock.calls.find(([, delay]) => delay === 2000)?.[0];
    act(() => {
      if (typeof dismissNotice === "function") dismissNotice();
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("updates the app-level language label when switching language", async () => {
    const user = userEvent.setup();
    renderAppShell();

    expect(screen.getByRole("group", { name: "界面语言" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "English" }));

    expect(i18next.language).toBe("en-US");
    expect(screen.getByRole("group", { name: "Interface language" })).toBeTruthy();
  });

  it("renders the unified application bar without the old app nav", () => {
    renderAppShell();

    expect(document.querySelectorAll(".appbar")).toHaveLength(1);
    expect(document.querySelector(".app-nav")).toBeNull();
    expect(screen.getByRole("link", { name: /全部 Collections|all Collections/i })).toHaveAttribute(
      "href",
      "/collections",
    );
  });

  it("has no axe violations for the complete nested shell", async () => {
    renderAppShell(`/collections/${workspace.routeKey}/explore/knowledge-canvas?preset=decision-authority`);

    expect(await screen.findByText("content")).toBeTruthy();
    expect(screen.getByRole("link", { name: /跳到主要内容|Skip to main content/i })).toHaveAttribute(
      "href",
      "#main-content",
    );
    expect(document.querySelector(".appbar")).not.toBeNull();
    expect(screen.getByRole("group", { name: /界面语言|Interface language/i })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i })).toBeTruthy();
    expect(document.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(document.querySelectorAll("main")).toHaveLength(1);

    const result = expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void };
    result.toHaveNoViolations();
  });

  it("stops the breadcrumb at the collection on canonical full-graph", async () => {
    renderAppShell(`/collections/${workspace.routeKey}/explore/knowledge-canvas?preset=full-graph`);

    expect(await screen.findByText("content")).toBeTruthy();
    // 顶层探索页没有第三级，但书单那一级始终在——面包屑答"在哪个书单"，tab 答"哪一部分"。
    const breadcrumb = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(breadcrumb).toHaveTextContent("谈判策略");
    expect(breadcrumb).not.toHaveTextContent("探索");
    expect(screen.getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", "location");
  });

  it.each(["", "?preset=missing"])(
    "uses the default guided preset for the first shell render (%s)",
    async (search) => {
      renderAppShell(`/collections/${workspace.routeKey}/explore/knowledge-canvas${search}`);

      expect(await screen.findByText("content")).toBeTruthy();
      const breadcrumb = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
      expect(breadcrumb).toHaveTextContent("谈判策略");
      expect(breadcrumb).toHaveTextContent("决策权专题");
      // 「探索」是区段不是地点，由 tab 的 aria-current 表达，面包屑不再重复。
      expect(breadcrumb).not.toHaveTextContent("探索");
      expect(within(screen.getByRole("navigation", { name: /Collection 导航|Collection navigation/i }))
        .getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", "location");
    },
  );
});
