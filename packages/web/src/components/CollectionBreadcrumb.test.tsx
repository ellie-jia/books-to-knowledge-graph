import { render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { CollectionBreadcrumb, type CollectionBreadcrumbProps } from "./CollectionBreadcrumb.js";

const MULTI_BOOK: CollectionBreadcrumbProps = {
  routeKey: "negotiation-strategy--a13f2c",
  name: "谈判策略",
  singleBookKey: null,
  isMultiBook: true,
  hasExploration: true,
  hasSkill: true,
  bookTitle: null,
};

const SINGLE_BOOK: CollectionBreadcrumbProps = {
  routeKey: "single-book--f00009",
  name: "谈判策略",
  singleBookKey: "advantage",
  isMultiBook: false,
  hasExploration: false,
  hasSkill: false,
  bookTitle: null,
};

function renderBreadcrumb(props: CollectionBreadcrumbProps, initialPath = `/collections/${props.routeKey}`) {
  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <CollectionBreadcrumb {...props} />
    </MemoryRouter>,
  );
}

beforeAll(async () => {
  await i18nReady;
});

describe("CollectionBreadcrumb", () => {
  it("shows the Collection name as the current, non-link page on the workspace home", () => {
    renderBreadcrumb(MULTI_BOOK);

    const nav = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(within(nav).getByText("谈判策略")).toHaveAttribute("aria-current", "page");
    expect(within(nav).queryByRole("link")).toBeNull();
  });

  it.each([
    ["/connections", "书间关联"],
    ["/explore/knowledge-canvas", "探索"],
    ["/skill", "Collection Skill"],
    ["/sources", "来源"],
  ])("links the Collection home and marks %s as the current breadcrumb segment", (suffix, label) => {
    renderBreadcrumb(MULTI_BOOK, `/collections/${MULTI_BOOK.routeKey}${suffix}`);

    const nav = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(within(nav).getByRole("link", { name: "谈判策略" })).toHaveAttribute(
      "href",
      `/collections/${MULTI_BOOK.routeKey}`,
    );
    expect(within(nav).getByText(label)).toHaveAttribute("aria-current", "page");
  });

  it("turns the Collection name into a link back to Overview and appends the open book once inside a multi-book Book Map", () => {
    renderBreadcrumb(
      { ...MULTI_BOOK, bookTitle: "优势谈判" },
      `/collections/${MULTI_BOOK.routeKey}/books/advantage`,
    );

    const nav = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    const link = within(nav).getByRole("link", { name: "谈判策略" });
    expect(link).toHaveAttribute("href", "/collections/negotiation-strategy--a13f2c");
    expect(within(nav).getByText("优势谈判")).toHaveAttribute("aria-current", "page");
  });

  it("keeps the single-book Book Map's breadcrumb to just the Collection name, since that page already is the workspace home", () => {
    // Defensive: even if a caller passed a bookTitle, a single-book Collection's Book Map has no
    // separate Overview to link back to — workspaceHomePath already points at this very page.
    renderBreadcrumb(
      { ...SINGLE_BOOK, bookTitle: "优势谈判" },
      `/collections/${SINGLE_BOOK.routeKey}/books/advantage`,
    );

    const nav = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(within(nav).getByText("谈判策略")).toHaveAttribute("aria-current", "page");
    expect(within(nav).queryByRole("link")).toBeNull();
    expect(within(nav).queryByText("优势谈判")).toBeNull();
  });
});
