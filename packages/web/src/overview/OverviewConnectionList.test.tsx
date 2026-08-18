import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { OverviewConnectionList } from "./OverviewConnectionList.js";
import type { OverviewConnectionModel } from "./collection-overview-model.js";

function makeConnection(index: number, overrides: Partial<OverviewConnectionModel> = {}): OverviewConnectionModel {
  return {
    key: `connection-${index}`,
    title: `关系标题 ${index}`,
    type: "complementary_combination",
    explanation: `作者原文解释 ${index}。`,
    bookTitles: [`书籍 ${index}A`, `书籍 ${index}B`],
    nodeTitles: [`知识点 ${index}A`, `知识点 ${index}B`],
    href: `/collections/fixture/explore/knowledge-canvas?preset=connection-${index}`,
    ...overrides,
  };
}

function renderList(connections: readonly OverviewConnectionModel[]) {
  return render(
    <MemoryRouter>
      <OverviewConnectionList connections={connections} />
    </MemoryRouter>,
  );
}

beforeAll(async () => {
  await i18nReady;
});

describe("OverviewConnectionList", () => {
  it.each([
    [0, "暂无可靠的跨书关系。"],
  ])("renders an honest empty state for %i relationships", (count, emptyCopy) => {
    renderList(Array.from({ length: count }, (_, index) => makeConnection(index + 1)));

    expect(screen.getByTestId("overview-connection-empty")).toHaveTextContent(emptyCopy);
    expect(screen.getByTestId("overview-connection-list").tagName).toBe("OL");
    expect(screen.queryAllByTestId("overview-connection-row")).toHaveLength(0);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([1, 4])("renders all %i relationships without an expand control", (count) => {
    const connections = Array.from({ length: count }, (_, index) => makeConnection(index + 1));
    renderList(connections);

    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(count);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getAllByTestId("overview-connection-row").map((row) => row.getAttribute("data-connection-key"))).toEqual(
      connections.map((connection) => connection.key),
    );
  });

  it.each([
    [5, "展开其余 1 条"],
    [12, "展开其余 8 条"],
  ])("shows four of %i relationships before expansion", (count, expandCopy) => {
    const connections = Array.from({ length: count }, (_, index) => makeConnection(index + 1));
    renderList(connections);

    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(4);
    expect(screen.getByRole("button", { name: expandCopy })).toBeTruthy();
    expect(screen.getByRole("button", { name: expandCopy })).toHaveAttribute("aria-expanded", "false");
  });

  it("expands all relationships in authority order, retains focus, and collapses to the first four", async () => {
    const user = userEvent.setup();
    const connections = Array.from({ length: 12 }, (_, index) => makeConnection(index + 1));
    renderList(connections);

    const list = screen.getByTestId("overview-connection-list");
    const expandButton = screen.getByRole("button", { name: "展开其余 8 条" });
    expect(expandButton).toHaveAttribute("aria-controls", list.id);

    await user.click(expandButton);
    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(12);
    expect(screen.getAllByTestId("overview-connection-row").map((row) => row.getAttribute("data-connection-key"))).toEqual(
      connections.map((connection) => connection.key),
    );
    expect(screen.getByRole("button", { name: "收起" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "收起" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "收起" }));
    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(4);
    expect(screen.getAllByTestId("overview-connection-row").map((row) => row.getAttribute("data-connection-key"))).toEqual(
      connections.slice(0, 4).map((connection) => connection.key),
    );
    expect(screen.getByRole("button", { name: "展开其余 8 条" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "展开其余 8 条" })).toHaveAttribute("aria-expanded", "false");
  });

  it("renders every authored relationship fact, translates its type, and uses the exact target href", () => {
    const connection = makeConnection(1);
    renderList([connection]);
    const row = screen.getByTestId("overview-connection-row");

    expect(within(row).getByText(connection.title)).toBeTruthy();
    expect(within(row).getByText("互补搭配")).toBeTruthy();
    expect(within(row).getByTestId("overview-connection-relation")).toHaveClass(
      "overview-connection-relation--complementary_combination",
    );
    expect(within(row).queryByTestId("overview-connection-books")).toBeNull();
    expect(within(row).getByText(connection.nodeTitles[0]!)).toBeTruthy();
    expect(within(row).getByText(connection.nodeTitles[1]!)).toBeTruthy();
    expect(within(row).getByText(connection.explanation)).toBeTruthy();
    expect(within(row).getByTestId("overview-connection-nodes")).toHaveAttribute(
      "aria-label",
      `${connection.nodeTitles[0]} 与 ${connection.nodeTitles[1]}`,
    );
    expect(within(row).getByRole("link", { name: /关系标题 1.*互补搭配/ })).toHaveAttribute("href", connection.href!);
    expect(within(row).getByRole("link", { name: /关系标题 1.*互补搭配/ })).toHaveTextContent("查看专题视图 →");
  });

  it("does not invent an anchor or disabled button when the target is null", () => {
    renderList([makeConnection(1, { href: null })]);
    const row = screen.getByTestId("overview-connection-row");

    expect(within(row).getByText("没有已策展探索视图")).toBeTruthy();
    expect(within(row).queryByRole("link")).toBeNull();
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("resets to the first four relationships when the connections collection changes", async () => {
    const user = userEvent.setup();
    const initialConnections = Array.from({ length: 12 }, (_, index) => makeConnection(index + 1));
    const nextConnections = Array.from({ length: 12 }, (_, index) => makeConnection(index + 101));
    const view = renderList(initialConnections);

    await user.click(screen.getByRole("button", { name: "展开其余 8 条" }));
    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(12);

    view.rerender(
      <MemoryRouter>
        <OverviewConnectionList connections={nextConnections} />
      </MemoryRouter>,
    );

    expect(screen.getAllByTestId("overview-connection-row")).toHaveLength(4);
    expect(screen.getAllByTestId("overview-connection-row").map((row) => row.getAttribute("data-connection-key"))).toEqual(
      nextConnections.slice(0, 4).map((connection) => connection.key),
    );
    expect(screen.getByRole("button", { name: "展开其余 8 条" })).toHaveAttribute("aria-expanded", "false");
  });

  it("has no recommendation API or recommendation UI", () => {
    const { container } = renderList([makeConnection(1)]);

    expect(container.textContent).not.toMatch(/推荐|recommend/i);
    expect(container.querySelector('[data-testid*="recommend"]')).toBeNull();
  });
});
