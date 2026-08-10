import { describe, expect, it } from "vitest";
import { validatePairAssessments } from "./validate-connections.js";
describe("pair assessment validator", () => {
  it("requires one finalized assessment per unordered pair", () => {
    const pair = { bookKeys: ["alpha", "beta"] as [string, string], evaluatedNodeRefs: ["alpha/a", "beta/b"], evaluatedSourceRefs: ["alpha/s", "beta/s"], acceptedConnectionKeys: ["alpha-beta"] };
    expect(() => validatePairAssessments(["alpha", "beta"], [pair], ["alpha-beta"])).not.toThrow();
    expect(() => validatePairAssessments(["alpha"], [], [])).not.toThrow();
  });

  it("rejects missing unordered pairs and accepted relations with one-sided evidence", () => {
    const alphaBeta = { bookKeys: ["alpha", "beta"] as [string, string], evaluatedNodeRefs: ["alpha/a", "beta/b"], evaluatedSourceRefs: ["alpha/s", "beta/s"], acceptedConnectionKeys: [] as string[], noConnectionReason: "insufficient evidence" };
    const alphaGamma = { bookKeys: ["alpha", "gamma"] as [string, string], evaluatedNodeRefs: ["alpha/a", "gamma/g"], evaluatedSourceRefs: ["alpha/s", "gamma/s"], acceptedConnectionKeys: [] as string[], noConnectionReason: "insufficient evidence" };
    expect(() => validatePairAssessments(["alpha", "beta", "gamma"], [alphaBeta, alphaGamma], [])).toThrow(/数量必须是 3/);
    expect(() => validatePairAssessments(["alpha", "beta"], [{ ...alphaBeta, evaluatedNodeRefs: ["alpha/a"], acceptedConnectionKeys: ["alpha-beta"], noConnectionReason: undefined }], ["alpha-beta"])).toThrow(/node evidence/);
  });
});
