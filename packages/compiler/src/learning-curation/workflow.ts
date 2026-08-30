import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { listActiveCollectionContexts } from "../collection-storage/active-collection.js";
import { containedJoin } from "../collection-storage/paths.js";
import { occurrenceDiagnosticsPath, readOccurrenceDiagnostics } from "../collection-storage/source-library.js";
import { ingestCandidateBooks } from "../workflow/direct-activation.js";
import { readSourceReuseDecisions } from "../workflow/source-reuse-decisions.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { casAdvanceRun, readRun } from "../workflow/run-store.js";
import {
  occurrenceIdSchema,
  bookSourceReuseDecisionSchema,
  packageIdSchema,
  routeKeySchema,
  semanticKeySchema,
  sha256Schema,
  workspaceRelativePathSchema,
  type GenerationDecision,
  type WorkflowRun,
} from "@bkg/schema";

const learningBookManifestEntrySchema = z.object({
  bookKey: semanticKeySchema,
  title: z.string().min(1),
  author: z.string().min(1),
  language: z.string().min(2),
  relativePath: workspaceRelativePathSchema,
  packageId: packageIdSchema,
  packageTreeHash: sha256Schema,
  packageRoot: workspaceRelativePathSchema,
  occurrenceDiagnostics: z.object({
    occurrenceId: occurrenceIdSchema,
    path: workspaceRelativePathSchema,
  }).strict(),
  sourceReuseDecision: bookSourceReuseDecisionSchema,
}).strict();

export const learningCurationManifestSchema = z.object({
  schemaVersion: z.literal(1),
  collectionName: z.string().min(1),
  focus: z.string().trim().min(1).max(500).nullable().default(null),
  targetRouteKey: routeKeySchema,
  skillName: z.string().min(1),
  skillOutputPath: workspaceRelativePathSchema,
  books: z.array(learningBookManifestEntrySchema).min(1).superRefine((books, context) => {
    const keys = books.map((book) => book.bookKey);
    if (new Set(keys).size !== keys.length || keys.some((key, index) => index > 0 && keys[index - 1]!.localeCompare(key) >= 0)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "learning manifest books 必须按 bookKey 排序且唯一" });
    }
  }),
}).strict().superRefine((manifest, context) => {
  manifest.books.forEach((book, index) => {
    if (book.packageRoot !== `library/book-packages/${book.packageId}`) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["books", index, "packageRoot"], message: "packageRoot 与 packageId 不匹配" });
    }
    const expectedOccurrencePath = `library/book-package-occurrences/${book.packageId}/${book.occurrenceDiagnostics.occurrenceId}/parse-report.json`;
    if (book.occurrenceDiagnostics.path !== expectedOccurrencePath) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["books", index, "occurrenceDiagnostics", "path"], message: "occurrence path 与 packageId/occurrenceId 不匹配" });
    }
  });
});

export type LearningBookManifestEntry = z.infer<typeof learningBookManifestEntrySchema>;
export type LearningCurationManifest = z.infer<typeof learningCurationManifestSchema>;

function baseFields(run: WorkflowRun) {
  return {
    schemaVersion: run.schemaVersion, runId: run.runId, operation: run.operation, revision: run.revision,
    previousHash: run.previousHash, createdAt: run.createdAt, updatedAt: run.updatedAt,
    targetCollectionId: run.targetCollectionId, targetRouteKey: run.targetRouteKey,
    predecessor: run.predecessor ?? null, candidateRoot: run.candidateRoot, inputSnapshot: run.inputSnapshot,
    changeSetHash: run.changeSetHash, curationScope: run.curationScope,
    guideRecurationAuthoritySnapshotHash: run.guideRecurationAuthoritySnapshotHash,
    bookKeyAssignment: run.bookKeyAssignment, removalDecision: run.removalDecision,
    skillConflictChoice: run.skillConflictChoice, generationDecision: run.generationDecision,
  };
}

export async function enterBookKnowledgeStage(options: {
  workspaceRoot: string; runId: string; generationDecision: GenerationDecision;
  targetRouteKey?: string; clock?: () => string;
}): Promise<WorkflowRun> {
  const { run, hash } = await readRun(options.workspaceRoot, options.runId);
  if (run.status !== "awaiting_confirmation") throw new Error(`learning_stage_requires_confirmation:${run.status}`);
  const bookFiles = run.inputSnapshot.files.filter((file): file is typeof file & { bookKey: string } => file.bookKey !== null)
    .map((file) => ({ relativePath: file.relativePath, bookKey: file.bookKey }));
  const runRoot = dirnameForCandidate(resolve(options.workspaceRoot, run.candidateRoot));
  const explicitReuse = await readSourceReuseDecisions(options.workspaceRoot, run.runId);
  const active = (await listActiveCollectionContexts(options.workspaceRoot))
    .find((context) => context.collection.id === run.targetCollectionId);
  if (explicitReuse.size > 0 && !active) throw new Error("keep_previous_requires_active_collection");
  const ingested = await ingestCandidateBooks(
    options.workspaceRoot,
    runRoot,
    bookFiles.filter((file) => !explicitReuse.has(file.bookKey)),
  );
  const books: LearningBookManifestEntry[] = [];
  for (const file of [...bookFiles].sort((a, b) => a.bookKey.localeCompare(b.bookKey))) {
    const prior = active?.booksByKey.get(file.bookKey);
    const explicitlyReused = explicitReuse.has(file.bookKey);
    const ingestedIdentity = ingested.get(file.bookKey);
    if (explicitlyReused && !prior) throw new Error(`learning_previous_package_missing:${file.bookKey}`);
    if (!explicitlyReused && !ingestedIdentity) throw new Error(`learning_book_package_missing:${file.bookKey}`);
    const packageId = explicitlyReused ? prior!.packageId : ingestedIdentity!.packageId;
    const packageTreeHash = explicitlyReused ? prior!.packageTreeHash : ingestedIdentity!.packageTreeHash;
    const occurrenceId = explicitlyReused ? prior!.occurrenceId : ingestedIdentity!.occurrence.occurrenceId;
    const packageRoot = `library/book-packages/${packageId}`;
    const loaded = await readBookPackageFiles(join(options.workspaceRoot, packageRoot));
    if (explicitlyReused) await readOccurrenceDiagnostics(options.workspaceRoot, packageId, occurrenceId);
    const occurrencePath = explicitlyReused
      ? occurrenceDiagnosticsPath(options.workspaceRoot, packageId, occurrenceId)
      : ingestedIdentity!.occurrence.path;
    const snapshotFile = run.inputSnapshot.files.find((entry) => entry.bookKey === file.bookKey)!;
    books.push({
      bookKey: file.bookKey, title: loaded.manifest.title, author: loaded.manifest.author,
      language: loaded.manifest.language, relativePath: file.relativePath,
      packageId, packageTreeHash,
      packageRoot,
      occurrenceDiagnostics: {
        occurrenceId,
        path: relative(resolve(options.workspaceRoot), occurrencePath).split("\\").join("/"),
      },
      sourceReuseDecision: explicitlyReused
        ? "reuse_explicitly"
        : prior?.sourceSha256 === snapshotFile.sha256
          ? "reuse"
          : "reparse_and_regenerate",
    });
  }
  const learningRoot = `.work/collections/${run.runId}/learning-curation`;
  const requestPath = `${learningRoot}/manifest.json`;
  const manifest = learningCurationManifestSchema.parse({
    schemaVersion: 1, collectionName: options.generationDecision.collectionName,
    focus: options.generationDecision.focus ?? null,
    targetRouteKey: options.targetRouteKey ?? run.targetRouteKey,
    skillName: options.generationDecision.skillName, skillOutputPath: options.generationDecision.skillOutputPath,
    books,
  });
  const manifestPath = containedJoin(options.workspaceRoot, requestPath);
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(manifestPath, canonicalJsonFile(manifest), "utf8");
  return (await casAdvanceRun(options.workspaceRoot, {
    ...baseFields(run), status: "awaiting_book_knowledge", nextAction: "generate_book_knowledge",
    requestPath, revision: run.revision + 1, previousHash: hash,
    updatedAt: (options.clock ?? (() => new Date().toISOString()))(),
    generationDecision: options.generationDecision, learningRoot, learningManifestHash: hashCanonical(manifest),
    pendingBookKeys: books.map((book) => book.bookKey), completedBookKnowledge: [],
  })).run;
}

function dirnameForCandidate(candidateRoot: string): string {
  // candidateRoot is <runRoot>/compiled in every normal build/update run.
  return candidateRoot.endsWith("/compiled") ? candidateRoot.slice(0, -"/compiled".length) : join(candidateRoot, "..");
}

export async function readLearningManifest(workspaceRoot: string, run: WorkflowRun): Promise<LearningCurationManifest> {
  if (run.status !== "awaiting_book_knowledge" && run.status !== "awaiting_collection_synthesis") {
    throw new Error(`run_not_in_learning_stage:${run.status}`);
  }
  const manifest = learningCurationManifestSchema.parse(
    JSON.parse(await readFile(containedJoin(workspaceRoot, `${run.learningRoot}/manifest.json`), "utf8")) as unknown,
  );
  if (hashCanonical(manifest) !== run.learningManifestHash) throw new Error("learning_manifest_hash_mismatch");
  return manifest;
}
