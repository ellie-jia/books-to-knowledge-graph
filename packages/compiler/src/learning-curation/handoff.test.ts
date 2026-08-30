import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildAnchors } from "../curation/formal-workspace.test-support.js";
import { ingestTestBook } from "../runtime/learning-build.test-support.js";
import type { BookKnowledgeGenerationContract } from "../book-knowledge/contract.js";
import type { CollectionSynthesisGenerationContract } from "../collection-synthesis/contract.js";
import {
  completeBookKnowledgeAgentRequest,
  completeCollectionSynthesisAgentRequest,
  prepareBookKnowledgeAgentRequest,
  prepareCollectionSynthesisAgentRequest,
} from "./handoff.js";

const roots: string[] = [];
afterEach(async () => { while (roots.length) await rm(roots.pop()!, { recursive: true, force: true }); });
const hash = (c: string) => `sha256:${c.repeat(64)}`;
const bookContract: BookKnowledgeGenerationContract = {
  schemaVersion: 1, promptBundleHashes: { digest: hash("1"), node: hash("2"), relation: hash("3") },
  provider: "openai", model: "gpt-test", generationParameters: { temperature: 0.2, seed: null, maxOutputTokens: 8000 },
  implementationVersion: "1.0.0", evidenceContractVersion: "1.0.0", outputLanguage: "zh-CN",
  normalizationRules: "nfc-v1", budget: { maxNodesPerBook: 100, chapterDigestCoverageRatio: 1 },
};
const synthesisContract: CollectionSynthesisGenerationContract = {
  schemaVersion: 1, promptBundleHashes: { synthesis: hash("4"), review: hash("5") }, provider: "openai", model: "gpt-test",
  generationParameters: { temperature: 0.2, seed: null, maxOutputTokens: 16000 }, implementationVersion: "1.0.0",
  evidenceContractVersion: "1.0.0", outputLanguage: "zh-CN", normalizationRules: "nfc-v1",
  budget: { maxThemes: 24, maxCrossBookRelations: 60, maxViewsPerKind: 8, coveragePolicy: "complete_with_deterministic_fallback" },
};

describe("Agent-native learning curation handoff", () => {
  it("hash-binds, validates evidence, seals Book Knowledge, then seals synthesis", async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-learning-agent-")); roots.push(workspaceRoot);
    const anchors = buildAnchors([{ documentRef: "ch01.xhtml", chapterKey: "ch01", text: "先确认问题，再选择方法。" }]);
    const ingested = await ingestTestBook(workspaceRoot, "test-book", anchors, (root) => roots.push(root));
    const runId = `run_${"1".repeat(32)}`;
    const prepared = await prepareBookKnowledgeAgentRequest({
      workspaceRoot, runId, bookSlug: "test-book", title: "测试书",
      packageId: ingested.packageId, packageRoot: join(workspaceRoot, "library/book-packages", ingested.packageId), contract: bookContract,
    });
    expect(prepared.status).toBe("needs_input");
    if (prepared.status !== "needs_input") return;
    await expect(prepareBookKnowledgeAgentRequest({
      workspaceRoot, runId, bookSlug: "test-book", title: "被替换的书名",
      packageId: ingested.packageId, packageRoot: join(workspaceRoot, "library/book-packages", ingested.packageId), contract: bookContract,
    })).rejects.toThrow("learning_request_already_bound");
    await writeFile(join(workspaceRoot, prepared.candidatePath), JSON.stringify({
      schemaVersion: 1,
      chapterDigests: [{ chapterKey: "ch01", summary: "本章介绍问题识别与方法选择。", itemKeys: ["identify-first"] }],
      nodes: [{ itemKey: "identify-first", type: "method", title: "先识别问题", titleSource: "curated_label",
        summary: "行动前先识别真正的问题，再选择对应方法。", chapterKey: "ch01",
        evidenceRefs: [{ chapterKey: "ch01", anchorIds: [anchors[0]!.anchorId] }] }],
      relations: [],
    }), "utf8");
    const sealedBook = await completeBookKnowledgeAgentRequest(workspaceRoot, prepared.requestPath, "2026-08-30T00:00:00Z");
    expect(sealedBook.knowledgeId).toMatch(/^bk_/);
    const replayedBook = await completeBookKnowledgeAgentRequest(workspaceRoot, prepared.requestPath, "2026-09-01T00:00:00Z");
    expect(replayedBook).toEqual(sealedBook);

    const synthesisPrepared = await prepareCollectionSynthesisAgentRequest({
      workspaceRoot, runId, collectionName: "测试合集", contract: synthesisContract,
      books: [{ bookSlug: "test-book", title: "测试书", knowledgeId: sealedBook.knowledgeId, knowledge: sealedBook.knowledge }],
    });
    expect(synthesisPrepared.status).toBe("needs_input");
    if (synthesisPrepared.status !== "needs_input") return;
    await writeFile(join(workspaceRoot, synthesisPrepared.candidatePath), JSON.stringify({
      schemaVersion: 1, overview: "这个合集帮助读者先识别问题，再选择适用方法。",
      themes: [{ key: "problem-first", title: "先识别问题", summary: "先定义问题，再进入解决过程。",
        memberRefs: [{ knowledgeId: sealedBook.knowledgeId, itemKey: "identify-first" }] }],
      bookRoles: [{ knowledgeId: sealedBook.knowledgeId, role: "提供基础方法。", strengths: "步骤明确。", boundaries: "需要结合情境。", uniqueMaterial: "问题识别顺序。" }],
      crossBookRelations: [], views: [],
    }), "utf8");
    const sealedSynthesis = await completeCollectionSynthesisAgentRequest(workspaceRoot, synthesisPrepared.requestPath);
    expect(sealedSynthesis.synthesisId).toMatch(/^cs_/);
    expect(sealedSynthesis.synthesis.coverage.unreachableRefs).toEqual([]);
  });

  it("rejects an edited request before reading Agent output", async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-learning-agent-tamper-")); roots.push(workspaceRoot);
    const anchors = buildAnchors([{ documentRef: "ch01.xhtml", chapterKey: "ch01", text: "正文。" }]);
    const ingested = await ingestTestBook(workspaceRoot, "test-book", anchors, (root) => roots.push(root));
    const prepared = await prepareBookKnowledgeAgentRequest({ workspaceRoot, runId: `run_${"2".repeat(32)}`, bookSlug: "test-book", title: "测试书",
      packageId: ingested.packageId, packageRoot: join(workspaceRoot, "library/book-packages", ingested.packageId), contract: bookContract });
    if (prepared.status !== "needs_input") return;
    const request = JSON.parse(await readFile(join(workspaceRoot, prepared.requestPath), "utf8"));
    request.title = "被替换的书";
    await writeFile(join(workspaceRoot, prepared.requestPath), JSON.stringify(request), "utf8");
    await expect(completeBookKnowledgeAgentRequest(workspaceRoot, prepared.requestPath)).rejects.toThrow("learning_request_hash_mismatch");
  });
});
