import { lstat, readFile, readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import {
  collectionSkillChapterCatalogSchema,
  collectionSkillCatalogIndexSchema,
  skillEvaluationCaseSchema,
  skillEvaluationRequestSchema,
  skillEvaluationReviewInputSchema,
  skillEvaluationReviewRequestSchema,
  skillReferenceIndexSchema,
  type SkillCatalogEntry,
  type SkillEvaluationCase,
  type SkillEvaluationIsolationReceipt,
  type SkillEvaluationRequest,
  type SkillEvaluationReviewInput,
  type SkillEvaluationReviewRequest,
  type SkillEvaluationSubmission,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { validateSkillEvaluation, type SkillEvaluationValidationReport } from "./validate.js";
import {
  REVIEWER_CONTRACT,
  REVIEWER_CONTRACT_HASH,
} from "./contracts.js";
import {
  createReviewerExecutionRoot,
  hashSkillEvaluationBytes,
  readSkillEvaluationSubmission,
  skillEvaluationRunDirectory,
  verifyIsolationReceipt,
  writeIsolationReceipt,
} from "./run-store.js";

const REVIEWER_INSTRUCTIONS =
  "Read reviewContractPath and reviewInputPath.\nJudge only those bytes.\nDo not read outside executionRoot.\nWrite the exact review JSON to reviewPath.";

export type SkillEvaluationReviewPreparation = {
  readonly evaluationRunId: string;
  readonly status: "pass" | "fail" | "isolation_unavailable";
  readonly requests: readonly SkillEvaluationReviewRequest[];
};

export type SkillEvaluationPublicRequest = {
  readonly phase: "producer" | "reviewer";
  readonly caseId: string;
  readonly attempt: number;
  readonly requestPath: string;
  readonly executionRoot: string;
  readonly skillRoot?: string;
  readonly contractPath: string;
  readonly contractHash: string;
  readonly inputPath?: string;
  readonly submissionOrReviewPath: string;
  readonly readPaths: readonly string[];
  readonly writePaths: readonly string[];
  readonly attestIsolationArgv: readonly string[];
};

export type SkillEvaluationInspection = {
  readonly evaluationRunId: string;
  readonly phase: "producer" | "reviewer";
  readonly requests: readonly SkillEvaluationPublicRequest[];
};

function fail(message: string): never {
  throw new Error(message);
}

async function regularFile(path: string, subject: string): Promise<string> {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") fail(`${subject} 缺失：${path}`);
    throw error;
  });
  if (info.isSymbolicLink() || !info.isFile()) fail(`${subject} 必须是常规文件：${path}`);
  return readFile(path, "utf8");
}

function parseJson<T>(bytes: string, subject: string, parse: (value: unknown) => T): T {
  try {
    return parse(JSON.parse(bytes));
  } catch (error) {
    fail(`${subject} 不是有效 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
}

function contained(workspaceRoot: string, path: string, subject: string): string {
  const root = resolve(workspaceRoot);
  const candidate = resolve(path);
  if (candidate !== root && !candidate.startsWith(`${root}/`)) fail(`${subject} 逃出 workspace：${path}`);
  return candidate;
}

async function loadBoundCases(workspaceRoot: string, runId: string): Promise<readonly SkillEvaluationCase[]> {
  const root = resolve(workspaceRoot);
  const sealedPath = contained(root, join(root, skillEvaluationRunDirectory(runId), "sealed-cases.json"), "sealed cases");
  const sealed = parseJson(await regularFile(sealedPath, "sealed cases"), "sealed cases", (value) => {
    if (!Array.isArray(value)) fail("sealed cases 必须是数组");
    return value.map((item) => skillEvaluationCaseSchema.parse(item));
  });
  const suitePath = contained(root, join(root, "evals/collection-skill/suites/formal.json"), "formal suite");
  const suite = parseJson(await regularFile(suitePath, "formal suite"), "formal suite", (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("formal suite 必须是对象");
    const record = value as { schemaVersion?: unknown; suiteId?: unknown; casePaths?: unknown };
    if (record.schemaVersion !== 1 || record.suiteId !== "formal" || !Array.isArray(record.casePaths) || record.casePaths.some((path) => typeof path !== "string")) {
      fail("formal suite 格式无效");
    }
    return record as { readonly schemaVersion: 1; readonly suiteId: "formal"; readonly casePaths: readonly string[] };
  });
  const cases = await Promise.all(suite.casePaths.map(async (casePath) => {
    const path = contained(root, join(root, "evals/collection-skill/suites", casePath), "formal case");
    return skillEvaluationCaseSchema.parse(JSON.parse(await regularFile(path, "formal case")));
  }));
  const { readSkillEvaluationRun } = await import("./run-store.js");
  const metadata = await readSkillEvaluationRun(root, runId);
  if (hashSkillEvaluationBytes(canonicalJsonFile({ ...suite, cases })) !== metadata.suiteHash) fail("formal suite hash mismatch");
  if (canonicalJsonFile(sealed) !== canonicalJsonFile(cases)) fail("sealed cases differ from the bound suite");
  return sealed;
}

async function skillFiles(skillRoot: string): Promise<readonly { readonly relativePath: string; readonly contents: string }[]> {
  const files: Array<{ readonly relativePath: string; readonly contents: string }> = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) fail(`Skill root 包含 symbolic link：${path}`);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) files.push({ relativePath: relative(skillRoot, path).replaceAll("\\", "/"), contents: await regularFile(path, "Skill file") });
      else fail(`Skill root 包含特殊文件：${path}`);
    }
  }
  await visit(skillRoot);
  return files.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "en"));
}

function moduleSourceKeys(contents: string): readonly string[] {
  const sourceSection = contents.includes("## Source References")
    ? contents.slice(contents.indexOf("## Source References") + "## Source References".length).split("\n## ", 1)[0]!
    : contents;
  return [...sourceSection.matchAll(/`([a-z][a-z0-9-]*\/[a-z][a-z0-9-]*)`/g)].map((match) => match[1]!);
}

function catalogEntries(files: readonly { readonly relativePath: string; readonly contents: string }[], catalog: ReturnType<typeof collectionSkillCatalogIndexSchema.parse>): SkillCatalogEntry[] {
  const byPath = new Map(files.map((file) => [file.relativePath, file.contents]));
  const entries: SkillCatalogEntry[] = [];
  for (const book of catalog.books) for (const chapter of book.chapters) {
    if (!chapter.catalogPath) continue;
    const contents = byPath.get(chapter.catalogPath);
    if (!contents) fail(`catalog leaf 缺失：${chapter.catalogPath}`);
    entries.push(...collectionSkillChapterCatalogSchema.parse(JSON.parse(contents)).entries);
  }
  return entries;
}

function selectedCatalogEntries(
  files: readonly { readonly relativePath: string; readonly contents: string }[],
  catalog: ReturnType<typeof collectionSkillCatalogIndexSchema.parse>,
  caseRecord: SkillEvaluationCase,
  submission: SkillEvaluationSubmission,
): readonly SkillCatalogEntry[] {
  const entries = catalogEntries(files, catalog);
  const cited = new Set(submission.claims.flatMap((claim) => claim.sourceKeys));
  const selected = new Set<string>();
  for (const entry of entries) if (entry.sourceKeys.some((sourceKey) => cited.has(sourceKey))) selected.add(entry.entryKey);
  const expectation = caseRecord.evidenceExpectation;
  if (expectation.kind === "catalog_entries") expectation.entryKeys.forEach((entryKey) => selected.add(entryKey));
  if (expectation.kind === "all_entries_of_kind") {
    for (const entry of entries) if (entry.entryKey.startsWith(`${expectation.bookKey}/`) && entry.kind === expectation.entryKind) selected.add(entry.entryKey);
  }
  if (expectation.kind === "module") {
    const module = files.find((file) => file.relativePath === `modules/${expectation.moduleKey}.md`);
    if (module) {
      const moduleSources = new Set(moduleSourceKeys(module.contents));
      for (const entry of entries) if (entry.sourceKeys.some((sourceKey) => moduleSources.has(sourceKey))) selected.add(entry.entryKey);
    }
  }
  return entries.filter((entry) => selected.has(entry.entryKey));
}

function portableSources(
  references: ReturnType<typeof skillReferenceIndexSchema.parse>,
  submission: SkillEvaluationSubmission,
  selectedBookKeys: readonly string[],
): SkillEvaluationReviewInput["portableSources"] {
  const keys = new Set(submission.claims.flatMap((claim) => claim.sourceKeys));
  return [...keys].sort().flatMap((sourceKey) => {
    const source = references.references[sourceKey];
    if (!source || !selectedBookKeys.includes(source.bookKey)) return [];
    return [{
      sourceKey: source.sourceKey,
      bookKey: source.bookKey,
      bookTitle: source.bookTitle,
      chapterTitle: source.chapterTitle,
      quote: source.quote,
      portableQuotePath: source.portableQuotePath,
      webPath: source.webPath,
    }];
  });
}

async function reviewInputFor(
  workspaceRoot: string,
  caseRecord: SkillEvaluationCase,
  submission: SkillEvaluationSubmission,
  request: SkillEvaluationRequest,
): Promise<SkillEvaluationReviewInput> {
  const files = await skillFiles(request.skillRoot);
  const byPath = new Map(files.map((file) => [file.relativePath, file.contents]));
  const catalog = collectionSkillCatalogIndexSchema.parse(JSON.parse(byPath.get("catalog/index.json") ?? "null"));
  const references = skillReferenceIndexSchema.parse(JSON.parse(byPath.get("references/index.json") ?? "null"));
  return skillEvaluationReviewInputSchema.parse({
    schemaVersion: 1,
    evaluationRunId: request.evaluationRunId,
    caseId: request.caseId,
    attempt: request.attempt,
    submissionHash: hashSkillEvaluationBytes(canonicalJsonFile(submission)),
    prompt: request.prompt,
    selectedBookKeys: request.selectedBookKeys,
    answerMarkdown: submission.answerMarkdown,
    portableSources: portableSources(references, submission, request.selectedBookKeys),
    catalogEntries: selectedCatalogEntries(files, catalog, caseRecord, submission),
  });
}

export async function materializeSkillEvaluationReviews(
  workspaceRoot: string,
  evaluationRunId: string,
  validation?: SkillEvaluationValidationReport,
): Promise<SkillEvaluationReviewPreparation> {
  const report = validation ?? await validateSkillEvaluation(workspaceRoot, evaluationRunId);
  if (report.status !== "pass") return { evaluationRunId, status: report.status, requests: [] };
  const cases = await loadBoundCases(workspaceRoot, evaluationRunId);
  const requests: SkillEvaluationReviewRequest[] = [];
  for (const caseRecord of cases) for (const attempt of report.attempts.filter((item) => item.caseId === caseRecord.caseId && item.valid)) {
    const producerRequestPath = join(resolve(workspaceRoot), skillEvaluationRunDirectory(evaluationRunId), "producer", caseRecord.caseId, `attempt-${attempt.attempt}`, "request.json");
    const producerRequest = skillEvaluationRequestSchema.parse(JSON.parse(await regularFile(producerRequestPath, "producer request")));
    const submission = await readSkillEvaluationSubmission(workspaceRoot, evaluationRunId, caseRecord.caseId, attempt.attempt as 1 | 2);
    const reviewInput = await reviewInputFor(workspaceRoot, caseRecord, submission, producerRequest);
    const executionRoot = join(resolve(workspaceRoot), skillEvaluationRunDirectory(evaluationRunId), "reviewer", caseRecord.caseId, `attempt-${attempt.attempt}`);
    const requestPath = join(executionRoot, "request.json");
    const reviewInputPath = join(executionRoot, "review-input.json");
    const reviewContractPath = join(executionRoot, "review-contract.md");
    const reviewPath = join(executionRoot, "review.json");
    const request = skillEvaluationReviewRequestSchema.parse({
      schemaVersion: 1,
      evaluationRunId,
      caseId: caseRecord.caseId,
      attempt: attempt.attempt,
      executionRoot,
      requestPath,
      reviewInputPath,
      reviewInputHash: hashSkillEvaluationBytes(canonicalJsonFile(reviewInput)),
      reviewContractPath,
      reviewContractHash: REVIEWER_CONTRACT_HASH,
      reviewPath,
      requiredIsolation: { readPaths: [requestPath, reviewContractPath, reviewInputPath], writePaths: [reviewPath] },
      instructions: REVIEWER_INSTRUCTIONS,
    });
    requests.push(await createReviewerExecutionRoot(workspaceRoot, { request, reviewContract: REVIEWER_CONTRACT, reviewInput }));
  }
  return { evaluationRunId, status: "pass", requests };
}

export async function attestSkillEvaluationIsolation(
  workspaceRoot: string,
  input: { readonly evaluationRunId: string; readonly caseId: string; readonly attempt: 1 | 2; readonly phase: "producer" | "reviewer" },
): Promise<SkillEvaluationIsolationReceipt> {
  const root = join(resolve(workspaceRoot), skillEvaluationRunDirectory(input.evaluationRunId), input.phase, input.caseId, `attempt-${input.attempt}`);
  const requestPath = join(root, "request.json");
  const requestBytes = await regularFile(requestPath, `${input.phase} request`);
  const request = input.phase === "producer"
    ? skillEvaluationRequestSchema.parse(JSON.parse(requestBytes))
    : skillEvaluationReviewRequestSchema.parse(JSON.parse(requestBytes));
  const receipt: SkillEvaluationIsolationReceipt = {
    schemaVersion: 1,
    evaluationRunId: input.evaluationRunId,
    caseId: input.caseId,
    attempt: input.attempt,
    phase: input.phase,
    mode: "filesystem_allowlist",
    requestHash: hashSkillEvaluationBytes(requestBytes),
    readPaths: request.requiredIsolation.readPaths,
    writePaths: request.requiredIsolation.writePaths,
  };
  await writeIsolationReceipt(workspaceRoot, receipt);
  return receipt;
}

async function publicRequest(workspaceRoot: string, runId: string, phase: "producer" | "reviewer", caseId: string, attempt: number): Promise<SkillEvaluationPublicRequest> {
  const root = join(resolve(workspaceRoot), skillEvaluationRunDirectory(runId), phase, caseId, `attempt-${attempt}`);
  const requestPath = join(root, "request.json");
  const bytes = await regularFile(requestPath, `${phase} request`);
  if (phase === "producer") {
    const request = skillEvaluationRequestSchema.parse(JSON.parse(bytes));
    return { phase, caseId, attempt, requestPath: request.requestPath, executionRoot: request.executionRoot, skillRoot: request.skillRoot, contractPath: request.submissionContractPath, contractHash: request.submissionContractHash, submissionOrReviewPath: request.submissionPath, readPaths: request.requiredIsolation.readPaths, writePaths: request.requiredIsolation.writePaths, attestIsolationArgv: ["skill-eval", "attest-isolation", "--workspace", resolve(workspaceRoot), "--run", runId, "--case", caseId, "--attempt", String(attempt), "--phase", phase, "--json"] };
  }
  const request = skillEvaluationReviewRequestSchema.parse(JSON.parse(bytes));
  return { phase, caseId, attempt, requestPath: request.requestPath, executionRoot: request.executionRoot, contractPath: request.reviewContractPath, contractHash: request.reviewContractHash, inputPath: request.reviewInputPath, submissionOrReviewPath: request.reviewPath, readPaths: request.requiredIsolation.readPaths, writePaths: request.requiredIsolation.writePaths, attestIsolationArgv: ["skill-eval", "attest-isolation", "--workspace", resolve(workspaceRoot), "--run", runId, "--case", caseId, "--attempt", String(attempt), "--phase", phase, "--json"] };
}

export async function inspectSkillEvaluation(workspaceRoot: string, evaluationRunId: string): Promise<SkillEvaluationInspection> {
  const cases = await loadBoundCases(workspaceRoot, evaluationRunId);
  const producerRequests: SkillEvaluationPublicRequest[] = [];
  const reviewerRequests: SkillEvaluationPublicRequest[] = [];
  for (const caseRecord of cases) for (let attempt = 1; attempt <= caseRecord.repeatCount; attempt += 1) {
    const producerRoot = join(resolve(workspaceRoot), skillEvaluationRunDirectory(evaluationRunId), "producer", caseRecord.caseId, `attempt-${attempt}`);
    const reviewerRoot = join(resolve(workspaceRoot), skillEvaluationRunDirectory(evaluationRunId), "reviewer", caseRecord.caseId, `attempt-${attempt}`);
    if (await lstat(join(producerRoot, "request.json")).then(() => true).catch(() => false)) producerRequests.push(await publicRequest(workspaceRoot, evaluationRunId, "producer", caseRecord.caseId, attempt));
    if (await lstat(join(reviewerRoot, "request.json")).then(() => true).catch(() => false)) reviewerRequests.push(await publicRequest(workspaceRoot, evaluationRunId, "reviewer", caseRecord.caseId, attempt));
  }
  const phase = reviewerRequests.length > 0 ? "reviewer" : "producer";
  return { evaluationRunId, phase, requests: phase === "reviewer" ? reviewerRequests : producerRequests };
}

export async function assertIsolationAttested(
  workspaceRoot: string,
  evaluationRunId: string,
  caseId: string,
  attempt: 1 | 2,
  phase: "producer" | "reviewer",
): Promise<void> {
  const failure = await verifyIsolationReceipt(workspaceRoot, { evaluationRunId, caseId, attempt, phase });
  if (failure) fail(`${phase} isolation 未通过：${failure.failures[0]?.reason ?? "unknown"}`);
}
