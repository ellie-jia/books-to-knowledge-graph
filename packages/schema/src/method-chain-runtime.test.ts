import { describe, expect, it } from "vitest";
import { methodChainRuntimeSchema } from "./method-chain-runtime.js";

describe("methodChainRuntimeSchema", () => {
  it("accepts resolved runtime ids without layout coordinates", () => {
    const value = {
      schemaVersion: 1,
      type: "method-chain",
      key: "authority-chain",
      title: "权限链",
      goal: "确认权限并进入决策链",
      requiredForRelease: true,
      entryNodeIds: ["n1"],
      steps: [
        { nodeId: "n1", role: "judgment" },
        { nodeId: "n2", role: "action" },
      ],
      transitions: [{ fromNodeId: "n1", toNodeId: "n2", edgeId: "e1" }],
      branches: [],
      phases: [],
    };
    expect(() => methodChainRuntimeSchema.parse(value)).not.toThrow();
    expect(value).not.toHaveProperty("positions");
  });

  it("accepts a phase without collapsedByDefault", () => {
    const value = {
      schemaVersion: 1,
      type: "method-chain",
      key: "authority-chain",
      title: "权限链",
      goal: "确认权限并进入决策链",
      requiredForRelease: true,
      entryNodeIds: ["n1"],
      steps: [
        { nodeId: "n1", role: "judgment" },
        { nodeId: "n2", role: "action" },
      ],
      transitions: [{ fromNodeId: "n1", toNodeId: "n2", edgeId: "e1" }],
      branches: [],
      phases: [{ key: "diagnosis", title: "评估", nodeIds: ["n1"] }],
    };
    expect(() => methodChainRuntimeSchema.parse(value)).not.toThrow();
  });

  it("rejects a phase carrying the removed collapsedByDefault field", () => {
    const value = {
      schemaVersion: 1,
      type: "method-chain",
      key: "authority-chain",
      title: "权限链",
      goal: "确认权限并进入决策链",
      requiredForRelease: true,
      entryNodeIds: ["n1"],
      steps: [{ nodeId: "n1", role: "judgment" }],
      transitions: [],
      branches: [],
      phases: [{ key: "diagnosis", title: "评估", nodeIds: ["n1"], collapsedByDefault: true }],
    };
    expect(methodChainRuntimeSchema.safeParse(value).success).toBe(false);
  });

  it("accepts a single-node branch with no internal edge", () => {
    const value = {
      schemaVersion: 1,
      type: "method-chain",
      key: "authority-chain",
      title: "权限链",
      goal: "确认权限并进入决策链",
      requiredForRelease: true,
      entryNodeIds: ["n1"],
      steps: [{ nodeId: "n1", role: "judgment" }],
      transitions: [],
      branches: [{ when: "需要暂停", fromNodeId: "n1", nodeIds: ["n2"], edgeIds: [] }],
      phases: [],
    };

    expect(() => methodChainRuntimeSchema.parse(value)).not.toThrow();
  });

  it("rejects a branch whose edge count does not equal nodeIds.length - 1", () => {
    const value = {
      schemaVersion: 1,
      type: "method-chain",
      key: "authority-chain",
      title: "权限链",
      goal: "确认权限并进入决策链",
      requiredForRelease: true,
      entryNodeIds: ["n1"],
      steps: [{ nodeId: "n1", role: "judgment" }],
      transitions: [],
      branches: [{ when: "需要暂停", fromNodeId: "n1", nodeIds: ["n2"], edgeIds: ["e1"] }],
      phases: [],
    };

    expect(methodChainRuntimeSchema.safeParse(value).success).toBe(false);
  });
});
