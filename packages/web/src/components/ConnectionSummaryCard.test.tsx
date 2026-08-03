import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { ConnectionSummaryCard } from "./ConnectionSummaryCard.js";

const ROUTE_KEY = "negotiation-strategy--a13f2c";

const BOOKS = new Map([
  ["advantage", { title: "优势谈判" }],
  ["harvard", { title: "哈佛商学院谈判课" }],
]) as ReadonlyMap<string, { title: string }>;

const BASE_CONNECTION = {
  connectionKey: "c1",
  edgeId: "e_1",
  title: "困境破局的具体抓手",
  type: "complementary_combination" as const,
  explanation: "互补说明。",
  bookKeys: ["advantage", "harvard"],
  nodeIds: ["n_a1", "n_h1"],
};

function renderCard(connection: typeof BASE_CONNECTION & { target: unknown }) {
  render(
    <MemoryRouter>
      <ul>
        <ConnectionSummaryCard connection={connection as never} books={BOOKS as never} routeKey={ROUTE_KEY} />
      </ul>
    </MemoryRouter>,
  );
}

beforeAll(async () => {
  await i18nReady;
});

describe("ConnectionSummaryCard", () => {
  it("links to the knowledge-canvas explore URL for a canvas target", () => {
    renderCard({ ...BASE_CONNECTION, target: { type: "canvas", viewKey: "knowledge-canvas", presetKey: "stalemate-process-bridge" } });

    const link = screen.getByRole("link");
    expect(link).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=stalemate-process-bridge`,
    );
  });

  it("links to the method-chain explore URL for a method-chain target", () => {
    renderCard({ ...BASE_CONNECTION, target: { type: "method-chain", viewKey: "stalemate-to-audience", presetKey: null } });

    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", `/collections/${ROUTE_KEY}/explore/stalemate-to-audience`);
  });

  it("renders the curated title verbatim", () => {
    renderCard({ ...BASE_CONNECTION, target: null });
    expect(screen.getByText("困境破局的具体抓手")).toBeTruthy();
  });

  it("shows explanation, book names, and relation type but no link when target is null", () => {
    renderCard({ ...BASE_CONNECTION, target: null });

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("互补说明。")).toBeTruthy();
    expect(screen.getByText(/优势谈判/)).toBeTruthy();
    expect(screen.getByText(/哈佛商学院谈判课/)).toBeTruthy();
  });

  it("gives the link an accessible name carrying the relation type, both full book names, and the explanation", () => {
    renderCard({ ...BASE_CONNECTION, target: { type: "canvas", viewKey: "knowledge-canvas", presetKey: "p" } });

    const link = screen.getByRole("link");
    const name = link.getAttribute("aria-label") ?? link.textContent ?? "";
    expect(name).toContain("互补搭配");
    expect(name).toContain("优势谈判");
    expect(name).toContain("哈佛商学院谈判课");
    expect(name).toContain("互补说明。");
  });

  it("never renders a clickable element when there is no target, even styled to look like one", () => {
    renderCard({ ...BASE_CONNECTION, target: null });
    expect(screen.queryByTestId("connection-summary-link")).toBeNull();
  });
});
