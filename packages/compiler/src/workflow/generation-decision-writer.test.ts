import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJsonFile } from "../canonical-json.js";
import { buildLocalConfirmationShown, buildRemoteConfirmationShown, type GenerationConfirmationShown } from "./generation-confirmation-shown.js";
import { buildGenerationRequest, type GenerationRequestInput } from "./generation-request.js";
import {
  decisionFileRelativePath,
  GenerationDecisionWriterError,
  writeLocalDecision,
  writeRemoteDecision,
} from "./generation-decision-writer.js";
import { createRun, generateRunId, runDirectoryRelativePath } from "./run-store.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-decision-writer-"));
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
};

function requestInput(): GenerationRequestInput {
  return {
    candidateBooks: [CANDIDATE_BOOK],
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
    chapterTransferManifest: null, curationTransferManifest: null,
    skillConflict: null,
    skillConflictChoice: null,
  };
}

/** Sets up a real, on-disk `awaiting_confirmation` run with a matching generation-request.json. */
async function setUpAwaitingConfirmationRun(workspaceRoot: string) {
  const runId = generateRunId();
  const request = buildGenerationRequest(requestInput());
  const runDir = join(workspaceRoot, runDirectoryRelativePath(runId));
  await mkdir(runDir, { recursive: true });
  const requestPath = `${runDirectoryRelativePath(runId)}/generation-request.json`;
  await writeFile(join(workspaceRoot, requestPath), canonicalJsonFile(request), "utf8");

  await createRun(workspaceRoot, {
    schemaVersion: 4,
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
    inputSnapshot: requestInput().inputSnapshot,
    status: "awaiting_confirmation",
    nextAction: "confirm_generation",
    requestPath,
    generationRequestHash: request.requestHash,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
  });

  return { runId, request };
}

describe("writeLocalDecision", () => {
  it("writes a valid local decision derived from the shown object's effectiveConfig", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpAwaitingConfirmationRun(workspaceRoot);
    const shown = buildLocalConfirmationShown({
      runId,
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: null, curationTransferManifest: null,
    });

    const decision = await writeLocalDecision({ workspaceRoot, runId, shown });
    expect(decision.executionMode).toBe("local");
    expect(decision.provider).toBeNull();
    expect(decision.chapterTransferEstimate).toBeNull();

    const onDisk = await readFile(join(workspaceRoot, decisionFileRelativePath(runId)), "utf8");
    expect(onDisk).toBe(canonicalJsonFile(decision));
  });

  it("is idempotent — writing the same decision twice succeeds without overwriting", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpAwaitingConfirmationRun(workspaceRoot);
    const shown = buildLocalConfirmationShown({
      runId,
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: null, curationTransferManifest: null,
    });
    await writeLocalDecision({ workspaceRoot, runId, shown });
    await expect(writeLocalDecision({ workspaceRoot, runId, shown })).resolves.toBeDefined();
  });

  it("rejects a shown object from a different run", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpAwaitingConfirmationRun(workspaceRoot);
    const shown = buildLocalConfirmationShown({
      runId: "run_ffffffffffffffffffffffffffffffff",
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: null, curationTransferManifest: null,
    });
    await expect(writeLocalDecision({ workspaceRoot, runId, shown })).rejects.toThrow(GenerationDecisionWriterError);
  });

  it("rejects a shown object whose shownHash was tampered with after display", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpAwaitingConfirmationRun(workspaceRoot);
    const shown = buildLocalConfirmationShown({
      runId,
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: null, curationTransferManifest: null,
    });
    const tampered: GenerationConfirmationShown = {
      ...shown,
      effectiveConfig: { ...shown.effectiveConfig, collectionName: "篡改后的名字" },
    };
    await expect(writeLocalDecision({ workspaceRoot, runId, shown: tampered })).rejects.toThrow();
  });

  it("rejects a remote-shaped shown object passed to write-local-decision", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpAwaitingConfirmationRun(workspaceRoot);
    const shown = buildLocalConfirmationShown({
      runId,
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: null, curationTransferManifest: null,
    });
    const asRemote = { ...shown, executionMode: "remote" as const };
    await expect(writeLocalDecision({ workspaceRoot, runId, shown: asRemote as never })).rejects.toThrow(
      GenerationDecisionWriterError,
    );
  });

  it("rejects writing when the run is not awaiting_confirmation", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const request = buildGenerationRequest(requestInput());
    const runDir = join(workspaceRoot, runDirectoryRelativePath(runId));
    await mkdir(runDir, { recursive: true });
    const requestPath = `${runDirectoryRelativePath(runId)}/generation-request.json`;
    await writeFile(join(workspaceRoot, requestPath), canonicalJsonFile(request), "utf8");
    await createRun(workspaceRoot, {
      schemaVersion: 4,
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
      inputSnapshot: requestInput().inputSnapshot,
      status: "awaiting_skill_conflict_choice",
      nextAction: "choose_skill_conflict",
      requestPath,
      skillConflictRequest: {
        conflictKind: "unowned_legacy",
        skillOutputPath: ".agents/skills/negotiation-strategy",
        ownerCollectionId: null,
      },
      bookKeyAssignment: null,
      removalDecision: null,
      skillConflictChoice: null,
      generationDecision: null,
    });
    const shown = buildLocalConfirmationShown({
      runId,
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: null, curationTransferManifest: null,
    });
    await expect(writeLocalDecision({ workspaceRoot, runId, shown })).rejects.toThrow(/awaiting_confirmation/);
  });

  it("rejects when the decisions target is a symlink", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpAwaitingConfirmationRun(workspaceRoot);
    const runDir = join(workspaceRoot, runDirectoryRelativePath(runId));
    const evilTarget = join(workspaceRoot, "evil-decisions");
    await mkdir(evilTarget, { recursive: true });
    await symlink(evilTarget, join(runDir, "decisions"));
    const shown = buildLocalConfirmationShown({
      runId,
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: null, curationTransferManifest: null,
    });
    await expect(writeLocalDecision({ workspaceRoot, runId, shown })).rejects.toThrow(GenerationDecisionWriterError);
  });
});

describe("writeRemoteDecision", () => {
  const manifest = {
    schemaVersion: 2 as const,
    requestLimits: {
      maxRequestUtf8Bytes: 131_072 as const,
      maxParagraphsPerChunk: 96 as const,
      maxParagraphUnicodeScalars: 12_000 as const,
      maxParagraphUtf8Bytes: 36_000 as const,
      maxCompletionUtf8BytesPerChunk: 262_144 as const,
    },
    inputTokenEstimateMethod: "ceil_transfer_utf8_bytes_div_3" as const,
    outputTokenEstimateMethod: "chunks_times_2048_target" as const,
    outputTokenCeilingMethod: "chunks_times_completion_utf8_byte_cap" as const,
    books: [{ bookKey: "advantage", chapters: [{ chapterKey: "ch01", chunkCount: 1, paragraphCount: 10, sourceTextUtf8Bytes: 1000, transferUtf8Bytes: 1200, estimatedInputTokens: 400, estimatedOutputTokens: 2048, maxOutputTokens: 262_144 }] }],
    totals: { bookCount: 1, chapterCount: 1, chunkCount: 1, paragraphCount: 10, sourceTextUtf8Bytes: 1000, transferUtf8Bytes: 1200, estimatedInputTokens: 400, estimatedOutputTokens: 2048, maxOutputTokens: 262_144 },
  };

  it("writes a valid remote decision with remoteContentConsent=true and the confirmed estimate", async () => {
    const workspaceRoot = await freshWorkspace();
    const input = { ...requestInput(), chapterTransferManifest: manifest };
    const runId = generateRunId();
    const request = buildGenerationRequest(input);
    const runDir = join(workspaceRoot, runDirectoryRelativePath(runId));
    await mkdir(runDir, { recursive: true });
    const requestPath = `${runDirectoryRelativePath(runId)}/generation-request.json`;
    await writeFile(join(workspaceRoot, requestPath), canonicalJsonFile(request), "utf8");
    await createRun(workspaceRoot, {
      schemaVersion: 4,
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
      status: "awaiting_confirmation",
      nextAction: "confirm_generation",
      requestPath,
      generationRequestHash: request.requestHash,
      bookKeyAssignment: null,
      removalDecision: null,
      skillConflictChoice: null,
      generationDecision: null,
    });

    const shown = buildRemoteConfirmationShown({
      runId,
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: manifest,
      chapterTransferEstimate: {
        requestHash: request.requestHash,
        provider: "anthropic",
        model: "claude-test",
        estimatedInputTokens: 400,
        estimatedOutputTokens: 2048,
        estimateMethod: "actual host tokenizer count",
      },
      provider: "anthropic",
    });

    const decision = await writeRemoteDecision({ workspaceRoot, runId, shown });
    expect(decision.executionMode).toBe("remote");
    expect(decision.provider).toBe("anthropic");
    expect(decision.remoteContentConsent).toBe(true);
    expect(decision.chapterTransferEstimate?.provider).toBe("anthropic");
  });

  it("rejects a local-shaped shown object passed to write-remote-decision", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, request } = await setUpAwaitingConfirmationRun(workspaceRoot);
    const shown = buildLocalConfirmationShown({
      runId,
      requestHash: request.requestHash,
      effectiveConfig: request.confirmationDefaults,
      chapterTransferManifest: null, curationTransferManifest: null,
    });
    await expect(writeRemoteDecision({ workspaceRoot, runId, shown })).rejects.toThrow(GenerationDecisionWriterError);
  });
});
