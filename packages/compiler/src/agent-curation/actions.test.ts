import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentStage, AgentStageRequest, WorkflowRun } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { createRun } from "../workflow/run-store.js";
import { completeAgentCuration, prepareAgentStage, validateAgentStage } from "./actions.js";
import { seedAgentCurationTestWorkspace } from "./test-support.js";

const RUN_ID = `run_${"a".repeat(32)}`;
const SHA = `sha256:${"a".repeat(64)}`;
const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const ROUTE_KEY = "curation-fixture--a13f2c";
const TIMESTAMP = "2026-08-10T00:00:00Z";

let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

function awaitingCurationRun(): Extract<WorkflowRun, { status: "awaiting_curation" }> {
  return {
    schemaVersion: 5,
    runId: RUN_ID,
    operation: "build",
    revision: 0,
    previousHash: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    targetCollectionId: COLLECTION_ID,
    targetRouteKey: ROUTE_KEY,
    candidateRoot: `.work/collections/${RUN_ID}/compiled`,
    changeSetHash: SHA,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: { sourceInputs: ["fixtures/p1c/non-negotiation"], files: [] },
    status: "awaiting_curation",
    nextAction: "edit_curation",
    requestPath: `.work/collections/${RUN_ID}/curation-request.json`,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: {
      bookKeys: ["book-a"],
      collectionName: "Fixture Collection",
      skillName: "curation-fixture",
      skillOutputPath: ".agents/skills/curation-fixture",
      purpose: "synthesis",
      depth: "study",
      executionMode: "local",
      provider: null,
      remoteContentConsent: null,
      chapterTransferEstimate: null, curationTransferEstimate: null,
      requestHash: SHA, presentationHash: SHA, presentationRevision: 0,
    },
    affectedBookKeys: ["book-a"],
    affectedChapters: [{ bookKey: "book-a", chapterKeys: ["ch01"] }],
    chapterAnalysisRoot: `.work/collections/${RUN_ID}/chapter-analysis`,
    curationRoot: `.work/collections/${RUN_ID}/curation`,
    curationRequestHash: SHA,
    curationBaselineHash: SHA,
  };
}

async function freshWorkspace(): Promise<void> {
  workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-agent-actions-"));
  const run = awaitingCurationRun();
  const bound = await seedAgentCurationTestWorkspace(workspaceRoot, run);
  await createRun(workspaceRoot, { ...run, generationDecision: { ...run.generationDecision!, requestHash: bound.generationRequestHash }, curationRequestHash: bound.requestHash, curationBaselineHash: bound.baselineHash });
}

function outputPath(request: AgentStageRequest, stage: AgentStage): string {
  const declaration = request.declaredOutputs[0];
  if (!declaration) throw new Error(`stage 没有输出声明：${stage}`);
  return /\.[a-z]+$/i.test(declaration) ? declaration : `${declaration}/${stage}.json`;
}

async function writeCompletion(request: AgentStageRequest, output: string, hash?: string): Promise<void> {
  const absolute = join(workspaceRoot, output);
  const bytes = Buffer.from(`{"stage":"${request.stage}"}\n`, "utf8");
  await mkdir(join(absolute, ".."), { recursive: true });
  await writeFile(absolute, bytes);
  const completion = {
    schemaVersion: 1 as const,
    runId: RUN_ID,
    requestHash: request.requestHash,
    stage: request.stage,
    stageIndex: request.stageIndex,
    execution: request.execution,
    actualInputBytes: request.inputBytes,
    actualInputHash: request.inputHash,
    confirmedTransferManifestHash: request.confirmedTransferManifestHash,
    outputFiles: [{ path: output, sha256: hash ?? `sha256:${createHash("sha256").update(bytes).digest("hex")}`, bytes: bytes.byteLength }],
    semanticCounts: {},
    warnings: [],
  };
  const completionPath = join(workspaceRoot, `.work/collections/${RUN_ID}/agent-curation/completions/${request.stage}.json`);
  await mkdir(join(completionPath, ".."), { recursive: true });
  await writeFile(completionPath, canonicalJsonFile(completion), "utf8");
}

describe("Agent curation actions", () => {
  it("does not advance when the stage has files but lacks the real chapter semantic receipts", async () => {
    await freshWorkspace();
    const request = await prepareAgentStage(workspaceRoot, RUN_ID, "chapter-digests");
    const output = outputPath(request, "chapter-digests");
    await writeCompletion(request, output);
    await expect(validateAgentStage(workspaceRoot, RUN_ID, "chapter-digests")).rejects.toThrow();
    await expect(prepareAgentStage(workspaceRoot, RUN_ID, "connections")).rejects.toThrow(/必须按顺序/);
  });

  it("rejects a completion whose declared hash does not match the candidate file", async () => {
    await freshWorkspace();
    const request = await prepareAgentStage(workspaceRoot, RUN_ID, "chapter-digests");
    await writeCompletion(request, outputPath(request, "chapter-digests"), `sha256:${"b".repeat(64)}`);
    await expect(validateAgentStage(workspaceRoot, RUN_ID, "chapter-digests")).rejects.toThrow(/哈希或字节数不匹配/);
  });

  it("refuses high-level completion until every semantic stage has advanced", async () => {
    await freshWorkspace();
    await prepareAgentStage(workspaceRoot, RUN_ID, "chapter-digests");
    await expect(
      completeAgentCuration(workspaceRoot, RUN_ID, { getAnchorResolverFingerprint: async () => "unused" }),
    ).rejects.toThrow(/stages 尚未完成/);
  });

  it("does not accept a completion path outside the run-private directory", async () => {
    await freshWorkspace();
    const request = await prepareAgentStage(workspaceRoot, RUN_ID, "chapter-digests");
    const output = outputPath(request, "chapter-digests");
    await writeCompletion(request, output);
    await expect(validateAgentStage(workspaceRoot, RUN_ID, "chapter-digests", join(workspaceRoot, "evil.json"))).rejects.toThrow(/私有 completions/);
  });
});
