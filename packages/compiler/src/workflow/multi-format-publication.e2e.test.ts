import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import {
  bookMapSchema,
  chapterDigestCurationSchema,
  connectionCandidateSetSchema,
  publicationSourceManifestSchema,
  type AgentStage,
  type WorkflowRun,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { computeBookPackageContentFingerprint } from "../curation/book-package-content.js";
import {
  computeBookKeyAssignmentHash,
  prepareBuild,
  resolveBookKeyAssignment,
  resolveBuildGenerationConfirmation,
} from "./build-coordinator.js";
import { presentConfirmation, approveLocal } from "./generation-request-cli.js";
import { readRun } from "./run-store.js";
import { finalizeReadyRun } from "./workflow-publication.js";
import {
  realAnchorResolverFingerprint,
  writeMinimalWebDist,
  writeFixtureQualityReview,
} from "./gate-4-fixtures.js";
import { runPublish, type RunPublishDeps } from "../publication/publish.js";
import {
  prepareAgentStage,
  validateAgentStage,
  completeAgentCuration,
  assertAgentCurationGatePassed,
} from "../agent-curation/actions.js";
import { connectionCandidatesRelativePath } from "../agent-curation/connection-candidates.js";
import { connectionDispositionRelativePath } from "../agent-curation/connection-disposition.js";
import { diffCurationSnapshots, parseAndVerifyCurationBaseline, snapshotCurationTree } from "./curation-handoff.js";
import { prepareUpdate } from "./update-coordinator.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const PARSER_DIR = resolve(REPO_ROOT, "parser");
const MULTIFORMAT_READY = join(PARSER_DIR, "tests/fixtures/multiformat/ready");
const SKILL_NAME = "multiformat-real";

type BookSpec = { readonly bookKey: string; readonly relativePath: string };

const BOOKS: readonly BookSpec[] = [
  { bookKey: "epub-book", relativePath: "data/books/structured-book.epub" },
  { bookKey: "text-book", relativePath: "data/books/plain-book.md" },
  { bookKey: "html-book", relativePath: "data/books/structured-book.html" },
  { bookKey: "docx-book", relativePath: "data/books/structured-book.docx" },
  { bookKey: "pdf-book", relativePath: "data/books/text-layer-book.pdf" },
];

function realPublishDeps(workspaceRoot: string): RunPublishDeps {
  return {
    workspaceRoot,
    getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
    assertGate1PassedForPublish: async () => {},
  };
}

let roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

async function freshWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "bkg-multiformat-e2e-"));
  roots.push(root);
  return root;
}

async function writeYaml(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, stringifyYaml(value), "utf8");
}

async function writeJsonFile(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, canonicalJsonFile(value), "utf8");
}

/** A short, real, exact substring of a real paragraph — safe as a `quoteHint` (no fuzzy matching). */
function shortQuote(text: string): string {
  return [...text].slice(0, 16).join("");
}

const execFileAsync = promisify(execFile);

/** Appends a sentence to chapter one's last paragraph, in place, inside a real EPUB — preserves
 * every chapter title, nav label and other paragraph byte-for-byte, so anchor migration finds
 * exactly one `changed` paragraph instead of failing to resolve `chapterHint` against a
 * structurally different book. */
async function mutateOneParagraphInEpub(absolutePath: string): Promise<void> {
  const script = `
import zipfile, shutil, tempfile, os
path = ${JSON.stringify(absolutePath)}
tmp = path + ".rewrite.epub"
with zipfile.ZipFile(path) as src, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as dst:
    for item in src.infolist():
        data = src.read(item.filename)
        if item.filename == "text/ch01.xhtml":
            marker = b"</p>"
            idx = data.rfind(marker)
            data = data[:idx] + "补充验证内容。".encode("utf-8") + data[idx:]
        dst.writestr(item, data)
os.replace(tmp, path)
`;
  await execFileAsync("uv", ["run", "--directory", PARSER_DIR, "python3", "-c", script], {
    cwd: REPO_ROOT,
    env: { ...process.env, UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? "/private/tmp/bkg-multiformat-uv-cache" },
  });
}

// --- Step 1: scan → book keys → parse (real Parser, real files) -------------------------------

async function copyRealBooks(workspaceRoot: string): Promise<void> {
  await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
  await Promise.all(BOOKS.map((book) =>
    cp(join(MULTIFORMAT_READY, book.relativePath.replace("data/books/", "")), join(workspaceRoot, book.relativePath)),
  ));
  await cp(
    join(REPO_ROOT, ".agents/skills/curate-book-collection"),
    join(workspaceRoot, ".agents/skills/curate-book-collection"),
    { recursive: true },
  );
}

async function scanAndAssignBookKeys(workspaceRoot: string): Promise<{ readonly runId: string }> {
  const prepared = await prepareBuild({
    workspaceRoot,
    inputExpressions: ["data/books"],
    proposedSkillName: SKILL_NAME,
  });
  if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
  expect(prepared.run.pendingBookKeys.map((entry) => entry.relativePath).sort()).toEqual(
    [...BOOKS.map((book) => book.relativePath)].sort(),
  );

  const byPath = new Map(BOOKS.map((book) => [book.relativePath, book.bookKey]));
  const entries = prepared.run.pendingBookKeys.map((entry) => ({
    relativePath: entry.relativePath,
    sourceSha256: entry.sourceSha256,
    bookKey: byPath.get(entry.relativePath)!,
    mode: "new_key" as const,
  }));
  const result = await resolveBookKeyAssignment({
    workspaceRoot,
    runId: prepared.run.runId,
    assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
    getCurrentParserFingerprint: async () => "parser_unused_for_new_key",
    getAnchorResolverFingerprint: realAnchorResolverFingerprint,
  });
  expect(result.outcome).toBe("awaiting_generation_review");
  if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");

  const request = JSON.parse(await readFile(join(workspaceRoot, result.run.requestPath!), "utf8")) as {
    candidateBooks: readonly { bookKey: string; sourceFormat: string; traceabilityStatus: string }[];
  };
  const booksByKey = Object.fromEntries(request.candidateBooks.map((book) => [book.bookKey, book]));
  expect(booksByKey["epub-book"]).toMatchObject({ sourceFormat: "epub", traceabilityStatus: "ready" });
  expect(booksByKey["text-book"]).toMatchObject({ sourceFormat: "text", traceabilityStatus: "ready" });
  expect(booksByKey["html-book"]).toMatchObject({ sourceFormat: "html", traceabilityStatus: "ready" });
  expect(booksByKey["docx-book"]).toMatchObject({ sourceFormat: "docx", traceabilityStatus: "ready" });
  expect(booksByKey["pdf-book"]).toMatchObject({ sourceFormat: "pdf", traceabilityStatus: "ready" });

  return { runId: prepared.run.runId };
}

// --- Step 2: generation confirmation ------------------------------------------------------------

async function confirmGeneration(workspaceRoot: string, runId: string): Promise<Extract<WorkflowRun, { status: "awaiting_curation" }>> {
  const { shown } = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
  const decision = await approveLocal({ workspaceRoot, runId, presentationHash: shown.shownHash });
  const result = await resolveBuildGenerationConfirmation({ workspaceRoot, runId, generationDecision: decision });
  expect(result.outcome).toBe("awaiting_curation");
  if (result.run.status !== "awaiting_curation") throw new Error("unreachable");
  return result.run;
}

// --- Step 3: curation fixture (mechanical stand-in for the real Agent, real quoted content) -----

type RealChapter = {
  readonly chapterKey: string;
  readonly title: string;
  readonly firstAnchorId: string;
  readonly firstAnchorText: string;
  /** 1-based position of `firstAnchorId` within the chapter's own anchor order, for a real `rangeHint`. */
  readonly firstAnchorParagraphNumber: number;
};

async function realChapters(workspaceRoot: string, run: WorkflowRun, bookKey: string): Promise<readonly RealChapter[]> {
  const pkg = await readBookPackageFiles(join(resolve(workspaceRoot), run.candidateRoot, "books", bookKey));
  const paragraphByAnchor = new Map(pkg.paragraphs.map((p) => [p.anchorId, p]));
  return [...pkg.chapters.chapters]
    .sort((a, b) => a.order - b.order)
    .map((chapter) => {
      // Some adapters emit the chapter heading itself as anchorIds[0] — skip any anchor whose text
      // equals the chapter title so `firstAnchorText` is always real body prose, never a heading
      // that would collide with the item title and get portable-excerpt-redacted downstream.
      const bodyIndex = chapter.anchorIds.findIndex((anchorId) => paragraphByAnchor.get(anchorId)!.text !== chapter.title);
      const index = bodyIndex >= 0 ? bodyIndex : 0;
      const bodyAnchorId = chapter.anchorIds[index]!;
      return {
        chapterKey: chapter.chapterKey, title: chapter.title,
        firstAnchorId: bodyAnchorId, firstAnchorText: paragraphByAnchor.get(bodyAnchorId)!.text,
        firstAnchorParagraphNumber: index + 1,
      };
    });
}

function sourceLabelFor(chapterKey: string): string {
  return `${chapterKey}-source`;
}

/** Drives the `chapter-digests` stage for every affected book: one chunk, one concept candidate,
 * one merge unit and one bootstrap digest per real chapter — evidence and source labels are real
 * anchor ids/text read back from the just-parsed Book Package, never fabricated. */
async function driveChapterDigestsStage(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
  chaptersByBook: ReadonlyMap<string, readonly RealChapter[]>,
): Promise<void> {
  const root = resolve(workspaceRoot);
  if (run.chapterAnalysisRoot === null) throw new Error("unreachable: fresh books always have affected chapters");
  const chapterAnalysisRoot = join(root, run.chapterAnalysisRoot);

  for (const [bookKey, chapters] of chaptersByBook) {
    const pkg = await readBookPackageFiles(join(root, run.candidateRoot, "books", bookKey));
    const sources: Record<string, { label: string; bookKey: string; chapterKey: string; anchorIds: string[] }> = {};
    const bindings: Record<string, { anchorId: string; textHash: string }[]> = {};

    for (const chapter of chapters) {
      const chunkKey = `${chapter.chapterKey}--001`;
      const requestPath = join(chapterAnalysisRoot, bookKey, "chunks", `${chunkKey}-request.json`);
      const request = JSON.parse(await readFile(requestPath, "utf8")) as {
        runId: string; requestHash: string; paragraphs: readonly { anchorId: string; text: string }[];
      };
      const evidenceAnchorId = chapter.firstAnchorId;
      const candidateKey = `${chapter.chapterKey}-concept`;

      const configurationHash = hashCanonical({ fixture: "multiformat-e2e", chapterKey: chapter.chapterKey });
      const completion = {
        schemaVersion: 1 as const,
        runId: request.runId,
        bookKey,
        chapterKey: chapter.chapterKey,
        chunkKey,
        requestHash: request.requestHash,
        receipt: {
          generationDecisionHash: hashCanonical(run.generationDecision),
          executionMode: "local" as const,
          provider: null,
          model: "fixture-mechanical-reader-1",
          promptContractFingerprint: "chapter-digest-prompt-1" as const,
          configurationHash,
        },
        candidates: [{
          candidateKey,
          category: "concept" as const,
          title: chapter.title,
          statement: shortQuote(chapter.firstAnchorText),
          evidenceAnchorIds: [evidenceAnchorId],
        }],
      };
      await writeJsonFile(join(chapterAnalysisRoot, bookKey, "chunks", `${chunkKey}-complete.json`), completion);

      const mergeReceipt = {
        schemaVersion: 1 as const,
        runId: request.runId,
        bookKey,
        chapterKey: chapter.chapterKey,
        digestContractFingerprint: hashCanonical({
          digestSchemaVersion: 1, requestSchemaVersion: 1, completionSchemaVersion: 1,
          promptContractFingerprint: "chapter-digest-prompt-1", mergeContractVersion: "chapter-digest-merge-1",
        }),
        summaryCandidateRefs: [{ chunkKey, candidateKey, subKey: null }],
        units: [{ semanticKey: candidateKey, category: "concept" as const, candidateRefs: [{ chunkKey, candidateKey, subKey: null }] }],
        discardedCandidates: [],
      };
      await writeJsonFile(join(chapterAnalysisRoot, bookKey, `${chapter.chapterKey}-merge.json`), mergeReceipt);

      const digest = {
        schemaVersion: 1 as const,
        bookKey,
        chapterKey: chapter.chapterKey,
        summary: { text: shortQuote(chapter.firstAnchorText), sourceRefs: [sourceLabelFor(chapter.chapterKey)] },
        concepts: [{
          key: candidateKey,
          term: chapter.title,
          definition: chapter.firstAnchorText.slice(0, 400),
          sourceRefs: [sourceLabelFor(chapter.chapterKey)],
          promotedNodeRefs: [] as string[],
        }],
        methods: [], mechanisms: [], conditions: [], limitations: [],
        zeroPromotionReason: "multiformat-e2e fixture: promotion is decided in the book-maps stage.",
      };
      chapterDigestCurationSchema.parse(digest);
      await writeYaml(join(root, run.curationRoot, "books", bookKey, "chapter-digests", `${chapter.chapterKey}.yaml`), digest);

      const anchor = pkg.anchors.anchors.find((candidate) => candidate.anchorId === evidenceAnchorId)!;
      const label = sourceLabelFor(chapter.chapterKey);
      sources[label] = { label, bookKey, chapterKey: chapter.chapterKey, anchorIds: [evidenceAnchorId] };
      bindings[label] = [{ anchorId: evidenceAnchorId, textHash: anchor.textHash }];
    }

    const registry = {
      schemaVersion: 1 as const,
      bookKey,
      bookPackageHash: computeBookPackageContentFingerprint(pkg.rawBytes),
      sources,
      bindings,
    };
    await writeJsonFile(
      join(root, `.work/collections/${run.runId}/agent-curation/candidates/chapter-sources/${bookKey}.json`),
      registry,
    );
  }

  const stageRequest = await prepareAgentStage(workspaceRoot, run.runId, "chapter-digests");
  await writeCompletionAndValidate(workspaceRoot, run.runId, "chapter-digests", stageRequest, []);
}

async function writeCompletionAndValidate(
  workspaceRoot: string,
  runId: string,
  stage: AgentStage,
  stageRequest: { readonly requestHash: string; readonly inputBytes: number; readonly inputHash: string; readonly confirmedTransferManifestHash: string | null; readonly execution: unknown; readonly stageIndex: number },
  outputPaths: readonly string[],
): Promise<void> {
  const root = resolve(workspaceRoot);
  const outputFiles = (await Promise.all(outputPaths.map(async (path) => {
    const bytes = await readFile(join(root, path));
    return { path, sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, bytes: bytes.byteLength };
  }))).sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const completion = {
    schemaVersion: 1, runId, requestHash: stageRequest.requestHash, stage,
    stageIndex: stageRequest.stageIndex,
    execution: stageRequest.execution,
    actualInputBytes: stageRequest.inputBytes,
    actualInputHash: stageRequest.inputHash,
    confirmedTransferManifestHash: stageRequest.confirmedTransferManifestHash,
    outputFiles, semanticCounts: {}, warnings: [],
  };
  const completionPath = join(root, `.work/collections/${runId}/agent-curation/completions/${stage}.json`);
  await mkdir(dirname(completionPath), { recursive: true });
  await writeFile(completionPath, canonicalJsonFile(completion), "utf8");
  await validateAgentStage(workspaceRoot, runId, stage);
}

/** Writes real book-map.yaml content (chapterHint/rangeHint/quoteHint resolved against the real,
 * just-parsed Book Package) and drives the `book-maps` stage — promotes chapter one's concept into
 * a Book Map item per book, keeps the other chapters' concepts in the Digest only. */
async function driveBookMapsStage(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
  chaptersByBook: ReadonlyMap<string, readonly RealChapter[]>,
): Promise<void> {
  const root = resolve(workspaceRoot);
  const outputPaths: string[] = [];
  for (const [bookKey, chapters] of chaptersByBook) {
    const bookMap = {
      book: bookKey,
      short_title: bookKey,
      focus_summary: `${bookKey} 的占位摘要（multiformat e2e fixture）。`,
      sources: Object.fromEntries(chapters.map((chapter) => [
        sourceLabelFor(chapter.chapterKey),
        {
          chapterHint: chapter.title,
          rangeHint: `p${String(chapter.firstAnchorParagraphNumber).padStart(3, "0")}-p${String(chapter.firstAnchorParagraphNumber).padStart(3, "0")}`,
          quoteHint: shortQuote(chapter.firstAnchorText),
        },
      ])),
      themes: [{
        key: "main-theme",
        title: "占位主题",
        summary: "该主题汇集用于验证多格式发布流程的相关知识点。它只用于测试工作流、来源闭包和运行时投影，不表达真实书籍结论。",
        sourceRefs: [sourceLabelFor(chapters[0]!.chapterKey)],
        itemRefs: chapters.map((chapter) => `${bookKey}-${chapter.chapterKey}-item`),
      }],
      items: chapters.map((chapter) => ({
        key: `${bookKey}-${chapter.chapterKey}-item`,
        type: "claim" as const,
        title: chapter.title,
        summary: "占位节点摘要（multiformat e2e fixture）。",
        sourceRefs: [sourceLabelFor(chapter.chapterKey)],
        provenance: "author_explicit" as const,
        titleSource: "curated_label" as const,
      })),
      relations: [],
      retiredKeys: { items: [], relations: [], sources: [] },
    };
    bookMapSchema.parse(bookMap);
    const bookMapPath = `${run.curationRoot}/books/${bookKey}/book-map.yaml`;
    await writeYaml(join(root, bookMapPath), bookMap);
    outputPaths.push(bookMapPath);

    const digestSet = await Promise.all(chapters.map(async (chapter) =>
      chapterDigestCurationSchema.parse(parseYaml(await readFile(
        join(root, run.curationRoot, "books", bookKey, "chapter-digests", `${chapter.chapterKey}.yaml`), "utf8",
      ))),
    ));
    const assessments = chapters.map((chapter) => ({
      schemaVersion: 1 as const,
      candidateRef: `${bookKey}/${chapter.chapterKey}/${chapter.chapterKey}-concept`,
      decision: "create_node" as const,
      eligiblePromotion: { kind: "create_node" as const },
      targetNodeRef: null, proposedNodeRef: `${bookKey}/${bookKey}-${chapter.chapterKey}-item`, proposedNodeContentHash: hashCanonical({ bookKey, item: `${bookKey}-${chapter.chapterKey}-item` }),
      evidenceSourceRefs: [`${bookKey}/${sourceLabelFor(chapter.chapterKey)}`],
      comparedNodeRefs: [], supportingCandidateRefs: [], convergenceCandidateRefs: [`${bookKey}/${chapter.chapterKey}/${chapter.chapterKey}-concept`],
      valueSignals: { standalone: true, actionableOrExplanatory: true, reusableAcrossContexts: true, supportedAcrossChapters: false, supportedAcrossBooks: false },
      reasonCode: "new_reusable_knowledge" as const,
      rationale: "multiformat e2e fixture：明确来源与显式节点映射。",
    }));
    const assessmentPath = `.work/collections/${run.runId}/agent-curation/candidates/promotion-assessments/${bookKey}.json`;
    await writeJsonFile(join(root, assessmentPath), { schemaVersion: 1, bookKey, digestSetHash: hashCanonical(digestSet), assessments });
    outputPaths.push(assessmentPath);
  }

  const themeAssessmentPath = `.work/collections/${run.runId}/agent-curation/candidates/theme-summary-assessments.json`;
  const entries = [...chaptersByBook.keys()].sort().map((bookKey) => ({
    bookKey, themeKey: "main-theme",
    summaryHash: hashCanonical("该主题汇集用于验证多格式发布流程的相关知识点。它只用于测试工作流、来源闭包和运行时投影，不表达真实书籍结论。"),
    sourceRefs: [sourceLabelFor([...chaptersByBook.get(bookKey)!][0]!.chapterKey)],
    scopeExplained: true, unifyingLogicExplained: true, boundaryReviewed: true, grounded: true,
    notes: `${bookKey} 的 main-theme 由真实 sourceRefs 支撑，multiformat e2e fixture。`,
  }));
  const curationRequestPath = join(root, run.requestPath);
  const curationRequest = JSON.parse(await readFile(curationRequestPath, "utf8")) as { requestHash: string };
  await writeJsonFile(join(root, themeAssessmentPath), { schemaVersion: 1, runId: run.runId, requestHash: curationRequest.requestHash, entries });
  outputPaths.push(themeAssessmentPath);

  const stageRequest = await prepareAgentStage(workspaceRoot, run.runId, "book-maps");
  await writeCompletionAndValidate(workspaceRoot, run.runId, "book-maps", stageRequest, outputPaths);
}

async function driveConnectionsStage(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>): Promise<void> {
  const root = resolve(workspaceRoot);
  await writeYaml(join(root, run.curationRoot, "collections", run.targetRouteKey, "connections.yaml"), { connections: [] });
  const stageRequest = await prepareAgentStage(workspaceRoot, run.runId, "connections");
  const candidatePath = connectionCandidatesRelativePath(run.runId);
  const candidateArtifact = connectionCandidateSetSchema.parse(JSON.parse(await readFile(join(root, candidatePath), "utf8")));
  const deterministicCandidateSetHash = hashCanonical(candidateArtifact.candidates.map((candidate) => candidate.candidateKey));
  const dispositionPath = connectionDispositionRelativePath(run.runId);
  await writeJsonFile(join(root, dispositionPath), {
    schemaVersion: 2,
    mode: candidateArtifact.mode,
    deterministicCandidateSetHash,
    agentSupplementThemePairs: [],
    dispositions: candidateArtifact.candidates.map((candidate) => ({
      candidateKey: candidate.candidateKey, priorRef: null, supplementThemeRefs: null,
      disposition: "rejected" as const, proposedConnection: null,
      reason: "multiformat e2e fixture 不虚构跨书关系。",
    })),
  });
  const connectionsPath = `${run.curationRoot}/collections/${run.targetRouteKey}/connections.yaml`;
  await writeCompletionAndValidate(workspaceRoot, run.runId, "connections", stageRequest, [dispositionPath, connectionsPath]);
}

async function driveViewsStage(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>, stage: "presentations" | "guides"): Promise<void> {
  const root = resolve(workspaceRoot);
  const viewsPath = `${run.curationRoot}/collections/${run.targetRouteKey}/views/overview.yaml`;
  await writeYaml(join(root, viewsPath), { type: "overview", recommendedConnectionKeys: [] });
  const stageRequest = await prepareAgentStage(workspaceRoot, run.runId, stage);
  await writeCompletionAndValidate(workspaceRoot, run.runId, stage, stageRequest, [viewsPath]);
}

async function driveQualityReviewStage(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>): Promise<void> {
  // writeFixtureQualityReview only reads runId/targetRouteKey/curationRoot, which every WorkflowRun
  // status carries identically — it's typed for its other (post-`ready_to_publish`) caller only.
  await writeFixtureQualityReview(workspaceRoot, run as unknown as Extract<WorkflowRun, { status: "ready_to_publish" }>);
  const stageRequest = await prepareAgentStage(workspaceRoot, run.runId, "quality-review");
  const reviewPath = `.work/collections/${run.runId}/agent-curation/candidates/quality-review.json`;
  await writeCompletionAndValidate(workspaceRoot, run.runId, "quality-review", stageRequest, [reviewPath]);
}

async function driveCurationToReadyToPublish(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>): Promise<void> {
  const chaptersByBook = new Map(await Promise.all([...BOOKS].sort((a, b) => (a.bookKey < b.bookKey ? -1 : 1)).map(async (book) => [book.bookKey, await realChapters(workspaceRoot, run, book.bookKey)] as const)));
  await driveChapterDigestsStage(workspaceRoot, run, chaptersByBook);
  await driveBookMapsStage(workspaceRoot, run, chaptersByBook);
  await driveConnectionsStage(workspaceRoot, run);
  await driveViewsStage(workspaceRoot, run, "presentations");
  await driveViewsStage(workspaceRoot, run, "guides");
  await driveQualityReviewStage(workspaceRoot, run);

  const root = resolve(workspaceRoot);
  const completePath = join(root, `.work/collections/${run.runId}/curation-complete.json`);
  const curationRequest = JSON.parse(await readFile(join(root, run.requestPath), "utf8")) as { requestHash: string };
  const requiredSelfCheckIds = [
    "connections_resolve", "sources_resolve", "guides_validate", "guides_evidence_closed",
    "no_isolated_left_unreviewed", "chapter_digest_schema_valid", "chapter_candidate_disposition_complete",
    "chapter_sources_resolve", "chapter_promotions_resolve", "chapter_source_faithfulness",
    "chapter_promotion_selection_reasonable", "chapter_relation_changes_reviewed", "chapter_discarded_candidates_reviewed",
  ];
  const baselineRaw = await readFile(join(root, `.work/collections/${run.runId}/curation-baseline.json`), "utf8");
  const baseline = parseAndVerifyCurationBaseline(baselineRaw, run.curationBaselineHash);
  const after = await snapshotCurationTree(join(root, run.curationRoot));
  const diff = diffCurationSnapshots(new Map(Object.entries(baseline)), after);
  const modifiedFiles = [...diff.changed, ...diff.added, ...diff.removed].sort();
  await writeJsonFile(completePath, {
    requestHash: curationRequest.requestHash, executionMode: "local", provider: null,
    candidateCurationHash: hashCanonical("multiformat-e2e placeholder, rewritten by completeAgentCuration"),
    modifiedFiles,
    selfCheckResults: requiredSelfCheckIds.map((checkId) => ({ checkId, passed: true, notes: "multiformat e2e fixture: mechanically verified against real parsed content." })),
  });
  await completeAgentCuration(workspaceRoot, run.runId);
}

describe("real mixed-format Collection: scan → book keys → parse → generation confirmation → curation → publish", () => {
  it("publishes all five ready formats through the real workflow, with per-book descriptors and PDF page numbers", async () => {
    const workspaceRoot = await freshWorkspace();
    await copyRealBooks(workspaceRoot);
    const { runId } = await scanAndAssignBookKeys(workspaceRoot);
    const run = await confirmGeneration(workspaceRoot, runId);
    await driveCurationToReadyToPublish(workspaceRoot, run);

    const { run: preReady } = await readRun(workspaceRoot, runId);
    expect(preReady.status).toBe("ready_to_publish");
    await expect(assertAgentCurationGatePassed(workspaceRoot, runId)).resolves.toBeUndefined();

    const { run: readyRun } = await readRun(workspaceRoot, runId);
    if (readyRun.status !== "ready_to_publish") throw new Error("unreachable");
    const deps = realPublishDeps(workspaceRoot);
    await writeMinimalWebDist(workspaceRoot);
    await finalizeReadyRun({
      workspaceRoot, run: readyRun, allBookKeys: BOOKS.map((book) => book.bookKey),
      sourceInputs: ["data/books"], deps,
    });
    await runPublish({ routeKeys: [run.targetRouteKey], allowFixture: false, dryRun: false }, deps);

    const manifest = publicationSourceManifestSchema.parse(JSON.parse(
      await readFile(join(workspaceRoot, "compiled/collections", run.targetCollectionId, "source-manifest.json"), "utf8"),
    ));
    expect(manifest.files).toHaveLength(5);
    const byFormat = Object.fromEntries(manifest.files.map((file) => [file.format, file]));
    for (const format of ["epub", "text", "html", "docx", "pdf"]) expect(byFormat[format]).toBeTruthy();
    expect(new Set(manifest.files.map((file) => file.parserFingerprint)).size).toBeGreaterThan(1);

    const pdfShard = JSON.parse(await readFile(
      join(workspaceRoot, "local-sources/books/pdf-book/chapters", `${(await realChapters(workspaceRoot, run, "pdf-book"))[0]!.chapterKey}.json`),
      "utf8",
    )) as { paragraphs: readonly { sourcePosition: { kind: string } }[] };
    expect(pdfShard.paragraphs[0]?.sourcePosition.kind).toBe("pdf");

    const distIndex = JSON.parse(await readFile(join(workspaceRoot, "dist/data/index.json"), "utf8")) as { collections: readonly { routeKey: string }[] };
    expect(distIndex.collections.map((c) => c.routeKey)).toContain(run.targetRouteKey);
    await expect(readFile(join(workspaceRoot, `.agents/skills/${SKILL_NAME}/SKILL.md`))).resolves.toBeTruthy();
  }, 120_000);

  it("deleting the Agent progress file cannot bypass the final curation gate", async () => {
    const workspaceRoot = await freshWorkspace();
    await copyRealBooks(workspaceRoot);
    const { runId } = await scanAndAssignBookKeys(workspaceRoot);
    const run = await confirmGeneration(workspaceRoot, runId);
    const chaptersByBook = new Map(await Promise.all([...BOOKS].sort((a, b) => (a.bookKey < b.bookKey ? -1 : 1)).map(async (book) => [book.bookKey, await realChapters(workspaceRoot, run, book.bookKey)] as const)));
    await driveChapterDigestsStage(workspaceRoot, run, chaptersByBook);

    await rm(join(workspaceRoot, `.work/collections/${runId}/agent-curation/progress.json`));

    await expect(prepareAgentStage(workspaceRoot, runId, "book-maps")).rejects.toThrow(/必须按顺序/);
    const { run: stillCurating } = await readRun(workspaceRoot, runId);
    expect(stillCurating.status).toBe("awaiting_curation");
  }, 120_000);

  it("forging a Book Package's sourceFormat after parsing is rejected before publish", async () => {
    const workspaceRoot = await freshWorkspace();
    await copyRealBooks(workspaceRoot);
    const { runId } = await scanAndAssignBookKeys(workspaceRoot);
    const run = await confirmGeneration(workspaceRoot, runId);

    const manifestPath = join(workspaceRoot, run.candidateRoot, "books/pdf-book/manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    await writeFile(manifestPath, canonicalJsonFile({ ...manifest, sourceFormat: "epub" }), "utf8");

    await expect(readBookPackageFiles(join(workspaceRoot, run.candidateRoot, "books/pdf-book"))).rejects.toThrow();
  });

  it("a source file changed after confirmation leaves the run stale and authority unchanged", async () => {
    const workspaceRoot = await freshWorkspace();
    await copyRealBooks(workspaceRoot);
    const { runId } = await scanAndAssignBookKeys(workspaceRoot);
    const run = await confirmGeneration(workspaceRoot, runId);
    await driveCurationToReadyToPublish(workspaceRoot, run);
    const { run: readyRun } = await readRun(workspaceRoot, runId);
    if (readyRun.status !== "ready_to_publish") throw new Error("unreachable");
    const deps = realPublishDeps(workspaceRoot);
    await writeMinimalWebDist(workspaceRoot);
    await finalizeReadyRun({
      workspaceRoot, run: readyRun, allBookKeys: BOOKS.map((book) => book.bookKey),
      sourceInputs: ["data/books"], deps,
    });
    await runPublish({ routeKeys: [run.targetRouteKey], allowFixture: false, dryRun: false }, deps);

    const beforeManifest = await readFile(join(workspaceRoot, "compiled/collections", run.targetCollectionId, "source-manifest.json"), "utf8");

    // A real, still-structurally-identical EPUB with one paragraph's text changed — proves
    // staleness detection reacts to genuine content drift, not to a corrupt or structurally
    // different file that anchor migration would reject before staleness is even the question.
    await mutateOneParagraphInEpub(join(workspaceRoot, "data/books/structured-book.epub"));

    // The modification is never silently folded in — it surfaces as a fresh review, exactly like
    // a first-time build, rather than a status that could be waved through unnoticed.
    const updatePrepared = await prepareUpdate({
      workspaceRoot, target: run.targetCollectionId, inputExpressions: [],
      getAnchorResolverFingerprint: realAnchorResolverFingerprint,
    });
    expect(["awaiting_generation_review", "awaiting_skill_conflict_choice"]).toContain(updatePrepared.outcome);

    // prepareUpdate only ever writes into this run's own `.work/` candidate tree — authority stays
    // byte-for-byte frozen until a human confirms and a later publish actually commits it.
    const afterManifest = await readFile(join(workspaceRoot, "compiled/collections", run.targetCollectionId, "source-manifest.json"), "utf8");
    expect(afterManifest).toBe(beforeManifest);
  }, 120_000);
});
