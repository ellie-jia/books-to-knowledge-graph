import { describe, expect, it } from "vitest";
import { themeSummaryAssessmentFileSchema } from "./theme-summary-assessment.js";

const entry = {
  bookKey: "fixture-book",
  themeKey: "core-practice",
  summaryHash: `sha256:${"a".repeat(64)}`,
  sourceRefs: ["source-one"],
  scopeExplained: true as const,
  unifyingLogicExplained: true as const,
  boundaryReviewed: true as const,
  grounded: true as const,
  notes: "fixture-book 的 core-practice 主题由 source-one 支撑，已检查范围、统一逻辑与边界。",
};

describe("themeSummaryAssessmentFileSchema", () => {
  it("accepts the run-bound private assessment shape", () => {
    expect(themeSummaryAssessmentFileSchema.safeParse({
      schemaVersion: 1,
      runId: "run_11111111111111111111111111111111",
      requestHash: `sha256:${"b".repeat(64)}`,
      entries: [entry],
    }).success).toBe(true);
  });

  it("requires all semantic attestations and rejects unsorted duplicates", () => {
    expect(themeSummaryAssessmentFileSchema.safeParse({
      schemaVersion: 1,
      runId: "run_11111111111111111111111111111111",
      requestHash: `sha256:${"b".repeat(64)}`,
      entries: [{ ...entry, grounded: false }],
    }).success).toBe(false);
    expect(themeSummaryAssessmentFileSchema.safeParse({
      schemaVersion: 1,
      runId: "run_11111111111111111111111111111111",
      requestHash: `sha256:${"b".repeat(64)}`,
      entries: [entry, entry],
    }).success).toBe(false);
  });
});
