import { describe, expect, it } from "vitest";
import {
  canvasRuntimeGroupSchema,
  canvasRuntimePresetSchema,
  knowledgePresentationSchema,
} from "./canvas-runtime.js";

const semanticGroup = {
  id: "views-alpha/alpha-diagnosis",
  key: "alpha-diagnosis",
  bookKey: "views-alpha",
  parentGroupId: null,
  title: "停滞诊断与权限核验",
  order: 1,
  kind: "semantic",
  placement: null,
  nodeIds: ["n_abc123"],
};

describe("canvasRuntimeGroupSchema", () => {
  it("accepts a semantic leaf group with at least one node", () => {
    expect(canvasRuntimeGroupSchema.parse(semanticGroup)).toBeTruthy();
  });

  it("accepts an empty book container", () => {
    expect(
      canvasRuntimeGroupSchema.parse({ ...semanticGroup, kind: "book", nodeIds: [] }),
    ).toBeTruthy();
  });

  it("rejects a book container that holds nodes directly", () => {
    /** kind=book 是纯结构容器：知识节点只能挂在叶子分组上。 */
    expect(canvasRuntimeGroupSchema.safeParse({ ...semanticGroup, kind: "book" }).success).toBe(false);
  });

  it("rejects a non-book leaf group with no nodes", () => {
    expect(canvasRuntimeGroupSchema.safeParse({ ...semanticGroup, nodeIds: [] }).success).toBe(false);
  });

  it("accepts a system context group with a placement and no book or parent", () => {
    expect(
      canvasRuntimeGroupSchema.parse({
        ...semanticGroup,
        id: "system/context",
        key: "context",
        bookKey: null,
        kind: "context",
        placement: "context-periphery",
      }),
    ).toBeTruthy();
  });

  it("accepts a convergence group for synthesis nodes", () => {
    expect(
      canvasRuntimeGroupSchema.parse({
        ...semanticGroup,
        id: "system/convergence",
        key: "convergence",
        bookKey: null,
        kind: "convergence",
        placement: "below-convergence",
      }),
    ).toBeTruthy();
  });
});

const runtimePreset = {
  key: "full-graph",
  kind: "full-graph",
  title: "完整全景",
  reason: "显示全部知识节点。",
  priority: 0,
  requiredForRelease: true,
  groups: [
    { ...semanticGroup, nodeIds: ["n_abc123"] },
    { ...semanticGroup, id: "second", key: "second", order: 2, nodeIds: ["n_def456"] },
  ],
  focusNodeIds: [],
  highlightEdgeIds: [],
  layoutEdgeIds: [],
  supportLinks: [],
  positions: {
    n_abc123: { x: 0, y: 0 },
    n_def456: { x: 10, y: 10 },
  },
  fitNodeIds: ["n_abc123", "n_def456"],
  fitPadding: 48,
  dimNonFocus: false,
  quickAccess: true,
  guide: null,
};

describe("canvasRuntimePresetSchema", () => {
  it("accepts positions that exactly cover uniquely grouped nodes", () => {
    expect(canvasRuntimePresetSchema.parse(runtimePreset)).toBeTruthy();
  });

  it("rejects a duplicate grouped node even when the total count still matches positions", () => {
    const duplicate = {
      ...runtimePreset,
      groups: [
        runtimePreset.groups[0],
        { ...runtimePreset.groups[1], nodeIds: ["n_abc123"] },
      ],
    };
    expect(canvasRuntimePresetSchema.safeParse(duplicate).success).toBe(false);
  });

  it("rejects positions with a substituted node id", () => {
    const substituted = {
      ...runtimePreset,
      positions: {
        n_abc123: { x: 0, y: 0 },
        n_unknown: { x: 10, y: 10 },
      },
    };
    expect(canvasRuntimePresetSchema.safeParse(substituted).success).toBe(false);
  });

  it("rejects focus and support references to nodes outside the preset", () => {
    expect(
      canvasRuntimePresetSchema.safeParse({
        ...runtimePreset,
        focusNodeIds: ["n_unknown"],
        supportLinks: [{ fromNodeId: "n_abc123", toSynthesisNodeId: "n_unknown" }],
      }).success,
    ).toBe(false);
  });

  it("rejects a missing or non-book parent group", () => {
    const badParent = {
      ...runtimePreset,
      groups: [
        runtimePreset.groups[0],
        { ...runtimePreset.groups[1], parentGroupId: runtimePreset.groups[0]!.id },
      ],
    };
    expect(canvasRuntimePresetSchema.safeParse(badParent).success).toBe(false);
    expect(
      canvasRuntimePresetSchema.safeParse({
        ...runtimePreset,
        groups: [
          runtimePreset.groups[0],
          { ...runtimePreset.groups[1], parentGroupId: "missing-parent" },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("knowledgePresentationSchema", () => {
  const presentation = {
    schemaVersion: 2,
    key: "knowledge-canvas",
    type: "canvas",
    routeKey: "views-alpha--f00002",
    layoutFingerprint: "lay_abc123",
    presets: [runtimePreset],
  };

  it("accepts the evidence-guide runtime contract as schema version 2", () => {
    expect(knowledgePresentationSchema.parse(presentation)).toBeTruthy();
  });

  it("rejects legacy schema version 1 even when the rest of the object has the new shape", () => {
    expect(knowledgePresentationSchema.safeParse({ ...presentation, schemaVersion: 1 }).success).toBe(false);
  });
});
