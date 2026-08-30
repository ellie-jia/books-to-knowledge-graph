import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { workflowRunSchema, type WorkflowRun } from "@bkg/schema";
import { buildAnchors } from "../curation/formal-workspace.test-support.js";
import { ingestTestBook } from "../runtime/learning-build.test-support.js";
import { createRun, readRun } from "../workflow/run-store.js";
import { hashCanonical } from "../fingerprint.js";
import { completeLearningBook, completeLearningSynthesis, prepareLearningAgentWork } from "./runner.js";

const roots: string[] = [];
afterEach(async () => { while (roots.length) await rm(roots.pop()!, { recursive: true, force: true }); });

const timestamp = "2026-08-30T00:00:00.000Z";
const hash = `sha256:${"a".repeat(64)}`;

async function seedRun(workspaceRoot: string, suffix: string, collectionId: string, routeKey: string, packageInfo: {
  sourceSha256: string; packageId: string; packageTreeHash: string;
  occurrenceDiagnostics: { occurrenceId: string; path: string };
}, focus: string | null = null): Promise<Extract<WorkflowRun, { status: "awaiting_book_knowledge" }>> {
  const runId = `run_${suffix.repeat(32)}`;
  const learningRoot = `.work/collections/${runId}/learning-curation`;
  const occurrencePath = packageInfo.occurrenceDiagnostics.path
    .slice(workspaceRoot.length + 1).split("\\").join("/");
  const manifest = {
    schemaVersion: 1 as const, collectionName: `测试合集 ${suffix}`, focus, targetRouteKey: routeKey,
    skillName: `test-skill-${suffix}`, skillOutputPath: `.agents/skills/test-skill-${suffix}`,
    books: [{ bookKey: "test-book", title: "测试书", author: "Test Author", language: "zh-CN",
      relativePath: "data/books/test-book.epub", packageId: packageInfo.packageId,
      packageTreeHash: packageInfo.packageTreeHash, packageRoot: `library/book-packages/${packageInfo.packageId}`,
      occurrenceDiagnostics: { occurrenceId: packageInfo.occurrenceDiagnostics.occurrenceId, path: occurrencePath },
      sourceReuseDecision: "reparse_and_regenerate" as const }],
  };
  const run = workflowRunSchema.parse({
    schemaVersion: 5, runId, operation: "build", revision: 0, previousHash: null,
    createdAt: timestamp, updatedAt: timestamp, targetCollectionId: collectionId, targetRouteKey: routeKey,
    predecessor: null, candidateRoot: `.work/collections/${runId}/compiled`, changeSetHash: hash,
    curationScope: "source_changes", guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: { sourceInputs: ["data/books/test-book.epub"], files: [{ relativePath: "data/books/test-book.epub",
      sha256: packageInfo.sourceSha256, size: 22, mtimeMs: 0, bookKey: "test-book" }] },
    bookKeyAssignment: null, removalDecision: null, skillConflictChoice: null,
    generationDecision: { bookKeys: ["test-book"], collectionName: `测试合集 ${suffix}`,
      skillName: `test-skill-${suffix}`, skillOutputPath: `.agents/skills/test-skill-${suffix}`,
      purpose: "synthesis", depth: "study", executionMode: "local", provider: null,
      focus,
      remoteContentConsent: null, chapterTransferEstimate: null, curationTransferEstimate: null,
      requestHash: hash, presentationHash: hash, presentationRevision: 0 },
    status: "awaiting_book_knowledge", nextAction: "generate_book_knowledge",
    requestPath: `${learningRoot}/manifest.json`, learningRoot, learningManifestHash: hashCanonical(manifest),
    pendingBookKeys: ["test-book"], completedBookKnowledge: [],
  });
  if (run.status !== "awaiting_book_knowledge") throw new Error("fixture status mismatch");
  await mkdir(join(workspaceRoot, learningRoot), { recursive: true });
  await writeFile(join(workspaceRoot, run.requestPath), JSON.stringify(manifest), "utf8");
  await createRun(workspaceRoot, run);
  return run;
}

describe("learning curation workflow runner", () => {
  it("activates a real Agent-authored build and auto-completes a later all-cache-hit build", async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-learning-runner-")); roots.push(workspaceRoot);
    await mkdir(join(workspaceRoot, ".agents/skills/curate-book-collection/references"), { recursive: true });
    await writeFile(join(workspaceRoot, ".agents/skills/curate-book-collection/references/book-knowledge.md"), "book prompt\n", "utf8");
    await writeFile(join(workspaceRoot, ".agents/skills/curate-book-collection/references/learning-synthesis.md"), "synthesis prompt\n", "utf8");
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    await writeFile(join(workspaceRoot, "data/books/test-book.epub"), "test-book-source-bytes", "utf8");
    const anchors = buildAnchors(Array.from({ length: 100 }, (_, index) => ({
      documentRef: "ch01.xhtml", chapterKey: "ch01", text: `第${index + 1}段：先确认问题，再选择方法，并根据结果继续调整。`,
    })));
    const ingested = await ingestTestBook(workspaceRoot, "test-book", anchors, (root) => roots.push(root));
    const first = await seedRun(workspaceRoot, "1", "019c1e7a-4db2-7a68-bc37-12825b7b3c9a", "test-skill-1--abc123", ingested, "先识别问题");

    const prepared = await prepareLearningAgentWork(workspaceRoot, first.runId, "openai", "gpt-test");
    expect(prepared.status).toBe("needs_input");
    if (!("requests" in prepared)) return;
    const manifestPath = join(workspaceRoot, first.requestPath!);
    const manifestBytes = await readFile(manifestPath, "utf8");
    const tamperedManifest = JSON.parse(manifestBytes);
    tamperedManifest.books[0].title = "被替换的书";
    await writeFile(manifestPath, JSON.stringify(tamperedManifest), "utf8");
    await expect(completeLearningBook(workspaceRoot, first.runId, "test-book"))
      .rejects.toThrow("learning_manifest_hash_mismatch");
    await writeFile(manifestPath, manifestBytes, "utf8");
    await expect(prepareLearningAgentWork(workspaceRoot, first.runId, "openai", "another-model"))
      .rejects.toThrow("learning_generation_contract_already_bound");
    await writeFile(join(workspaceRoot, prepared.requests[0]!.candidatePath), JSON.stringify({
      schemaVersion: 1,
      chapterDigests: [{ chapterKey: "ch01", summary: "本章介绍问题识别与方法选择。", itemKeys: ["identify-first"] }],
      nodes: [{ itemKey: "identify-first", type: "method", title: "先识别问题", titleSource: "curated_label",
        summary: "行动前先识别真正的问题，再选择对应方法。", chapterKey: "ch01",
        evidenceRefs: [{ chapterKey: "ch01", anchorIds: [anchors[0]!.anchorId] }] }], relations: [],
    }), "utf8");
    const afterBook = await completeLearningBook(workspaceRoot, first.runId, "test-book");
    expect(afterBook.status).toBe("needs_input");
    if (!("requestPath" in afterBook)) throw new Error("expected synthesis request");
    const synthesisRequest = JSON.parse(await readFile(join(workspaceRoot, afterBook.requestPath), "utf8"));
    expect(synthesisRequest.focus).toBe("先识别问题");
    await writeFile(join(workspaceRoot, synthesisRequest.candidatePath), JSON.stringify({
      schemaVersion: 1, overview: "这个合集帮助读者先识别问题，再选择适用方法。",
      themes: [{ key: "problem-first", title: "先识别问题", summary: "先定义问题，再进入解决过程。",
        memberRefs: [{ knowledgeId: synthesisRequest.books[0].knowledgeId, itemKey: "identify-first" }] }],
      bookRoles: [{ knowledgeId: synthesisRequest.books[0].knowledgeId, role: "提供基础方法。",
        strengths: "步骤明确。", boundaries: "需要结合情境。", uniqueMaterial: "问题识别顺序。" }],
      crossBookRelations: [], views: [],
    }), "utf8");
    const completed = await completeLearningSynthesis(workspaceRoot, first.runId);
    expect(completed.status).toBe("completed");
    expect(JSON.parse(await readFile(join(workspaceRoot, "collections/test-skill-1--abc123/current.json"), "utf8"))).toMatchObject({
      collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    });

    const second = await seedRun(workspaceRoot, "2", "019c1e7a-4db2-7a68-bc37-12825b7b3c9b", "test-skill-2--def456", ingested, "先识别问题");
    const reused = await prepareLearningAgentWork(workspaceRoot, second.runId, "openai", "gpt-test");
    expect(reused).toMatchObject({ status: "completed", nextAction: null });
    expect((await readRun(workspaceRoot, second.runId)).run.status).toBe("completed");
  }, 60_000);
});
