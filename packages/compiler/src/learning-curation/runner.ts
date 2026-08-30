import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bookKnowledgeSchema, type CollectionLearningSynthesis, type WorkflowRun } from "@bkg/schema";
import { z } from "zod";
import { canonicalJsonFile } from "../canonical-json.js";
import { containedJoin } from "../collection-storage/paths.js";
import { hashCanonical } from "../fingerprint.js";
import { hashPromptBundle } from "../prompt-bundle.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { deriveNodeId } from "../ids.js";
import { initializePlanBIdentityLedger, advancePlanBIdentityLedger } from "../collection-synthesis/identity-ledger.js";
import { listActiveCollectionContexts } from "../collection-storage/active-collection.js";
import { buildLearningCollection, readPlanBIdentityLedgerFromActiveContext } from "../runtime/learning-build.js";
import { casAdvanceRun, readRun } from "../workflow/run-store.js";
import {
  bookKnowledgeContractFingerprint,
  bookKnowledgeGenerationContractSchema,
  type BookKnowledgeGenerationContract,
} from "../book-knowledge/contract.js";
import {
  collectionSynthesisContractFingerprint,
  collectionSynthesisGenerationContractSchema,
  type CollectionSynthesisGenerationContract,
} from "../collection-synthesis/contract.js";
import { createSemanticLibraryStore } from "../semantic-library/store.js";
import { LIBRARY_BOOK_KNOWLEDGE_DIR } from "../paths.js";
import {
  completeBookKnowledgeAgentRequest, completeCollectionSynthesisAgentRequest,
  prepareBookKnowledgeAgentRequest, prepareCollectionSynthesisAgentRequest,
} from "./handoff.js";
import { readLearningManifest } from "./workflow.js";

const contractsFileSchema = z.object({
  book: bookKnowledgeGenerationContractSchema,
  synthesis: collectionSynthesisGenerationContractSchema,
}).strict();
type ContractsFile = { book: BookKnowledgeGenerationContract; synthesis: CollectionSynthesisGenerationContract };
const now = () => new Date().toISOString();
function baseFields(run: WorkflowRun) { return {
  schemaVersion: run.schemaVersion, runId: run.runId, operation: run.operation, revision: run.revision,
  previousHash: run.previousHash, createdAt: run.createdAt, updatedAt: run.updatedAt,
  targetCollectionId: run.targetCollectionId, targetRouteKey: run.targetRouteKey, predecessor: run.predecessor ?? null,
  candidateRoot: run.candidateRoot, inputSnapshot: run.inputSnapshot, changeSetHash: run.changeSetHash,
  curationScope: run.curationScope, guideRecurationAuthoritySnapshotHash: run.guideRecurationAuthoritySnapshotHash,
  bookKeyAssignment: run.bookKeyAssignment, removalDecision: run.removalDecision,
  skillConflictChoice: run.skillConflictChoice, generationDecision: run.generationDecision,
}; }

function contracts(workspaceRoot: string, provider: string, model: string): ContractsFile {
  const bookPrompt = hashPromptBundle(join(workspaceRoot, ".agents/skills/curate-book-collection/references/book-knowledge.md"));
  const synthesisPrompt = hashPromptBundle(join(workspaceRoot, ".agents/skills/curate-book-collection/references/learning-synthesis.md"));
  const common = { provider, model, generationParameters: { temperature: 0.2, seed: null, maxOutputTokens: 32_000 },
    implementationVersion: "1.0.0", evidenceContractVersion: "1.0.0", outputLanguage: "zh-CN", normalizationRules: "nfc-v1" };
  return {
    book: { schemaVersion: 1, promptBundleHashes: { digest: bookPrompt, node: bookPrompt, relation: bookPrompt }, ...common,
      budget: { maxNodesPerBook: 100, chapterDigestCoverageRatio: 1 } },
    synthesis: { schemaVersion: 1, promptBundleHashes: { synthesis: synthesisPrompt, review: synthesisPrompt }, ...common,
      budget: { maxThemes: 48, maxCrossBookRelations: 120, maxViewsPerKind: 16, coveragePolicy: "complete_with_deterministic_fallback" } },
  };
}

async function bindContracts(workspaceRoot: string, learningRoot: string, value: ContractsFile): Promise<ContractsFile> {
  const parsed = contractsFileSchema.parse(value);
  const path = containedJoin(workspaceRoot, `${learningRoot}/contracts.json`);
  const contents = canonicalJsonFile(parsed);
  try {
    await writeFile(path, contents, { encoding: "utf8", flag: "wx" });
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = contractsFileSchema.parse(JSON.parse(await readFile(path, "utf8")) as unknown);
    if (canonicalJsonFile(existing) !== contents) throw new Error("learning_generation_contract_already_bound", { cause: error });
    return existing;
  }
}

export async function prepareLearningAgentWork(workspaceRoot: string, runId: string, provider: string, model: string) {
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_book_knowledge") throw new Error(`prepare_learning_requires_book_stage:${run.status}`);
  const manifest = await readLearningManifest(workspaceRoot, run);
  const generationContracts = await bindContracts(workspaceRoot, run.learningRoot, contracts(workspaceRoot, provider, model));
  const completed = new Map(run.completedBookKnowledge.map((entry) => [entry.bookKey, entry.knowledgeId]));
  const requests: { bookKey: string; requestPath: string; candidatePath: string }[] = [];
  for (const book of manifest.books) {
    if (completed.has(book.bookKey)) continue;
    const prepared = await prepareBookKnowledgeAgentRequest({ workspaceRoot, runId, bookSlug: book.bookKey, title: book.title,
      packageId: book.packageId, packageRoot: join(workspaceRoot, book.packageRoot), contract: generationContracts.book });
    if (prepared.status === "reused") completed.set(book.bookKey, prepared.knowledgeId);
    else requests.push({ bookKey: book.bookKey, requestPath: prepared.requestPath, candidatePath: prepared.candidatePath });
  }
  if (completed.size !== run.completedBookKnowledge.length && requests.length > 0) {
    const advanced = await casAdvanceRun(workspaceRoot, {
      ...baseFields(run), status: "awaiting_book_knowledge", nextAction: "generate_book_knowledge", requestPath: run.requestPath,
      revision: run.revision + 1, previousHash: hash, updatedAt: now(), learningRoot: run.learningRoot,
      learningManifestHash: run.learningManifestHash,
      pendingBookKeys: manifest.books.map((book) => book.bookKey).filter((key) => !completed.has(key)),
      completedBookKnowledge: [...completed].map(([bookKey, knowledgeId]) => ({ bookKey, knowledgeId })).sort((a,b)=>a.bookKey.localeCompare(b.bookKey)),
    });
    if (requests.length) return { status: "needs_input", nextAction: "write_book_knowledge", requests };
    if (advanced.run.status !== "awaiting_book_knowledge") throw new Error("learning_stage_advance_corrupt");
    return advanceToSynthesis(workspaceRoot, advanced.run, advanced.hash, advanced.run.completedBookKnowledge);
  }
  if (requests.length) return { status: "needs_input", nextAction: "write_book_knowledge", requests };
  return advanceToSynthesis(
    workspaceRoot,
    run,
    hash,
    [...completed].map(([bookKey, knowledgeId]) => ({ bookKey, knowledgeId })).sort((a, b) => a.bookKey.localeCompare(b.bookKey)),
  );
}

async function loadContracts(workspaceRoot: string, learningRoot: string): Promise<ContractsFile> {
  return contractsFileSchema.parse(
    JSON.parse(await readFile(containedJoin(workspaceRoot, `${learningRoot}/contracts.json`), "utf8")) as unknown,
  );
}

function manifestEntryFor(
  manifest: Awaited<ReturnType<typeof readLearningManifest>>,
  bookKey: string,
) {
  const entry = manifest.books.find((book) => book.bookKey === bookKey);
  if (!entry) throw new Error(`learning_binding_unknown_book:${bookKey}`);
  return entry;
}

function assertCompleteBindings(
  manifest: Awaited<ReturnType<typeof readLearningManifest>>,
  bindings: readonly { bookKey: string; knowledgeId: string }[],
): void {
  const expected = manifest.books.map((book) => book.bookKey);
  const actual = bindings.map((binding) => binding.bookKey);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("learning_book_bindings_incomplete");
}

export async function completeLearningBook(workspaceRoot: string, runId: string, bookKey: string) {
  const { run, hash } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_book_knowledge") throw new Error(`complete_book_requires_book_stage:${run.status}`);
  if (!run.pendingBookKeys.includes(bookKey)) throw new Error(`book_not_pending:${bookKey}`);
  const manifest = await readLearningManifest(workspaceRoot, run);
  const generationContracts = await loadContracts(workspaceRoot, run.learningRoot);
  const info = manifestEntryFor(manifest, bookKey);
  const prepared = await prepareBookKnowledgeAgentRequest({
    workspaceRoot,
    runId,
    bookSlug: bookKey,
    title: info.title,
    packageId: info.packageId,
    packageRoot: join(workspaceRoot, info.packageRoot),
    contract: generationContracts.book,
  });
  if (prepared.status === "reused") {
    return recordCompletedLearningBook(workspaceRoot, run, hash, bookKey, prepared.knowledgeId);
  }
  const requestPath = prepared.requestPath;
  const result = await completeBookKnowledgeAgentRequest(workspaceRoot, requestPath);
  return recordCompletedLearningBook(workspaceRoot, run, hash, bookKey, result.knowledgeId);
}

async function recordCompletedLearningBook(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_book_knowledge" }>,
  hash: string,
  bookKey: string,
  knowledgeId: string,
) {
  const completed = [...run.completedBookKnowledge, { bookKey, knowledgeId }].sort((a,b)=>a.bookKey.localeCompare(b.bookKey));
  const pending = run.pendingBookKeys.filter((key) => key !== bookKey);
  if (pending.length) {
    const advanced = await casAdvanceRun(workspaceRoot, { ...baseFields(run), status: "awaiting_book_knowledge", nextAction: "generate_book_knowledge",
      requestPath: run.requestPath, revision: run.revision + 1, previousHash: hash, updatedAt: now(), learningRoot: run.learningRoot,
      learningManifestHash: run.learningManifestHash,
      pendingBookKeys: pending, completedBookKnowledge: completed });
    return { status: "needs_input", nextAction: "generate_book_knowledge", run: advanced.run };
  }
  return advanceToSynthesis(workspaceRoot, run, hash, completed);
}

async function advanceToSynthesis(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_book_knowledge" }>,
  hash: string,
  completed: readonly { bookKey: string; knowledgeId: string }[],
) {
  const manifest = await readLearningManifest(workspaceRoot, run);
  assertCompleteBindings(manifest, completed);
  const generationContracts = await loadContracts(workspaceRoot, run.learningRoot);
  const store = createSemanticLibraryStore({ workspaceRoot, libraryRoot: LIBRARY_BOOK_KNOWLEDGE_DIR, idPrefix: "bk" });
  const books = await Promise.all(completed.map(async (binding) => {
    const info = manifestEntryFor(manifest, binding.bookKey);
    const knowledge = bookKnowledgeSchema.parse(await store.readObject(binding.knowledgeId));
    if (knowledge.packageId !== info.packageId) throw new Error(`learning_knowledge_package_mismatch:${binding.bookKey}`);
    return { bookSlug: binding.bookKey, title: info.title, knowledgeId: binding.knowledgeId, knowledge };
  }));
  const prepared = await prepareCollectionSynthesisAgentRequest({ workspaceRoot, runId: run.runId, collectionName: manifest.collectionName,
    ...(manifest.focus ? { focus: manifest.focus } : {}), books, contract: generationContracts.synthesis });
  if (prepared.status === "reused") {
    return finishLearningSynthesis(workspaceRoot, run.runId, prepared.synthesisId, prepared.synthesis, completed);
  }
  const advanced = await casAdvanceRun(workspaceRoot, { ...baseFields(run), status: "awaiting_collection_synthesis",
    nextAction: "generate_collection_synthesis", requestPath: prepared.requestPath, revision: run.revision + 1,
    previousHash: hash, updatedAt: now(), learningRoot: run.learningRoot,
    learningManifestHash: run.learningManifestHash, bookKnowledge: [...completed] });
  return { status: "needs_input", nextAction: "write_collection_synthesis", requestPath: prepared.requestPath, run: advanced.run };
}

export async function completeLearningSynthesis(workspaceRoot: string, runId: string) {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_collection_synthesis") throw new Error(`complete_synthesis_requires_synthesis_stage:${run.status}`);
  const manifest = await readLearningManifest(workspaceRoot, run);
  assertCompleteBindings(manifest, run.bookKnowledge);
  const generationContracts = await loadContracts(workspaceRoot, run.learningRoot);
  const store = createSemanticLibraryStore({ workspaceRoot, libraryRoot: LIBRARY_BOOK_KNOWLEDGE_DIR, idPrefix: "bk" });
  const books = await Promise.all(run.bookKnowledge.map(async (binding) => {
    const info = manifestEntryFor(manifest, binding.bookKey);
    const knowledge = bookKnowledgeSchema.parse(await store.readObject(binding.knowledgeId));
    if (knowledge.packageId !== info.packageId) throw new Error(`learning_knowledge_package_mismatch:${binding.bookKey}`);
    return { bookSlug: binding.bookKey, title: info.title, knowledgeId: binding.knowledgeId, knowledge };
  }));
  const prepared = await prepareCollectionSynthesisAgentRequest({
    workspaceRoot,
    runId,
    collectionName: manifest.collectionName,
    ...(manifest.focus ? { focus: manifest.focus } : {}),
    books,
    contract: generationContracts.synthesis,
  });
  const result = prepared.status === "reused"
    ? prepared
    : await completeCollectionSynthesisAgentRequest(workspaceRoot, prepared.requestPath);
  return finishLearningSynthesis(workspaceRoot, runId, result.synthesisId, result.synthesis);
}

async function finishLearningSynthesis(
  workspaceRoot: string,
  runId: string,
  synthesisId: string,
  synthesis: CollectionLearningSynthesis,
  completedBookKnowledge?: readonly { bookKey: string; knowledgeId: string }[],
) {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_book_knowledge" && run.status !== "awaiting_collection_synthesis") throw new Error(`finish_learning_wrong_stage:${run.status}`);
  const bindings = completedBookKnowledge ??
    (run.status === "awaiting_collection_synthesis" ? run.bookKnowledge : run.completedBookKnowledge);
  const manifest = await readLearningManifest(workspaceRoot, run);
  assertCompleteBindings(manifest, bindings);
  const store = createSemanticLibraryStore({ workspaceRoot, libraryRoot: LIBRARY_BOOK_KNOWLEDGE_DIR, idPrefix: "bk" });
  const books = await Promise.all(bindings.map(async (binding) => {
    const info = manifestEntryFor(manifest, binding.bookKey);
    const knowledge = bookKnowledgeSchema.parse(await store.readObject(binding.knowledgeId));
    if (knowledge.packageId !== info.packageId) throw new Error(`learning_knowledge_package_mismatch:${binding.bookKey}`);
    const loadedBook = await readBookPackageFiles(join(workspaceRoot, info.packageRoot));
    return { book: { bookSlug: info.bookKey, title: info.title, author: info.author, language: info.language,
      knowledgeId: binding.knowledgeId, knowledge, loadedBook }, relativePath: info.relativePath, packageId: info.packageId,
      packageTreeHash: info.packageTreeHash, occurrenceDiagnostics: { occurrenceId: info.occurrenceDiagnostics.occurrenceId,
        path: join(workspaceRoot, info.occurrenceDiagnostics.path) }, sourceReuseDecision: info.sourceReuseDecision };
  }));
  const active = (await listActiveCollectionContexts(workspaceRoot)).find((context) => context.collection.id === run.targetCollectionId);
  const activeBindings = Object.fromEntries(books.flatMap(({ book }) => book.knowledge.nodes.map((node) =>
    [deriveNodeId(book.bookSlug, node.itemKey), { knowledgeId: book.knowledgeId, itemKey: node.itemKey }] as const)));
  const previousLedger = active ? await readPlanBIdentityLedgerFromActiveContext(active) : null;
  const ledger = previousLedger ? advancePlanBIdentityLedger(previousLedger, activeBindings) : initializePlanBIdentityLedger(activeBindings);
  const generationContracts = await loadContracts(workspaceRoot, run.learningRoot);
  const result = await buildLearningCollection({ workspaceRoot, collectionId: run.targetCollectionId, routeKey: manifest.targetRouteKey,
    collectionName: manifest.collectionName, description: synthesis.overview, skillName: manifest.skillName,
    skillOutputPath: manifest.skillOutputPath, sourceInputs: run.inputSnapshot.sourceInputs, books, synthesis,
    expectedPredecessor: run.predecessor ?? null,
    curationFingerprint: hashCanonical({ synthesisId, bookContract: bookKnowledgeContractFingerprint(generationContracts.book),
      synthesisContract: collectionSynthesisContractFingerprint(generationContracts.synthesis) }), planBIdentityLedger: ledger });
  const latest = await readRun(workspaceRoot, runId);
  const advanced = await casAdvanceRun(workspaceRoot, { ...baseFields(latest.run), status: "completed", nextAction: null,
    requestPath: null, revision: latest.run.revision + 1, previousHash: latest.hash, updatedAt: now(),
    completedBuild: { buildId: result.buildId, routeKey: manifest.targetRouteKey } });
  return { status: "completed", nextAction: null, buildId: result.buildId, run: advanced.run };
}

export async function inspectLearningAgentWork(workspaceRoot: string, runId: string) {
  const { run } = await readRun(workspaceRoot, runId);
  return { status: run.status, nextAction: run.nextAction, requestPath: run.requestPath,
    ...(run.status === "awaiting_book_knowledge" ? { pendingBookKeys: run.pendingBookKeys } : {}) };
}
