import { render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { AppBar } from "./AppBar.js";

const workspace = {
  routeKey: "negotiation-strategy--a13f2c",
  name: "谈判策略",
  singleBookKey: null,
  isMultiBook: true,
  hasExploration: true,
  hasSkill: true,
};

beforeAll(async () => {
  await i18nReady;
});

describe("AppBar", () => {
  it("renders the brand and locale group without workspace navigation on the collection list", () => {
    render(
      <MemoryRouter initialEntries={["/collections"]}>
        <AppBar />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: /全部 Collections|all Collections/i })).toHaveAttribute(
      "href",
      "/collections",
    );
    expect(screen.getByRole("group", { name: /界面语言|Interface language/i })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toBeNull();
  });

  it("orders the brand, workspace navigation, and locale group in the app bar", () => {
    render(
      <MemoryRouter initialEntries={[`/collections/${workspace.routeKey}/explore`]}>
        <AppBar workspace={workspace} />
      </MemoryRouter>,
    );

    const inner = document.querySelector(".appbar-inner");
    expect(inner).toBeTruthy();
    const brand = within(inner as HTMLElement).getByRole("link", { name: /全部 Collections|all Collections/i });
    const workspaceNav = within(inner as HTMLElement).getByRole("navigation", {
      name: /Collection 导航|Collection navigation/i,
    });
    const localeGroup = within(inner as HTMLElement).getByRole("group", {
      name: /界面语言|Interface language/i,
    });

    expect(brand.compareDocumentPosition(workspaceNav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(workspaceNav.compareDocumentPosition(localeGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(workspaceNav).queryByRole("link", { name: /跨书关系|Cross-book connections/i })).toBeNull();
  });

  it.each([
    [false, "location"],
    [true, "location"],
  ] as const)("passes Explore nested state through without parsing the URL (%s)", (exploreIsNested, current) => {
    render(
      <MemoryRouter initialEntries={[`/collections/${workspace.routeKey}/explore/knowledge-canvas?preset=decision-authority`]}>
        <AppBar workspace={workspace} exploreIsNested={exploreIsNested} />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "探索" })).toHaveAttribute("aria-current", current);
  });
});
