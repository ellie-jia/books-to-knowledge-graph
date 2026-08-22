import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import {
  approveLocal,
  cancel,
  presentConfirmation,
  reviseConfirmation,
} from "./generation-request-cli.js";
import { buildGenerationRequest, type GenerationRequestInput } from "./generation-request.js";
import { buildLocalConfirmationShown } from "./generation-confirmation-shown.js";
import { resolveRunBoundGenerationDecision } from "./generation-decision-resolution.js";
import { createRun, casAdvanceRun, generateRunId, readRun, runDirectoryRelativePath } from "./run-store.js";
import { writePresentation } from "./presentation-store.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-generation-request-cli-"));
  return tempRoot;
}

const CANDIDATE_BOOK = {
  bookKey: "advantage",
  title: "优势谈判",
  chapterCount: 10,
  paragraphCount: 200,
  sourceGranularity: "paragraph" as const,
  traceabilityStatus: "ready" as const,
  parserFingerprint: "parser_test000001",
  sourceFormat: "epub" as const,
  parserProfile: "epub-v1",
  physicalUnitCount: 10,
  structureSource: "nav",
};

function requestInput(overrides: Partial<GenerationRequestInput> = {}): GenerationRequestInput {
  return {
    candidateBooks: [CANDIDATE_BOOK],
    recurationContext: null,
    anchorResolverFingerprint: "resolver_aaaaaaaaaaaa",
    inputSnapshot: {
      sourceInputs: ["data/books/advantage.epub"],
      files: [{ relativePath: "data/books/advantage.epub", sha256: `sha256:${"7".repeat(64)}`, size: 10, mtimeMs: 0, bookKey: "advantage" }],
    },
    confirmationDefaults: {
      bookKeys: ["advantage"],
      collectionName: "谈判策略",
      skillName: "negotiation-strategy",
      skillOutputPath: ".agents/skills/negotiation-strategy",
      purpose: "synthesis",
      depth: "study",
      curationProfile: "standard",
    },
    chapterTransferManifest: null,
    curationTransferManifest: null,
    skillConflict: null,
    skillConflictChoice: null,
    ...overrides,
  };
}

const RECURATION_PAYLOAD = {
  schemaVersion: 1,
  kind: "recuration-required" as const,
  causes: ["explicit_recuration" as const],
  affectedBookKeys: ["advantage"],
  affectedChapters: [],
  affectedViewKeys: [],
  targetDescriptorFingerprint: `sha256:${"c".repeat(64)}`,
  previousDescriptorFingerprint: null,
  profileTransition: { from: "standard", to: "deep" },
};

function validRecurationContext() {
  return {
    reason: {
      kind: "recuration-required" as const,
      causes: RECURATION_PAYLOAD.causes,
      affectedBookKeys: RECURATION_PAYLOAD.affectedBookKeys,
      affectedChapters: RECURATION_PAYLOAD.affectedChapters,
      affectedViewKeys: RECURATION_PAYLOAD.affectedViewKeys,
    },
    targetDescriptorFingerprint: RECURATION_PAYLOAD.targetDescriptorFingerprint,
    previousDescriptorFingerprint: RECURATION_PAYLOAD.previousDescriptorFingerprint,
    profileTransition: RECURATION_PAYLOAD.profileTransition,
    recurationRequestHash: hashCanonical(RECURATION_PAYLOAD),
  };
}

function recurationRequestPath(workspaceRoot: string, runId: string): string {
  return join(workspaceRoot, runDirectoryRelativePath(runId), "recuration-request.json");
}

async function setUpReviewRun(
  workspaceRoot: string,
  input: GenerationRequestInput = requestInput(),
  filePayload = input.recurationContext === null ? null : RECURATION_PAYLOAD,
) {
  const runId = generateRunId();
  const request = buildGenerationRequest(input);
  const runDir = join(workspaceRoot, runDirectoryRelativePath(runId));
  await mkdir(runDir, { recursive: true });
  const requestPath = `${runDirectoryRelativePath(runId)}/generation-request.json`;
  await writeFile(join(workspaceRoot, requestPath), canonicalJsonFile(request), "utf8");
  if (filePayload !== null) {
    const recurationRequestHash = hashCanonical(filePayload);
    await writeFile(
      recurationRequestPath(workspaceRoot, runId),
      canonicalJsonFile({ ...filePayload, recurationRequestHash }),
      "utf8",
    );
  }
  await createRun(workspaceRoot, {
    schemaVersion: 5,
    runId,
    operation: "build",
    revision: 0,
    previousHash: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    targetCollectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    targetRouteKey: "negotiation-strategy--a13f2c",
    candidateRoot: `.work/collections/${runId}/compiled`,
    changeSetHash: `sha256:${"1".repeat(64)}`,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: input.inputSnapshot,
    status: "awaiting_generation_review",
    nextAction: "present_generation_confirmation",
    requestPath,
    generationRequestHash: request.requestHash,
    nextRevision: 0,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
  });
  return { runId, request };
}

function decisionPath(workspaceRoot: string, runId: string): string {
  return join(workspaceRoot, runDirectoryRelativePath(runId), "decisions/generation-decision.json");
}

describe("v5 presentation-bound CLI transitions", () => {
  it("rejects approval before presentation and does not write a decision", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    await expect(approveLocal({ workspaceRoot, runId, presentationHash: `sha256:${"a".repeat(64)}` })).rejects.toThrow("presentation_not_shown");
    await expect(readFile(decisionPath(workspaceRoot, runId), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("persists the exact shown revision and approves only its hash", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    const presented = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    expect(presented.shown.revision).toBe(0);
    expect(presented.run.status).toBe("awaiting_confirmation");
    await expect(approveLocal({ workspaceRoot, runId, presentationHash: `sha256:${"b".repeat(64)}` })).rejects.toThrow("presentation_hash_mismatch");
    const decision = await approveLocal({ workspaceRoot, runId, presentationHash: presented.shown.shownHash });
    expect(decision.presentationHash).toBe(presented.shown.shownHash);
    expect(decision.presentationRevision).toBe(0);
  });

  it("requires a new presentation after revise-confirmation", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    const revised = await reviseConfirmation({ workspaceRoot, runId });
    expect(revised.status).toBe("awaiting_generation_review");
    expect(revised.nextAction).toBe("present_generation_confirmation");
    await expect(approveLocal({ workspaceRoot, runId, presentationHash: `sha256:${"a".repeat(64)}` })).rejects.toThrow("presentation_not_shown");
    const presentedAgain = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    expect(presentedAgain.shown.revision).toBe(1);
  });

  it("invalidates the old decision before a revised presentation can be approved", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    const first = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    await approveLocal({ workspaceRoot, runId, presentationHash: first.shown.shownHash });
    await expect(readFile(decisionPath(workspaceRoot, runId), "utf8")).resolves.toBeTruthy();
    await reviseConfirmation({ workspaceRoot, runId });
    await expect(readFile(decisionPath(workspaceRoot, runId), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    const second = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    const decision = await approveLocal({ workspaceRoot, runId, presentationHash: second.shown.shownHash });
    expect(decision.presentationRevision).toBe(1);
    const resolved = await resolveRunBoundGenerationDecision({ workspaceRoot, runId });
    expect(resolved.status).toBe("ready");
    if (resolved.status === "ready") expect(resolved.decision.presentationRevision).toBe(1);
  });

  it("reconciles an old decision left by a crash after the revise CAS", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    const first = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    await approveLocal({ workspaceRoot, runId, presentationHash: first.shown.shownHash });
    const current = await readRun(workspaceRoot, runId);
    if (current.run.status !== "awaiting_confirmation") throw new Error("test setup did not enter awaiting_confirmation");
    const {
      presentationHash: _presentationHash,
      presentationRevision: _presentationRevision,
      presentationRelativePath: _presentationRelativePath,
      ...reviewRun
    } = current.run;
    await casAdvanceRun(workspaceRoot, {
      ...reviewRun,
      status: "awaiting_generation_review",
      nextAction: "present_generation_confirmation",
      revision: current.run.revision + 1,
      previousHash: current.hash,
      updatedAt: new Date().toISOString(),
      nextRevision: current.run.presentationRevision + 1,
    });
    await expect(readFile(decisionPath(workspaceRoot, runId), "utf8")).resolves.toBeTruthy();
    const second = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    await expect(readFile(decisionPath(workspaceRoot, runId), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(approveLocal({ workspaceRoot, runId, presentationHash: second.shown.shownHash })).resolves.toMatchObject({ presentationRevision: 1 });
  });

  it("rejects a changed Skill name and cancels without writing a decision", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    await expect(presentConfirmation({ workspaceRoot, runId, executionMode: "local", skillName: "different-skill" })).rejects.toThrow("restart_required_for_skill_name");
    const cancelled = await cancel({ workspaceRoot, runId, reason: "用户取消" });
    expect(cancelled.status).toBe("cancelled");
    await expect(readFile(decisionPath(workspaceRoot, runId), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a tampered generation request before constructing a presentation", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpReviewRun(workspaceRoot);
    const path = join(workspaceRoot, runDirectoryRelativePath(runId), "generation-request.json");
    await writeFile(path, JSON.stringify({ ...request, confirmationDefaults: { ...request.confirmationDefaults, collectionName: "篡改" } }), "utf8");
    await expect(presentConfirmation({ workspaceRoot, runId, executionMode: "local" })).rejects.toThrow();
    await expect(readFile(join(workspaceRoot, runDirectoryRelativePath(runId), "confirmations/generation-presentation-0000.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("re-runs destination discovery at approval and refuses a destination that became unsafe", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    const presented = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    await mkdir(join(workspaceRoot, ".agents"), { recursive: true });
    await writeFile(join(workspaceRoot, ".agents/skills"), "no longer a directory", "utf8");
    await expect(approveLocal({ workspaceRoot, runId, presentationHash: presented.shown.shownHash })).rejects.toThrow("confirmation_inputs_stale");
    await expect(readFile(decisionPath(workspaceRoot, runId), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not let a path-A presentation hash authorize a path-B presentation", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpReviewRun(workspaceRoot);
    const presented = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    const pathB = ".claude/skills/negotiation-strategy";
    const presentationB = buildLocalConfirmationShown({
      runId,
      requestHash: request.requestHash,
      revision: 1,
      candidateBooks: presented.shown.candidateBooks,
      skillDestinationChoices: [{ root: ".claude/skills", skillOutputPath: pathB, rootState: "creatable", recommended: true }],
      recurationContext: null,
      effectiveConfig: { ...presented.shown.effectiveConfig, skillOutputPath: pathB },
      chapterTransferManifest: null,
      curationTransferManifest: null,
    });
    const storedB = await writePresentation(workspaceRoot, runId, presentationB);
    const current = await readRun(workspaceRoot, runId);
    if (current.run.status !== "awaiting_confirmation") throw new Error("test setup did not enter awaiting_confirmation");
    await casAdvanceRun(workspaceRoot, {
      ...current.run,
      presentationRevision: storedB.revision,
      presentationRelativePath: storedB.relativePath,
      revision: current.run.revision + 1,
      previousHash: current.hash,
      updatedAt: new Date().toISOString(),
    });
    await expect(approveLocal({ workspaceRoot, runId, presentationHash: presented.shown.shownHash })).rejects.toThrow("presentation_hash_mismatch");
  });

  it("returns a structured wait when the persisted presentation becomes stale", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    const presented = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    if (presented.run.status !== "awaiting_confirmation") throw new Error("presentation did not enter awaiting_confirmation");
    await approveLocal({ workspaceRoot, runId, presentationHash: presented.shown.shownHash });
    const presentationPath = join(workspaceRoot, presented.run.presentationRelativePath);
    const raw = JSON.parse(await readFile(presentationPath, "utf8")) as Record<string, unknown>;
    await writeFile(presentationPath, canonicalJsonFile({ ...raw, requestHash: `sha256:${"9".repeat(64)}` }), "utf8");
    const resolved = await resolveRunBoundGenerationDecision({ workspaceRoot, runId });
    expect(resolved).toMatchObject({ status: "awaiting_confirmation" });
  });

  it("rejects resolution when the run parent is swapped to a symlink", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpReviewRun(workspaceRoot);
    const presented = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
    if (presented.run.status !== "awaiting_confirmation") throw new Error("presentation did not enter awaiting_confirmation");
    await rm(join(workspaceRoot, ".work", "collections"), { recursive: true, force: true });
    const outside = await mkdtemp(join(tmpdir(), "bkg-resolution-outside-"));
    await symlink(outside, join(workspaceRoot, ".work", "collections"), "dir");
    await expect(resolveRunBoundGenerationDecision({ workspaceRoot, runId })).rejects.toThrow(/symlink/);
    await rm(outside, { recursive: true, force: true });
  });

  it("refuses semantic recuration when the affected scope changes", async () => {
    const workspaceRoot = await freshWorkspace();
    const context = validRecurationContext();
    const { runId } = await setUpReviewRun(workspaceRoot, requestInput({ recurationContext: context }));
    const path = recurationRequestPath(workspaceRoot, runId);
    await writeFile(path, canonicalJsonFile({ ...RECURATION_PAYLOAD, affectedBookKeys: ["other-book"], recurationRequestHash: context.recurationRequestHash }), "utf8");
    await expect(presentConfirmation({ workspaceRoot, runId, executionMode: "local" })).rejects.toThrow("confirmation_inputs_stale");
  });

  it("refuses semantic recuration when descriptor fingerprints change", async () => {
    const workspaceRoot = await freshWorkspace();
    const context = validRecurationContext();
    const { runId } = await setUpReviewRun(workspaceRoot, requestInput({ recurationContext: context }));
    const path = recurationRequestPath(workspaceRoot, runId);
    await writeFile(path, canonicalJsonFile({ ...RECURATION_PAYLOAD, targetDescriptorFingerprint: `sha256:${"d".repeat(64)}`, recurationRequestHash: context.recurationRequestHash }), "utf8");
    await expect(presentConfirmation({ workspaceRoot, runId, executionMode: "local" })).rejects.toThrow("confirmation_inputs_stale");
  });

  it("refuses semantic recuration when the request file hash changes", async () => {
    const workspaceRoot = await freshWorkspace();
    const context = validRecurationContext();
    const { runId } = await setUpReviewRun(workspaceRoot, requestInput({ recurationContext: context }));
    const path = recurationRequestPath(workspaceRoot, runId);
    await writeFile(path, canonicalJsonFile({ ...RECURATION_PAYLOAD, recurationRequestHash: `sha256:${"e".repeat(64)}` }), "utf8");
    await expect(presentConfirmation({ workspaceRoot, runId, executionMode: "local" })).rejects.toThrow("confirmation_inputs_stale");
  });

  it("refuses semantic recuration when the request context hash changes", async () => {
    const workspaceRoot = await freshWorkspace();
    const validContext = validRecurationContext();
    const mismatchedContext = { ...validContext, recurationRequestHash: `sha256:${"f".repeat(64)}` };
    const { runId } = await setUpReviewRun(workspaceRoot, requestInput({ recurationContext: mismatchedContext }));
    await expect(presentConfirmation({ workspaceRoot, runId, executionMode: "local" })).rejects.toThrow("confirmation_inputs_stale");
  });
});
