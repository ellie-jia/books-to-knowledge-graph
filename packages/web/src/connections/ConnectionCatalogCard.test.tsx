import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { ConnectionCatalogCard } from "./ConnectionCatalogCard.js";
import type { ConnectionCatalogEntry } from "./connection-catalog-model.js";

const ROUTE_KEY = "negotiation-strategy--a13f2c";

const BOOKS = new Map([
  ["advantage", { title: "优势谈判" }],
  ["harvard", { title: "哈佛商学院谈判课" }],
]) as ReadonlyMap<string, { title: string }>;

const NODES = new Map([
  ["n_a1", { title: "识别谈判僵局" }],
  ["n_h1", { title: "聚焦利益而非立场" }],
]) as ReadonlyMap<string, { title: string }>;

const BASE_CONNECTION: ConnectionCatalogEntry = {
  connectionKey: "c1",
  edgeId: "e_1",
  title: "困境破局的具体抓手",
  type: "complementary_combination",
  explanation: "互补说明。",
  bookKeys: ["advantage", "harvard"],
  nodeIds: ["n_a1", "n_h1"],
  target: null,
};

function renderCard(connection: ConnectionCatalogEntry) {
  render(
    <MemoryRouter>
      <ul>
        <ConnectionCatalogCard connection={connection} bookByKey={BOOKS as never} nodeById={NODES as never} routeKey={ROUTE_KEY} />
      </ul>
    </MemoryRouter>,
  );
}

beforeAll(async () => {
  await i18nReady;
});

describe("ConnectionCatalogCard", () => {
  it("renders the curated title, both endpoint node titles, and the explanation", () => {
    renderCard(BASE_CONNECTION);
    expect(screen.getByText("困境破局的具体抓手")).toBeTruthy();
    expect(screen.getByText(/识别谈判僵局/)).toBeTruthy();
    expect(screen.getByText(/聚焦利益而非立场/)).toBeTruthy();
    expect(screen.getByText("互补说明。")).toBeTruthy();
  });

  it("links to the explore URL for a canvas target", () => {
    renderCard({ ...BASE_CONNECTION, target: { type: "canvas", viewKey: "knowledge-canvas", presetKey: "decision-authority" } });
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`,
    );
  });

  it("links to the explore URL for a method-chain target", () => {
    renderCard({ ...BASE_CONNECTION, target: { type: "method-chain", viewKey: "opening-moves", presetKey: null } });
    expect(screen.getByRole("link")).toHaveAttribute("href", `/collections/${ROUTE_KEY}/explore/opening-moves`);
  });

  it("shows the no-target message and no link when target is null, never a fake link", () => {
    renderCard({ ...BASE_CONNECTION, target: null });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByTestId("connection-catalog-no-target")).toBeTruthy();
  });

  it("gives the link an accessible name carrying the relation type, both book names, and the explanation", () => {
    renderCard({ ...BASE_CONNECTION, target: { type: "canvas", viewKey: "knowledge-canvas", presetKey: "p" } });
    const link = screen.getByRole("link");
    const name = link.getAttribute("aria-label") ?? "";
    expect(name).toContain("互补搭配");
    expect(name).toContain("优势谈判");
    expect(name).toContain("哈佛商学院谈判课");
    expect(name).toContain("互补说明。");
  });
});
