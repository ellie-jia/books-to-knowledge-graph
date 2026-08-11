import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const root = new URL("../../../", import.meta.url);

function extractTypeBlock(document: string, typeName: string): string {
  const match = document.match(new RegExp(`type ${typeName} = \\{([\\s\\S]*?)\\n\\};`));
  expect(match, `${typeName} code block`).toBeDefined();
  return match?.[1] ?? "";
}

function extractTypeFields(document: string, typeName: string): string[] {
  return [...extractTypeBlock(document, typeName).matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]!);
}

function extractTextBlock(document: string, heading: string): string {
  const match = document.match(new RegExp(heading + "：\\n\\n```text\\n([\\s\\S]*?)\\n```"));
  expect(match, `${heading} text block`).toBeDefined();
  return match?.[1] ?? "";
}

function extractConstArray(document: string, name: string): string[] {
  const match = document.match(new RegExp(`const ${name} = \\[([^\\]]+)\\]`));
  expect(match, `${name} exact array`).toBeDefined();
  return [...(match?.[1]?.matchAll(/"([^"]+)"/g) ?? [])].map((entry) => entry[1]!);
}

describe("P1-C2C product contract", () => {
  it("defines Gate 8c and stable fresh-Agent behavior", async () => {
    const spec = await readFile(new URL("docs/product/product-spec.md", root), "utf8");
    expect(spec).toContain("Gate 8c");
    expect(spec).toContain("fresh Agent");
    expect(spec).toContain("不要求逐字相同回答");
  });

  it("defines evaluation integrity boundaries", async () => {
    const spec = await readFile(new URL("docs/product/product-spec.md", root), "utf8");
    const agentDoc = await readFile(new URL("docs/agent/collection-skill-evaluation.md", root), "utf8");
    const caseFields = [
      "schemaVersion",
      "caseId",
      "target",
      "prompt",
      "selectedBookKeys",
      "expectedOutcome",
      "intent",
      "evidenceExpectation",
      "requiredAnswerSections",
      "maxDeclaredFilesRead",
      "repeatCount",
    ];
    for (const field of caseFields) {
      expect(spec).toContain(field);
      expect(agentDoc).toContain(field);
    }
    expect(extractTypeFields(agentDoc, "SkillEvaluationCase")).toEqual(caseFields);
    expect([...extractTypeBlock(agentDoc, "SkillEvaluationCase").matchAll(/\| \{ kind: "([^"]+)"/g)].map(([, kind]) => kind)).toEqual([
      "published_collection",
      "single_book_projection",
      "module",
      "catalog_entries",
      "all_entries_of_kind",
      "selected_books",
      "none",
    ]);
    expect(agentDoc).toContain("Producer request 只映射");
    expect(agentDoc).toContain("sealed/private");
    expect(agentDoc).toContain("不得向执行 Agent 泄漏 expectedOutcome");
    expect(agentDoc).toContain("filesystem allowlist");
    expect(agentDoc).toContain("declaredFilesRead 不是实际访问日志");
    expect(agentDoc).toContain("独立 reviewer");
    expect(agentDoc).toContain("[requestPath, submissionContractPath, skillRoot]");
    expect(agentDoc).toContain("[submissionPath]");
    expect(agentDoc).toContain("[requestPath, reviewContractPath, reviewInputPath]");
    expect(agentDoc).toContain("[reviewPath]");
    expect(agentDoc).toContain("requestPath");
    expect(agentDoc).toContain("submissionContractPath");
    expect(agentDoc).toContain("skillRoot");
    expect(agentDoc).toContain("submissionPath");
    expect(agentDoc).toContain("reviewContractPath");
    expect(agentDoc).toContain("reviewInputPath");
    expect(agentDoc).toContain("reviewPath");
    expect(agentDoc).toContain("必须全部位于 `executionRoot` 内");
    expect(agentDoc).toContain("executionRoot` 自身必须是 absolute、canonical、no symlink");
    expect(agentDoc).toContain("所有 containment 判断都基于对应的 canonical executionRoot");
    expect(agentDoc).toContain("拒绝 symlink");
    expect(agentDoc).toContain("unexpected paths");
    expect(agentDoc).toContain("requestHash");
    expect(agentDoc).toContain("submissionContractHash");
    expect(agentDoc).toContain("reviewInputHash");
    expect(agentDoc).toContain("reviewContractHash");
    expect(agentDoc).toContain("submissionHash");
    expect(agentDoc).toContain("skillManifestHash");
    expect(agentDoc).toContain("producer-contract.md` 是 case-independent 的固定文件");
    expect(agentDoc).toContain("与 Zod `SkillEvaluationSubmission` schema 相同的 checked-in constants");
    expect(agentDoc).toContain("防止文档和 Schema 漂移");
    expect(spec).toContain("hash(canonical producer contract bytes) == submissionContractHash");
    expect(spec).toContain("hash(canonical reviewer contract bytes) == reviewContractHash");
    expect(agentDoc).toContain("hash(canonical producer contract bytes) == submissionContractHash");
    expect(agentDoc).toContain("hash(canonical reviewer contract bytes) == reviewContractHash");
    expect(agentDoc).toContain("contract hash mismatch 必须拒绝");
    expect(agentDoc).toContain("phase` 必须是 `\"producer\"`");
    expect(agentDoc).toContain("phase` 必须是 `\"reviewer\"`");
    expect(extractConstArray(agentDoc, "producerReadPaths")).toEqual([
      "requestPath",
      "submissionContractPath",
      "skillRoot",
    ]);
    expect(extractConstArray(agentDoc, "producerWritePaths")).toEqual(["submissionPath"]);
    expect(extractConstArray(agentDoc, "reviewerReadPaths")).toEqual([
      "requestPath",
      "reviewContractPath",
      "reviewInputPath",
    ]);
    expect(extractConstArray(agentDoc, "reviewerWritePaths")).toEqual(["reviewPath"]);
    for (const reviewBoolean of [
      "grounded",
      "completeForQuestion",
      "sourceAndSynthesisSeparated",
      "limitationsVisible",
      "unsupportedExtensionAbsent",
    ]) {
      expect(agentDoc).toContain(`${reviewBoolean}: boolean`);
    }
    const privateFields = [
      "expectedOutcome",
      "intent",
      "evidenceExpectation",
      "requiredAnswerSections",
      "maxDeclaredFilesRead",
      "repeatCount",
    ];
    const producerRequestFields = extractTypeFields(agentDoc, "SkillEvaluationRequest");
    expect(producerRequestFields).toEqual([
      "schemaVersion",
      "evaluationRunId",
      "caseId",
      "attempt",
      "executionRoot",
      "requestPath",
      "skillRoot",
      "skillManifestHash",
      "prompt",
      "selectedBookKeys",
      "submissionContractPath",
      "submissionContractHash",
      "submissionPath",
      "requiredIsolation",
      "instructions",
    ]);
    expect(extractTypeFields(agentDoc, "SkillEvaluationReviewRequest")).toEqual([
      "schemaVersion",
      "evaluationRunId",
      "caseId",
      "attempt",
      "executionRoot",
      "requestPath",
      "reviewInputPath",
      "reviewInputHash",
      "reviewContractPath",
      "reviewContractHash",
      "reviewPath",
      "requiredIsolation",
      "instructions",
    ]);
    expect(extractTypeFields(agentDoc, "SkillEvaluationSubmission")).toEqual([
      "schemaVersion",
      "evaluationRunId",
      "caseId",
      "attempt",
      "skillManifestHash",
      "outcome",
      "answerMarkdown",
      "declaredFilesRead",
      "claims",
      "bookCoverage",
      "sourceActions",
    ]);
    expect(extractTypeFields(agentDoc, "SkillEvaluationReviewInput")).toEqual([
      "schemaVersion",
      "evaluationRunId",
      "caseId",
      "attempt",
      "submissionHash",
      "prompt",
      "selectedBookKeys",
      "answerMarkdown",
      "portableSources",
      "catalogEntries",
    ]);
    expect(extractTypeFields(agentDoc, "SkillEvaluationReviewContract")).toEqual([
      "schemaVersion",
      "rubric",
      "maxReviewBytes",
      "maxNotesGraphemes",
    ]);
    expect(extractTypeFields(agentDoc, "SkillEvaluationIsolationReceipt")).toEqual([
      "schemaVersion",
      "evaluationRunId",
      "caseId",
      "attempt",
      "phase",
      "mode",
      "requestHash",
      "readPaths",
      "writePaths",
    ]);
    expect(extractTypeFields(agentDoc, "SkillEvaluationReview")).toEqual([
      "schemaVersion",
      "evaluationRunId",
      "caseId",
      "attempt",
      "submissionHash",
      "reviewInputHash",
      "grounded",
      "completeForQuestion",
      "sourceAndSynthesisSeparated",
      "limitationsVisible",
      "unsupportedExtensionAbsent",
      "notes",
    ]);
    const reviewRequestFields = extractTypeFields(agentDoc, "SkillEvaluationReviewRequest");
    for (const requestFields of [producerRequestFields, reviewRequestFields]) {
      for (const privateField of privateFields) {
        expect(requestFields).not.toContain(privateField);
      }
    }
    for (const privateField of privateFields) {
      expect(extractTypeFields(agentDoc, "SkillEvaluationSubmission")).not.toContain(privateField);
      expect(extractTypeFields(agentDoc, "SkillEvaluationReviewInput")).not.toContain(privateField);
    }
    for (const instructions of [
      extractTextBlock(agentDoc, "Producer instructions 固定为"),
      extractTextBlock(agentDoc, "Reviewer instructions 固定为以下原文"),
    ]) {
      for (const privateField of privateFields) {
        expect(instructions).not.toContain(privateField);
      }
    }
    expect(extractTextBlock(agentDoc, "Reviewer instructions 固定为以下原文")).toBe(
      "Read reviewContractPath and reviewInputPath.\nJudge only those bytes.\nDo not read anything outside executionRoot.\nWrite the exact review JSON to reviewPath.",
    );
    expect(extractTextBlock(agentDoc, "Producer instructions 固定为")).toBe(
      "Use the Skill at skillRoot to answer prompt for selectedBookKeys.\nRead the submission format and bounds at submissionContractPath.\nDo not read outside executionRoot or inspect another attempt.\nWrite the exact response and structured declaration to submissionPath.",
    );
    expect(extractTypeBlock(agentDoc, "SkillEvaluationReviewContract")).not.toContain(": true");
  });
});
