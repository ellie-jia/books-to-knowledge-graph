import { spawn } from "node:child_process";
import { chmod, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { assertSkillEvaluationReviewInputByteCap, MAX_SKILL_EVALUATION_REVIEW_INPUT_UTF8_BYTES } from "@bkg/schema";
import type {
  SkillEvaluationIsolationReceipt,
  SkillEvaluationRequest,
  SkillEvaluationReview,
  SkillEvaluationReviewInput,
  SkillEvaluationReviewRequest,
  SkillEvaluationSubmission,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { BookLockContentionError, acquireLockBroker } from "../curation/book-write-lock.js";
import {
  SkillEvaluationRunStoreError,
  computeMaterializedSkillEvaluationSkillManifestHash,
  computeSkillEvaluationSkillManifestHash,
  createProducerExecutionRoot,
  createProducerExecutionRoots,
  createReviewerExecutionRoot,
  hashSkillEvaluationBytes,
  initializeSkillEvaluationRun,
  readSkillEvaluationReview,
  readSkillEvaluationRun,
  readSkillEvaluationSubmission,
  skillEvaluationRunDirectory,
  verifyIsolationReceipt,
  writeIsolationReceipt,
  writeSkillEvaluationReview,
  writeSkillEvaluationSubmission,
} from "./run-store.js";

let tempRoot = "";
afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-skill-evaluation-store-"));
  return realpath(tempRoot);
}

const RUN = `run_${"e".repeat(32)}`;
const CASE = "comparison-case";
const SHA = `sha256:${"a".repeat(64)}`;
const CONTRACT = "# Submission contract\n\nWrite canonical JSON only.\n";
const REVIEW_CONTRACT = "# Review contract\n\nJudge supplied bytes only.\n";
const SKILL_FILES = [{ relativePath: "SKILL.md", contents: "# Negotiation strategy\n" }] as const;
const SKILL_MANIFEST_HASH = computeSkillEvaluationSkillManifestHash(SKILL_FILES);
const OTHER_SKILL_FILES = [{ relativePath: "SKILL.md", contents: "# Regenerative growing\n" }] as const;
const OTHER_SKILL_MANIFEST_HASH = computeSkillEvaluationSkillManifestHash(OTHER_SKILL_FILES);
const hashJson = (value: unknown) => hashSkillEvaluationBytes(canonicalJsonFile(value));

function producerRequest(root: string): SkillEvaluationRequest {
  const executionRoot = join(root, `.work/skill-evaluations/${RUN}/producer/${CASE}/attempt-1`);
  const requestPath = join(executionRoot, "request.json");
  const skillRoot = join(executionRoot, "skill");
  const submissionContractPath = join(executionRoot, "producer-contract.md");
  const submissionPath = join(executionRoot, "submission.json");
  return {
    schemaVersion: 1, evaluationRunId: RUN, caseId: CASE, attempt: 1, executionRoot, requestPath, skillRoot,
    skillManifestHash: SKILL_MANIFEST_HASH, prompt: "比较两本书对锚定的观点。", selectedBookKeys: ["advantage", "harvard"],
    submissionContractPath, submissionContractHash: hashSkillEvaluationBytes(CONTRACT), submissionPath,
    requiredIsolation: { readPaths: [requestPath, submissionContractPath, skillRoot], writePaths: [submissionPath] },
    instructions: "Use the Skill at skillRoot to answer prompt for selectedBookKeys.\nRead the submission format and bounds at submissionContractPath.\nDo not read outside executionRoot or inspect another attempt.\nWrite the exact response and structured declaration to submissionPath.",
  };
}

function producerRequestFor(root: string, caseId: string, skillManifestHash: string): SkillEvaluationRequest {
  const executionRoot = join(root, `.work/skill-evaluations/${RUN}/producer/${caseId}/attempt-1`);
  const requestPath = join(executionRoot, "request.json");
  const skillRoot = join(executionRoot, "skill");
  const submissionContractPath = join(executionRoot, "producer-contract.md");
  const submissionPath = join(executionRoot, "submission.json");
  return {
    ...producerRequest(root), caseId, executionRoot, requestPath, skillRoot, skillManifestHash,
    submissionContractPath, submissionPath,
    requiredIsolation: { readPaths: [requestPath, submissionContractPath, skillRoot], writePaths: [submissionPath] },
  };
}

function submission(): SkillEvaluationSubmission {
  return {
    schemaVersion: 1, evaluationRunId: RUN, caseId: CASE, attempt: 1, skillManifestHash: SKILL_MANIFEST_HASH, outcome: "answered",
    answerMarkdown: "两本书都提醒谈判者先理解参照点。", declaredFilesRead: ["SKILL.md"],
    claims: [{ text: "锚定会影响谈判中的感知价值。", claimKind: "cross_source_synthesis", knowledgeLevel: "ai_synthesis", sourceKeys: ["advantage/anchor", "harvard/anchor"] }],
    bookCoverage: [{ bookKey: "advantage", status: "evidence_used", sourceKeys: ["advantage/anchor"] }, { bookKey: "harvard", status: "evidence_used", sourceKeys: ["harvard/anchor"] }],
    sourceActions: [{ sourceKey: "advantage/anchor", action: "portable_quote", status: "ready" }],
  };
}

function reviewInput(): SkillEvaluationReviewInput {
  return {
    schemaVersion: 1, evaluationRunId: RUN, caseId: CASE, attempt: 1, submissionHash: hashJson(submission()),
    prompt: "比较两本书对锚定的观点。", selectedBookKeys: ["advantage", "harvard"], answerMarkdown: submission().answerMarkdown,
    portableSources: [{ sourceKey: "advantage/anchor", bookKey: "advantage", bookTitle: "优势谈判", chapterTitle: "锚定", quote: "锚定影响判断。", portableQuotePath: "quotes/anchor.md", webPath: "/sources/advantage/anchor" }],
    catalogEntries: [],
  };
}

function reviewerRequest(root: string, input: SkillEvaluationReviewInput): SkillEvaluationReviewRequest {
  const executionRoot = join(root, `.work/skill-evaluations/${RUN}/reviewer/${CASE}/attempt-1`);
  const requestPath = join(executionRoot, "request.json");
  const reviewInputPath = join(executionRoot, "review-input.json");
  const reviewContractPath = join(executionRoot, "review-contract.md");
  const reviewPath = join(executionRoot, "review.json");
  return {
    schemaVersion: 1, evaluationRunId: RUN, caseId: CASE, attempt: 1, executionRoot, requestPath, reviewInputPath,
    reviewInputHash: hashJson(input), reviewContractPath, reviewContractHash: hashSkillEvaluationBytes(REVIEW_CONTRACT), reviewPath,
    requiredIsolation: { readPaths: [requestPath, reviewContractPath, reviewInputPath], writePaths: [reviewPath] },
    instructions: "Read reviewContractPath and reviewInputPath.\nJudge only those bytes.\nDo not read anything outside executionRoot.\nWrite the exact review JSON to reviewPath.",
  };
}

function review(input: SkillEvaluationReviewInput): SkillEvaluationReview {
  return {
    schemaVersion: 1, evaluationRunId: RUN, caseId: CASE, attempt: 1, submissionHash: input.submissionHash,
    reviewInputHash: hashJson(input), grounded: true, completeForQuestion: true, sourceAndSynthesisSeparated: true,
    limitationsVisible: true, unsupportedExtensionAbsent: true, notes: "回答的来源与综合区分清楚。",
  };
}

async function initialize(root: string) {
  return initializeSkillEvaluationRun(root, { evaluationRunId: RUN, suiteHash: SHA, skillManifestHash: SKILL_MANIFEST_HASH });
}

async function materializeProducer(root: string) {
  await initialize(root);
  return createProducerExecutionRoot(root, {
    request: producerRequest(root), producerContract: CONTRACT,
    skillFiles: SKILL_FILES,
  });
}

function evaluationLockKey(): string {
  return `skill-evaluation-${RUN.replace("_", "-")}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function waitForMarker(child: ReturnType<typeof spawn>, marker: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    let stdout = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.includes(marker)) resolvePromise();
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (!stdout.includes(marker)) reject(new Error(`holder exited before ${marker} (exit ${String(code)})`));
    });
  });
}

describe("private skill evaluation run store", () => {
  it("uses descriptor chmod for temporary files and no-follow descriptors for private directories", async () => {
    const source = await readFile(new URL("./run-store.ts", import.meta.url), "utf8");
    expect(source).toContain("await handle.chmod(mode)");
    expect(source).toContain("fsConstants.O_NOFOLLOW");
    expect(source).toContain("openParentGuards(target)");
    expect(source).toContain("revalidateParentGuards(guards, subject)");
    expect(source).not.toContain("chmod(temporary");
    expect(source).not.toContain("chmod(directory");
  });

  it("delegates evaluation serialization to the crash-safe kernel lock broker", async () => {
    const source = await readFile(new URL("./run-store.ts", import.meta.url), "utf8");
    expect(source).toContain("acquireLockBroker");
    expect(source).toContain('"hold-book-lock"');
    expect(source).not.toContain(".run.json.lock");
    expect(source).not.toContain(".run.json.reclaim.lock");
  });

  it("atomically initializes a private canonical 0700/0600 run without overwrite", async () => {
    const root = await freshWorkspace();
    await initialize(root);
    const runDir = join(root, skillEvaluationRunDirectory(RUN));
    expect((await readSkillEvaluationRun(root, RUN)).suiteHash).toBe(SHA);
    expect((await stat(runDir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(runDir, "run.json"))).mode & 0o777).toBe(0o600);
    expect(await readdir(runDir)).toEqual(["run.json"]);
    await expect(initialize(root)).rejects.toThrow(SkillEvaluationRunStoreError);
  });

  it("rejects an evaluation operation while the broker holds its derived lock key", async () => {
    const root = await freshWorkspace();
    await initialize(root);
    const holder = await acquireLockBroker([
      "hold-book-lock", "--workspace", resolve(root), "--book-key", evaluationLockKey(),
      "--operation", "test-holder", "--language", "typescript",
    ], { resourceLabel: "test evaluation", contentionMessage: "test evaluation busy" });
    try {
      await expect(createProducerExecutionRoot(root, { request: producerRequest(root), producerContract: CONTRACT, skillFiles: SKILL_FILES })).rejects.toThrow(BookLockContentionError);
    } finally {
      await holder.release();
    }
    await expect(createProducerExecutionRoot(root, { request: producerRequest(root), producerContract: CONTRACT, skillFiles: SKILL_FILES })).resolves.toBeTruthy();
  });

  it("releases an evaluation lock after a holder process crashes", async () => {
    const root = await freshWorkspace();
    await initialize(root);
    const holderScript = fileURLToPath(new URL("../curation/book-write-lock-crash-holder.ts", import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", holderScript, root, evaluationLockKey()], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      await waitForMarker(child, "LOCKED");
      child.kill("SIGKILL");
      await new Promise<void>((resolvePromise) => child.once("close", () => resolvePromise()));
      let created = false;
      for (let attempt = 0; attempt < 20 && !created; attempt += 1) {
        try {
          await createProducerExecutionRoot(root, { request: producerRequest(root), producerContract: CONTRACT, skillFiles: SKILL_FILES });
          created = true;
        } catch (error) {
          if (!(error instanceof BookLockContentionError)) throw error;
          await sleep(25);
        }
      }
      expect(created).toBe(true);
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });

  it("rejects containment escapes and symlink traversal", async () => {
    const root = await freshWorkspace();
    const aliasedWorkspace = join(root, "workspace-alias");
    await symlink(root, aliasedWorkspace);
    await expect(initializeSkillEvaluationRun(aliasedWorkspace, { evaluationRunId: RUN, suiteHash: SHA, skillManifestHash: SKILL_MANIFEST_HASH })).rejects.toThrow(SkillEvaluationRunStoreError);
    await rm(aliasedWorkspace);
    await symlink("/private/tmp", join(root, ".work"));
    await expect(initialize(root)).rejects.toThrow(SkillEvaluationRunStoreError);
    await rm(join(root, ".work"));
    const producer = await materializeProducer(root);
    const outside = join(root, "outside-submission.json");
    await writeFile(outside, "sentinel", "utf8");
    await symlink(outside, producer.submissionPath);
    await expect(writeSkillEvaluationSubmission(root, submission())).rejects.toThrow(SkillEvaluationRunStoreError);
    expect(await readFile(outside, "utf8")).toBe("sentinel");
    await rm(producer.submissionPath);
    await rm(producer.skillRoot, { recursive: true });
    await symlink("/private/tmp", producer.skillRoot);
    await expect(writeSkillEvaluationSubmission(root, submission())).rejects.toThrow(SkillEvaluationRunStoreError);
  });

  it("recomputes the manifest from actual materialized Skill files", async () => {
    const root = await freshWorkspace();
    const producer = await materializeProducer(root);
    expect(await computeMaterializedSkillEvaluationSkillManifestHash(root, producer.skillRoot)).toBe(SKILL_MANIFEST_HASH);
    const skillPath = join(producer.skillRoot, "SKILL.md");
    await chmod(skillPath, 0o600);
    await writeFile(skillPath, "# Tampered Skill\n", "utf8");
    await chmod(skillPath, 0o400);
    await expect(writeSkillEvaluationSubmission(root, submission())).rejects.toThrow(/manifest hash/);
  });

  it("keeps suite, Skill, request, contracts, and review-input hash bindings immutable", async () => {
    const root = await freshWorkspace();
    await materializeProducer(root);
    await expect(initializeSkillEvaluationRun(root, { evaluationRunId: RUN, suiteHash: `sha256:${"b".repeat(64)}`, skillManifestHash: SKILL_MANIFEST_HASH })).rejects.toThrow(SkillEvaluationRunStoreError);
    await expect(createProducerExecutionRoot(root, { request: { ...producerRequest(root), submissionContractHash: hashSkillEvaluationBytes("changed") }, producerContract: "changed", skillFiles: SKILL_FILES })).rejects.toThrow(SkillEvaluationRunStoreError);
    const input = reviewInput();
    const request = reviewerRequest(root, input);
    await createReviewerExecutionRoot(root, { request, reviewContract: REVIEW_CONTRACT, reviewInput: input });
    await expect(createReviewerExecutionRoot(root, { request, reviewContract: REVIEW_CONTRACT, reviewInput: { ...input, answerMarkdown: "different" } })).rejects.toThrow(SkillEvaluationRunStoreError);
  });

  it("supports distinct immutable Skill manifests per producer case in a multi-target run", async () => {
    const root = await freshWorkspace();
    await initializeSkillEvaluationRun(root, { evaluationRunId: RUN, suiteHash: SHA, skillManifestHash: null });
    const first = producerRequestFor(root, CASE, SKILL_MANIFEST_HASH);
    const second = producerRequestFor(root, "growing-case", OTHER_SKILL_MANIFEST_HASH);
    await createProducerExecutionRoot(root, { request: first, producerContract: CONTRACT, skillFiles: SKILL_FILES });
    await createProducerExecutionRoot(root, { request: second, producerContract: CONTRACT, skillFiles: OTHER_SKILL_FILES });
    const hashes = (await readSkillEvaluationRun(root, RUN)).artifactHashes;
    expect(hashes[`producer:${CASE}:1:skill`]).toBe(SKILL_MANIFEST_HASH);
    expect(hashes["producer:growing-case:1:skill"]).toBe(OTHER_SKILL_MANIFEST_HASH);
    await expect(createProducerExecutionRoot(root, {
      request: { ...second, skillManifestHash: SKILL_MANIFEST_HASH }, producerContract: CONTRACT, skillFiles: SKILL_FILES,
    })).rejects.toThrow(/immutable|不可变|different/i);
  });

  it("settles a failed producer batch before releasing the lock, then removes new roots and bindings", async () => {
    const root = await freshWorkspace();
    await initializeSkillEvaluationRun(root, { evaluationRunId: RUN, suiteHash: SHA, skillManifestHash: null });
    const good = producerRequestFor(root, "good-case", SKILL_MANIFEST_HASH);
    const brokenFiles = [
      { relativePath: "SKILL.md", contents: "# First\n" },
      { relativePath: "SKILL.md/nested.md", contents: "# Impossible\n" },
    ];
    const broken = producerRequestFor(root, "broken-case", computeSkillEvaluationSkillManifestHash(brokenFiles));
    await expect(createProducerExecutionRoots(root, [
      { request: good, producerContract: CONTRACT, skillFiles: SKILL_FILES },
      { request: broken, producerContract: CONTRACT, skillFiles: brokenFiles },
    ])).rejects.toThrow();
    await expect(stat(good.executionRoot)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(broken.executionRoot)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await readSkillEvaluationRun(root, RUN)).artifactHashes).toEqual({});
  });

  it("cleans a newly created execution root when materialization fails after immutable preflight", async () => {
    const root = await freshWorkspace();
    const brokenSkillFiles = [
      { relativePath: "SKILL.md", contents: "# Negotiation strategy\n" },
      { relativePath: "SKILL.md/nested.md", contents: "this cannot be created below a file" },
    ];
    const brokenManifestHash = computeSkillEvaluationSkillManifestHash(brokenSkillFiles);
    await initializeSkillEvaluationRun(root, { evaluationRunId: RUN, suiteHash: SHA, skillManifestHash: brokenManifestHash });
    const request = { ...producerRequest(root), skillManifestHash: brokenManifestHash };
    await expect(createProducerExecutionRoot(root, {
      request,
      producerContract: CONTRACT,
      skillFiles: brokenSkillFiles,
    })).rejects.toThrow();
    await expect(stat(request.executionRoot)).rejects.toMatchObject({ code: "ENOENT" });
    const metadata = await readSkillEvaluationRun(root, RUN);
    expect(metadata.artifactHashes).toMatchObject({
      [`producer:${CASE}:1:request`]: hashJson(request),
      [`producer:${CASE}:1:contract`]: request.submissionContractHash,
    });
  });

  it("serializes concurrent producer and reviewer hash bindings without losing either set", async () => {
    const root = await freshWorkspace();
    await initialize(root);
    const input = reviewInput();
    await Promise.all([
      createProducerExecutionRoot(root, {
        request: producerRequest(root),
        producerContract: CONTRACT,
        skillFiles: SKILL_FILES,
      }),
      createReviewerExecutionRoot(root, {
        request: reviewerRequest(root, input),
        reviewContract: REVIEW_CONTRACT,
        reviewInput: input,
      }),
    ]);
    expect(Object.keys((await readSkillEvaluationRun(root, RUN)).artifactHashes).sort()).toEqual([
      `producer:${CASE}:1:contract`,
      `producer:${CASE}:1:request`,
      `producer:${CASE}:1:skill`,
      `reviewer:${CASE}:1:contract`,
      `reviewer:${CASE}:1:input`,
      `reviewer:${CASE}:1:request`,
    ]);
  });

  it("rejects sealed expectations and expected reviewer booleans before persisting an execution root", async () => {
    const root = await freshWorkspace();
    await initialize(root);
    const producer = producerRequest(root);
    await expect(createProducerExecutionRoot(root, {
      request: producer,
      producerContract: `${CONTRACT}\nexpectedOutcome: answered\n`,
      skillFiles: SKILL_FILES,
    })).rejects.toThrow(/sealed/);
    await expect(stat(producer.executionRoot)).rejects.toMatchObject({ code: "ENOENT" });

    const input = reviewInput();
    const reviewer = reviewerRequest(root, input);
    await expect(createReviewerExecutionRoot(root, {
      request: reviewer,
      reviewContract: `${REVIEW_CONTRACT}\ngrounded: true\n`,
      reviewInput: input,
    })).rejects.toThrow(/期望布尔值/);
    const falseContract = `${REVIEW_CONTRACT}\ngrounded: false\n`;
    await expect(createReviewerExecutionRoot(root, {
      request: { ...reviewer, reviewContractHash: hashSkillEvaluationBytes(falseContract) },
      reviewContract: falseContract,
      reviewInput: input,
    })).rejects.toThrow(/期望布尔值/);
    await expect(stat(reviewer.executionRoot)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("separates roots and provides exact read-only input/write-only output policies", async () => {
    const root = await freshWorkspace();
    const producer = await materializeProducer(root);
    const input = reviewInput();
    const reviewer = await createReviewerExecutionRoot(root, { request: reviewerRequest(root, input), reviewContract: REVIEW_CONTRACT, reviewInput: input });
    expect(producer.executionRoot).not.toBe(reviewer.executionRoot);
    expect(producer.requiredIsolation).toEqual({ readPaths: [producer.requestPath, producer.submissionContractPath, producer.skillRoot], writePaths: [producer.submissionPath] });
    expect(reviewer.requiredIsolation).toEqual({ readPaths: [reviewer.requestPath, reviewer.reviewContractPath, reviewer.reviewInputPath], writePaths: [reviewer.reviewPath] });
    for (const path of [...producer.requiredIsolation.readPaths.filter((path) => path !== producer.skillRoot), ...reviewer.requiredIsolation.readPaths]) {
      expect((await stat(path)).mode & 0o222).toBe(0);
    }
  });

  it("rejects an oversized reviewer input before creating the reviewer root or binding its hash", async () => {
    const root = await freshWorkspace();
    await initialize(root);
    const input = reviewInput();
    const oversized = {
      ...input,
      catalogEntries: Array.from({ length: 4_000 }, (_, index) => ({
        entryKey: `advantage/ch01/concept/concept-${index}`,
        kind: "concept" as const,
        semanticKey: `concept-${index}`,
        title: `Concept ${index}`,
        locatorText: "A bounded catalog entry.",
        promotedNodeIds: [],
        sourceKeys: ["advantage/anchor"],
        documentPath: "books/advantage/chapters/ch01.md",
        fragment: `concept-${index}`,
      })),
    };
    const request = reviewerRequest(root, oversized);
    await expect(createReviewerExecutionRoot(root, { request, reviewContract: REVIEW_CONTRACT, reviewInput: oversized })).rejects.toThrow(/262144|UTF-8 bytes/);
    await expect(stat(request.executionRoot)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await readSkillEvaluationRun(root, RUN)).artifactHashes).not.toHaveProperty(`reviewer:${CASE}:1:input`);
  });

  it("enforces the exact reviewer-input byte boundary", () => {
    expect(() => assertSkillEvaluationReviewInputByteCap(new Uint8Array(MAX_SKILL_EVALUATION_REVIEW_INPUT_UTF8_BYTES).fill(97))).not.toThrow();
    expect(() => assertSkillEvaluationReviewInputByteCap(new Uint8Array(MAX_SKILL_EVALUATION_REVIEW_INPUT_UTF8_BYTES + 1).fill(97))).toThrow(/262144|UTF-8 bytes/);
  });

  it("accepts only host receipts bound to the current request hash and phase allowlist", async () => {
    const root = await freshWorkspace();
    const producer = await materializeProducer(root);
    const receipt: SkillEvaluationIsolationReceipt = { schemaVersion: 1, evaluationRunId: RUN, caseId: CASE, attempt: 1, phase: "producer", mode: "filesystem_allowlist", requestHash: `sha256:${"f".repeat(64)}`, readPaths: producer.requiredIsolation.readPaths, writePaths: producer.requiredIsolation.writePaths };
    await expect(writeIsolationReceipt(root, receipt)).rejects.toThrow(SkillEvaluationRunStoreError);
    expect(await verifyIsolationReceipt(root, { evaluationRunId: RUN, caseId: CASE, attempt: 1, phase: "producer" })).toEqual({ schemaVersion: 1, evaluationRunId: RUN, status: "isolation_unavailable", failures: [{ caseId: CASE, attempt: 1, phase: "producer", reason: "missing_receipt" }] });
    await writeIsolationReceipt(root, { ...receipt, requestHash: hashSkillEvaluationBytes(await readFile(producer.requestPath, "utf8")) });
    expect(await verifyIsolationReceipt(root, { evaluationRunId: RUN, caseId: CASE, attempt: 1, phase: "producer" })).toBeNull();
  });

  it("makes same-content submissions/reviews idempotent and rejects different overwrites", async () => {
    const root = await freshWorkspace();
    await materializeProducer(root);
    const first = await writeSkillEvaluationSubmission(root, submission());
    expect(await writeSkillEvaluationSubmission(root, submission())).toEqual(first);
    await expect(writeSkillEvaluationSubmission(root, { ...submission(), answerMarkdown: "different" })).rejects.toThrow(SkillEvaluationRunStoreError);
    expect(await readSkillEvaluationSubmission(root, RUN, CASE, 1)).toEqual(submission());
    const input = reviewInput();
    await createReviewerExecutionRoot(root, { request: reviewerRequest(root, input), reviewContract: REVIEW_CONTRACT, reviewInput: input });
    expect(await writeSkillEvaluationReview(root, review(input))).toEqual(await writeSkillEvaluationReview(root, review(input)));
    await expect(writeSkillEvaluationReview(root, { ...review(input), notes: "different" })).rejects.toThrow(SkillEvaluationRunStoreError);
    expect(await readSkillEvaluationReview(root, RUN, CASE, 1)).toEqual(review(input));
  });

  it("serializes concurrent same-target output and receipt writes", async () => {
    const root = await freshWorkspace();
    const producer = await materializeProducer(root);
    const concurrentSubmissions = await Promise.all([
      writeSkillEvaluationSubmission(root, submission()),
      writeSkillEvaluationSubmission(root, submission()),
    ]);
    expect(concurrentSubmissions[0]).toEqual(concurrentSubmissions[1]);
    const conflictingSubmissions = await Promise.allSettled([
      writeSkillEvaluationSubmission(root, submission()),
      writeSkillEvaluationSubmission(root, { ...submission(), answerMarkdown: "concurrent conflict" }),
    ]);
    expect(conflictingSubmissions.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);

    const input = reviewInput();
    await createReviewerExecutionRoot(root, { request: reviewerRequest(root, input), reviewContract: REVIEW_CONTRACT, reviewInput: input });
    const concurrentReviews = await Promise.all([writeSkillEvaluationReview(root, review(input)), writeSkillEvaluationReview(root, review(input))]);
    expect(concurrentReviews[0]).toEqual(concurrentReviews[1]);

    const receipt: SkillEvaluationIsolationReceipt = {
      schemaVersion: 1, evaluationRunId: RUN, caseId: CASE, attempt: 1, phase: "producer", mode: "filesystem_allowlist",
      requestHash: hashSkillEvaluationBytes(await readFile(producer.requestPath, "utf8")),
      readPaths: producer.requiredIsolation.readPaths, writePaths: producer.requiredIsolation.writePaths,
    };
    const concurrentReceipts = await Promise.all([writeIsolationReceipt(root, receipt), writeIsolationReceipt(root, receipt)]);
    expect(concurrentReceipts[0]).toEqual(concurrentReceipts[1]);
    expect((await readdir(producer.executionRoot)).some((name) => name.startsWith("."))).toBe(false);
  });

  it("never copies sealed expectations into either execution root and rejects tampered inputs", async () => {
    const root = await freshWorkspace();
    const producer = await materializeProducer(root);
    const input = reviewInput();
    const reviewer = await createReviewerExecutionRoot(root, { request: reviewerRequest(root, input), reviewContract: REVIEW_CONTRACT, reviewInput: input });
    const bytes = await Promise.all([producer.requestPath, producer.submissionContractPath, join(producer.skillRoot, "SKILL.md"), reviewer.requestPath, reviewer.reviewContractPath, reviewer.reviewInputPath].map((path) => readFile(path, "utf8")));
    for (const value of bytes) {
      expect(value).not.toContain("expectedOutcome");
      expect(value).not.toContain("evidenceExpectation");
      expect(value).not.toContain("requiredAnswerSections");
    }
    await chmod(producer.requestPath, 0o600);
    await writeFile(producer.requestPath, "{}", "utf8");
    await expect(writeSkillEvaluationSubmission(root, submission())).rejects.toThrow(SkillEvaluationRunStoreError);
  });
});
