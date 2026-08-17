import { describe, expect, it } from "vitest";
import { connectionDispositionArtifactSchema } from "./connection-disposition.js";

describe("connection disposition receipt schema", () => {
  it("accepts a complete zero-accepted receipt without an Agent-generated hash", () => {
    const result = connectionDispositionArtifactSchema.safeParse({
      schemaVersion: 2,
      dispositions: [
        {
          candidateKey: "candidate-alpha-beta",
          priorRef: null,
          disposition: "rejected",
          proposedConnection: null,
          reason: "证据不足。",
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("rejects an Agent-provided receipt hash", () => {
    const result = connectionDispositionArtifactSchema.safeParse({
      schemaVersion: 2,
      dispositions: [],
      receiptHash: "sha256:" + "a".repeat(64),
    });

    expect(result.success).toBe(false);
  });

  it("rejects a connection hash smuggled into an Agent disposition", () => {
    const result = connectionDispositionArtifactSchema.safeParse({
      schemaVersion: 2,
      dispositions: [{
        candidateKey: "candidate-alpha-beta",
        priorRef: null,
        disposition: "rejected",
        proposedConnection: null,
        reason: "证据不足。",
        connectionHash: "sha256:" + "a".repeat(64),
      }],
    });

    expect(result.success).toBe(false);
  });
});
