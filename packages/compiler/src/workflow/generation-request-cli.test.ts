import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJsonFile } from "../canonical-json.js";
import {
  GenerationRequestCliError,
  showConfirmation,
  verifyConfirmation,
  writeLocalDecisionFromShownFile,
  writeRemoteDecisionFromShownFile,
} from "./generation-request-cli.js";
import { buildGenerationRequest, type GenerationRequestInput } from "./generation-request.js";
import { createRun, generateRunId, runDirectoryRelativePath } from "./run-store.js";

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
};

const MANIFEST = {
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

function requestInput(chapterTransferManifest: typeof MANIFEST | null = null): GenerationRequestInput {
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
    chapterTransferManifest,
    curationTransferManifest: null,
    skillConflict: null,
    skillConflictChoice: null,
  };
}

async function setUpRun(workspaceRoot: string, chapterTransferManifest: typeof MANIFEST | null = null) {
  const runId = generateRunId();
  const request = buildGenerationRequest(requestInput(chapterTransferManifest));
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
  return { runId, request, requestPath };
}

describe("verifyConfirmation", () => {
  it("succeeds silently for a genuinely untampered run", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot);
    await expect(verifyConfirmation({ workspaceRoot, runId })).resolves.toBeUndefined();
  });

  it("fails before any output when the request body is tampered", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId, requestPath } = await setUpRun(workspaceRoot);
    const tampered = JSON.parse(await readFile(join(workspaceRoot, requestPath), "utf8"));
    tampered.confirmationDefaults.collectionName = "篡改后的名字";
    await writeFile(join(workspaceRoot, requestPath), JSON.stringify(tampered), "utf8");
    await expect(verifyConfirmation({ workspaceRoot, runId })).rejects.toThrow();
  });

  it("fails when the run is not awaiting_confirmation", async () => {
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
      skillConflictRequest: { conflictKind: "unowned_legacy", skillOutputPath: ".agents/skills/negotiation-strategy", ownerCollectionId: null },
      bookKeyAssignment: null,
      removalDecision: null,
      skillConflictChoice: null,
      generationDecision: null,
    });
    await expect(verifyConfirmation({ workspaceRoot, runId })).rejects.toThrow(/awaiting_confirmation/);
  });
});

describe("showConfirmation", () => {
  it("builds a local shown object using the request's own defaults", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot);
    const shown = await showConfirmation({ workspaceRoot, runId, executionMode: "local" });
    expect(shown.executionMode).toBe("local");
    expect(shown.effectiveConfig.collectionName).toBe("谈判策略");
  });

  it("applies an allowlisted collectionName/purpose/depth override", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot);
    const shown = await showConfirmation({
      workspaceRoot,
      runId,
      executionMode: "local",
      overrides: { collectionName: "新名字", purpose: "study-notes", depth: "reference" },
    });
    expect(shown.effectiveConfig.collectionName).toBe("新名字");
    expect(shown.effectiveConfig.purpose).toBe("study-notes");
    expect(shown.effectiveConfig.depth).toBe("reference");
  });

  it("rejects remote mode before display when chapterTransferManifest is null", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot, null);
    await expect(
      showConfirmation({
        workspaceRoot,
        runId,
        executionMode: "remote",
        remote: { provider: "anthropic", model: "claude-test", estimatedInputTokens: 1, estimatedOutputTokens: 1, estimateMethod: "actual host tokenizer count" },
      }),
    ).rejects.toThrow(GenerationRequestCliError);
  });

  it("builds a remote shown object when chapterTransferManifest is present", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot, MANIFEST);
    const shown = await showConfirmation({
      workspaceRoot,
      runId,
      executionMode: "remote",
      remote: { provider: "anthropic", model: "claude-test", estimatedInputTokens: 400, estimatedOutputTokens: 2048, estimateMethod: "actual host tokenizer count" },
    });
    expect(shown.executionMode).toBe("remote");
    if (shown.executionMode === "remote") {
      expect(shown.chapterTransferEstimate?.provider).toBe("anthropic");
    }
  });

  it("rejects a reserved provider-neutral estimateMethod", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot, MANIFEST);
    await expect(
      showConfirmation({
        workspaceRoot,
        runId,
        executionMode: "remote",
        remote: { provider: "anthropic", model: "claude-test", estimatedInputTokens: 400, estimatedOutputTokens: 2048, estimateMethod: "ceil_transfer_utf8_bytes_div_3" },
      }),
    ).rejects.toThrow(/保留的 provider-neutral/);
  });

  it("rejects an estimatedOutputTokens above the manifest's maxOutputTokens ceiling", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot, MANIFEST);
    await expect(
      showConfirmation({
        workspaceRoot,
        runId,
        executionMode: "remote",
        remote: { provider: "anthropic", model: "claude-test", estimatedInputTokens: 400, estimatedOutputTokens: 999_999, estimateMethod: "actual host tokenizer count" },
      }),
    ).rejects.toThrow(/maxOutputTokens/);
  });

  it("rejects local mode when provider/model arguments are supplied", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot, MANIFEST);
    await expect(
      showConfirmation({
        workspaceRoot,
        runId,
        executionMode: "local",
        remote: { provider: "anthropic", model: "claude-test", estimatedInputTokens: 1, estimatedOutputTokens: 1, estimateMethod: "actual host tokenizer count" },
      }),
    ).rejects.toThrow(GenerationRequestCliError);
  });
});

describe("writeLocalDecisionFromShownFile / writeRemoteDecisionFromShownFile", () => {
  it("writes a local decision from a shown file inside the run directory", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot);
    const shown = await showConfirmation({ workspaceRoot, runId, executionMode: "local" });
    const shownPath = `${runDirectoryRelativePath(runId)}/transfer-consent.json`;
    await writeFile(join(workspaceRoot, shownPath), JSON.stringify(shown), "utf8");
    const decision = await writeLocalDecisionFromShownFile({ workspaceRoot, runId, shownPath });
    expect(decision.executionMode).toBe("local");
  });

  it("rejects a --shown path outside the run directory", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot);
    const shown = await showConfirmation({ workspaceRoot, runId, executionMode: "local" });
    const outsidePath = "outside-shown.json";
    await writeFile(join(workspaceRoot, outsidePath), JSON.stringify(shown), "utf8");
    await expect(writeLocalDecisionFromShownFile({ workspaceRoot, runId, shownPath: outsidePath })).rejects.toThrow(GenerationRequestCliError);
  });

  it("rejects a --shown path that is a symlink", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot);
    const shown = await showConfirmation({ workspaceRoot, runId, executionMode: "local" });
    const realPath = `${runDirectoryRelativePath(runId)}/real-shown.json`;
    await writeFile(join(workspaceRoot, realPath), JSON.stringify(shown), "utf8");
    const symlinkPath = `${runDirectoryRelativePath(runId)}/transfer-consent.json`;
    await symlink(join(workspaceRoot, realPath), join(workspaceRoot, symlinkPath));
    await expect(writeLocalDecisionFromShownFile({ workspaceRoot, runId, shownPath: symlinkPath })).rejects.toThrow(GenerationRequestCliError);
  });

  it("rejects a --shown file larger than the dynamic byte cap", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot);
    const shown = await showConfirmation({ workspaceRoot, runId, executionMode: "local" });
    const padded = { ...shown, effectiveConfig: { ...shown.effectiveConfig, collectionName: `${shown.effectiveConfig.collectionName}${"x".repeat(200_000)}` } };
    const shownPath = `${runDirectoryRelativePath(runId)}/transfer-consent.json`;
    await writeFile(join(workspaceRoot, shownPath), JSON.stringify(padded), "utf8");
    await expect(writeLocalDecisionFromShownFile({ workspaceRoot, runId, shownPath })).rejects.toThrow(/字节上限/);
  });

  it("writes a remote decision end to end", async () => {
    const workspaceRoot = await freshWorkspace();
    const { runId } = await setUpRun(workspaceRoot, MANIFEST);
    const shown = await showConfirmation({
      workspaceRoot,
      runId,
      executionMode: "remote",
      remote: { provider: "anthropic", model: "claude-test", estimatedInputTokens: 400, estimatedOutputTokens: 2048, estimateMethod: "actual host tokenizer count" },
    });
    const shownPath = `${runDirectoryRelativePath(runId)}/transfer-consent.json`;
    await writeFile(join(workspaceRoot, shownPath), JSON.stringify(shown), "utf8");
    const decision = await writeRemoteDecisionFromShownFile({ workspaceRoot, runId, shownPath });
    expect(decision.executionMode).toBe("remote");
    expect(decision.remoteContentConsent).toBe(true);
  });
});
