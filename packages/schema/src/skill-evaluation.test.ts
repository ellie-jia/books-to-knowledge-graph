import { describe, expect, it } from "vitest";
import {
  MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES,
  MAX_SKILL_EVALUATION_CLAIMS,
  MAX_SKILL_EVALUATION_CLAIM_GRAPHEMES,
  MAX_SKILL_EVALUATION_CLAIM_SOURCE_KEYS,
  MAX_SKILL_EVALUATION_DECLARED_FILES_READ,
  MAX_SKILL_EVALUATION_NOTES_GRAPHEMES,
  MAX_SKILL_EVALUATION_REVIEW_INPUT_UTF8_BYTES,
  MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES,
  MAX_SKILL_EVALUATION_SOURCE_ACTIONS,
  MAX_SKILL_EVALUATION_SUBMISSION_UTF8_BYTES,
  assertSkillEvaluationReviewByteCap,
  assertSkillEvaluationReviewInputByteCap,
  assertSkillEvaluationSubmissionByteCap,
  skillEvaluationCaseSchema,
  skillEvaluationIsolationFailureSchema,
  skillEvaluationIsolationReceiptSchema,
  skillEvaluationRequestSchema,
  skillEvaluationReviewContractSchema,
  skillEvaluationReviewInputSchema,
  skillEvaluationReviewRequestSchema,
  skillEvaluationReviewSchema,
  skillEvaluationSubmissionSchema,
} from "./skill-evaluation.js";

const RUN = `run_${"a".repeat(32)}`;
const SHA = `sha256:${"a".repeat(64)}`;
const OTHER_SHA = `sha256:${"b".repeat(64)}`;
const ROOT = "/private/work/skill-evaluations/run-a/producer";
const REVIEW_ROOT = "/private/work/skill-evaluations/run-a/reviewer";

const producerPaths = {
  executionRoot: ROOT,
  requestPath: `${ROOT}/request.json`,
  skillRoot: `${ROOT}/skill`,
  submissionContractPath: `${ROOT}/producer-contract.md`,
  submissionPath: `${ROOT}/submission.json`,
};

const reviewPaths = {
  executionRoot: REVIEW_ROOT,
  requestPath: `${REVIEW_ROOT}/request.json`,
  reviewInputPath: `${REVIEW_ROOT}/review-input.json`,
  reviewContractPath: `${REVIEW_ROOT}/review-contract.md`,
  reviewPath: `${REVIEW_ROOT}/review.json`,
};

const baseCase = {
  schemaVersion: 1,
  caseId: "negotiation-authored-stall",
  target: { kind: "published_collection", routeKey: "negotiation-strategy--a13f2c" },
  prompt: "如何让停滞的谈判重新推进？",
  selectedBookKeys: ["advantage", "harvard"],
  expectedOutcome: "answered",
  intent: "authored",
  evidenceExpectation: { kind: "module", moduleKey: "restart-stalled-negotiation" },
  requiredAnswerSections: ["为什么", "怎么做"],
  maxDeclaredFilesRead: 4,
  repeatCount: 2,
} as const;

const baseSubmission = {
  schemaVersion: 1,
  evaluationRunId: RUN,
  caseId: baseCase.caseId,
  attempt: 1,
  skillManifestHash: SHA,
  outcome: "answered",
  answerMarkdown: "基于来源的回答。",
  declaredFilesRead: ["SKILL.md", "references/index.json"],
  claims: [{
    text: "这是一项有来源的判断。",
    claimKind: "source_view",
    knowledgeLevel: "chapter",
    sourceKeys: ["advantage/chapter-ch03"],
  }],
  bookCoverage: [
    { bookKey: "advantage", status: "evidence_used", sourceKeys: ["advantage/chapter-ch03"] },
    { bookKey: "harvard", status: "no_relevant_evidence", sourceKeys: [] },
  ],
  sourceActions: [{ sourceKey: "advantage/chapter-ch03", action: "portable_quote", status: "ready" }],
} as const;

const baseRequest = {
  schemaVersion: 1,
  evaluationRunId: RUN,
  caseId: baseCase.caseId,
  attempt: 1,
  ...producerPaths,
  skillManifestHash: SHA,
  prompt: baseCase.prompt,
  selectedBookKeys: baseCase.selectedBookKeys,
  submissionContractHash: OTHER_SHA,
  requiredIsolation: {
    readPaths: [producerPaths.requestPath, producerPaths.submissionContractPath, producerPaths.skillRoot],
    writePaths: [producerPaths.submissionPath],
  },
  instructions: "Use the Skill at skillRoot to answer prompt for selectedBookKeys.",
} as const;

const baseReviewInput = {
  schemaVersion: 1,
  evaluationRunId: RUN,
  caseId: baseCase.caseId,
  attempt: 1,
  submissionHash: SHA,
  prompt: baseCase.prompt,
  selectedBookKeys: baseCase.selectedBookKeys,
  answerMarkdown: baseSubmission.answerMarkdown,
  portableSources: [{
    sourceKey: "advantage/chapter-ch03",
    bookKey: "advantage",
    bookTitle: "优势谈判",
    chapterTitle: "首次报价",
    quote: "不要接受首次报价。",
    portableQuotePath: "references/books/advantage/chapter-ch03.md",
    webPath: "/collections/negotiation-strategy--a13f2c/sources?source=advantage%2Fchapter-ch03",
  }],
  catalogEntries: [{
    entryKey: "advantage/ch03/method/advantage-ch03-method",
    kind: "method",
    semanticKey: "advantage-ch03-method",
    title: "首次报价",
    locatorText: "第三章",
    promotedNodeIds: [],
    sourceKeys: ["advantage/chapter-ch03"],
    documentPath: "books/advantage/chapters/ch03.md",
    fragment: "# 首次报价",
  }],
} as const;

const baseReviewRequest = {
  schemaVersion: 1,
  evaluationRunId: RUN,
  caseId: baseCase.caseId,
  attempt: 1,
  ...reviewPaths,
  reviewInputHash: SHA,
  reviewContractHash: OTHER_SHA,
  requiredIsolation: {
    readPaths: [reviewPaths.requestPath, reviewPaths.reviewContractPath, reviewPaths.reviewInputPath],
    writePaths: [reviewPaths.reviewPath],
  },
  instructions: "Read reviewContractPath and reviewInputPath.",
} as const;

const baseReview = {
  schemaVersion: 1,
  evaluationRunId: RUN,
  caseId: baseCase.caseId,
  attempt: 1,
  submissionHash: SHA,
  reviewInputHash: OTHER_SHA,
  grounded: true,
  completeForQuestion: true,
  sourceAndSynthesisSeparated: true,
  limitationsVisible: true,
  unsupportedExtensionAbsent: true,
  notes: "通过。",
} as const;

describe("skill evaluation case schema", () => {
  it("accepts every target, outcome, intent, evidence expectation, and repeat count union", () => {
    for (const target of [
      baseCase.target,
      { kind: "single_book_projection", sourceRouteKey: "negotiation-strategy--a13f2c", bookKey: "advantage" },
    ]) {
      for (const expectedOutcome of ["answered", "insufficient_evidence"] as const) {
        for (const intent of ["authored", "definition", "method", "comparison", "exhaustive", "open_corpus", "source_lookup", "unsupported"] as const) {
          for (const evidenceExpectation of [
            { kind: "module", moduleKey: "restart-stalled-negotiation" },
            { kind: "catalog_entries", entryKeys: ["advantage/ch03/method/advantage-ch03-method"] },
            { kind: "all_entries_of_kind", bookKey: "advantage", entryKind: "method" },
            { kind: "selected_books", minimumSourcesPerBook: 1 },
            { kind: "none" },
          ]) {
            for (const repeatCount of [1, 2] as const) {
              expect(skillEvaluationCaseSchema.safeParse({ ...baseCase, target, expectedOutcome, intent, evidenceExpectation, repeatCount }).success).toBe(true);
            }
          }
        }
      }
    }
  });

  it("rejects unsafe IDs, duplicate lists, invalid repeat values, and unknown fields", () => {
    expect(skillEvaluationCaseSchema.safeParse({ ...baseCase, caseId: "../escape" }).success).toBe(false);
    expect(skillEvaluationCaseSchema.safeParse({ ...baseCase, selectedBookKeys: ["advantage", "advantage"] }).success).toBe(false);
    expect(skillEvaluationCaseSchema.safeParse({ ...baseCase, requiredAnswerSections: ["为什么", "为什么"] }).success).toBe(false);
    expect(skillEvaluationCaseSchema.safeParse({ ...baseCase, evidenceExpectation: { kind: "catalog_entries", entryKeys: ["advantage/ch03/method/advantage-ch03-method", "advantage/ch03/method/advantage-ch03-method"] } }).success).toBe(false);
    expect(skillEvaluationCaseSchema.safeParse({ ...baseCase, repeatCount: 3 }).success).toBe(false);
    expect(skillEvaluationCaseSchema.safeParse({ ...baseCase, unexpected: true }).success).toBe(false);
  });
});

describe("skill evaluation producer records", () => {
  it("accepts canonical contained paths and rejects noncanonical or escaping paths", () => {
    expect(skillEvaluationRequestSchema.safeParse(baseRequest).success).toBe(true);
    expect(skillEvaluationRequestSchema.safeParse({ ...baseRequest, executionRoot: `${ROOT}/../producer` }).success).toBe(false);
    expect(skillEvaluationRequestSchema.safeParse({ ...baseRequest, submissionPath: "/private/work/elsewhere/submission.json" }).success).toBe(false);
    expect(skillEvaluationRequestSchema.safeParse({ ...baseRequest, submissionContractHash: "not-a-hash" }).success).toBe(false);
    expect(skillEvaluationRequestSchema.safeParse({ ...baseRequest, requiredIsolation: { ...baseRequest.requiredIsolation, readPaths: [producerPaths.requestPath, producerPaths.skillRoot, producerPaths.submissionContractPath] } }).success).toBe(false);
    expect(skillEvaluationRequestSchema.safeParse({ ...baseRequest, unexpected: true }).success).toBe(false);
  });

  it("accepts bounded submissions and rejects unsafe paths, duplicates, bad hashes, and unknown nested fields", () => {
    expect(skillEvaluationSubmissionSchema.safeParse(baseSubmission).success).toBe(true);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, skillManifestHash: "sha256:BAD" }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, declaredFilesRead: ["SKILL.md", "SKILL.md"] }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, declaredFilesRead: ["../secret.md"] }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, claims: [{ ...baseSubmission.claims[0], sourceKeys: ["advantage/chapter-ch03", "advantage/chapter-ch03"] }] }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, bookCoverage: [baseSubmission.bookCoverage[0], { ...baseSubmission.bookCoverage[0], status: "excluded", sourceKeys: [] }] }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, sourceActions: [baseSubmission.sourceActions[0], baseSubmission.sourceActions[0]] }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, claims: [{ ...baseSubmission.claims[0], extra: true }] }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, unexpected: true }).success).toBe(false);
  });

  it("enforces answer, claim, file, source, and coverage bounds", () => {
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, answerMarkdown: "👩🏽‍🚀".repeat(MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES) }).success).toBe(true);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, answerMarkdown: "字".repeat(MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES + 1) }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, claims: [{ ...baseSubmission.claims[0], text: "字".repeat(MAX_SKILL_EVALUATION_CLAIM_GRAPHEMES) }] }).success).toBe(true);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, claims: [{ ...baseSubmission.claims[0], text: "字".repeat(MAX_SKILL_EVALUATION_CLAIM_GRAPHEMES + 1) }] }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, claims: Array.from({ length: MAX_SKILL_EVALUATION_CLAIMS }, () => baseSubmission.claims[0]) }).success).toBe(true);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, claims: Array.from({ length: MAX_SKILL_EVALUATION_CLAIMS + 1 }, () => baseSubmission.claims[0]) }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, claims: [{ ...baseSubmission.claims[0], sourceKeys: Array.from({ length: MAX_SKILL_EVALUATION_CLAIM_SOURCE_KEYS }, (_, index) => `advantage/source-${index}`) }] }).success).toBe(true);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, claims: [{ ...baseSubmission.claims[0], sourceKeys: Array.from({ length: MAX_SKILL_EVALUATION_CLAIM_SOURCE_KEYS + 1 }, (_, index) => `advantage/source-${index}`) }] }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, declaredFilesRead: Array.from({ length: MAX_SKILL_EVALUATION_DECLARED_FILES_READ }, (_, index) => `books/advantage/file-${index}.md`) }).success).toBe(true);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, declaredFilesRead: Array.from({ length: MAX_SKILL_EVALUATION_DECLARED_FILES_READ + 1 }, (_, index) => `books/advantage/file-${index}.md`) }).success).toBe(false);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, sourceActions: Array.from({ length: MAX_SKILL_EVALUATION_SOURCE_ACTIONS }, (_, index) => ({ sourceKey: `advantage/source-${index}`, action: "portable_quote" as const, status: "ready" as const })) }).success).toBe(true);
    expect(skillEvaluationSubmissionSchema.safeParse({ ...baseSubmission, sourceActions: Array.from({ length: MAX_SKILL_EVALUATION_SOURCE_ACTIONS + 1 }, (_, index) => ({ sourceKey: `advantage/source-${index}`, action: "portable_quote" as const, status: "ready" as const })) }).success).toBe(false);
  });
});

describe("skill evaluation reviewer and isolation records", () => {
  it("accepts review records and rejects duplicate source coverage, invalid hashes, escapes, and unknown fields", () => {
    expect(skillEvaluationReviewInputSchema.safeParse(baseReviewInput).success).toBe(true);
    expect(skillEvaluationReviewRequestSchema.safeParse(baseReviewRequest).success).toBe(true);
    expect(skillEvaluationReviewSchema.safeParse(baseReview).success).toBe(true);
    expect(skillEvaluationReviewInputSchema.safeParse({ ...baseReviewInput, submissionHash: "not-a-hash" }).success).toBe(false);
    expect(skillEvaluationReviewInputSchema.safeParse({ ...baseReviewInput, portableSources: [baseReviewInput.portableSources[0], baseReviewInput.portableSources[0]] }).success).toBe(false);
    expect(skillEvaluationReviewInputSchema.safeParse({ ...baseReviewInput, portableSources: [{ ...baseReviewInput.portableSources[0], portableQuotePath: "../quote.md" }] }).success).toBe(false);
    expect(skillEvaluationReviewRequestSchema.safeParse({ ...baseReviewRequest, reviewPath: `${ROOT}/review.json` }).success).toBe(false);
    expect(skillEvaluationReviewSchema.safeParse({ ...baseReview, reviewInputHash: "not-a-hash" }).success).toBe(false);
    expect(skillEvaluationReviewSchema.safeParse({ ...baseReview, notes: "字".repeat(MAX_SKILL_EVALUATION_NOTES_GRAPHEMES) }).success).toBe(true);
    expect(skillEvaluationReviewSchema.safeParse({ ...baseReview, notes: "字".repeat(MAX_SKILL_EVALUATION_NOTES_GRAPHEMES + 1) }).success).toBe(false);
    expect(skillEvaluationReviewSchema.safeParse({ ...baseReview, unexpected: true }).success).toBe(false);
  });

  it("validates fixed receipts, bounded failures, and the reviewer contract", () => {
    const receipt = { schemaVersion: 1, evaluationRunId: RUN, caseId: baseCase.caseId, attempt: 1, phase: "producer", mode: "filesystem_allowlist", requestHash: SHA, readPaths: baseRequest.requiredIsolation.readPaths, writePaths: baseRequest.requiredIsolation.writePaths };
    expect(skillEvaluationIsolationReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(skillEvaluationIsolationReceiptSchema.safeParse({ ...receipt, phase: "reviewer", readPaths: baseRequest.requiredIsolation.readPaths }).success).toBe(true);
    expect(skillEvaluationIsolationReceiptSchema.safeParse({ ...receipt, extra: true }).success).toBe(false);
    expect(skillEvaluationIsolationFailureSchema.safeParse({ schemaVersion: 1, evaluationRunId: RUN, status: "isolation_unavailable", failures: [{ caseId: baseCase.caseId, attempt: 1, phase: "producer", reason: "missing_receipt" }] }).success).toBe(true);
    expect(skillEvaluationIsolationFailureSchema.safeParse({ schemaVersion: 1, evaluationRunId: RUN, status: "isolation_unavailable", failures: [{ caseId: baseCase.caseId, attempt: 1, phase: "producer", reason: "missing_receipt" }, { caseId: baseCase.caseId, attempt: 1, phase: "producer", reason: "allowlist_mismatch" }] }).success).toBe(false);
    expect(skillEvaluationReviewContractSchema.safeParse({ schemaVersion: 1, rubric: { grounded: "依据来源", completeForQuestion: "完整回答", sourceAndSynthesisSeparated: "区分来源", limitationsVisible: "显示局限", unsupportedExtensionAbsent: "没有延伸" }, maxReviewBytes: MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES, maxNotesGraphemes: MAX_SKILL_EVALUATION_NOTES_GRAPHEMES }).success).toBe(true);
  });
});

describe("skill evaluation pre-parse byte caps", () => {
  it("measures UTF-8 bytes at exact and max-plus-one submission, review-input, and review caps", () => {
    for (const [cap, assertCap] of [
      [MAX_SKILL_EVALUATION_SUBMISSION_UTF8_BYTES, assertSkillEvaluationSubmissionByteCap],
      [MAX_SKILL_EVALUATION_REVIEW_INPUT_UTF8_BYTES, assertSkillEvaluationReviewInputByteCap],
      [MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES, assertSkillEvaluationReviewByteCap],
    ] as const) {
      expect(() => assertCap("a".repeat(cap))).not.toThrow();
      expect(() => assertCap("a".repeat(cap + 1))).toThrow(/before JSON parse/);
      expect(() => assertCap("😀".repeat(cap / 4))).not.toThrow();
      expect(() => assertCap(`${"😀".repeat(cap / 4)}a`)).toThrow(/before JSON parse/);
    }
  });
});
