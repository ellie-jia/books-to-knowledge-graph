import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { BookRuntime } from "@bkg/schema/src/book-runtime.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { MethodChainRuntime } from "@bkg/schema/src/method-chain-runtime.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { buildMethodChainModel } from "./method-chain-model.js";
import { MethodChainView } from "./MethodChainView.js";

beforeAll(async () => {
  await i18nReady;
});

function node(id: string, title: string, bookKey: string): KnowledgeNode {
  return {
    id,
    type: "method",
    title,
    summary: "占位概要。",
    bookKey,
    sourceKeys: [`${bookKey}/s`],
    provenance: "author_explicit",
    titleSource: "author_term",
  };
}

function edge(id: string, from: string, to: string, explanation: string): KnowledgeEdge {
  return {
    id,
    from,
    to,
    type: "supports",
    explanation,
    evidenceSourceKeys: ["advantage/s"],
    provenance: "agent_curated",
    crossBook: false,
  };
}

function book(key: string, displayIndex: number, title: string): BookRuntime {
  return {
    schemaVersion: 2,
    key,
    displayIndex,
    title,
    fullTitle: `${title}完整书名`,
    author: "作者",
    language: "zh-CN",
    focusSummary: "s",
    colorToken: `book-${displayIndex}`,
    localSourceFingerprint: "lsrc_7f21a9",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [],
    nodeIds: [],
    internalEdgeIds: [],
    canvas: {
      layout: "containers",
      groups: [
        { id: "g1", key: "group-a", bookKey: key, parentGroupId: null, title: "Group A", order: 1, kind: "book", placement: null, nodeIds: [] },
        { id: "g2", key: "group-b", bookKey: key, parentGroupId: null, title: "Group B", order: 2, kind: "book", placement: null, nodeIds: [] },
      ],
      positions: {},
      edgeIds: [],
    },
  };
}

const NODES = [
  node("n_diagnose", "识别谈判僵局", "advantage"),
  node("n_interests", "识别双方利益", "harvard"),
  node("n_reframe", "重构问题", "harvard"),
  node("n_options", "创造备选方案", "harvard"),
  // Branch-only nodes — deliberately distinct from the main-chain steps above, so "not visible
  // until the disclosure is expanded" assertions can't accidentally match a main-flow button.
  node("n_defer", "暂时搁置核心争议", "advantage"),
  node("n_return", "回到核心争议", "advantage"),
  node("n_pause", "暂停并重新评估", "harvard"),
];
const nodeById = new Map(NODES.map((n) => [n.id, n]));

const EDGES = [
  edge("e_diagnose_interests", "n_diagnose", "n_interests", "先诊断僵局类型，再判断利益所在。"),
  edge("e_interests_reframe", "n_interests", "n_reframe", "利益明确后才能重构问题。"),
  edge("e_reframe_options", "n_reframe", "n_options", "问题重构后才能生成备选方案。"),
  edge("e_defer_return", "n_defer", "n_return", "搁置后回到核心争议。"),
];
const edgeById = new Map(EDGES.map((e) => [e.id, e]));

const BOOKS = [book("advantage", 1, "优势谈判"), book("harvard", 2, "哈佛谈判术")];

const CHAIN: MethodChainRuntime = {
  schemaVersion: 2,
  type: "method-chain",
  key: "break-stalemate",
  title: "打破谈判僵局",
  goal: "让已经停滞的谈判重新进入可协商状态",
  requiredForRelease: true,
  entryNodeIds: ["n_diagnose"],
  steps: [
    { nodeId: "n_diagnose", role: "judgment" },
    { nodeId: "n_interests", role: "principle" },
    { nodeId: "n_reframe", role: "method" },
    { nodeId: "n_options", role: "action" },
  ],
  transitions: [
    { fromNodeId: "n_diagnose", toNodeId: "n_interests", edgeId: "e_diagnose_interests" },
    { fromNodeId: "n_interests", toNodeId: "n_reframe", edgeId: "e_interests_reframe" },
    { fromNodeId: "n_reframe", toNodeId: "n_options", edgeId: "e_reframe_options" },
  ],
  branches: [
    {
      when: "双方拒绝讨论核心争议",
      fromNodeId: "n_diagnose",
      nodeIds: ["n_defer", "n_return"],
      edgeIds: ["e_defer_return"],
    },
    {
      when: "重构仍未形成选项",
      fromNodeId: "n_reframe",
      nodeIds: ["n_pause"],
      edgeIds: [],
    },
  ],
  phases: [{ key: "diagnosis", title: "评估僵局", nodeIds: ["n_diagnose", "n_interests"] }],
  guide: {
    summary: "说明方法链。",
    conclusion: "按主链推进。",
    steps: [{ key: "step", title: "步骤", explanation: "解释。", why: "原因。", how: ["执行"], nodeIds: ["n_diagnose"], edgeIds: [], sourceKeys: ["advantage/s"] }],
    conditions: [{ text: "条件。", sourceKeys: ["advantage/s"] }],
    limitations: [{ text: "限制。", sourceKeys: ["advantage/s"] }],
  },
};

function renderChain() {
  const model = buildMethodChainModel(CHAIN, nodeById, edgeById);
  const onOpenNode = vi.fn();
  render(<MethodChainView model={model} books={BOOKS} onOpenNode={onOpenNode} />);
  return { onOpenNode };
}

describe("MethodChainView — desktop", () => {
  beforeAll(() => {
    stubMatchMedia(true);
  });

  it("renders the goal, a phase heading, and role columns with the entry step flagged", () => {
    renderChain();
    expect(screen.getByText(CHAIN.goal)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "评估僵局" })).toBeTruthy();

    // Two sections here (one phase-grouped, one ungrouped) each get their own role-column grid.
    expect(screen.getAllByTestId("method-chain-columns")).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "判断" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "原理" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "方法" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "行动" })).toBeTruthy();

    const entryButton = screen.getByRole("button", { name: /识别谈判僵局/ });
    expect(within(entryButton.closest("li")!).getByText("起点")).toBeTruthy();
  });

  it("never mounts a React Flow canvas", () => {
    renderChain();
    expect(document.querySelector(".react-flow")).toBeNull();
  });

  it("shows a phase heading with no disclosure control — always expanded, no aria-expanded anywhere near it", () => {
    renderChain();
    const heading = screen.getByRole("heading", { name: "评估僵局" });
    expect(heading.tagName).not.toBe("BUTTON");
    expect(heading.querySelector("[aria-expanded]")).toBeNull();
  });

  it("lists every transition with full explanation text, separately from the column flow", () => {
    renderChain();
    const list = screen.getByTestId("method-chain-transitions");
    expect(within(list).getByText(/先诊断僵局类型，再判断利益所在。/)).toBeTruthy();
    expect(within(list).getByText(/利益明确后才能重构问题。/)).toBeTruthy();
    expect(within(list).getByText(/问题重构后才能生成备选方案。/)).toBeTruthy();
  });

  it("renders a branch as a native collapsed-by-default disclosure button naming its condition", async () => {
    const user = userEvent.setup();
    renderChain();

    const disclosure = screen.getByRole("button", { name: /双方拒绝讨论核心争议/ });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /暂时搁置核心争议/ })).toBeNull();

    await user.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /暂时搁置核心争议/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /回到核心争议/ })).toBeTruthy();
    // The branch's own internal edge explanation must be visible once expanded.
    expect(screen.getByText("搁置后回到核心争议。")).toBeTruthy();
  });

  it("opens NodeDetails (via onOpenNode) when a step button is activated by keyboard", async () => {
    const user = userEvent.setup();
    const { onOpenNode } = renderChain();

    const stepButton = screen.getByRole("button", { name: /识别双方利益/ });
    stepButton.focus();
    await user.keyboard("{Enter}");
    expect(onOpenNode).toHaveBeenCalledWith("n_interests");
  });
});

describe("MethodChainView — mobile", () => {
  beforeAll(() => {
    stubMatchMedia(false);
  });

  it("renders a flat vertical step list in declaration order, not grouped into role columns", () => {
    renderChain();
    expect(screen.queryByTestId("method-chain-columns")).toBeNull();

    // One <ol> per section (a phase boundary is a real section break) — flatten across all of
    // them and confirm the overall declaration order survives regardless of that split.
    const lists = screen.getAllByTestId("method-chain-steps");
    const titles = lists.flatMap((list) => within(list).getAllByTestId("node-title").map((el) => el.textContent));
    expect(titles).toEqual(["识别谈判僵局", "识别双方利益", "重构问题", "创造备选方案"]);
  });

  it("shows each transition's explanation inline between the two steps it connects", () => {
    renderChain();
    // n_diagnose → n_interests are both in the first (phase) section; n_interests → n_reframe
    // crosses into the second (ungrouped) section — both must still render their explanation
    // right alongside the step they lead into, regardless of which section that step landed in.
    expect(screen.getByText("先诊断僵局类型，再判断利益所在。")).toBeTruthy();
    expect(screen.getByText("利益明确后才能重构问题。")).toBeTruthy();
  });

  it("still exposes the phase heading and branch disclosure on mobile", () => {
    renderChain();
    expect(screen.getByRole("heading", { name: "评估僵局" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /双方拒绝讨论核心争议/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("attaches every branch disclosure immediately after its declared origin step", () => {
    renderChain();
    const order = (before: Element, after: Element) =>
      Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);

    const diagnose = screen.getByRole("button", { name: /识别谈判僵局/ });
    const diagnoseBranch = screen.getByRole("button", { name: /双方拒绝讨论核心争议/ });
    const interests = screen.getByRole("button", { name: /识别双方利益/ });
    expect(order(diagnose, diagnoseBranch)).toBe(true);
    expect(order(diagnoseBranch, interests)).toBe(true);

    const reframe = screen.getByRole("button", { name: /重构问题/ });
    const reframeBranch = screen.getByRole("button", { name: /重构仍未形成选项/ });
    const options = screen.getByRole("button", { name: /创造备选方案/ });
    expect(order(reframe, reframeBranch)).toBe(true);
    expect(order(reframeBranch, options)).toBe(true);
  });

  it("never mounts a React Flow canvas", () => {
    renderChain();
    expect(document.querySelector(".react-flow")).toBeNull();
  });
});
