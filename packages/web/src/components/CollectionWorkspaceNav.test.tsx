import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { CollectionWorkspaceNav } from "./CollectionWorkspaceNav.js";

const workspace = {
  routeKey: "test-collection--abc123",
  name: "Test Collection",
  singleBookKey: null,
  isMultiBook: true,
  hasExploration: true,
  hasSkill: true,
};

beforeAll(async () => {
  await i18nReady;
});

describe("CollectionWorkspaceNav", () => {
  it("orders the multi-book workspace sections without a connections destination", () => {
    render(
      <MemoryRouter initialEntries={[`/collections/${workspace.routeKey}`]}>
        <CollectionWorkspaceNav {...workspace} exploreIsNested={false} />
      </MemoryRouter>,
    );

    const navigation = screen.getByRole("navigation", { name: /Collection 导航|Collection navigation/i });
    expect([...navigation.querySelectorAll("a")].map((link) => link.textContent)).toEqual([
      "概览",
      "探索",
      "Collection Skill",
      "来源",
    ]);
    expect(screen.queryByRole("link", { name: /书间关联|Connections/i })).toBeNull();
    expect([...navigation.querySelectorAll("a")].map((link) => link.getAttribute("href"))).not.toContain(
      `/collections/${workspace.routeKey}/connections`,
    );
  });
});
