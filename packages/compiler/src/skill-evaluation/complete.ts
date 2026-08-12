import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  skillEvaluationRequestSchema,
  skillEvaluationReviewRequestSchema,
  type SkillEvaluationReview,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { validateSkillEvaluation } from "./validate.js";
import {
  hashSkillEvaluationBytes,
  readSkillEvaluationReview,
  readSkillEvaluationSubmission,
  skillEvaluationRunDirectory,
  verifyIsolationReceipt,
} from "./run-store.js";
import { inspectSkillEvaluation } from "./review.js";

export type SkillEvaluationCompletion = {
  readonly evaluationRunId: string;
  readonly status: "complete";
  readonly counts: {
    readonly attempts: number;
    readonly answered: number;
    readonly insufficientEvidence: number;
    readonly reviewed: number;
  };
  readonly stability: {
    readonly stableCases: number;
    readonly repeatedCases: number;
    readonly isStable: true;
  };
  readonly sourceClosure: {
    readonly attemptsWithClosedSources: number;
    readonly citedSourceKeys: number;
    readonly excludedBookCitations: 0;
  };
  readonly review: {
    readonly grounded: number;
    readonly completeForQuestion: number;
    readonly sourceAndSynthesisSeparated: number;
    readonly limitationsVisible: number;
    readonly unsupportedExtensionAbsent: number;
    readonly allPassed: true;
  };
  readonly declaredFilesRead: {
    readonly total: number;
    readonly maximum: number;
    readonly distribution: readonly number[];
    readonly isObservedAccessTrace: false;
  };
  readonly isolation: {
    readonly status: "pass";
    readonly producerAttested: number;
    readonly reviewerAttested: number;
  };
  readonly skillManifestHashes: Readonly<Record<string, string>>;
};

export function summarizeSubmissionOutcomes(submissions: readonly { readonly outcome: "answered" | "insufficient_evidence" }[]): { readonly answered: number; readonly insufficientEvidence: number } {
  return {
    answered: submissions.filter((submission) => submission.outcome === "answered").length,
    insufficientEvidence: submissions.filter((submission) => submission.outcome === "insufficient_evidence").length,
  };
}

function fail(message: string): never {
  throw new Error(message);
}

async function readJson<T>(path: string, parse: (value: unknown) => T): Promise<T> {
  return parse(JSON.parse(await readFile(path, "utf8")));
}

export async function completeSkillEvaluation(workspaceRoot: string, evaluationRunId: string): Promise<SkillEvaluationCompletion> {
  const validation = await validateSkillEvaluation(workspaceRoot, evaluationRunId);
  if (validation.status !== "pass") fail(`skill-eval complete 需要先通过 validate：${validation.status}`);
  const inspection = await inspectSkillEvaluation(workspaceRoot, evaluationRunId);
  if (inspection.phase !== "reviewer") fail("skill-eval complete 缺少 reviewer execution roots");

  const validAttempts = validation.attempts.filter((attempt) => attempt.valid);
  const reviews: SkillEvaluationReview[] = [];
  const skillManifestHashes: Record<string, string> = {};
  const citedSourceKeys = new Set<string>();
  const acceptedSubmissions: Array<{ readonly outcome: "answered" | "insufficient_evidence" }> = [];
  let producerAttested = 0;
  let reviewerAttested = 0;

  for (const attempt of validAttempts) {
    const producerRoot = join(resolve(workspaceRoot), skillEvaluationRunDirectory(evaluationRunId), "producer", attempt.caseId, `attempt-${attempt.attempt}`);
    const producerRequest = await readJson(join(producerRoot, "request.json"), (value) => skillEvaluationRequestSchema.parse(value));
    const producerReceipt = await verifyIsolationReceipt(workspaceRoot, { evaluationRunId, caseId: attempt.caseId, attempt: attempt.attempt as 1 | 2, phase: "producer" });
    if (producerReceipt) fail(`producer isolation 未通过：${producerReceipt.failures[0]?.reason ?? "unknown"}`);
    producerAttested += 1;
    skillManifestHashes[`${attempt.caseId}:${attempt.attempt}`] = producerRequest.skillManifestHash;

    const reviewerRequestPath = join(resolve(workspaceRoot), skillEvaluationRunDirectory(evaluationRunId), "reviewer", attempt.caseId, `attempt-${attempt.attempt}`, "request.json");
    const reviewerRequest = await readJson(reviewerRequestPath, (value) => skillEvaluationReviewRequestSchema.parse(value));
    const reviewerReceipt = await verifyIsolationReceipt(workspaceRoot, { evaluationRunId, caseId: attempt.caseId, attempt: attempt.attempt as 1 | 2, phase: "reviewer" });
    if (reviewerReceipt) fail(`reviewer isolation 未通过：${reviewerReceipt.failures[0]?.reason ?? "unknown"}`);
    reviewerAttested += 1;
    const submission = await readSkillEvaluationSubmission(workspaceRoot, evaluationRunId, attempt.caseId, attempt.attempt as 1 | 2);
    acceptedSubmissions.push(submission);
    submission.claims.forEach((claim) => claim.sourceKeys.forEach((sourceKey) => citedSourceKeys.add(sourceKey)));
    const review = await readSkillEvaluationReview(workspaceRoot, evaluationRunId, attempt.caseId, attempt.attempt as 1 | 2);
    const submissionHash = hashSkillEvaluationBytes(canonicalJsonFile(submission));
    if (review.submissionHash !== submissionHash) fail(`review submission hash 不匹配：${attempt.caseId}/${attempt.attempt}`);
    if (review.reviewInputHash !== reviewerRequest.reviewInputHash) fail(`review input hash 不匹配：${attempt.caseId}/${attempt.attempt}`);
    reviews.push(review);
  }

  if (reviews.length !== validAttempts.length) fail("reviewer 数量与通过的 producer attempts 不一致");
  const allReviewBooleans = reviews.every((review) => review.grounded && review.completeForQuestion && review.sourceAndSynthesisSeparated && review.limitationsVisible && review.unsupportedExtensionAbsent);
  if (!allReviewBooleans) fail("reviewer 结果未全部通过五项布尔 rubric");
  const byCase = new Map<string, number>();
  for (const attempt of validAttempts) byCase.set(attempt.caseId, (byCase.get(attempt.caseId) ?? 0) + 1);
  const repeatedCases = [...byCase.values()].filter((count) => count > 1).length;
  const outcomeCounts = summarizeSubmissionOutcomes(acceptedSubmissions);
  return {
    evaluationRunId,
    status: "complete",
    counts: {
      attempts: validAttempts.length,
      answered: outcomeCounts.answered,
      insufficientEvidence: outcomeCounts.insufficientEvidence,
      reviewed: reviews.length,
    },
    stability: { stableCases: byCase.size, repeatedCases, isStable: true },
    sourceClosure: { attemptsWithClosedSources: validAttempts.length, citedSourceKeys: citedSourceKeys.size, excludedBookCitations: 0 },
    review: {
      grounded: reviews.filter((review) => review.grounded).length,
      completeForQuestion: reviews.filter((review) => review.completeForQuestion).length,
      sourceAndSynthesisSeparated: reviews.filter((review) => review.sourceAndSynthesisSeparated).length,
      limitationsVisible: reviews.filter((review) => review.limitationsVisible).length,
      unsupportedExtensionAbsent: reviews.filter((review) => review.unsupportedExtensionAbsent).length,
      allPassed: true,
    },
    declaredFilesRead: { ...validation.metrics.declaredFilesRead, distribution: validation.attempts.map((attempt) => attempt.declaredFilesRead) },
    isolation: { status: "pass", producerAttested, reviewerAttested },
    skillManifestHashes,
  };
}
