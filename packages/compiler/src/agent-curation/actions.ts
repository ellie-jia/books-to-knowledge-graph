import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { agentStageCompletionSchema, agentStageRequestSchema, bookMapSchema, chapterDigestCurationSchema, collectionCurationSchema, connectionCandidateSetSchema, connectionDispositionArtifactSchema, connectionsSchema, curationCompleteSubmissionSchema, parseBoundedConnectionDispositionArtifactJson, promotionAssessmentFileSchema, qualityFactsSchema, qualityReviewSchema, stageIndex, themeSummaryAssessmentFileSchema, type AgentStage, type AgentCurationProgress, type AgentStageRequest, type CurationRequest, type WorkflowRun } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { assertNoSymlinkAncestors, readRun } from "../workflow/run-store.js";
import { completeCurationHandoff, hashCurationTreeSnapshot, parseAndVerifyCurationBaseline, parseAndVerifyCurationRequest, snapshotCurationTree } from "../workflow/curation-handoff.js";
import { hashAgentProgress, readAgentProgress, writeAgentProgress } from "./progress-store.js";
import { buildAgentStageRequest, hashAgentStageRequest, isCompilerOwnedLock } from "./stage-request.js";
import { assertCurationLockIdentity, parseCurationLock } from "./descriptor.js";
import { finalizeChapterDigestLocks, validateChapterCompletions } from "../chapter-analysis/finalize.js";
import { parseAndVerifyConfirmedGenerationRequest } from "../workflow/generation-request.js";
import { assertCurationTransferManifestHash } from "../workflow/curation-transfer.js";
import { assertBookMapRetrievalQuality, validateBookMapAssessments } from "./validate-book-maps.js";
import { assertConnectionDispositionPriorAuthoritySnapshot, assertConnectionDispositionReceiptHash, buildConnectionDispositionReceipt, connectionDispositionRelativePath } from "./connection-disposition.js";
import { validateQualityReview } from "./validate-quality.js";
import { validateThemeSummaryAssessments } from "./validate-theme-summaries.js";
import { loadViews } from "../views/load-views.js";
import { assertPromotionFinalizationReceiptBindings, finalizePromotions, loadPromotionFinalizationSourceDigests, parsePromotionFinalizationReceipt } from "./finalize-promotions.js";
import { computeAnchorLockCandidate } from "../curation/lock-book.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { deriveThemeDocuments, derivedThemeDocumentsRelativePath, writeDerivedThemeDocuments } from "./theme-documents.js";
import { ConnectionThemePairBudgetExceededError, connectionCandidatesRelativePath, encodeConnectionCandidateArtifact, generateConnectionCandidates, mergeConnectionSupplements } from "./connection-candidates.js";
import { loadRelevantPriorConnections } from "./prior-connections.js";
import { snapshotInputFiles, stageRoots } from "./stage-roots.js";
import { collectQualityInputs } from "./quality-inputs.js";
import { computeQualityFacts } from "./quality-facts.js";

function stageRequestPath(workspaceRoot: string, runId: string, stage: AgentStage): string {
  return join(resolve(workspaceRoot), `.work/collections/${runId}/agent-curation/requests/${stage}.json`);
}
function pathInside(root: string, target: string): boolean {
  const base = resolve(root);
  const candidate = resolve(target);
  return candidate === base || candidate.startsWith(`${base}/`);
}

function outputDeclarationMatches(declaredPath: string, outputPath: string): boolean {
  const declaration = declaredPath.endsWith("placeholder.yaml")
    ? declaredPath.slice(0, -"placeholder.yaml".length)
    : declaredPath.endsWith("placeholder.json")
      ? declaredPath.slice(0, -"placeholder.json".length)
      : declaredPath;
  return outputPath === declaration || outputPath.startsWith(declaration.endsWith("/") ? declaration : `${declaration}/`);
}

async function writeNewRegularFile(workspaceRoot: string, relativePath: string, contents: string): Promise<void> {
  const root = resolve(workspaceRoot);
  const absolutePath = resolve(root, relativePath);
  await assertNoSymlinkAncestors(root, relativePath);
  await mkdir(dirname(absolutePath), { recursive: true, mode: 0o700 });
  await assertNoSymlinkAncestors(root, relativePath);
  const handle = await open(
    absolutePath,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.writeFile(contents, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await assertNoSymlinkAncestors(root, relativePath);
}

export async function rewriteRegularFile(workspaceRoot: string, relativePath: string, contents: string): Promise<void> {
  const root = resolve(workspaceRoot);
  const absolutePath = resolve(root, relativePath);
  await assertNoSymlinkAncestors(root, relativePath);
  const info = await lstat(absolutePath);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error(`Compiler 写入目标必须是普通文件：${relativePath}`);

  const parentPath = dirname(absolutePath);
  const parentHandle = await open(
    parentPath,
    fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW,
  );
  const parentInfo = await parentHandle.stat();
  if (!parentInfo.isDirectory()) {
    await parentHandle.close();
    throw new Error(`Compiler 写入目标父目录必须是普通目录：${relativePath}`);
  }
  const parentRealpath = await realpath(parentPath);
  const rootRealpath = await realpath(root);
  if (!pathInside(rootRealpath, parentRealpath)) {
    await parentHandle.close();
    throw new Error(`Compiler 写入目标父目录逃出 workspace：${relativePath}`);
  }

  const temporaryPath = join(parentPath, `.${basename(absolutePath)}.${randomBytes(8).toString("hex")}.tmp`);
  let temporaryCreated = false;
  const assertParentUnchanged = async (): Promise<void> => {
    const heldInfo = await parentHandle.stat();
    const currentInfo = await lstat(parentPath);
    if (heldInfo.dev !== currentInfo.dev || heldInfo.ino !== currentInfo.ino) {
      throw new Error(`Compiler 写入目标父目录在操作期间发生变化：${relativePath}`);
    }
    const currentRealpath = await realpath(parentPath);
    if (currentRealpath !== parentRealpath || !pathInside(rootRealpath, currentRealpath)) {
      throw new Error(`Compiler 写入目标父目录在操作期间发生变化：${relativePath}`);
    }
  };

  try {
    const handle = await open(
      temporaryPath,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
      0o600,
    );
    temporaryCreated = true;
    try {
      await handle.writeFile(contents, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }

    const currentInfo = await lstat(absolutePath);
    if (currentInfo.isSymbolicLink() || !currentInfo.isFile()) throw new Error(`Compiler 写入目标必须是普通文件：${relativePath}`);
    if (currentInfo.dev !== info.dev || currentInfo.ino !== info.ino) {
      throw new Error(`Compiler 写入目标在操作期间发生变化：${relativePath}`);
    }
    await assertParentUnchanged();
    await rename(temporaryPath, absolutePath);
    temporaryCreated = false;
  } finally {
    if (temporaryCreated) {
      try {
        await assertParentUnchanged();
        await unlink(temporaryPath);
      } catch {
        // If the parent was replaced, do not follow the path again during cleanup.
      }
    }
    await parentHandle.close();
  }
  await assertNoSymlinkAncestors(root, relativePath);
  const finalInfo = await lstat(absolutePath);
  if (finalInfo.isSymbolicLink() || !finalInfo.isFile()) throw new Error(`Compiler 写入目标发生变化：${relativePath}`);
  const finalRealpath = await realpath(absolutePath);
  if (!pathInside(rootRealpath, finalRealpath)) throw new Error(`Compiler 写入目标逃出 workspace：${relativePath}`);
}

async function sha256File(path: string): Promise<{ readonly sha256: string; readonly bytes: number }> {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error(`Agent stage output 必须是普通文件：${path}`);

  // Node on macOS does not expose openat(2) here, so this is best-effort containment, not fully
  // race-proof: O_NOFOLLOW and identity checks narrow the path-swap window without closing it.
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const openedInfo = await handle.stat();
    if (!openedInfo.isFile() || openedInfo.dev !== info.dev || openedInfo.ino !== info.ino || openedInfo.size !== info.size) {
      throw new Error(`Agent stage output 在读取期间发生替换或变化：${path}`);
    }
    const bytes = await handle.readFile();
    const afterInfo = await handle.stat();
    if (afterInfo.dev !== openedInfo.dev || afterInfo.ino !== openedInfo.ino || afterInfo.size !== openedInfo.size) {
      throw new Error(`Agent stage output 在读取期间发生变化：${path}`);
    }
    return { sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, bytes: bytes.byteLength };
  } finally {
    await handle.close();
  }
}

async function assertCompletionOutputs(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
  request: AgentStageRequest,
  completion: import("@bkg/schema").AgentStageCompletion,
  maxOutputBytes: number,
): Promise<void> {
  const candidateRoot = resolve(workspaceRoot, `.work/collections/${run.runId}`);
  const outputRoot = resolve(workspaceRoot, `.work/collections/${run.runId}/agent-curation/completions`);
  const seen = new Set<string>();
  const coveredDeclarations = new Set<string>();
  let outputBytes = 0;
  for (const output of completion.outputFiles) {
    if (seen.has(output.path)) throw new Error(`stage completion output 重复：${output.path}`);
    seen.add(output.path);
    if (isCompilerOwnedLock(output.path)) throw new Error(`Agent stage 不得写入 Compiler-owned lock：${output.path}`);
    await assertNoSymlinkAncestors(workspaceRoot, output.path);
    const absolute = resolve(workspaceRoot, output.path);
    if (!pathInside(candidateRoot, absolute)) throw new Error(`Agent stage output 路径逃出 candidate root：${output.path}`);
    const matchingDeclarations = request.declaredOutputs.filter((declared) => outputDeclarationMatches(declared, output.path));
    if (matchingDeclarations.length === 0) {
      throw new Error(`stage completion output 未在 declaredOutputs 中声明：${output.path}`);
    }
    for (const declaration of matchingDeclarations) coveredDeclarations.add(declaration);
    const actual = await sha256File(absolute);
    if (actual.sha256 !== output.sha256 || actual.bytes !== output.bytes) {
      throw new Error(`stage completion output 哈希或字节数不匹配：${output.path}`);
    }
    outputBytes += output.bytes;
  }
  if (outputBytes > maxOutputBytes) throw new Error(`stage completion 输出 ${outputBytes} bytes 超过已确认上限 ${maxOutputBytes}`);
  if (completion.stage === "connections") {
    const missing = request.declaredOutputs.filter((declared) => !coveredDeclarations.has(declared));
    if (missing.length > 0) throw new Error(`connections completion 缺少声明输出：${missing.join(", ")}`);
  }
  if (completion.stage === "quality-review" && completion.outputFiles.length === 0) {
    throw new Error("quality-review completion 必须包含实际输出文件");
  }
  const completionAbsolute = resolve(workspaceRoot, `.work/collections/${run.runId}/agent-curation/completions/${completion.stage}.json`);
  if (!pathInside(outputRoot, completionAbsolute)) throw new Error("stage completion 路径逃出 run 私有目录");
}
async function requestForRun(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>): Promise<CurationRequest> {
  const raw = await readFile(resolve(workspaceRoot, run.requestPath), "utf8");
  return parseAndVerifyCurationRequest(raw, run.curationRequestHash);
}

async function curationTransferForRun(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>) {
  if (!run.generationDecision) throw new Error("awaiting_curation 缺少 generation decision");
  const path = join(resolve(workspaceRoot), `.work/collections/${run.runId}/generation-request.json`);
  const request = parseAndVerifyConfirmedGenerationRequest(await readFile(path, "utf8"), run.generationDecision.requestHash, run.generationDecision.requestHash);
  if (request.curationTransferManifest === null) throw new Error("Agent curation 缺少已确认的 curationTransferManifest");
  assertCurationTransferManifestHash(request.curationTransferManifest);
  return request.curationTransferManifest;
}

async function profileForRun(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>): Promise<"quick" | "standard" | "deep"> {
  const collectionPath = join(resolve(workspaceRoot), run.curationRoot, "collections", run.targetRouteKey, "collection.yaml");
  const lockPath = join(resolve(workspaceRoot), run.curationRoot, "collections", run.targetRouteKey, "curation.lock.json");
  const collection = collectionCurationSchema.parse(parseYaml(await readFile(collectionPath, "utf8")));
  const lock = parseCurationLock(await readFile(lockPath, "utf8"));
  assertCurationLockIdentity(lock, collection, run.targetRouteKey);
  return lock.descriptor.profile;
}

async function assertCandidateMatchesGenerationDecision(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
): Promise<void> {
  if (!run.generationDecision) throw new Error("awaiting_curation run 缺少 generationDecision");
  const collectionPath = join(resolve(workspaceRoot), run.curationRoot, "collections", run.targetRouteKey, "collection.yaml");
  const collection = collectionCurationSchema.parse(parseYaml(await readFile(collectionPath, "utf8")));
  const decision = run.generationDecision;
  if (collection.id !== run.targetCollectionId) throw new Error("candidate Collection id 与 run 不一致");
  if (collection.name !== decision.collectionName) throw new Error("candidate Collection name 与已确认的 collectionName 不一致");
  if (collection.skill_name !== decision.skillName) throw new Error("candidate Collection skill_name 与已确认的 skillName 不一致");
  if (collection.purpose !== decision.purpose || collection.depth !== decision.depth) {
    throw new Error("candidate Collection purpose/depth 与已确认配置不一致");
  }
  if (JSON.stringify([...collection.bookKeys].sort()) !== JSON.stringify([...decision.bookKeys].sort())) {
    throw new Error("candidate Collection bookKeys 与已确认书单不一致");
  }
  const [candidateSkill, confirmedSkill] = await Promise.all([
    resolveSkillDestination(workspaceRoot, collection.skillOutputPath, collection.skill_name),
    resolveSkillDestination(workspaceRoot, decision.skillOutputPath, decision.skillName),
  ]);
  if (candidateSkill.relativePath !== confirmedSkill.relativePath) {
    throw new Error("candidate Collection skillOutputPath 与已确认路径不一致");
  }
}

function executionForRun(run: Extract<WorkflowRun, { status: "awaiting_curation" }>): AgentStageRequest["execution"] {
  const decision = run.generationDecision;
  if (!decision || decision.executionMode === "local") return { mode: "local", provider: null, model: null };
  const model = decision.chapterTransferEstimate?.model ?? decision.curationTransferEstimate?.model;
  if (!model) throw new Error("remote Agent curation 必须绑定 provider/model estimate");
  return { mode: "remote", provider: decision.provider, model };
}

async function readJsonFiles(directory: string): Promise<unknown[]> {
  let names: string[];
  try { names = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return Promise.all(names.map(async (name) => JSON.parse(await readFile(join(directory, name), "utf8")) as unknown));
}

async function readBookMapsForKeys(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
  bookKeys: readonly string[],
): Promise<Map<string, ReturnType<typeof bookMapSchema.parse>>> {
  const maps = new Map<string, ReturnType<typeof bookMapSchema.parse>>();
  for (const bookKey of bookKeys) {
    const path = join(resolve(workspaceRoot), run.curationRoot, "books", bookKey, "book-map.yaml");
    maps.set(bookKey, bookMapSchema.parse(parseYaml(await readFile(path, "utf8"))));
  }
  return maps;
}

async function readBookMaps(workspaceRoot: string, run: Extract<WorkflowRun, { status: "awaiting_curation" }>): Promise<Map<string, ReturnType<typeof bookMapSchema.parse>>> {
  return readBookMapsForKeys(workspaceRoot, run, run.affectedBookKeys);
}

async function readRelevantPriorConnectionsForRun(
  workspaceRoot: string,
  collectionBookKeys: readonly string[],
): Promise<Awaited<ReturnType<typeof loadRelevantPriorConnections>>> {
  const authorityRoot = join(resolve(workspaceRoot), "curation", "collections");
  try {
    const info = await lstat(authorityRoot);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`历史 connections authority 非普通目录：${authorityRoot}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { collectionBookKeys: [...collectionBookKeys], priorConnections: [], priorAuthoritySnapshotHash: hashCanonical([]) };
    throw error;
  }
  return loadRelevantPriorConnections(workspaceRoot, collectionBookKeys);
}

async function prepareConnectionCandidateArtifact(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
  budgets: { readonly maxStageInputBytes: number; readonly maxTotalInputBytes: number },
  priorInputBytes: number,
): Promise<ReturnType<typeof generateConnectionCandidates>> {
  const root = resolve(workspaceRoot);
  const collectionPath = join(root, run.curationRoot, "collections", run.targetRouteKey, "collection.yaml");
  const collection = collectionCurationSchema.parse(parseYaml(await readFile(collectionPath, "utf8")));
  const maps = await readBookMapsForKeys(root, run, collection.bookKeys);
  const documents = deriveThemeDocuments([...maps.values()]);
  const generated = generateConnectionCandidates({
    documents,
    priorInputBytes: priorInputBytes + Buffer.byteLength(canonicalJsonFile(documents), "utf8"),
    maxStageInputBytes: budgets.maxStageInputBytes,
    maxTotalInputBytes: budgets.maxTotalInputBytes,
  });
  await writeDerivedThemeDocuments(root, run.runId, generated.documents);
  const relativePath = connectionCandidatesRelativePath(run.runId);
  const absolutePath = join(root, relativePath);
  const encoded = encodeConnectionCandidateArtifact({
    mode: generated.mode,
    documents: generated.documents,
    candidates: generated.candidates,
    crossBookThemePairCount: generated.receipt.crossBookThemePairCount,
    priorInputBytes,
    stageInputBudgetBytes: budgets.maxStageInputBytes,
    totalInputBudgetBytes: budgets.maxTotalInputBytes,
    agentSupplementCount: generated.receipt.agentSupplementCount,
  });
  const contents = encoded.contents!;
  if (encoded.totalInputBytes > budgets.maxStageInputBytes || encoded.totalInputBytes > budgets.maxTotalInputBytes) {
    throw new ConnectionThemePairBudgetExceededError({
      mode: generated.mode,
      crossBookThemePairCount: generated.receipt.crossBookThemePairCount,
      candidateCount: generated.candidates.length,
      encodedInputBytes: encoded.encodedInputBytes,
      totalInputBytes: encoded.totalInputBytes,
      stageInputBudgetBytes: budgets.maxStageInputBytes,
      totalInputBudgetBytes: budgets.maxTotalInputBytes,
    });
  }
  await assertNoSymlinkAncestors(root, relativePath);
  await mkdir(dirname(absolutePath), { recursive: true, mode: 0o700 });
  let existing: string | null = null;
  try {
    existing = await readFile(absolutePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (existing !== null && existing !== contents) {
    throw new Error(`connection-candidates.json 已存在且内容不同：${relativePath}`);
  }
  if (existing === null) {
    try {
      await writeNewRegularFile(root, relativePath, contents);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await assertNoSymlinkAncestors(root, relativePath);
      existing = await readFile(absolutePath, "utf8");
      if (existing !== contents) throw new Error(`connection-candidates.json 已存在且内容不同：${relativePath}`, { cause: error });
    }
  }
  await assertNoSymlinkAncestors(root, relativePath);
  return encoded.artifact ?? generated;
}

function digestUnitRefs(bookKey: string, digest: ReturnType<typeof chapterDigestCurationSchema.parse>): string[] {
  return [
    ...digest.concepts.map((unit) => `${bookKey}/${digest.chapterKey}/${unit.key}`),
    ...digest.methods.map((unit) => `${bookKey}/${digest.chapterKey}/${unit.key}`),
    ...digest.mechanisms.map((unit) => `${bookKey}/${digest.chapterKey}/${unit.key}`),
    ...digest.conditions.map((unit) => `${bookKey}/${digest.chapterKey}/${unit.key}`),
    ...digest.limitations.map((unit) => `${bookKey}/${digest.chapterKey}/${unit.key}`),
    ...digest.methods.flatMap((method) => method.limitations.map((unit) => `${bookKey}/${digest.chapterKey}/${method.key}/${unit.key}`)),
  ];
}

function digestCoreUnitRefs(bookKey: string, digest: ReturnType<typeof chapterDigestCurationSchema.parse>): string[] {
  return [
    ...digest.concepts.map((unit) => `${bookKey}/${digest.chapterKey}/${unit.key}`),
    ...digest.methods.map((unit) => `${bookKey}/${digest.chapterKey}/${unit.key}`),
    ...digest.mechanisms.map((unit) => `${bookKey}/${digest.chapterKey}/${unit.key}`),
  ];
}

async function validateStageSemantics(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
  stage: AgentStage,
  profile: "quick" | "standard" | "deep",
  stages: readonly AgentStage[],
  expectedCandidateHash?: string,
  maxOutputBytes = Number.POSITIVE_INFINITY,
  confirmAnchorLabelsByBook: ReadonlyMap<string, readonly string[]> = new Map(),
): Promise<void> {
  const root = resolve(workspaceRoot);
  const privateRoot = join(root, `.work/collections/${run.runId}/agent-curation/candidates`);
  if (stage === "chapter-digests") {
    if (run.affectedChapters.length > 0) await validateChapterCompletions(root, run.runId);
    return;
  }
  if (stage === "book-maps") {
    const affectedBookKeys = new Set(run.affectedBookKeys);
    for (const bookKey of confirmAnchorLabelsByBook.keys()) {
      if (!affectedBookKeys.has(bookKey)) {
        throw new Error(`anchor confirmation 指向非 affected book：${bookKey}`);
      }
    }
    const files = (await readJsonFiles(join(privateRoot, "promotion-assessments"))).map((raw) => promotionAssessmentFileSchema.parse(raw));
    const byBook = new Map(files.map((file) => [file.bookKey, file]));
    const maps = await readBookMaps(root, run);
    for (const bookKey of run.affectedBookKeys) {
      const file = byBook.get(bookKey);
      if (!file) throw new Error(`缺少 ${bookKey} 的 promotion assessment file`);
      const digestDir = join(root, run.curationRoot, "books", bookKey, "chapter-digests");
      const digestNames = (await readdir(digestDir)).filter((name) => name.endsWith(".yaml")).sort();
      const refs: string[] = [];
      const coreRefs: string[] = [];
      for (const name of digestNames) {
        const digest = chapterDigestCurationSchema.parse(parseYaml(await readFile(join(digestDir, name), "utf8")));
        refs.push(...digestUnitRefs(bookKey, digest));
        coreRefs.push(...digestCoreUnitRefs(bookKey, digest));
      }
      const result = validateBookMapAssessments({ profile, bookKeys: [bookKey], digestCandidateRefs: refs, coreCandidateRefs: coreRefs, assessments: file.assessments });
      const itemRefs = new Set((maps.get(bookKey)?.items ?? []).map((item) => `${bookKey}/${item.key}`));
      for (const assessment of result.selected) {
        const finalRef = assessment.targetNodeRef ?? assessment.proposedNodeRef;
        if (!finalRef || !itemRefs.has(finalRef)) throw new Error(`promotion mapping 未解析到最终 Book Map 节点：${assessment.candidateRef}`);
      }
    }
    if (byBook.size !== run.affectedBookKeys.length) throw new Error("promotion assessment 文件集合与 affectedBookKeys 不一致");
    const assessmentPath = join(privateRoot, "theme-summary-assessments.json");
    const themeAssessment = themeSummaryAssessmentFileSchema.parse(JSON.parse(await readFile(assessmentPath, "utf8")));
    if (themeAssessment.runId !== run.runId) throw new Error("theme summary assessment 未绑定当前 run");
    const curationRequest = await requestForRun(root, run);
    if (themeAssessment.requestHash !== curationRequest.requestHash) throw new Error("theme summary assessment 未绑定当前 curation request");
    validateThemeSummaryAssessments({ affectedBookMaps: maps, assessment: themeAssessment });
    assertBookMapRetrievalQuality(maps);
    const preparedAnchorLocks: Array<{ bookKey: string; lock: Awaited<ReturnType<typeof computeAnchorLockCandidate>>["lock"] }> = [];
    if (run.chapterAnalysisRoot !== null) {
      for (const bookKey of run.affectedBookKeys) {
        const candidate = await computeAnchorLockCandidate({
          workspaceRoot: root,
          bookKey,
          compiledRoot: join(root, run.candidateRoot),
          bookMapCurationRoot: join(root, run.curationRoot),
          getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
          confirmLabels: confirmAnchorLabelsByBook.get(bookKey) ?? [],
        });
        if (candidate.isolatedLabels.length > 0) {
          throw new Error(`${bookKey} 的锚点仍需人工复核：${candidate.isolatedLabels.join(", ")}`);
        }
        preparedAnchorLocks.push({ bookKey, lock: candidate.lock });
      }
    }
    await finalizePromotions(root, run.runId, run.curationRoot, run.targetRouteKey, run.affectedBookKeys);
    if (run.chapterAnalysisRoot !== null) {
      for (const prepared of preparedAnchorLocks) {
        const lockPath = join(root, run.curationRoot, "books", prepared.bookKey, "anchors.lock.json");
        await mkdir(dirname(lockPath), { recursive: true });
        await writeFile(lockPath, canonicalJsonFile(prepared.lock), { encoding: "utf8", mode: 0o600 });
      }
      await finalizeChapterDigestLocks(root, run.runId);
    }
    return;
  }
  if (stage === "connections") {
    const collection = collectionCurationSchema.parse(parseYaml(await readFile(join(root, run.curationRoot, "collections", run.targetRouteKey, "collection.yaml"), "utf8")));
    const candidateSet = connectionCandidateSetSchema.parse(JSON.parse(await readFile(join(root, connectionCandidatesRelativePath(run.runId)), "utf8")));
    const deterministicCandidateSetHash = hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey));
    const artifactPath = join(root, connectionDispositionRelativePath(run.runId));
    const artifact = connectionDispositionArtifactSchema.parse(parseBoundedConnectionDispositionArtifactJson(await readFile(artifactPath, "utf8")));
    if (artifact.mode !== candidateSet.mode) throw new Error("connection disposition mode 与 Compiler candidate mode 不一致");
    if (artifact.deterministicCandidateSetHash !== deterministicCandidateSetHash) throw new Error("connection disposition 未绑定确定性候选集合");
    const candidates = mergeConnectionSupplements(candidateSet.candidates, artifact.agentSupplementThemePairs, candidateSet.documents);
    const prior = await readRelevantPriorConnectionsForRun(root, collection.bookKeys);
    const connections = connectionsSchema.parse(parseYaml(await readFile(join(root, run.curationRoot, "collections", run.targetRouteKey, "connections.yaml"), "utf8")));
    const receipt = buildConnectionDispositionReceipt({
      candidates,
      mode: artifact.mode,
      deterministicCandidateSetHash,
      agentSupplementThemePairs: artifact.agentSupplementThemePairs,
      priorConnections: prior.priorConnections,
      priorAuthoritySnapshotHash: prior.priorAuthoritySnapshotHash,
      dispositions: artifact.dispositions,
      acceptedConnections: connections.connections,
    });
    assertConnectionDispositionReceiptHash(receipt);
    assertConnectionDispositionPriorAuthoritySnapshot(receipt, prior.priorAuthoritySnapshotHash);
    const receiptContents = canonicalJsonFile(receipt);
    const connectionsPath = join(root, run.curationRoot, "collections", run.targetRouteKey, "connections.yaml");
    const connectionsInfo = await lstat(connectionsPath);
    if (connectionsInfo.isSymbolicLink() || !connectionsInfo.isFile()) throw new Error("connections.yaml 必须是普通文件");
    const finalOutputBytes = Buffer.byteLength(receiptContents, "utf8") + connectionsInfo.size;
    if (finalOutputBytes > maxOutputBytes) throw new Error(`connections 最终输出 ${finalOutputBytes} bytes 超过已确认上限 ${maxOutputBytes}`);
    await rewriteRegularFile(root, connectionDispositionRelativePath(run.runId), receiptContents);
    return;
  }
  if (stage === "presentations" || stage === "guides") {
    const loaded = await loadViews(dirname(join(root, run.curationRoot)), run.targetRouteKey);
    if (loaded.sourceFiles.length === 0) throw new Error(`${stage} 必须产生至少一个严格可解析的 view 文件`);
    return;
  }
  const review = qualityReviewSchema.parse(JSON.parse(await readFile(join(privateRoot, "quality-review.json"), "utf8")));
  if (stages.includes("book-maps")) {
    const maps = await readBookMaps(root, run);
    const assessment = themeSummaryAssessmentFileSchema.parse(JSON.parse(await readFile(join(privateRoot, "theme-summary-assessments.json"), "utf8")));
    if (assessment.runId !== run.runId) throw new Error("theme summary assessment 未绑定当前 run");
    const curationRequest = await requestForRun(root, run);
    if (assessment.requestHash !== curationRequest.requestHash) throw new Error("theme summary assessment 未绑定当前 curation request");
    validateThemeSummaryAssessments({ affectedBookMaps: maps, assessment });
  }
  const facts = computeQualityFacts(await collectQualityInputs({
    mode: "stage_candidate",
    workspaceRoot: root,
    runCurationRoot: run.curationRoot,
    runRoot: `.work/collections/${run.runId}`,
    routeKey: run.targetRouteKey,
    profile,
  }));
  validateQualityReview(review, profile, facts);
}

export async function inspectAgentCuration(workspaceRoot: string, runId: string): Promise<Record<string, unknown>> {
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_curation") return { runId, status: run.status, nextAction: run.nextAction, requestPath: run.requestPath, runHash: hash };
  let progress: AgentCurationProgress | null = null;
  try { progress = await readAgentProgress(workspaceRoot, runId); } catch { /* no stage prepared yet */ }
  const request = await requestForRun(workspaceRoot, run);
  return { runId, status: run.status, nextAction: run.nextAction, requestPath: run.requestPath, targetRouteKey: run.targetRouteKey, runHash: hash, profile: request.curationProfile, currentStage: progress ? progress.requiredStages[progress.currentStageIndex] ?? null : null, requiredStages: progress?.requiredStages ?? request.requiredStages, allowedRoot: `.work/collections/${run.runId}` };
}

export async function prepareAgentStage(workspaceRoot: string, runId: string, stage: AgentStage): Promise<AgentStageRequest> {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_curation") throw new Error(`run 当前状态不是 awaiting_curation：${run.status}`);
  const curationRequest = await requestForRun(workspaceRoot, run);
  const stages = curationRequest.requiredStages;
  const index = stages.indexOf(stage);
  if (index < 0) throw new Error(`stage 不在当前 request-bound plan：${stage}`);
  let progress: AgentCurationProgress | null = null;
  try { progress = await readAgentProgress(workspaceRoot, runId); } catch { /* first prepare */ }
  const requestHash = curationRequest.requestHash;
  if (!progress) {
    const currentProfile = await profileForRun(workspaceRoot, run);
    if (currentProfile !== curationRequest.curationProfile) throw new Error("candidate curation profile 与 request 不一致");
    const currentLock = parseCurationLock(await readFile(join(resolve(workspaceRoot), run.curationRoot, "collections", run.targetRouteKey, "curation.lock.json"), "utf8"));
    if (currentLock.descriptor.fingerprint !== curationRequest.curationDescriptorFingerprint) throw new Error("candidate curation descriptor 与 request 不一致");
    const initial: AgentCurationProgress = { schemaVersion: 1, runId, requestHash, profile: curationRequest.curationProfile, requiredStages: [...stages], currentStageIndex: 0, completedStageHashes: [], revision: 0, previousHash: null };
    await writeAgentProgress(workspaceRoot, initial);
    progress = initial;
  }
  if (progress.requestHash !== requestHash) throw new Error("workflow run 已变化，Agent stage request 过期");
  if (progress.currentStageIndex !== index) {
    if (progress.currentStageIndex > index) return JSON.parse(await readFile(stageRequestPath(workspaceRoot, runId, stage), "utf8")) as AgentStageRequest;
    throw new Error(`必须按顺序准备 stage：当前是 ${stages[progress.currentStageIndex] ?? "complete"}`);
  }
  const roots = stageRoots(run, stage);
  const transferManifest = await curationTransferForRun(workspaceRoot, run);
  const stageBudget = transferManifest.stages.find((entry) => entry.stage === stage);
  if (stage !== "chapter-digests" && !stageBudget) throw new Error(`curationTransferManifest 未授权 stage：${stage}`);
  let input = await snapshotInputFiles(workspaceRoot, roots.inputs, stage === "chapter-digests" ? [] : roots.outputs);
  if (stage === "connections" && stageBudget) {
    const priorInput = await snapshotInputFiles(workspaceRoot, roots.inputs, [
      ...roots.outputs,
      derivedThemeDocumentsRelativePath(run.runId),
      connectionCandidatesRelativePath(run.runId),
    ]);
    const generated = await prepareConnectionCandidateArtifact(workspaceRoot, run, {
      maxStageInputBytes: stageBudget.maxInputBytes,
      maxTotalInputBytes: transferManifest.totals.maxInputBytes,
    }, priorInput.bytes);
    input = await snapshotInputFiles(workspaceRoot, roots.inputs, roots.outputs);
    if (input.bytes > stageBudget.maxInputBytes) {
      throw new ConnectionThemePairBudgetExceededError({
        mode: generated.mode,
        crossBookThemePairCount: generated.receipt.crossBookThemePairCount,
        candidateCount: generated.candidates.length,
        encodedInputBytes: input.bytes,
        totalInputBytes: input.bytes,
        stageInputBudgetBytes: stageBudget.maxInputBytes,
        totalInputBudgetBytes: transferManifest.totals.maxInputBytes,
      });
    }
  }
  if (stage === "quality-review") {
    const facts = qualityFactsSchema.parse(computeQualityFacts(await collectQualityInputs({
      mode: "stage_candidate",
      workspaceRoot,
      runCurationRoot: run.curationRoot,
      runRoot: `.work/collections/${run.runId}`,
      routeKey: run.targetRouteKey,
      profile: progress.profile,
    })));
    const factsPath = join(resolve(workspaceRoot), `.work/collections/${runId}/agent-curation/requests/quality-facts.json`);
    await mkdir(dirname(factsPath), { recursive: true, mode: 0o700 });
    await writeFile(factsPath, canonicalJsonFile(facts), { encoding: "utf8", mode: 0o600 });
    input = await snapshotInputFiles(workspaceRoot, roots.inputs, roots.outputs);
  }
  if (stageBudget && input.bytes > stageBudget.maxInputBytes) throw new Error(`${stage} 实际输入 ${input.bytes} bytes 超过确认上限 ${stageBudget.maxInputBytes}`);
  if (stage === "chapter-digests" && transferManifest.upstreamOutputCeilings.length !== 1) throw new Error("chapter-digests 缺少确认的 upstream output ceiling");
  const request = buildAgentStageRequest({ runId, requestHash, profile: progress.profile, stage, stageIndex: stageIndex(stage), allowedRoot: `.work/collections/${run.runId}`, declaredInputs: input.paths, declaredOutputs: roots.outputs.sort(), inputBytes: input.bytes, inputHash: input.hash, confirmedTransferManifestHash: transferManifest.manifestHash, execution: executionForRun(run) });
  const path = stageRequestPath(workspaceRoot, runId, stage);
  await mkdir(join(resolve(workspaceRoot), `.work/collections/${runId}/agent-curation/requests`), { recursive: true, mode: 0o700 });
  try {
    const existing = JSON.parse(await readFile(path, "utf8")) as AgentStageRequest;
    if (hashAgentStageRequest(existing) !== hashAgentStageRequest(request)) throw new Error("相同 stage 的既有 request 内容不同");
    return existing;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await writeFile(path, canonicalJsonFile(request), { mode: 0o600 });
  return request;
}

export async function validateAgentStage(
  workspaceRoot: string,
  runId: string,
  stage: AgentStage,
  completionPath?: string,
  confirmAnchorLabelsByBook: ReadonlyMap<string, readonly string[]> = new Map(),
): Promise<AgentCurationProgress> {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_curation") throw new Error(`run 当前状态不是 awaiting_curation：${run.status}`);
  const progress = await readAgentProgress(workspaceRoot, runId);
  const curationRequest = await requestForRun(workspaceRoot, run);
  if (progress.requestHash !== curationRequest.requestHash) throw new Error("curation request 已变化，Agent stage completion 过期");
  const request = agentStageRequestSchema.parse(JSON.parse(await readFile(stageRequestPath(workspaceRoot, runId, stage), "utf8")));
  const completionAbsolutePath = resolve(workspaceRoot, completionPath ?? `.work/collections/${runId}/agent-curation/completions/${stage}.json`);
  if (!pathInside(resolve(workspaceRoot, `.work/collections/${runId}/agent-curation/completions`), completionAbsolutePath)) {
    throw new Error("stage completion 路径必须位于当前 run 的私有 completions 目录");
  }
  const completion = agentStageCompletionSchema.parse(JSON.parse(await readFile(completionAbsolutePath, "utf8")));
  if (completion.runId !== runId || completion.stage !== stage || completion.stageIndex !== request.stageIndex || completion.requestHash !== request.requestHash || completion.confirmedTransferManifestHash !== request.confirmedTransferManifestHash) throw new Error("stage completion 与当前 request/progress 不匹配");
  if (completion.execution.mode !== request.execution.mode || completion.execution.provider !== request.execution.provider || completion.execution.model !== request.execution.model) throw new Error("stage completion execution 与 request 不匹配");
  const roots = stageRoots(run, stage);
  const input = await snapshotInputFiles(workspaceRoot, roots.inputs, stage === "chapter-digests" ? [] : roots.outputs);
  const transferManifest = await curationTransferForRun(workspaceRoot, run);
  if (request.confirmedTransferManifestHash !== transferManifest.manifestHash) throw new Error("stage request 未绑定当前 curationTransferManifest");
  const stageBudget = transferManifest.stages.find((entry) => entry.stage === stage);
  if (stageBudget && input.bytes > stageBudget.maxInputBytes) throw new Error(`${stage} 实际输入超过已确认上限`);
  if (input.bytes !== request.inputBytes || input.hash !== request.inputHash || completion.actualInputBytes !== input.bytes || completion.actualInputHash !== input.hash) {
    throw new Error("stage input 在 prepare 与 completion 之间发生变化或 completion 未绑定真实输入");
  }
  await assertCompletionOutputs(workspaceRoot, run, request, completion, stageBudget?.maxOutputBytes ?? Number.POSITIVE_INFINITY);
  await validateStageSemantics(workspaceRoot, run, stage, progress.profile, progress.requiredStages, request.inputHash, stageBudget?.maxOutputBytes, confirmAnchorLabelsByBook);
  const completionHash = hashCanonical(completion);
  const next: AgentCurationProgress = { ...progress, currentStageIndex: progress.currentStageIndex + 1, completedStageHashes: [...progress.completedStageHashes, { stage, completionHash }], revision: progress.revision + 1, previousHash: hashAgentProgress(progress) };
  await writeAgentProgress(workspaceRoot, next, { expectedRevision: progress.revision, expectedPreviousHash: hashAgentProgress(progress) });
  return next;
}

export async function completeAgentCuration(workspaceRoot: string, runId: string, options: { readonly clock?: () => string } = {}): Promise<Record<string, unknown>> {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_curation") throw new Error(`run 当前状态不是 awaiting_curation：${run.status}`);
  const progress = await readAgentProgress(workspaceRoot, runId);
  if (progress.currentStageIndex !== progress.requiredStages.length) throw new Error("所有 request-bound stages 尚未完成");
  const currentProfile = await profileForRun(workspaceRoot, run);
  if (currentProfile !== progress.profile) throw new Error("candidate curation profile 与 request-bound progress 不一致");
  await assertCandidateMatchesGenerationDecision(workspaceRoot, run);
  const baselineRaw = await readFile(join(resolve(workspaceRoot), `.work/collections/${runId}/curation-baseline.json`), "utf8");
  const baseline = parseAndVerifyCurationBaseline(baselineRaw, run.curationBaselineHash);
  if (!baseline[`collections/${run.targetRouteKey}/curation.lock.json`]) throw new Error("curation baseline 未绑定 Compiler-owned curation.lock.json");
  const lock = parseCurationLock(await readFile(join(resolve(workspaceRoot), run.curationRoot, "collections", run.targetRouteKey, "curation.lock.json"), "utf8"));
  if (lock.descriptor.profile !== progress.profile) throw new Error("final curation lock profile 与 request 不一致");
  if (progress.requiredStages.includes("book-maps")) {
    const collection = collectionCurationSchema.parse(parseYaml(await readFile(
      join(resolve(workspaceRoot), run.curationRoot, "collections", run.targetRouteKey, "collection.yaml"),
      "utf8",
    )));
    const currentBookKeys = new Set(collection.bookKeys);
    const expectedCommitmentBookKeys = run.affectedBookKeys.filter((bookKey) => currentBookKeys.has(bookKey)).sort();
    const actualCommitmentBookKeys = lock.promotionCommitments.map((entry) => entry.bookKey).sort();
    if (JSON.stringify(actualCommitmentBookKeys) !== JSON.stringify(expectedCommitmentBookKeys)) {
      throw new Error("final curation lock 缺少 promotion commitments");
    }
    for (const bookKey of run.affectedBookKeys) {
      const receipt = parsePromotionFinalizationReceipt(await readFile(join(resolve(workspaceRoot), `.work/collections/${runId}/agent-curation/candidates/promotion-finalizations/${bookKey}.json`), "utf8"));
      const assessmentRoot = join(resolve(workspaceRoot), `.work/collections/${runId}/agent-curation/candidates/promotion-assessments`);
      const assessmentNames = (await readdir(assessmentRoot)).filter((name) => name.endsWith(".json")).sort();
      const assessmentFiles = await Promise.all(assessmentNames.map(async (name) =>
        promotionAssessmentFileSchema.parse(JSON.parse(await readFile(join(assessmentRoot, name), "utf8"))),
      ));
      const assessment = assessmentFiles.find((entry) => entry.bookKey === bookKey);
      if (!assessment) throw new Error(`promotion finalization 缺少 assessment：${bookKey}`);
      const candidateBookRoot = join(resolve(workspaceRoot), run.curationRoot, "books", bookKey);
      const authorityBookRoot = join(resolve(workspaceRoot), "curation/books", bookKey);
      const bookMap = bookMapSchema.parse(parseYaml(await readFile(
        join(candidateBookRoot, "book-map.yaml"),
        "utf8",
      ).catch((error: NodeJS.ErrnoException) =>
        error.code === "ENOENT" ? readFile(join(authorityBookRoot, "book-map.yaml"), "utf8") : Promise.reject(error),
      )));
      const candidateDigestRoot = join(candidateBookRoot, "chapter-digests");
      const authorityDigestRoot = join(authorityBookRoot, "chapter-digests");
      const digestRoot = await readdir(candidateDigestRoot)
        .then(() => candidateDigestRoot)
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") return Promise.reject(error);
          return readdir(authorityDigestRoot)
            .then(() => authorityDigestRoot)
            .catch((authorityError: NodeJS.ErrnoException) =>
              authorityError.code === "ENOENT" ? null : Promise.reject(authorityError),
            );
        });
      const digestNames = digestRoot === null
        ? []
        : (await readdir(digestRoot)).filter((name) => name.endsWith(".yaml")).sort();
      const digests = await Promise.all(digestNames.map(async (name) => chapterDigestCurationSchema.parse(parseYaml(
        await readFile(join(digestRoot!, name), "utf8"),
      ))));
      const sourceDigests = await loadPromotionFinalizationSourceDigests(
        join(resolve(workspaceRoot), `.work/collections/${runId}`),
        bookKey,
      );
      assertPromotionFinalizationReceiptBindings(receipt, assessment, bookMap, sourceDigests, digests);
    }
    for (const commitment of lock.promotionCommitments) {
      const receipt = parsePromotionFinalizationReceipt(await readFile(join(resolve(workspaceRoot), `.work/collections/${runId}/agent-curation/candidates/promotion-finalizations/${commitment.bookKey}.json`), "utf8"));
      if (receipt.receiptHash !== commitment.finalizationReceiptHash || receipt.assessmentSetHash !== commitment.assessmentSetHash || receipt.bookMapHash !== commitment.bookMapHash || receipt.digestSetHash !== commitment.digestSetHash) {
        throw new Error(`curation lock commitment 与 finalization receipt 不一致：${commitment.bookKey}`);
      }
    }
  }
  const completePath = join(resolve(workspaceRoot), `.work/collections/${runId}/curation-complete.json`);
  const submission = curationCompleteSubmissionSchema.parse(JSON.parse(await readFile(completePath, "utf8")));
  const compilerModified = progress.requiredStages.includes("book-maps")
    ? [`collections/${run.targetRouteKey}/curation.lock.json`]
    : [];
  if (progress.requiredStages.includes("book-maps")) {
    for (const bookKey of run.affectedBookKeys) {
      const relativePath = `books/${bookKey}/chapter-digests.lock.json`;
      try {
        const info = await lstat(join(resolve(workspaceRoot), run.curationRoot, relativePath));
        if (info.isFile() && !info.isSymbolicLink()) compilerModified.push(relativePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }
  const modifiedFiles = [...new Set([...submission.modifiedFiles, ...compilerModified])].sort();
  await writeFile(completePath, canonicalJsonFile({
    ...submission,
    modifiedFiles,
    candidateCurationHash: hashCurationTreeSnapshot(await snapshotCurationTree(join(resolve(workspaceRoot), run.curationRoot))),
  }), { encoding: "utf8", mode: 0o600 });
  const advanced = await completeCurationHandoff(workspaceRoot, runId, options);
  return { runId, status: advanced.status, nextAction: "resume_workflow", workflowNextAction: advanced.nextAction, requestPath: null, requiredStages: progress.requiredStages, progressRevision: progress.revision };
}

/** Re-verifies the durable request-bound progress used as Gate 7's publication prerequisite. */
export async function assertAgentCurationGatePassed(workspaceRoot: string, runId: string): Promise<void> {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "ready_to_publish" && run.status !== "published") throw new Error("Gate 7 只能授权 ready_to_publish/published run");
  const progress = await readAgentProgress(workspaceRoot, runId);
  if (progress.currentStageIndex !== progress.requiredStages.length) throw new Error("Gate 7 Agent stages 尚未全部完成");
  if (!progress.requiredStages.includes("quality-review")) throw new Error("Gate 7 缺少 quality-review stage");
  const qualityPath = join(resolve(workspaceRoot), `.work/collections/${runId}/agent-curation/candidates/quality-review.json`);
  const quality = qualityReviewSchema.parse(JSON.parse(await readFile(qualityPath, "utf8")));
  const qualityRequest = agentStageRequestSchema.parse(JSON.parse(await readFile(stageRequestPath(workspaceRoot, runId, "quality-review"), "utf8")));
  const curationRequestPath = join(resolve(workspaceRoot), `.work/collections/${runId}/curation-request.json`);
  const curationRequest = parseAndVerifyCurationRequest(await readFile(curationRequestPath, "utf8"), progress.requestHash);
  const roots = stageRoots({
    runId,
    targetRouteKey: run.targetRouteKey,
    curationRoot: curationRequest.candidateCurationRoot,
    chapterAnalysisRoot: curationRequest.chapterAnalysisRoot,
    affectedBookKeys: curationRequest.affectedBookKeys,
  }, "quality-review");
  const currentInput = await snapshotInputFiles(workspaceRoot, roots.inputs, roots.outputs);
  if (currentInput.hash !== qualityRequest.inputHash || currentInput.bytes !== qualityRequest.inputBytes) throw new Error("Gate 7 quality review 后 candidate 已漂移");
  if (run.status === "published") {
    const candidatePrefix = `${curationRequest.candidateCurationRoot}/`;
    for (const candidatePath of qualityRequest.declaredInputs.filter((path) => path.startsWith(candidatePrefix))) {
      const authorityPath = `curation/${candidatePath.slice(candidatePrefix.length)}`;
      const [candidateFile, authorityFile] = await Promise.all([
        sha256File(resolve(workspaceRoot, candidatePath)),
        sha256File(resolve(workspaceRoot, authorityPath)),
      ]).catch((error: unknown) => {
        throw new Error(`Gate 7 published authority 缺少或无法读取 quality-bound 文件：${authorityPath}`, { cause: error });
      });
      if (candidateFile.sha256 !== authorityFile.sha256 || candidateFile.bytes !== authorityFile.bytes) {
        throw new Error(`Gate 7 published authority 已偏离 quality-bound candidate：${authorityPath}`);
      }
    }
  }
  const facts = computeQualityFacts(await collectQualityInputs({
    mode: "stage_candidate",
    workspaceRoot,
    runCurationRoot: curationRequest.candidateCurationRoot,
    runRoot: `.work/collections/${runId}`,
    routeKey: run.targetRouteKey,
    profile: progress.profile,
  }));
  validateQualityReview(quality, progress.profile, facts);
}
