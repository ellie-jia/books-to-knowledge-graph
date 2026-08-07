import { describe, expect, it } from "vitest";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { MethodChainRuntime } from "@bkg/schema/src/method-chain-runtime.js";
import { buildMethodChainModel } from "./method-chain-model.js";

function node(id: string, title: string): KnowledgeNode {
  return {
    id,
    type: "method",
    title,
    summary: "占位概要。",
    bookKey: "advantage",
    sourceKeys: ["advantage/s"],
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

const NODES = [
  node("n_diagnose", "识别僵局原因"),
  node("n_interests", "识别利益"),
  node("n_reframe", "重构问题"),
  node("n_options", "创造备选方案"),
  node("n_defer", "暂时搁置"),
  node("n_peripheral", "处理外围问题"),
  node("n_return", "回到核心争议"),
];
const nodeById = new Map(NODES.map((n) => [n.id, n]));

const EDGES = [
  edge("e_diagnose_interests", "n_diagnose", "n_interests", "先诊断僵局类型，再判断利益所在。"),
  edge("e_interests_reframe", "n_interests", "n_reframe", "利益明确后才能重构问题。"),
  edge("e_reframe_options", "n_reframe", "n_options", "问题重构后才能生成备选方案。"),
  edge("e_defer_peripheral", "n_defer", "n_peripheral", "先搁置核心争议。"),
  edge("e_peripheral_return", "n_peripheral", "n_return", "外围问题解决后回到核心争议。"),
];
const edgeById = new Map(EDGES.map((e) => [e.id, e]));

function chain(overrides: Partial<MethodChainRuntime> = {}): MethodChainRuntime {
  return {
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
    branches: [],
    phases: [],
    guide: {
      summary: "说明方法链。",
      conclusion: "按主链推进。",
      steps: [{ key: "step", title: "步骤", explanation: "解释。", why: "原因。", how: ["执行"], nodeIds: ["n_diagnose"], edgeIds: [], sourceKeys: ["advantage/s"] }],
      conditions: [{ text: "条件。", sourceKeys: ["advantage/s"] }],
      limitations: [{ text: "限制。", sourceKeys: ["advantage/s"] }],
    },
    ...overrides,
  };
}

describe("buildMethodChainModel", () => {
  it("preserves steps' declaration order across the flattened section step lists", () => {
    const model = buildMethodChainModel(chain(), nodeById, edgeById);
    const flatIds = model.sections.flatMap((section) => section.steps.map((step) => step.node.id));
    expect(flatIds).toEqual(["n_diagnose", "n_interests", "n_reframe", "n_options"]);
  });

  it("preserves each step's declared role", () => {
    const model = buildMethodChainModel(chain(), nodeById, edgeById);
    const roleByNodeId = new Map(
      model.sections.flatMap((section) => section.steps.map((step) => [step.node.id, step.role] as const)),
    );
    expect(roleByNodeId.get("n_diagnose")).toBe("judgment");
    expect(roleByNodeId.get("n_interests")).toBe("principle");
    expect(roleByNodeId.get("n_reframe")).toBe("method");
    expect(roleByNodeId.get("n_options")).toBe("action");
  });

  it("marks entryNodeIds as entry steps and every other step as not-entry", () => {
    const model = buildMethodChainModel(chain(), nodeById, edgeById);
    const entryFlags = new Map(
      model.sections.flatMap((section) => section.steps.map((step) => [step.node.id, step.isEntry] as const)),
    );
    expect(entryFlags.get("n_diagnose")).toBe(true);
    expect(entryFlags.get("n_interests")).toBe(false);
  });

  it("groups a section's steps into role columns in the canonical 原理→判断→方法→行动 order", () => {
    const model = buildMethodChainModel(chain(), nodeById, edgeById);
    expect(model.sections).toHaveLength(1);
    const roles = model.sections[0]!.roleColumns.map((column) => column.role);
    expect(roles).toEqual(["principle", "judgment", "method", "action"]);
    // every column present here has exactly one step in this fixture
    for (const column of model.sections[0]!.roleColumns) expect(column.steps).toHaveLength(1);
  });

  it("omits role columns with zero steps rather than rendering empty ones", () => {
    const judgmentAndActionOnly = chain({
      steps: [
        { nodeId: "n_diagnose", role: "judgment" },
        { nodeId: "n_options", role: "action" },
      ],
      transitions: [],
    });
    const model = buildMethodChainModel(judgmentAndActionOnly, nodeById, edgeById);
    expect(model.sections[0]!.roleColumns.map((column) => column.role)).toEqual(["judgment", "action"]);
  });

  it("resolves every transition to its real from/to nodes and edge object (with explanation)", () => {
    const model = buildMethodChainModel(chain(), nodeById, edgeById);
    expect(model.transitions).toEqual([
      { from: nodeById.get("n_diagnose"), to: nodeById.get("n_interests"), edge: edgeById.get("e_diagnose_interests") },
      { from: nodeById.get("n_interests"), to: nodeById.get("n_reframe"), edge: edgeById.get("e_interests_reframe") },
      { from: nodeById.get("n_reframe"), to: nodeById.get("n_options"), edge: edgeById.get("e_reframe_options") },
    ]);
    expect(model.transitions[0]!.edge.explanation).toBe("先诊断僵局类型，再判断利益所在。");
  });

  it("keeps every step ungrouped (phaseTitle: null) when the chain declares no phases", () => {
    const model = buildMethodChainModel(chain(), nodeById, edgeById);
    expect(model.sections.every((section) => section.phaseTitle === null)).toBe(true);
  });

  it("groups exactly a phase's declared nodeIds into one titled section, in original step order", () => {
    const withPhases = chain({
      phases: [
        { key: "diagnosis", title: "评估僵局", nodeIds: ["n_diagnose", "n_interests"] },
        { key: "response", title: "形成应对方案", nodeIds: ["n_reframe", "n_options"] },
      ],
    });
    const model = buildMethodChainModel(withPhases, nodeById, edgeById);
    expect(model.sections).toHaveLength(2);
    expect(model.sections[0]).toMatchObject({
      phaseTitle: "评估僵局",
      steps: [{ node: nodeById.get("n_diagnose") }, { node: nodeById.get("n_interests") }],
    });
    expect(model.sections[1]).toMatchObject({
      phaseTitle: "形成应对方案",
      steps: [{ node: nodeById.get("n_reframe") }, { node: nodeById.get("n_options") }],
    });
  });

  it("leaves steps outside any declared phase in one shared ungrouped section rather than dropping them", () => {
    const partialPhases = chain({
      phases: [{ key: "diagnosis", title: "评估僵局", nodeIds: ["n_diagnose", "n_interests"] }],
    });
    const model = buildMethodChainModel(partialPhases, nodeById, edgeById);
    // The two trailing ungrouped steps are consecutive, so they share one section — there's no
    // real boundary between them, unlike the earlier switch out of the "评估僵局" phase.
    expect(model.sections.map((section) => section.phaseTitle)).toEqual(["评估僵局", null]);
    expect(model.sections.flatMap((section) => section.steps.map((step) => step.node.id))).toEqual([
      "n_diagnose",
      "n_interests",
      "n_reframe",
      "n_options",
    ]);
  });

  it("opens a separate ungrouped section when two ungrouped spans are interrupted by a phase", () => {
    const interrupted = chain({
      steps: [
        { nodeId: "n_diagnose", role: "judgment" },
        { nodeId: "n_interests", role: "principle" },
        { nodeId: "n_reframe", role: "method" },
      ],
      transitions: [],
      phases: [{ key: "response", title: "形成应对方案", nodeIds: ["n_interests"] }],
    });
    const model = buildMethodChainModel(interrupted, nodeById, edgeById);
    expect(model.sections.map((section) => ({ phaseTitle: section.phaseTitle, ids: section.steps.map((s) => s.node.id) }))).toEqual([
      { phaseTitle: null, ids: ["n_diagnose"] },
      { phaseTitle: "形成应对方案", ids: ["n_interests"] },
      { phaseTitle: null, ids: ["n_reframe"] },
    ]);
  });

  it("keeps branches as a separate list, never merged into the main sections/steps", () => {
    const withBranch = chain({
      steps: [{ nodeId: "n_diagnose", role: "judgment" }],
      transitions: [],
      branches: [
        {
          when: "双方拒绝讨论核心争议",
          fromNodeId: "n_diagnose",
          nodeIds: ["n_defer", "n_peripheral", "n_return"],
          edgeIds: ["e_defer_peripheral", "e_peripheral_return"],
        },
      ],
    });
    const model = buildMethodChainModel(withBranch, nodeById, edgeById);
    expect(model.sections.flatMap((section) => section.steps.map((step) => step.node.id))).toEqual(["n_diagnose"]);
    expect(model.branches).toHaveLength(1);
  });

  it("resolves a branch's first step with no incoming edge, and every later step with its real connecting edge", () => {
    const withBranch = chain({
      branches: [
        {
          when: "双方拒绝讨论核心争议",
          fromNodeId: "n_diagnose",
          nodeIds: ["n_defer", "n_peripheral", "n_return"],
          edgeIds: ["e_defer_peripheral", "e_peripheral_return"],
        },
      ],
    });
    const model = buildMethodChainModel(withBranch, nodeById, edgeById);
    const [branch] = model.branches;
    expect(branch!.when).toBe("双方拒绝讨论核心争议");
    expect(branch!.fromNode).toBe(nodeById.get("n_diagnose"));
    expect(branch!.steps).toEqual([
      { node: nodeById.get("n_defer"), incomingEdge: null },
      { node: nodeById.get("n_peripheral"), incomingEdge: edgeById.get("e_defer_peripheral") },
      { node: nodeById.get("n_return"), incomingEdge: edgeById.get("e_peripheral_return") },
    ]);
  });

  it("passes through title and goal verbatim", () => {
    const model = buildMethodChainModel(chain(), nodeById, edgeById);
    expect(model.title).toBe("打破谈判僵局");
    expect(model.goal).toBe("让已经停滞的谈判重新进入可协商状态");
  });
});
