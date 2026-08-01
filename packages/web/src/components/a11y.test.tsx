import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { Overlay } from "./Overlay.js";
import { KnowledgeNodeCard, type NodeCardModel } from "./KnowledgeNodeCard.js";
import { i18nReady } from "../i18n/index.js";

beforeAll(async () => {
  await i18nReady;
});

const node: NodeCardModel = {
  id: "n_aaaaaa",
  type: "method",
  title: "暂时搁置核心争议",
  summary: "主要议题无法推进时，先处理外围议题。",
  bookTitle: "Fixture Alpha",
  displayIndex: 1,
  provenance: "author_explicit",
  titleSource: "curated_label",
};

const synthesisNode: NodeCardModel = {
  id: "n_bbbbbb",
  type: "claim",
  title: "组合解决路径",
  summary: "先恢复推进，再重构争议问题。",
  bookTitle: null,
  displayIndex: null,
  provenance: "ai_synthesis",
  titleSource: "curated_label",
};

describe("Overlay", () => {
  it("renders the same component in both placements", () => {
    const onClose = () => {};
    const { rerender } = render(
      <Overlay placement="side" open labelledBy="t" onClose={onClose}>
        <p id="t">内容</p>
      </Overlay>,
    );
    expect(screen.getByRole("dialog").getAttribute("data-placement")).toBe("side");
    rerender(
      <Overlay placement="bottom-sheet" open labelledBy="t" onClose={onClose}>
        <p id="t">内容</p>
      </Overlay>,
    );
    expect(screen.getByRole("dialog").getAttribute("data-placement")).toBe("bottom-sheet");
  });

  it("has no axe violations", async () => {
    render(
      <Overlay placement="side" open labelledBy="t" onClose={() => {}}>
        <p id="t">内容</p>
      </Overlay>,
    );
    // toHaveNoViolations 在运行时由 test-setup.ts 的 expect.extend 注册；
    // 没有走全局 declare module 补类型（见 test-setup.ts 顶部注释：会顶掉 vitest 自身
    // 的类型导出），这里用局部断言而不是把风险扩大到整个项目。
    // Overlay 现在用 createPortal 挂到 document.body，用 axe(document.body) 而不是
    // render() 返回的 container（后者只指向已被 portal 搬空的原始挂载点）。
    const result = (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void });
    result.toHaveNoViolations();
  });
});

describe("KnowledgeNodeCard", () => {
  it("folds title source, type, provenance and book into one accessible name", () => {
    render(<KnowledgeNodeCard node={node} />);
    const name = screen.getByRole("button").getAttribute("aria-label") ?? "";
    expect(name).toContain("暂时搁置核心争议");
    expect(name).toContain("AI 命名");
    expect(name).toContain("作者观点");
    expect(name).toContain("Fixture Alpha");
  });

  it("keeps the AI mark out of the tab order and out of the title text", () => {
    const { container } = render(<KnowledgeNodeCard node={node} />);
    expect(container.querySelectorAll("[tabindex]")).toHaveLength(0);
    expect(container.querySelector(".ai-mark")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByTestId("node-title").textContent).toBe("暂时搁置核心争议");
  });

  it("shows a provenance text label, not colour alone", () => {
    render(<KnowledgeNodeCard node={node} />);
    expect(screen.getByTestId("node-provenance").textContent).toBeTruthy();
  });

  it("shows a stable book index label, not colour alone (spec §4101/§4103)", () => {
    render(<KnowledgeNodeCard node={node} />);
    expect(screen.getByTestId("node-book-index").textContent).toBe("第 1 本");
    const name = screen.getByRole("button").getAttribute("aria-label") ?? "";
    expect(name).toContain("第 1 本");
  });

  it("omits the book index badge for an ai_synthesis node that belongs to no book", () => {
    render(<KnowledgeNodeCard node={synthesisNode} />);
    expect(screen.queryByTestId("node-book-index")).toBeNull();
  });

  it("renders an ai_synthesis node that belongs to no book", () => {
    render(<KnowledgeNodeCard node={synthesisNode} />);
    const name = screen.getByRole("button").getAttribute("aria-label") ?? "";
    expect(name).toContain("AI 综合");
    expect(name).toContain("综合自多本书");
    expect(name).not.toContain("来自");
  });

  it("builds the accessible name from one template, not concatenated fragments", () => {
    render(<KnowledgeNodeCard node={node} />);
    const name = screen.getByRole("button").getAttribute("aria-label") ?? "";
    // 模板决定语序与标点；片段拼接会在 en-US 下产生中文标点
    expect(name).toBe("暂时搁置核心争议。AI 命名，本书未直接使用此名称。方法，作者观点，来自Fixture Alpha，第 1 本");
  });

  it("keeps the same accessible name, AI mark, and book index contract once onOpen is wired (Task 9)", () => {
    const onOpen = vi.fn();
    render(<KnowledgeNodeCard node={node} onOpen={onOpen} />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-label")).toContain("暂时搁置核心争议");
    expect(screen.getByTestId("node-book-index").textContent).toBe("第 1 本");
    button.click();
    expect(onOpen).toHaveBeenCalledWith("n_aaaaaa");
  });

  it("has no axe violations with onOpen wired", async () => {
    const { container } = render(<KnowledgeNodeCard node={node} onOpen={() => {}} />);
    const result = (expect(await axe(container)) as unknown as { toHaveNoViolations(): void });
    result.toHaveNoViolations();
  });
});
