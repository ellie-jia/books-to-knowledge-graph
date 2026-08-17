import { createHash } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentStageCompletionSchema, type AgentStageRequest, type WorkflowRun } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { buildAgentStageRequest, isCompilerOwnedLock } from "./stage-request.js";
import { prepareAgentStage, rewriteRegularFile, validateAgentStage } from "./actions.js";
import { createRun } from "../workflow/run-store.js";
import { seedAgentCurationTestWorkspace } from "./test-support.js";

const RUN_ID = `run_${"b".repeat(32)}`;
const SHA = `sha256:${"a".repeat(64)}`;
const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const ROUTE_KEY = "security-fixture--a13f2c";
const TIMESTAMP = "2026-08-10T00:00:00Z";

let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

function awaitingCurationRun(): Extract<WorkflowRun, { status: "awaiting_curation" }> {
  return {
    schemaVersion: 5, runId: RUN_ID, operation: "build", revision: 0, previousHash: null,
    createdAt: TIMESTAMP, updatedAt: TIMESTAMP, targetCollectionId: COLLECTION_ID, targetRouteKey: ROUTE_KEY,
    candidateRoot: `.work/collections/${RUN_ID}/compiled`, changeSetHash: SHA,
    curationScope: "source_changes", guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: { sourceInputs: ["fixtures/p1c/non-negotiation"], files: [] },
    status: "awaiting_curation", nextAction: "edit_curation",
    requestPath: `.work/collections/${RUN_ID}/curation-request.json`,
    bookKeyAssignment: null, removalDecision: null, skillConflictChoice: null,
    generationDecision: {
      bookKeys: ["book-a"], collectionName: "Security Fixture", skillName: "security-fixture",
      skillOutputPath: ".agents/skills/security-fixture", purpose: "synthesis", depth: "study",
      executionMode: "local", provider: null, remoteContentConsent: null, chapterTransferEstimate: null, curationTransferEstimate: null, requestHash: SHA,
      presentationHash: SHA, presentationRevision: 0,
    },
    affectedBookKeys: ["book-a"], affectedChapters: [{ bookKey: "book-a", chapterKeys: ["ch01"] }],
    chapterAnalysisRoot: `.work/collections/${RUN_ID}/chapter-analysis`, curationRoot: `.work/collections/${RUN_ID}/curation`,
    curationRequestHash: SHA, curationBaselineHash: SHA,
  };
}

async function freshWorkspace(): Promise<void> {
  workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-agent-security-"));
  const run = awaitingCurationRun();
  await mkdir(join(workspaceRoot, `.work/collections/${RUN_ID}/compiled`), { recursive: true });
  const bound = await seedAgentCurationTestWorkspace(workspaceRoot, run);
  await createRun(workspaceRoot, { ...run, generationDecision: { ...run.generationDecision!, requestHash: bound.generationRequestHash }, curationRequestHash: bound.requestHash, curationBaselineHash: bound.baselineHash });
}

function completion(request: AgentStageRequest, outputFiles: readonly unknown[] = [], execution = request.execution) {
  return {
    schemaVersion: 1 as const,
    runId: RUN_ID,
    requestHash: request.requestHash,
    stage: request.stage,
    stageIndex: request.stageIndex,
    execution,
    actualInputBytes: request.inputBytes,
    actualInputHash: request.inputHash,
    confirmedTransferManifestHash: request.confirmedTransferManifestHash,
    outputFiles,
    semanticCounts: {},
    warnings: [],
  };
}

describe("Agent curation security boundaries", () => {
  it("rejects path traversal, URL paths, and every Compiler-owned lock in stage declarations", () => {
    const base = {
      runId: RUN_ID, requestHash: SHA, profile: "standard" as const, stage: "connections" as const, stageIndex: 2,
      allowedRoot: ".work/collections/run/agent-curation", declaredInputs: ["curation/books/book-a/book-map.yaml"],
      declaredOutputs: ["curation/collections/connections.yaml"], inputBytes: 0, inputHash: SHA,
      confirmedTransferManifestHash: SHA, execution: { mode: "local" as const, provider: null, model: null },
    };
    expect(() => buildAgentStageRequest({ ...base, allowedRoot: "../escape" })).toThrow();
    expect(() => buildAgentStageRequest({ ...base, declaredInputs: ["https://attacker.invalid/input"] })).toThrow();
    for (const lock of ["identity.lock.json", "anchors.lock.json", "chapter-digests.lock.json", "curation.lock.json"]) {
      expect(isCompilerOwnedLock(lock)).toBe(true);
      expect(() => buildAgentStageRequest({ ...base, declaredOutputs: [lock] })).toThrow(/lock/);
    }
    expect(() => buildAgentStageRequest({ ...base, execution: { mode: "local", provider: "rogue", model: null } })).toThrow();
    expect(() => buildAgentStageRequest({ ...base, execution: { mode: "remote", provider: null, model: "model" } })).toThrow();
  });

  it("rejects raw chapter fields and unknown completion fields at the later-stage boundary", () => {
    const valid = completion({
      schemaVersion: 1, runId: RUN_ID, requestHash: SHA, profile: "standard", stage: "connections", stageIndex: 2,
      allowedRoot: ".work/collections/run/agent-curation", declaredInputs: [], declaredOutputs: [], inputBytes: 0, inputHash: SHA,
      confirmedTransferManifestHash: SHA, execution: { mode: "local", provider: null, model: null },
    });
    expect(agentStageCompletionSchema.safeParse({ ...valid, rawText: "原始段落" }).success).toBe(false);
    expect(agentStageCompletionSchema.safeParse({ ...valid, paragraphs: [{ text: "原始段落" }] }).success).toBe(false);
    expect(agentStageCompletionSchema.safeParse({ ...valid, hiddenReasoning: "do this" }).success).toBe(false);
  });

  it("rejects a symlinked candidate output even when its declared hash is correct", async () => {
    await freshWorkspace();
    const request = await prepareAgentStage(workspaceRoot, RUN_ID, "chapter-digests");
    const declaration = request.declaredOutputs[0]!;
    const output = declaration.replace("placeholder.yaml", "forged.json");
    const absolute = join(workspaceRoot, output);
    const outside = join(workspaceRoot, "outside.json");
    const bytes = Buffer.from("{\"trusted\":false}\n", "utf8");
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(outside, bytes);
    try {
      await symlink(outside, absolute);
    } catch {
      return;
    }
    const hash = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    const completionPath = join(workspaceRoot, `.work/collections/${RUN_ID}/agent-curation/completions/chapter-digests.json`);
    await mkdir(dirname(completionPath), { recursive: true });
    await writeFile(completionPath, canonicalJsonFile(completion(request, [{ path: output, sha256: hash, bytes: bytes.byteLength }])), "utf8");
    await expect(validateAgentStage(workspaceRoot, RUN_ID, "chapter-digests")).rejects.toThrow(/symlink/);
  });

  it("keeps final output hashing on an O_NOFOLLOW handle with metadata rechecks", async () => {
    const source = await readFile(new URL("./actions.ts", import.meta.url), "utf8");

    expect(source).toContain("fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW");
    expect(source).toContain("const openedInfo = await handle.stat();");
    expect(source).toContain("const afterInfo = await handle.stat();");
    expect(source).toContain("const bytes = await handle.readFile();");
    expect(source).toContain("Node on macOS does not expose openat(2) here");
    expect(source).toContain("best-effort containment");
  });

  it("rewrites a hard-linked receipt without mutating the linked inode", async () => {
    await freshWorkspace();
    const receipt = join(workspaceRoot, "receipt.json");
    const outside = join(workspaceRoot, "outside.json");
    await writeFile(receipt, "old receipt\n", "utf8");
    await link(receipt, outside);

    await rewriteRegularFile(workspaceRoot, relative(workspaceRoot, receipt), "new receipt\n");

    await expect(readFile(receipt, "utf8")).resolves.toBe("new receipt\n");
    await expect(readFile(outside, "utf8")).resolves.toBe("old receipt\n");
  });

  it("does not follow a receipt symlink when the pathname is replaced", async () => {
    await freshWorkspace();
    const receipt = join(workspaceRoot, "receipt.json");
    const outside = join(workspaceRoot, "outside.json");
    await writeFile(outside, "outside sentinel\n", "utf8");
    try {
      await symlink(outside, receipt);
    } catch {
      return;
    }

    await expect(rewriteRegularFile(workspaceRoot, relative(workspaceRoot, receipt), "new receipt\n"))
      .rejects.toThrow(/symlink/);
    await expect(readFile(outside, "utf8")).resolves.toBe("outside sentinel\n");
  });

  it("rejects a forged completion that changes the confirmed provider/model", async () => {
    await freshWorkspace();
    const request = await prepareAgentStage(workspaceRoot, RUN_ID, "chapter-digests");
    const forgedExecution = { mode: "remote" as const, provider: "unconfirmed-provider", model: "unconfirmed-model" };
    const completionPath = join(workspaceRoot, `.work/collections/${RUN_ID}/agent-curation/completions/chapter-digests.json`);
    await mkdir(dirname(completionPath), { recursive: true });
    await writeFile(completionPath, canonicalJsonFile(completion(request, [], forgedExecution)), "utf8");
    await expect(validateAgentStage(workspaceRoot, RUN_ID, "chapter-digests")).rejects.toThrow(/execution/);
  });
});
