import { render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { CollectionBreadcrumb } from "./CollectionBreadcrumb.js";

beforeAll(async () => { await i18nReady; });

describe("CollectionBreadcrumb", () => {
  it("renders nothing for a top-level workspace page", () => {
    const { container } = render(<MemoryRouter><CollectionBreadcrumb items={[]} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders links followed by one current item", () => {
    render(
      <MemoryRouter>
        <CollectionBreadcrumb items={[
          { label: "探索", to: "/collections/example/graph" },
          { label: "如何让停滞的谈判重新推进？", to: null },
        ]} />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(within(nav).getByRole("link", { name: "探索" })).toHaveAttribute("href", "/collections/example/graph");
    expect(within(nav).getByText("如何让停滞的谈判重新推进？")).toHaveAttribute("aria-current", "page");
  });
});
