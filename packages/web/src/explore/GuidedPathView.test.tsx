import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { GuidedPathView } from "./GuidedPathView.js";
import type { PathReadingModel } from "./guided-reading-model.js";

const model = {
  category: "cross-book", title: "从观点到行动", purpose: "解释组合", requiredForRelease: false,
  coverage: { kind: "cross-book", coreNodeCount: 2, contextNodeCount: 1 }, books: [], conclusion: "结论", summary: "总结", roleShape: [], conditions: [], limitations: [], contextNodes: [{ id: "ctx", title: "上下文", summary: "", book: null }],
  blocks: [{ index: 0, key: "a", title: "第一段", explanation: "解释", why: "原因", how: ["行动"], nodes: [{ id: "n1", title: "困境与动力重建", summary: "", book: { displayIndex: 1, title: "优势谈判" } }], edgeIds: [], sources: [], methodNodes: [], transitionsAfter: [] }],
} as unknown as PathReadingModel;

beforeAll(async () => { await i18nReady; });

describe("GuidedPathView", () => {
  it("marks ordinary guided entries as source-first", () => {
    const onOpenNode = vi.fn();
    render(<MemoryRouter><GuidedPathView model={model} onOpenNode={onOpenNode} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /困境与动力重建/ }));
    expect(onOpenNode).toHaveBeenCalledWith("n1", { initialDisclosure: "sources" });
  });

  it("marks a node reached through a guided relation as relation-first", () => {
    const onOpenNode = vi.fn();
    const relationModel = {
      ...model,
      category: "method",
      blocks: [{
        ...model.blocks[0],
        nodes: [],
        methodNodes: [{
          node: { id: "n1", title: "起点", summary: "", book: { displayIndex: 1, title: "优势谈判" } },
          role: "principle",
          isEntry: true,
          phase: null,
          transitionsAfter: [],
          branches: [{
            when: "如果出现新情况",
            fromNode: { id: "n1", title: "起点", summary: "", book: { displayIndex: 1, title: "优势谈判" } },
            steps: [{
              node: { id: "n2", title: "关系后的节点", summary: "", book: { displayIndex: 1, title: "优势谈判" } },
              incomingTransition: {
                edgeId: "e1", fromNodeId: "n1", toNodeId: "n2", type: "supports", explanation: "关系说明。",
                fromNodeTitle: "起点", toNodeTitle: "关系后的节点", fromBook: null, toBook: null, crossBook: false,
              },
              branches: [],
            }],
          }],
        }],
      }],
    } as unknown as PathReadingModel;

    render(<MemoryRouter><GuidedPathView model={relationModel} onOpenNode={onOpenNode} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /关系后的节点/ }));
    expect(onOpenNode).toHaveBeenCalledWith("n2", { initialDisclosure: "relations" });
  });

  it("uses one ordered path skeleton and labels bridge content as explanation", () => {
    render(<MemoryRouter><GuidedPathView model={model} onOpenNode={vi.fn()} /></MemoryRouter>);
    expect(document.querySelector(".guided-path")).toBeTruthy();
    expect(screen.getByText("以下顺序解释书中观点如何组合，不代表必须依次执行的工作流。")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "关联上下文" })).toBeTruthy();
    expect(document.querySelector(".react-flow")).toBeNull();
  });

  it("keeps the node title and book on one inline identity line", () => {
    render(<MemoryRouter><GuidedPathView model={model} onOpenNode={vi.fn()} /></MemoryRouter>);
    expect(document.querySelector(".guided-path-node-copy")?.textContent).toBe("困境与动力重建 · 优势谈判");
  });
});
