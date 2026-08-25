import { createHash } from "node:crypto";
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { connectionCandidateSetSchema, type AgentStage, type AgentStageRequest, type WorkflowRun } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { hashCurationTreeSnapshot, snapshotCurationTree } from "../workflow/curation-handoff.js";
import { casAdvanceRun, createRun, readRun } from "../workflow/run-store.js";
import { assertAgentCurationGatePassed, completeAgentCuration, prepareAgentStage, validateAgentStage } from "./actions.js";
import { seedAgentCurationTestWorkspace } from "./test-support.js";
import { connectionCandidatesRelativePath, mergeConnectionSupplements, type AgentSupplementThemePair } from "./connection-candidates.js";
import { connectionDispositionRelativePath } from "./connection-disposition.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "../chapter-analysis/contract.js";

const STAGES: AgentStage[] = ["book-maps", "connections", "presentations", "guides", "quality-review"];
const SHA = `sha256:${"c".repeat(64)}`;
const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";

let roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

function runIdFor(bookCount: number): string {
  return `run_${String(bookCount).padStart(2, "0").repeat(16)}`;
}

function makeRun(
  bookKeys: readonly string[],
  runId: string,
  execution: "local" | "remote" = "local",
): Extract<WorkflowRun, { status: "awaiting_curation" }> {
  const sortedBookKeys = [...bookKeys].sort();
  return {
    schemaVersion: 5, runId, operation: "build", revision: 0, previousHash: null,
    createdAt: "2026-08-10T00:00:00Z", updatedAt: "2026-08-10T00:00:00Z",
    targetCollectionId: COLLECTION_ID, targetRouteKey: `recorded-${bookKeys.length}--a13f2c`,
    candidateRoot: `.work/collections/${runId}/compiled`, changeSetHash: SHA,
    curationScope: "source_changes", guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: { sourceInputs: ["fixtures/p1c/non-negotiation"], files: [] },
    status: "awaiting_curation", nextAction: "edit_curation",
    requestPath: `.work/collections/${runId}/curation-request.json`,
    bookKeyAssignment: null, removalDecision: null, skillConflictChoice: null,
    generationDecision: {
      bookKeys: sortedBookKeys, collectionName: "Recorded Fixture", skillName: `recorded-${bookKeys.length}`,
      skillOutputPath: `.agents/skills/recorded-${bookKeys.length}`, purpose: "synthesis", depth: "study",
      executionMode: execution,
      provider: execution === "remote" ? "test-provider" : null,
      remoteContentConsent: execution === "remote" ? true : null,
      chapterTransferEstimate: null,
      curationTransferEstimate: execution === "remote"
        ? { provider: "test-provider", model: "test-model", method: "test tokenizer", estimatedInputTokens: 1, estimatedOutputTokens: 1 }
        : null,
      requestHash: SHA,
      presentationHash: SHA, presentationRevision: 0,
    },
    affectedBookKeys: sortedBookKeys,
    affectedChapters: [],
    chapterAnalysisRoot: null,
    curationRoot: `.work/collections/${runId}/curation`,
    curationRequestHash: SHA, curationBaselineHash: SHA,
  };
}

async function snapshotFiles(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function walk(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const absolute = join(current, entry.name);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) result[relative(root, absolute)] = (await readFile(absolute)).toString("base64");
    }
  }
  await walk(root);
  return result;
}

async function writeYaml(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, stringifyYaml(value), "utf8");
}

function digestFor(bookKey: string) {
  return {
    schemaVersion: 1 as const, bookKey, chapterKey: "ch01",
    summary: { text: `${bookKey} 的可复用实践摘要。`, sourceRefs: ["source-one"] },
    concepts: [{ key: "core-practice", term: "核心实践", definition: "一种可跨情境复用且有来源支持的实践。", sourceRefs: ["source-one"], promotedNodeRefs: ["core-practice"] }],
    methods: [], mechanisms: [], conditions: [], limitations: [],
  };
}

async function seedSemanticCuration(root: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>, bookKeys: readonly string[]): Promise<void> {
  for (const bookKey of bookKeys) {
    const digest = digestFor(bookKey);
    await writeYaml(join(root, run.curationRoot, "books", bookKey, "chapter-digests/ch01.yaml"), digest);
    await writeFile(join(root, run.curationRoot, "books", bookKey, "chapter-digests.lock.json"), canonicalJsonFile({
      schemaVersion: 2,
      bookKey,
      entries: [{
        chapterKey: "ch01",
        chapterContentHash: SHA,
        plannerFingerprint: SHA,
        digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
        chunkPlanHash: SHA,
        chunkCount: 1,
        chunkCompletions: [{ chunkKey: "ch01--001", requestHash: SHA, completionHash: SHA }],
        mergeReceiptHash: SHA,
        digestHash: hashCanonical(digest),
        sourceRefs: ["source-one"],
        promotedNodeRefs: ["core-practice"],
      }],
    }), "utf8");
    await writeYaml(join(root, run.curationRoot, "books", bookKey, "book-map.yaml"), {
      book: bookKey, short_title: bookKey, focus_summary: `${bookKey} fixture`,
      sources: { "source-one": { chapterHint: "第一章", rangeHint: "p001", quoteHint: "可复用" } },
      themes: [{ key: "practice", title: "实践", summary: `${bookKey} 的实践主题把核心节点组织成可观察、可复用的行动逻辑。它用于验证主题摘要在 Agent 评估、运行时投影和 Skill 输出之间保持一致。`, sourceRefs: ["source-one"], itemRefs: ["core-practice"] }],
      items: [{ key: "core-practice", type: "method", title: "核心实践", summary: "跨情境复用的实践。", sourceRefs: ["source-one"], provenance: "author_explicit", titleSource: "curated_label" }],
      relations: [], retiredKeys: { items: [], relations: [], sources: [] },
    });
  }
  await writeYaml(join(root, run.curationRoot, "collections", run.targetRouteKey, "connections.yaml"), { connections: [] });
  await writeYaml(join(root, run.curationRoot, "collections", run.targetRouteKey, "views/overview.yaml"), { type: "overview", recommendedConnectionKeys: [] });
}

async function writeStageOutputs(root: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>, request: AgentStageRequest, bookKeys: readonly string[], supplements: readonly AgentSupplementThemePair[] = []): Promise<Array<{ path: string; sha256: string; bytes: number }>> {
  const privateRoot = `.work/collections/${run.runId}/agent-curation/candidates`;
  const paths: string[] = [];
  if (request.stage === "chapter-digests") {
    const path = `${privateRoot}/chapter-sources/protocol.json`;
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), canonicalJsonFile({ schemaVersion: 1, bookKeys }), "utf8");
    paths.push(path);
  } else if (request.stage === "book-maps") {
    for (const bookKey of bookKeys) {
      const path = `${privateRoot}/promotion-assessments/${bookKey}.json`;
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), canonicalJsonFile({ schemaVersion: 1, bookKey, digestSetHash: hashCanonical([digestFor(bookKey)]), assessments: [{
        schemaVersion: 1, candidateRef: `${bookKey}/ch01/core-practice`, decision: "create_node", eligiblePromotion: { kind: "create_node" },
        targetNodeRef: null, proposedNodeRef: `${bookKey}/core-practice`, proposedNodeContentHash: SHA,
        evidenceSourceRefs: [`${bookKey}/source-one`], comparedNodeRefs: [], supportingCandidateRefs: [], convergenceCandidateRefs: [`${bookKey}/ch01/core-practice`],
        valueSignals: { standalone: true, actionableOrExplanatory: true, reusableAcrossContexts: true, supportedAcrossChapters: false, supportedAcrossBooks: false },
        reasonCode: "new_reusable_knowledge", rationale: "协议 fixture 使用明确来源与显式节点映射。",
      }] }), "utf8");
      paths.push(path);
    }
    const assessmentPath = `${privateRoot}/theme-summary-assessments.json`;
    const entries = bookKeys.flatMap((bookKey) => [{
      bookKey,
      themeKey: "practice",
      summaryHash: hashCanonical(`${bookKey} 的实践主题把核心节点组织成可观察、可复用的行动逻辑。它用于验证主题摘要在 Agent 评估、运行时投影和 Skill 输出之间保持一致。`),
      sourceRefs: ["source-one"],
      scopeExplained: true,
      unifyingLogicExplained: true,
      boundaryReviewed: true,
      grounded: true,
      notes: `${bookKey} 的 practice 主题由 source-one 支撑，评估确认其范围与节点逻辑一致，并检查了边界。`,
    }]);
    await writeFile(join(root, assessmentPath), canonicalJsonFile({ schemaVersion: 1, runId: run.runId, requestHash: request.requestHash, entries }), "utf8");
    paths.push(assessmentPath);
  } else if (request.stage === "connections") {
    const candidateSet = connectionCandidateSetSchema.parse(JSON.parse(await readFile(join(root, connectionCandidatesRelativePath(run.runId)), "utf8")));
    const finalCandidates = mergeConnectionSupplements(candidateSet.candidates, supplements, candidateSet.documents);
    const path = connectionDispositionRelativePath(run.runId);
    await writeFile(join(root, path), canonicalJsonFile({
      schemaVersion: 2,
      mode: candidateSet.mode,
      deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
      agentSupplementThemePairs: supplements,
      dispositions: finalCandidates.map((candidate) => ({
        candidateKey: candidate.origin === "agent_supplement" ? null : candidate.candidateKey,
        priorRef: null,
        supplementThemeRefs: candidate.origin === "agent_supplement" ? candidate.themeRefs : null,
        disposition: "rejected",
        proposedConnection: null,
        reason: "合成协议 fixture 不虚构跨书关系。",
      })),
    }), "utf8");
    paths.push(path, `${run.curationRoot}/collections/${run.targetRouteKey}/connections.yaml`);
  } else if (request.stage === "presentations" || request.stage === "guides") {
    paths.push(`${run.curationRoot}/collections/${run.targetRouteKey}/views/overview.yaml`);
  } else {
    const path = `${privateRoot}/quality-review.json`;
    const qualityFacts = JSON.parse(await readFile(join(root, `.work/collections/${run.runId}/agent-curation/requests/quality-facts.json`), "utf8")) as { factsHash: string };
    await writeFile(join(root, path), canonicalJsonFile({ schemaVersion: 2, profile: "standard", factsHash: qualityFacts.factsHash, notes: [] }), "utf8");
    paths.push(path);
  }
  return Promise.all(paths.map(async (path) => {
    const bytes = await readFile(join(root, path));
    return { path, sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, bytes: bytes.byteLength };
  }));
}

async function driveRecordedRun(
  bookKeys: readonly string[],
  options: {
    readonly beforeConnections?: (
      root: string,
      run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
      requestHash: string,
    ) => Promise<void>;
    readonly connectionSupplements?: readonly AgentSupplementThemePair[];
    readonly beforeQualityReview?: (
      root: string,
      run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
    ) => Promise<void>;
    readonly omitConnectionOutput?: boolean;
    readonly symlinkConnectionOutput?: boolean;
    readonly legacyConfirmedGenerationRequest?: boolean;
  } = {},
): Promise<{ root: string; pairCount: number; run: WorkflowRun }> {
  bookKeys = [...bookKeys].sort();
  const root = await mkdtemp(join(tmpdir(), "bkg-recorded-agent-"));
  roots.push(root);
  const runId = runIdFor(bookKeys.length);
  const run = makeRun(bookKeys, runId);
  const bound = await seedAgentCurationTestWorkspace(root, run);
  let generationRequestHash = bound.generationRequestHash;
  if (options.legacyConfirmedGenerationRequest) {
    const generationRequestPath = join(root, `.work/collections/${runId}/generation-request.json`);
    const generationRequest = JSON.parse(await readFile(generationRequestPath, "utf8")) as {
      readonly candidateBooks: readonly Record<string, unknown>[];
      readonly requestHash: string;
      readonly [key: string]: unknown;
    };
    const legacyCandidateBooks = generationRequest.candidateBooks.map((book) => {
      const { sourceFormat, parserProfile, physicalUnitCount, structureSource, ...legacy } = book;
      void sourceFormat;
      void parserProfile;
      void physicalUnitCount;
      void structureSource;
      return legacy;
    });
    const { requestHash: ignoredHash, ...currentContent } = generationRequest;
    void ignoredHash;
    const legacyContent = { ...currentContent, candidateBooks: legacyCandidateBooks };
    generationRequestHash = hashCanonical(legacyContent);
    await writeFile(
      generationRequestPath,
      canonicalJsonFile({ ...legacyContent, requestHash: generationRequestHash }),
      "utf8",
    );
  }
  await seedSemanticCuration(root, run, bookKeys);
  const baseline = Object.fromEntries(await snapshotCurationTree(join(root, run.curationRoot)));
  await writeFile(join(root, `.work/collections/${runId}/curation-baseline.json`), canonicalJsonFile(baseline), "utf8");
  await createRun(root, { ...run, generationDecision: { ...run.generationDecision!, requestHash: generationRequestHash }, curationRequestHash: bound.requestHash, curationBaselineHash: hashCanonical(baseline) });
  let pairCount = 0;
  for (const stage of STAGES) {
    if (stage === "connections") await options.beforeConnections?.(root, run, bound.requestHash);
    if (stage === "quality-review") await options.beforeQualityReview?.(root, run);
    const stageRequest = await prepareAgentStage(root, runId, stage);
    if (stage === "connections") {
      const candidatePath = connectionCandidatesRelativePath(runId);
      const candidateArtifact = connectionCandidateSetSchema.parse(JSON.parse(await readFile(join(root, candidatePath), "utf8")));
      expect(stageRequest.declaredInputs).toContain(candidatePath);
      expect(stageRequest.declaredInputs).not.toContain(expect.stringContaining("connection-supplements"));
      expect(candidateArtifact.documents).toHaveLength(bookKeys.length);
    }
    const outputFiles = await writeStageOutputs(root, run, stageRequest, bookKeys, options.connectionSupplements);
    if (stage === "connections" && options.symlinkConnectionOutput) {
      const outputPath = join(root, `${run.curationRoot}/collections/${run.targetRouteKey}/connections.yaml`);
      const outsidePath = join(root, "outside-connections.yaml");
      await writeFile(outsidePath, "connections: []\n", "utf8");
      await rm(outputPath);
      await symlink(outsidePath, outputPath);
    }
    if (stage === "connections" && options.omitConnectionOutput) outputFiles.pop();
    const completion = {
      schemaVersion: 1, runId, requestHash: stageRequest.requestHash, stage, stageIndex: stageRequest.stageIndex,
      execution: stageRequest.execution, actualInputBytes: stageRequest.inputBytes, actualInputHash: stageRequest.inputHash,
      confirmedTransferManifestHash: stageRequest.confirmedTransferManifestHash,
      outputFiles, semanticCounts: {}, warnings: [],
    };
    const completionPath = join(root, `.work/collections/${runId}/agent-curation/completions/${stage}.json`);
    await mkdir(dirname(completionPath), { recursive: true });
    await writeFile(completionPath, canonicalJsonFile(completion), "utf8");
    await validateAgentStage(root, runId, stage);
    if (stage === "connections") pairCount = bookKeys.length === 2 ? 1 : 0;
  }
  const completePath = join(root, `.work/collections/${runId}/curation-complete.json`);
  await writeFile(completePath, canonicalJsonFile({
    requestHash: bound.requestHash, executionMode: "local", provider: null,
    candidateCurationHash: hashCurationTreeSnapshot(await snapshotCurationTree(join(root, run.curationRoot))), modifiedFiles: [],
    selfCheckResults: [{ checkId: "connections_resolve", passed: true, notes: "recorded protocol" }],
  }), "utf8");
  await completeAgentCuration(root, runId, { clock: () => "2026-08-10T00:00:01Z" });
  return { root, pairCount, run: (await readRun(root, runId)).run };
}

describe("recorded generic curation protocol", () => {
  it("resumes a pre-multi-format confirmed run through quality review without rewriting its request", async () => {
    const result = await driveRecordedRun(["urban-balcony-gardening"], {
      legacyConfirmedGenerationRequest: true,
    });
    expect(result.run.status).toBe("ready_to_publish");
    const request = JSON.parse(await readFile(
      join(result.root, `.work/collections/${result.run.runId}/generation-request.json`),
      "utf8",
    )) as { candidateBooks: Array<Record<string, unknown>> };
    expect(request.candidateBooks[0]).not.toHaveProperty("sourceFormat");
  });

  it("requires a connections completion to cover every declared output", async () => {
    await expect(driveRecordedRun(["urban-balcony-gardening", "soil-ecosystems"], { omitConnectionOutput: true }))
      .rejects.toThrow(/connections completion 缺少声明输出/);
  });

  it("rejects a connections completion that points at a symlinked output", async () => {
    await expect(driveRecordedRun(["urban-balcony-gardening", "soil-ecosystems"], { symlinkConnectionOutput: true }))
      .rejects.toThrow(/symlink/);
  });

  it("replays the one-book branch without connection dispositions and without model/provider data", async () => {
    const first = await driveRecordedRun(["urban-balcony-gardening"]);
    expect(first.pairCount).toBe(0);
    expect(first.run.status).toBe("ready_to_publish");
    await expect(assertAgentCurationGatePassed(first.root, first.run.runId)).resolves.toBeUndefined();
    expect(JSON.stringify(await snapshotFiles(join(first.root, ".work")))).not.toContain("第1次观察记录");
    expect(Object.keys(await snapshotFiles(join(first.root, ".work"))).some((path) => path.endsWith("identity.lock.json"))).toBe(false);
    const digest = parseYaml(await readFile(join(first.root, first.run.candidateRoot.replace("/compiled", "/curation"), "books/urban-balcony-gardening/chapter-digests/ch01.yaml"), "utf8")) as { concepts: Array<{ promotedNodeRefs: string[] }> };
    expect(digest.concepts[0]?.promotedNodeRefs).toEqual(["core-practice"]);
    const finalization = JSON.parse(await readFile(join(first.root, `.work/collections/${first.run.runId}/agent-curation/candidates/promotion-finalizations/urban-balcony-gardening.json`), "utf8")) as { digestSetHash: string };
    const lock = JSON.parse(await readFile(join(first.root, `.work/collections/${first.run.runId}/curation/collections/${first.run.targetRouteKey}/curation.lock.json`), "utf8")) as { promotionCommitments: Array<{ digestSetHash: string }> };
    expect(lock.promotionCommitments[0]?.digestSetHash).toBe(finalization.digestSetHash);
  });

  it("replays the two-book branch with one deterministic connection closure and byte-identical repeat", async () => {
    const first = await driveRecordedRun(["urban-balcony-gardening", "soil-ecosystems"]);
    const firstSnapshot = await snapshotFiles(join(first.root, ".work/collections"));
    expect(first.pairCount).toBe(1);
    expect(first.run.status).toBe("ready_to_publish");
    await expect(assertAgentCurationGatePassed(first.root, first.run.runId)).resolves.toBeUndefined();
    const second = await driveRecordedRun(["urban-balcony-gardening", "soil-ecosystems"]);
    expect(await snapshotFiles(join(second.root, ".work/collections"))).toEqual(firstSnapshot);
  });

  it("rejects a supplement that duplicates a deterministic candidate", async () => {
    await expect(driveRecordedRun(["urban-balcony-gardening", "soil-ecosystems"], {
      connectionSupplements: [{
        themeRefs: [
          { bookKey: "urban-balcony-gardening", themeKey: "practice" },
          { bookKey: "soil-ecosystems", themeKey: "practice" },
        ],
        reason: "Agent supplied a bounded cross-book bridge.",
      }],
    })).rejects.toThrow(/确定性候选重复/);
  });

  it("passes a supplement through the production retrieval mode", async () => {
    const bookKeys = Array.from({ length: 21 }, (_, index) => `book-${String(index).padStart(2, "0")}`);
    const first = await driveRecordedRun(bookKeys, {
      connectionSupplements: [{
        themeRefs: [
          { bookKey: "book-00", themeKey: "practice" },
          { bookKey: "book-01", themeKey: "practice" },
        ],
        reason: "Agent supplied a bounded retrieval supplement.",
      }],
    });
    const candidateArtifact = connectionCandidateSetSchema.parse(JSON.parse(await readFile(join(first.root, connectionCandidatesRelativePath(first.run.runId)), "utf8")));
    expect(candidateArtifact.mode).toBe("retrieval");
    expect(candidateArtifact.receipt.agentSupplementCount).toBe(0);
    const receipt = JSON.parse(await readFile(join(first.root, connectionDispositionRelativePath(first.run.runId)), "utf8")) as { agentSupplementThemePairs: unknown[]; acceptedRelations: unknown[] };
    expect(receipt.agentSupplementThemePairs).toHaveLength(1);
  });

  it("fails with the structured connection budget error before generating the candidate artifact", async () => {
    let capturedRoot = "";
    let capturedRunId = "";
    await expect(driveRecordedRun(["urban-balcony-gardening", "soil-ecosystems"], {
      beforeConnections: async (root, run) => {
        capturedRoot = root;
        capturedRunId = run.runId;
        await mkdir(join(root, `.work/collections/${run.runId}/agent-curation/candidates/promotion-finalizations`), { recursive: true });
        await writeFile(
          join(root, `.work/collections/${run.runId}/agent-curation/candidates/promotion-finalizations/budget-sentinel.json`),
          "x".repeat(13_000_000),
          "utf8",
        );
      },
    })).rejects.toMatchObject({ code: "connection_theme_pair_budget_exceeded", stage: "connections" });
    await expect(access(join(capturedRoot, connectionCandidatesRelativePath(capturedRunId)))).rejects.toThrow();
  });

  it("rejects a theme assessment replaced by another run before quality review", async () => {
    await expect(driveRecordedRun(["urban-balcony-gardening"], {
      beforeQualityReview: async (root, run) => {
        const path = join(root, `.work/collections/${run.runId}/agent-curation/candidates/theme-summary-assessments.json`);
        const assessment = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
        await writeFile(path, canonicalJsonFile({
          ...assessment,
          runId: `run_${"f".repeat(32)}`,
          requestHash: `sha256:${"f".repeat(64)}`,
        }), "utf8");
      },
    })).rejects.toThrow(/未绑定当前 run/);
  });

  it("rejects a theme assessment with a foreign curation request before quality review", async () => {
    await expect(driveRecordedRun(["urban-balcony-gardening"], {
      beforeQualityReview: async (root, run) => {
        const path = join(root, `.work/collections/${run.runId}/agent-curation/candidates/theme-summary-assessments.json`);
        const assessment = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
        await writeFile(path, canonicalJsonFile({
          ...assessment,
          requestHash: `sha256:${"f".repeat(64)}`,
        }), "utf8");
      },
    })).rejects.toThrow(/未绑定当前 curation request/);
  });

  it("accepts complete assessment and finalization closure when an affected Book Map is unchanged", async () => {
    const bookKey = "urban-balcony-gardening";
    const completed = await driveRecordedRun([bookKey], {
      beforeQualityReview: async (root, run) => {
        const candidateCollectionRoot = join(root, run.curationRoot, "collections", run.targetRouteKey);
        const authorityCollectionRoot = join(root, "curation/collections", run.targetRouteKey);
        await mkdir(authorityCollectionRoot, { recursive: true });
        await cp(join(candidateCollectionRoot, "collection.yaml"), join(authorityCollectionRoot, "collection.yaml"));

        const candidateBookMap = join(root, run.curationRoot, "books", bookKey, "book-map.yaml");
        const authorityBookRoot = join(root, "curation/books", bookKey);
        await mkdir(authorityBookRoot, { recursive: true });
        await cp(candidateBookMap, join(authorityBookRoot, "book-map.yaml"));
      },
    });

    expect(completed.run.status).toBe("ready_to_publish");
    await expect(assertAgentCurationGatePassed(completed.root, completed.run.runId)).resolves.toBeUndefined();
  });

  it("rejects publication authorization when candidate curation drifts after quality review", async () => {
    const completed = await driveRecordedRun(["urban-balcony-gardening"]);
    const mapPath = join(completed.root, `.work/collections/${completed.run.runId}/curation/books/urban-balcony-gardening/book-map.yaml`);
    await writeFile(mapPath, `${await readFile(mapPath, "utf8")}\n# drift\n`, "utf8");
    await expect(assertAgentCurationGatePassed(completed.root, completed.run.runId)).rejects.toThrow(/candidate 已漂移/);
  });

  it("rejects an all-route republish when published authority drifted from the quality-bound candidate", async () => {
    const completed = await driveRecordedRun(["urban-balcony-gardening"]);
    const current = await readRun(completed.root, completed.run.runId);
    if (current.run.status !== "ready_to_publish") throw new Error("recorded run must be ready");
    await cp(
      join(completed.root, `.work/collections/${completed.run.runId}/curation`),
      join(completed.root, "curation"),
      { recursive: true },
    );
    const { precommitIntent: _precommitIntent, ...publishedBase } = current.run;
    await casAdvanceRun(completed.root, {
      ...publishedBase,
      status: "published",
      nextAction: null,
      requestPath: null,
      revision: current.run.revision + 1,
      previousHash: current.hash,
      updatedAt: "2026-08-10T00:00:02Z",
    });
    await expect(assertAgentCurationGatePassed(completed.root, completed.run.runId)).resolves.toBeUndefined();
    const authorityMap = join(completed.root, "curation/books/urban-balcony-gardening/book-map.yaml");
    await writeFile(authorityMap, `${await readFile(authorityMap, "utf8")}\n# authority drift\n`, "utf8");
    await expect(assertAgentCurationGatePassed(completed.root, completed.run.runId)).rejects.toThrow(/authority 已偏离/);
  });

  it("uses the curation estimate model for remote recuration with no chapter transfer", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-recorded-agent-remote-"));
    roots.push(root);
    const runId = `run_${"9".repeat(32)}`;
    const run = makeRun(["urban-balcony-gardening"], runId, "remote");
    const bound = await seedAgentCurationTestWorkspace(root, run);
    await createRun(root, {
      ...run,
      generationDecision: { ...run.generationDecision!, requestHash: bound.generationRequestHash },
      curationRequestHash: bound.requestHash,
      curationBaselineHash: bound.baselineHash,
    });

    const request = await prepareAgentStage(root, runId, "book-maps");
    expect(request.execution).toEqual({ mode: "remote", provider: "test-provider", model: "test-model" });
  });
});
