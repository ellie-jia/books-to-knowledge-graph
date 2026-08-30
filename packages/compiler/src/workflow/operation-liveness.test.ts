import { describe, expect, it } from "vitest";
import {
  isLiveOperation,
  markAbandonedAfterRecovery,
  operationLivenessSchema,
  OperationRecoveryRequiredError,
  type OperationLiveness,
} from "./operation-liveness.js";

const NOW = () => new Date("2026-08-30T00:00:00Z");
const PAST_TIME = "2026-08-29T00:00:00Z";
const FUTURE_TIME = "2026-09-01T00:00:00Z";

function operation(overrides: Partial<OperationLiveness> = {}): OperationLiveness {
  return operationLivenessSchema.parse({
    operationId: "op_test0001",
    workflowStatus: "building",
    disposition: "active",
    leaseExpiresAt: null,
    updatedAt: "2026-08-30T00:00:00Z",
    ...overrides,
  });
}

describe("operationLivenessSchema", () => {
  it("rejects a fifth workflowStatus value such as 'abandoned'", () => {
    expect(
      operationLivenessSchema.safeParse({
        operationId: "op_x",
        workflowStatus: "abandoned",
        disposition: "active",
        leaseExpiresAt: null,
        updatedAt: "2026-08-30T00:00:00Z",
      }).success,
    ).toBe(false);
  });
});

describe("isLiveOperation", () => {
  it("keeps a needs_input candidate until explicit abandon", () => {
    const waiting = operation({ workflowStatus: "needs_input", disposition: "active", leaseExpiresAt: null });
    expect(isLiveOperation(waiting, NOW)).toBe(true);
  });

  it("treats an abandoned needs_input operation as no longer live", () => {
    const abandoned = operation({ workflowStatus: "needs_input", disposition: "abandoned" });
    expect(isLiveOperation(abandoned, NOW)).toBe(false);
  });

  it("keeps a building operation with no lease set (default retention keeps everything)", () => {
    expect(isLiveOperation(operation({ workflowStatus: "building", leaseExpiresAt: null }), NOW)).toBe(true);
  });

  it("keeps a building operation whose lease has not yet expired", () => {
    expect(isLiveOperation(operation({ workflowStatus: "building", leaseExpiresAt: FUTURE_TIME }), NOW)).toBe(true);
  });

  it("does not keep a crashed candidate forever: an expired lease requires recovery, then abandonment, before it stops blocking", () => {
    const expired = operation({ workflowStatus: "building", leaseExpiresAt: PAST_TIME });
    expect(() => isLiveOperation(expired, NOW)).toThrow(OperationRecoveryRequiredError);
    expect(() => isLiveOperation(expired, NOW)).toThrow("operation_recovery_required");

    const abandoned = markAbandonedAfterRecovery(expired, NOW);
    expect(abandoned).toMatchObject({ workflowStatus: "failed", disposition: "abandoned" });
    expect(isLiveOperation(abandoned, NOW)).toBe(false);
  });

  it("never treats a terminal completed or failed (non-abandoned) operation as live", () => {
    expect(isLiveOperation(operation({ workflowStatus: "completed", disposition: "active", leaseExpiresAt: null }), NOW)).toBe(
      false,
    );
    expect(isLiveOperation(operation({ workflowStatus: "failed", disposition: "active", leaseExpiresAt: null }), NOW)).toBe(
      false,
    );
  });
});
