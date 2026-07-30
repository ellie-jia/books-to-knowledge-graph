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
});
