import { describe, expect, it } from "vitest";
import { viewCurationFileSchema } from "./view-curation.js";

const guide = {
  summary: "说明视图。",
  conclusion: "得到结论。",
  steps: [{ key: "step", title: "步骤", explanation: "解释。", why: "原因。", how: ["执行"], nodeKeys: ["views-alpha/node"], edgeKeys: [], sourceRefs: ["views-alpha/source"] }],
  conditions: [{ text: "条件。", sourceRefs: ["views-alpha/source"] }],
  limitations: [{ text: "限制。", sourceRefs: ["views-alpha/source"] }],
};

const preset = {
  type: "canvas-preset",
  key: "power-layers",
  kind: "layered",
  title: "权力感知与客观标准的层级",
  reason: "验证阶段测试用分层预设。",
  priority: 4,
  requiredForRelease: false,
  subject: "谈判力量的层级",
  grouping: {
    type: "custom",
    groups: [
      { key: "psychological", title: "心理感知层", order: 1, nodeKeys: ["views-alpha/perceived-power"] },
      { key: "objective", title: "客观标准层", order: 2, nodeKeys: ["views-beta/objective-standards"] },
    ],
  },
  layout: "vertical-bands",
  highlightEdgeKeys: ["collection/power-vs-standards"],
  guide,
};

const localBridges = {
  type: "local-bridges",
  title: "权限与决策桥梁",
  bridges: [
    {
      key: "authority-bridge",
      title: "权限核验通向决策链",
      reason: "两本书的权限判断与决策链条直接衔接。",
      priority: 2,
      requiredForRelease: false,
      coreEdgeKeys: ["collection/authority-to-decision-chain"],
      defaultContext: {
        upstreamDepth: 1,
        downstreamDepth: 0,
        nodeKeys: ["views-alpha/detect-stall", "views-alpha/verify-authority", "views-beta/decision-chain"],
        edgeKeys: ["views-alpha/detect-before-verify"],
      },
      guide,
    },
  ],
};

const methodChain = {
  type: "method-chain",
  key: "stalemate-chain",
  title: "从核验权限到进入决策链",
  goal: "验证阶段测试用方法链。",
  requiredForRelease: false,
  entryNodeKeys: ["views-alpha/detect-stall"],
  steps: [
    { nodeKey: "views-alpha/detect-stall", role: "judgment" },
    { nodeKey: "views-alpha/verify-authority", role: "method" },
  ],
  transitions: [
    { from: "views-alpha/detect-stall", to: "views-alpha/verify-authority", edgeKey: "views-alpha/detect-before-verify" },
  ],
  guide,
};

const overview = {
  type: "overview",
  recommendedConnectionKeys: ["authority-to-decision-chain"],
};

describe("viewCurationFileSchema", () => {
  it("accepts each of the four view file types", () => {
    expect(viewCurationFileSchema.parse(preset).type).toBe("canvas-preset");
    expect(viewCurationFileSchema.parse(localBridges).type).toBe("local-bridges");
    expect(viewCurationFileSchema.parse(methodChain).type).toBe("method-chain");
    expect(viewCurationFileSchema.parse(overview).type).toBe("overview");
  });

  it("still enforces canvasSemanticPreset's own rules (subject required for layered)", () => {
    const bad = { ...preset, subject: undefined };
    expect(viewCurationFileSchema.safeParse(bad).success).toBe(false);
  });

  it("still enforces methodChain's own rules (entry node must be a step)", () => {
    const bad = { ...methodChain, entryNodeKeys: ["views-alpha/does-not-appear-in-steps"] };
    expect(viewCurationFileSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an author-written full-graph preset", () => {
    /** 决定四：full-graph 由 Compiler 合成；抄一份主题清单只会和 Book Map 漂移。 */
    const bad = { ...preset, kind: "full-graph" };
    expect(viewCurationFileSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects compiler-owned layout fields written by the agent", () => {
    /** §6.4：positions / fitNodeIds / fitPadding 只存在于 Compiler 输出。 */
    for (const field of ["positions", "fitNodeIds", "fitPadding", "dimNonFocus"]) {
      expect(viewCurationFileSchema.safeParse({ ...preset, [field]: {} }).success).toBe(false);
    }
  });

  it("rejects priority 0, which is reserved for the synthesized full-graph preset", () => {
    expect(viewCurationFileSchema.safeParse({ ...preset, priority: 0 }).success).toBe(false);
    expect(
      viewCurationFileSchema.safeParse({
        ...localBridges,
        bridges: [{ ...localBridges.bridges[0]!, priority: 0 }],
      }).success,
    ).toBe(false);
  });

  it("rejects a duplicate bridge key within one local-bridges file", () => {
    const bad = { ...localBridges, bridges: [localBridges.bridges[0]!, { ...localBridges.bridges[0]! }] };
    expect(viewCurationFileSchema.safeParse(bad).success).toBe(false);
  });
});
