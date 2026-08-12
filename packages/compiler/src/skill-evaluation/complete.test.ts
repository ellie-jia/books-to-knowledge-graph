import { describe, expect, it } from "vitest";
import { completeSkillEvaluation, summarizeSubmissionOutcomes } from "./complete.js";

describe("skill evaluation completion", () => {
  it("counts answered and insufficient evidence from accepted submissions", () => {
    expect(summarizeSubmissionOutcomes([
      { outcome: "answered" },
      { outcome: "insufficient_evidence" },
      { outcome: "insufficient_evidence" },
    ])).toEqual({ answered: 1, insufficientEvidence: 2 });
  });
  it("rejects early when the run does not mechanically validate", async () => {
    await expect(completeSkillEvaluation("/tmp/skill-evaluation-missing-workspace", "run_invalid"))
      .rejects.toThrow();
  });

  it("never completes an unknown run", async () => {
    await expect(completeSkillEvaluation("/tmp", `run_${"c".repeat(32)}`))
      .rejects.toThrow();
  });
});
