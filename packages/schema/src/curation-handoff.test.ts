import { describe, expect, it } from "vitest";
import { curationCompleteSubmissionSchema } from "./curation-handoff.js";

const VALID = {
  requestHash: `sha256:${"a".repeat(64)}`,
  executionMode: "local" as const,
  provider: null,
  modifiedFiles: ["collections/example--a00001/connections.yaml"],
  selfCheckResults: [{ checkId: "connections_resolve", passed: true, notes: "ok" }],
};

describe("curationCompleteSubmissionSchema", () => {
  it("accepts the strict local submission contract", () => {
    expect(curationCompleteSubmissionSchema.parse(VALID)).toEqual(VALID);
  });

  it("requires a provider only for remote execution", () => {
    expect(curationCompleteSubmissionSchema.safeParse({ ...VALID, provider: "remote-agent" }).success).toBe(false);
    expect(
      curationCompleteSubmissionSchema.safeParse({ ...VALID, executionMode: "remote", provider: null }).success,
    ).toBe(false);
    expect(
      curationCompleteSubmissionSchema.safeParse({
        ...VALID,
        executionMode: "remote",
        provider: "remote-agent",
      }).success,
    ).toBe(true);
  });

  it("rejects unknown fields, unsafe paths, and duplicate audit entries", () => {
    expect(curationCompleteSubmissionSchema.safeParse({ ...VALID, unexpected: true }).success).toBe(false);
    expect(curationCompleteSubmissionSchema.safeParse({ ...VALID, modifiedFiles: ["../escape.yaml"] }).success).toBe(
      false,
    );
    expect(
      curationCompleteSubmissionSchema.safeParse({
        ...VALID,
        modifiedFiles: [VALID.modifiedFiles[0], VALID.modifiedFiles[0]],
      }).success,
    ).toBe(false);
    expect(
      curationCompleteSubmissionSchema.safeParse({
        ...VALID,
        selfCheckResults: [VALID.selfCheckResults[0], VALID.selfCheckResults[0]],
      }).success,
    ).toBe(false);
  });
});
