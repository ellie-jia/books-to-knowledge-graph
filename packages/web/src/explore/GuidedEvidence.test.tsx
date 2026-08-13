import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { GuidedEvidenceDisclosure } from "./GuidedEvidence.js";

beforeAll(async () => { await i18nReady; });

describe("GuidedEvidence", () => {
  it("keeps evidence collapsed and preserves exact source links", () => {
    render(<MemoryRouter><GuidedEvidenceDisclosure label="为什么、怎么做、知识点与依据" why="因为有效" how={["执行"]} nodes={[{ id: "n", title: "观点", summary: "", book: null }]} sources={[{ key: "s", bookKey: "a", bookTitle: "第一本书", chapterKey: "ch01", chapterLabel: "第一章", quote: "原文", href: "/sources?s=1" }]} /></MemoryRouter>);
    const disclosure = screen.getByText("为什么、怎么做、知识点与依据").closest("details");
    expect(disclosure).toBeTruthy();
    expect(disclosure).not.toHaveAttribute("open");
    expect(screen.getByRole("link")).toHaveAttribute("href", "/sources?s=1");
  });
});
