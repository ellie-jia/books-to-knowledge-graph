import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { QuestionReadingView } from "./QuestionReadingView.js";
import type { QuestionReadingModel } from "./guided-reading-model.js";

vi.mock("./KnowledgeCanvas.js", () => ({ KnowledgeCanvas: () => <div data-testid="desktop-figure" /> }));
vi.mock("./MobileKnowledgeCanvas.js", () => ({ MobileKnowledgeCanvas: () => <div data-testid="mobile-figure" /> }));

const model = {
  category: "question", title: "如何推进", purpose: "回答问题", requiredForRelease: false,
  coverage: { kind: "question", nodeCount: 2 }, books: [], conclusion: "结论", summary: "总结", roleShape: [], conditions: [], limitations: [], figurePreset: { layoutEdgeIds: [], supportLinks: [] },
  steps: [
    { key: "one", title: "第一步", explanation: "先看这里", why: "因为一", how: ["行动一"], nodes: [{ id: "n1", title: "节点一", summary: "", book: null }], edgeIds: [], sources: [] },
    { key: "two", title: "第二步", explanation: "再看那里", why: "因为二", how: ["行动二"], nodes: [{ id: "n2", title: "节点二", summary: "", book: null }], edgeIds: [], sources: [] },
  ],
} as unknown as QuestionReadingModel;

beforeAll(async () => { await i18nReady; });

describe("QuestionReadingView", () => {
  it("renders header, ruled step order, figure, and caveats with local pressed state", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();
    render(<MemoryRouter><QuestionReadingView model={model} nodes={[]} edges={[]} books={[]} onOpenNode={vi.fn()} /></MemoryRouter>);
    expect(screen.getByRole("heading", { level: 1, name: "如何推进" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "步骤" })).toBeTruthy();
    expect(screen.getByText("点任一步，图版高亮它引用的知识点")).toBeTruthy();
    expect(screen.getAllByText("为什么／怎么做／依据")).toHaveLength(2);
    const first = screen.getByRole("button", { name: /第一步/ });
    expect(first).toHaveAttribute("aria-pressed", "false");
    await user.click(first);
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /第二步/ })).toHaveAttribute("aria-pressed", "false");
    expect(document.querySelector(".guided-figure")).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
