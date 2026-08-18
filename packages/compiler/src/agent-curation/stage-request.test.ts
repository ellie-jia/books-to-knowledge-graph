import { describe, expect, it } from "vitest";
import { buildAgentStageRequest, stagePlan } from "./stage-request.js";
import type { StageRequestInput } from "./stage-request.js";

const SHA = `sha256:${"c".repeat(64)}`;
const base: StageRequestInput = {
  runId: `run_${"c".repeat(32)}`, requestHash: SHA, profile: "standard", stage: "connections",
  stageIndex: 2, allowedRoot: ".work/collections/run/agent-curation", declaredInputs: ["curation/books/a/book-map.yaml"],
  declaredOutputs: ["curation/collections/connections.yaml"], inputBytes: 10, inputHash: SHA,
  confirmedTransferManifestHash: SHA, execution: { mode: "local", provider: null, model: null },
};

describe("Agent stage requests", () => {
  it("binds a request to its canonical stage index and forbids Compiler locks", () => {
    expect(buildAgentStageRequest(base).stage).toBe("connections");
    expect(() => buildAgentStageRequest({ ...base, stageIndex: 1 })).toThrow(/stageIndex/);
    expect(() => buildAgentStageRequest({ ...base, declaredOutputs: ["identity.lock.json"] })).toThrow(/lock/);
    expect(() => buildAgentStageRequest({ ...base, declaredOutputs: ["chapter-digests.lock.json"] })).toThrow(/lock/);
  });

  it("exposes the exact stage matrix", () => {
    expect(stagePlan("chapter-digests").outputs).toContain("agent-curation/candidates/chapter-sources/");
    expect(stagePlan("chapter-digests").outputs).toContain("chapter-analysis/");
    expect(stagePlan("chapter-digests").outputs).toContain("curation/books/");
    expect(stagePlan("connections").inputs).toContain("agent-curation/connections/requests/connection-candidates.json");
    expect(stagePlan("connections").inputs).toContain("agent-curation/connections/requests/derived-theme-documents.json");
    expect(stagePlan("connections").inputs).not.toContain("agent-curation/connections/requests/connection-supplements.json");
    expect(stagePlan("quality-review").outputs).toContain("agent-curation/candidates/quality-review.json");
  });
});
