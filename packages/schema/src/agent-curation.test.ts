import { describe, expect, it } from "vitest";
import { MAX_AGENT_STAGE_INPUT_BYTES, agentCurationProgressSchema, agentStageCompletionSchema, agentStageRequestSchema } from "./agent-curation.js";

const RUN = `run_${"a".repeat(32)}`;
const SHA = `sha256:${"a".repeat(64)}`;
const execution = { mode: "local", provider: null, model: null } as const;

describe("generic Agent curation stage protocol", () => {
  it("accepts a canonical request and completion without raw-text fields", () => {
    const request = {
      schemaVersion: 1, runId: RUN, requestHash: SHA, profile: "standard", stage: "book-maps", stageIndex: 1,
      allowedRoot: ".work/collections/run/curation", declaredInputs: ["curation/books/a/digests.yaml"],
      declaredOutputs: ["agent-curation/candidates/book-maps/a.yaml"], inputBytes: 100, inputHash: SHA,
      confirmedTransferManifestHash: SHA, execution,
    };
    expect(agentStageRequestSchema.safeParse(request).success).toBe(true);
    const completion = {
      schemaVersion: 1, runId: RUN, requestHash: SHA, stage: "book-maps", stageIndex: 1, execution,
      actualInputBytes: 100, actualInputHash: SHA, confirmedTransferManifestHash: SHA,
      outputFiles: [{ path: "agent-curation/candidates/book-maps/a.yaml", sha256: SHA, bytes: 10 }],
      semanticCounts: { assessments: 1 }, warnings: [],
    };
    expect(agentStageCompletionSchema.safeParse(completion).success).toBe(true);
    expect(agentStageCompletionSchema.safeParse({ ...completion, rawText: "forbidden" }).success).toBe(false);
    expect(agentStageRequestSchema.safeParse({ ...request, inputBytes: MAX_AGENT_STAGE_INPUT_BYTES + 1 }).success).toBe(false);
    expect(agentStageCompletionSchema.safeParse({ ...completion, actualInputBytes: MAX_AGENT_STAGE_INPUT_BYTES + 1 }).success).toBe(false);
  });

  it("rejects out-of-order or skipped progress", () => {
    const result = agentCurationProgressSchema.safeParse({
      schemaVersion: 1, runId: RUN, requestHash: SHA, profile: "standard",
      requiredStages: ["connections", "book-maps"], currentStageIndex: 0, completedStageHashes: [], revision: 0, previousHash: null,
    });
    expect(result.success).toBe(false);
  });
});
