import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { GuidedCaveats } from "./GuidedCaveats.js";

beforeAll(async () => { await i18nReady; });

describe("GuidedCaveats", () => {
  it("renders conditions and limitations without repeating their source links", () => {
    const source = { key: "s", bookKey: "a", bookTitle: "第一本书", chapterKey: "ch01", chapterLabel: "第一章", quote: "原文", href: "/sources?s=1" };
    render(<MemoryRouter><GuidedCaveats conditions={[{ text: "条件", sources: [source] }]} limitations={[{ text: "限制", sources: [source] }]} /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "什么时候适用" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "局限" })).toBeTruthy();
    expect(screen.getByText("条件")).toBeTruthy();
    expect(screen.getByText("限制")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
