import { describe, expect, it } from "vitest";
import { canvasSemanticPresetSchema, methodChainSchema } from "./presentation.js";

const guide = {
  summary: "说明视图。",
  conclusion: "得到结论。",
  steps: [{ key: "step", title: "步骤", explanation: "解释。", why: "原因。", how: ["执行"], nodeKeys: ["fixture-alpha/node"], edgeKeys: [], sourceRefs: ["fixture-alpha/source"] }],
  conditions: [{ text: "条件。", sourceRefs: ["fixture-alpha/source"] }],
  limitations: [{ text: "限制。", sourceRefs: ["fixture-alpha/source"] }],
};

const bookColumnsPreset = {
  key: "breaking-deadlock",
  kind: "common-question",
  title: "如何打破谈判僵局？",
  reason: "两本示例书对同一问题给出不同回答路径。",
  priority: 1,
  requiredForRelease: true,
  grouping: {
    type: "book-columns",
    bookKeys: ["fixture-alpha", "fixture-beta"],
    ungrouped: {
      placement: "side-column",
      overrides: [{ match: "ai-synthesis", placement: "below-convergence" }],
    },
  },
  layout: "columns",
  focusNodeKeys: ["fixture-alpha/suspend-core-dispute"],
  highlightEdgeKeys: ["collection/suspend-supports-reframe"],
  guide,
};

describe("canvasSemanticPresetSchema", () => {
  it("accepts a book-columns preset", () => {
    expect(canvasSemanticPresetSchema.parse(bookColumnsPreset)).toBeTruthy();
  });

  it("rejects mixing grouping variants", () => {
    const bad = {
      ...bookColumnsPreset,
      grouping: {
        type: "book-columns",
        bookKeys: ["fixture-alpha"],
        groupRefs: ["fixture-alpha/preparation"],
      },
    };
    expect(canvasSemanticPresetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unknown ungrouped placement", () => {
    const bad = {
      ...bookColumnsPreset,
      grouping: { type: "book-columns", bookKeys: ["fixture-alpha"], ungrouped: { placement: "float" } },
    };
    expect(canvasSemanticPresetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate ai-synthesis placement overrides", () => {
    expect(
      canvasSemanticPresetSchema.safeParse({
        ...bookColumnsPreset,
        grouping: {
          type: "book-columns",
          bookKeys: ["fixture-alpha"],
          ungrouped: {
            placement: "side-column",
            overrides: [
              { match: "ai-synthesis", placement: "below-convergence" },
              { match: "ai-synthesis", placement: "context-periphery" },
            ],
          },
        },
      }).success,
    ).toBe(false);
  });

  it("rejects an unqualified node reference", () => {
    const bad = { ...bookColumnsPreset, focusNodeKeys: ["suspend-core-dispute"] };
    expect(canvasSemanticPresetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects compiler-owned position fields", () => {
    const bad = { ...bookColumnsPreset, positions: { "fixture-alpha/x": { x: 1, y: 2 } } };
    expect(canvasSemanticPresetSchema.safeParse(bad).success).toBe(false);
  });

  it("requires subject and at least two custom groups for layered presets", () => {
    const layered = {
      key: "influence-levels",
      kind: "layered",
      title: "影响层级",
      reason: "两本书讨论同一结果的不同尺度。",
      priority: 2,
      requiredForRelease: false,
      subject: "谈判结果",
      grouping: {
        type: "custom",
        groups: [
          { key: "organization", title: "组织与权限", order: 1, nodeKeys: ["fixture-beta/decision-authority"] },
          { key: "individual", title: "个人行为", order: 2, nodeKeys: ["fixture-alpha/suspend-core-dispute"] },
        ],
        ungrouped: { placement: "trailing-band", title: "其他" },
      },
      layout: "vertical-bands",
      focusNodeKeys: [],
      highlightEdgeKeys: [],
      guide,
    };
    expect(canvasSemanticPresetSchema.parse(layered)).toBeTruthy();

    const { subject: _omitted, ...withoutSubject } = layered;
    expect(canvasSemanticPresetSchema.safeParse(withoutSubject).success).toBe(false);

    const oneGroup = { ...layered, grouping: { ...layered.grouping, groups: [layered.grouping.groups[0]!] } };
    expect(canvasSemanticPresetSchema.safeParse(oneGroup).success).toBe(false);
  });

  it("rejects duplicate custom group keys", () => {
    const dup = {
      ...bookColumnsPreset,
      kind: "multi-perspective",
      subject: "谈判力量",
      layout: "radial",
      grouping: {
        type: "custom",
        groups: [
          { key: "same", title: "视角一", order: 1, nodeKeys: ["fixture-alpha/a"] },
          { key: "same", title: "视角二", order: 2, nodeKeys: ["fixture-beta/b"] },
        ],
      },
    };
    expect(canvasSemanticPresetSchema.safeParse(dup).success).toBe(false);
  });
});

const chain = {
  type: "method-chain",
  key: "break-deadlock",
  title: "打破僵局",
  goal: "让停滞的谈判重新进入可协商状态",
  requiredForRelease: true,
  entryNodeKeys: ["fixture-alpha/suspend-core-dispute"],
  steps: [
    { nodeKey: "fixture-alpha/suspend-core-dispute", role: "method" },
    { nodeKey: "fixture-beta/reframe-position-as-interest", role: "action" },
  ],
  transitions: [
    {
      from: "fixture-alpha/suspend-core-dispute",
      to: "fixture-beta/reframe-position-as-interest",
      edgeKey: "collection/suspend-supports-reframe",
    },
  ],
  branches: [],
  phases: [],
  guide,
};

describe("methodChainSchema", () => {
  it("accepts a two-step chain", () => {
    expect(methodChainSchema.parse(chain)).toBeTruthy();
  });

  it("rejects a transition endpoint that is not a step", () => {
    const bad = {
      ...chain,
      transitions: [{ from: "fixture-alpha/suspend-core-dispute", to: "fixture-beta/unknown", edgeKey: "collection/x" }],
    };
    expect(methodChainSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an entry node that is not a step", () => {
    const bad = { ...chain, entryNodeKeys: ["fixture-beta/not-a-step"] };
    expect(methodChainSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a cyclic chain", () => {
    const bad = {
      ...chain,
      transitions: [
        ...chain.transitions,
        {
          from: "fixture-beta/reframe-position-as-interest",
          to: "fixture-alpha/suspend-core-dispute",
          edgeKey: "collection/back-edge",
        },
      ],
    };
    const result = methodChainSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes("循环"))).toBe(true);
    }
  });

  it("rejects an empty goal", () => {
    expect(methodChainSchema.safeParse({ ...chain, goal: "" }).success).toBe(false);
  });

  it("accepts phases that only carry a title and always render expanded", () => {
    const withPhases = {
      ...chain,
      phases: [
        {
          key: "diagnosis",
          title: "评估僵局",
          nodeKeys: ["fixture-alpha/suspend-core-dispute"],
        },
      ],
    };
    expect(methodChainSchema.parse(withPhases)).toBeTruthy();
  });

  it("rejects a phase carrying the removed collapsedByDefault field", () => {
    const bad = {
      ...chain,
      phases: [
        {
          key: "diagnosis",
          title: "评估僵局",
          nodeKeys: ["fixture-alpha/suspend-core-dispute"],
          collapsedByDefault: false,
        },
      ],
    };
    expect(methodChainSchema.safeParse(bad).success).toBe(false);
  });
});
