import {
  MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES,
  MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES,
  MAX_SKILL_EVALUATION_SUBMISSION_UTF8_BYTES,
  skillEvaluationReviewContractSchema,
  skillEvaluationSubmissionSchema,
} from "@bkg/schema";
import { describe, expect, it } from "vitest";
import {
  PRODUCER_CONTRACT,
  PRODUCER_CONTRACT_HASH,
  REVIEWER_CONTRACT,
  REVIEWER_CONTRACT_HASH,
  REVIEW_RUBRIC,
  SKILL_EVALUATION_REVIEW_CONTRACT_CANONICAL_JSON,
  SKILL_EVALUATION_SUBMISSION_FIELDS,
} from "./contracts.js";
import { hashSkillEvaluationBytes } from "./run-store.js";

describe("case-independent skill evaluation contracts", () => {
  it("renders producer fields and bounds from the checked-in submission schema constants", () => {
    for (const field of SKILL_EVALUATION_SUBMISSION_FIELDS) expect(PRODUCER_CONTRACT).toContain(field);
    expect(PRODUCER_CONTRACT).toContain(String(MAX_SKILL_EVALUATION_SUBMISSION_UTF8_BYTES));
    expect(PRODUCER_CONTRACT).toContain(String(MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES));
    expect(PRODUCER_CONTRACT_HASH).toBe(hashSkillEvaluationBytes(PRODUCER_CONTRACT));
    expect(skillEvaluationSubmissionSchema.shape.schemaVersion).toBeTruthy();
  });

  it("renders every independent review boolean, binding, and rubric without a verdict", () => {
    for (const field of Object.keys(REVIEW_RUBRIC)) expect(REVIEWER_CONTRACT).toContain(field);
    expect(REVIEWER_CONTRACT).toContain("submissionHash");
    expect(REVIEWER_CONTRACT).toContain("reviewInputHash");
    expect(REVIEWER_CONTRACT).toContain(String(MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES));
    expect(REVIEWER_CONTRACT_HASH).toBe(hashSkillEvaluationBytes(REVIEWER_CONTRACT));
    expect(skillEvaluationReviewContractSchema.parse(JSON.parse(SKILL_EVALUATION_REVIEW_CONTRACT_CANONICAL_JSON))).toMatchObject({ rubric: REVIEW_RUBRIC });
  });

  it("does not leak sealed case fields, evidence selectors, or expected reviewer booleans", () => {
    for (const contract of [PRODUCER_CONTRACT, REVIEWER_CONTRACT]) {
      expect(contract).not.toMatch(/\b(expectedOutcome|intent|evidenceExpectation|requiredAnswerSections|maxDeclaredFilesRead|repeatCount)\b/u);
      expect(contract).not.toMatch(/\b(grounded|completeForQuestion|sourceAndSynthesisSeparated|limitationsVisible|unsupportedExtensionAbsent)\s*[:=]\s*(true|false)\b/iu);
    }
  });
});
