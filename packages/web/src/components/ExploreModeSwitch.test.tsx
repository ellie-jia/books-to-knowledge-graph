import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { ExploreModeSwitch } from "./ExploreModeSwitch.js";

beforeAll(async () => { await i18nReady; });

describe("ExploreModeSwitch", () => {
  it("links the index and canonical panorama as two real modes", () => {
    render(<MemoryRouter initialEntries={["/collections/fixture--f00001/explore"]}><ExploreModeSwitch routeKey="fixture--f00001" /></MemoryRouter>);
    expect(screen.getByRole("link", { name: /知识全景/ })).toHaveAttribute("href", "/collections/fixture--f00001/explore/knowledge-canvas?preset=full-graph");
    expect(screen.getByRole("link", { name: /专题视图/ })).toHaveAttribute("href", "/collections/fixture--f00001/explore");
    expect(screen.getByRole("link", { name: /专题视图/ })).toHaveAttribute("aria-current", "page");
  });

  it("marks only the panorama mode current on its canonical URL", () => {
    render(<MemoryRouter initialEntries={["/collections/fixture--f00001/explore/knowledge-canvas?preset=full-graph"]}><ExploreModeSwitch routeKey="fixture--f00001" /></MemoryRouter>);

    expect(screen.getByRole("link", { name: /知识全景/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /专题视图/ })).not.toHaveAttribute("aria-current");
    expect(screen.getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page")).toHaveLength(1);
  });
});
