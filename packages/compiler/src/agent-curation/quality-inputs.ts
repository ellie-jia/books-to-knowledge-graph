import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  chapterDigestCurationSchema,
  collectionCurationSchema,
  curationRequestSchema,
  curationLockSchema,
  promotionAssessmentFileSchema,
  themeSummaryAssessmentFileSchema,
  workflowRunSchema,
  type BookMap,
  type CurationProfile,
} from "@bkg/schema";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { loadCandidateCuration, type LoadedCuration } from "../curation/load-curation.js";
import {
  loadStageCandidateInputs,
  validatePublicationCandidateConnections,
} from "./candidate-validation.js";
import { validateStageCandidateConnections } from "./connection-validation.js";
import { collectLoadedQualityInputs, type ProcessAuditInputs, type QualityInputs } from "./quality-facts.js";
import { hashCanonical } from "../fingerprint.js";
import { validateBookMapAssessments } from "./validate-book-maps.js";
import { validateThemeSummaryAssessments } from "./validate-theme-summaries.js";
import { parsePromotionFinalizationReceipt } from "./finalize-promotions.js";

async function readJsonDirectory(path: string): Promise<unknown[]> {
  const names = await readdir(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return Promise.all(names.filter((name) => name.endsWith(".json")).sort().map(async (name) =>
    JSON.parse(await readFile(join(path, name), "utf8")) as unknown,
  ));
}

function digestRefs(bookKey: string, digest: ReturnType<typeof chapterDigestCurationSchema.parse>): {
  readonly all: string[];
  readonly core: string[];
} {
  const prefix = `${bookKey}/${digest.chapterKey}`;
  return {
    all: [
      ...digest.concepts.map((unit) => `${prefix}/${unit.key}`),
      ...digest.methods.map((unit) => `${prefix}/${unit.key}`),
      ...digest.mechanisms.map((unit) => `${prefix}/${unit.key}`),
      ...digest.conditions.map((unit) => `${prefix}/${unit.key}`),
      ...digest.limitations.map((unit) => `${prefix}/${unit.key}`),
      ...digest.methods.flatMap((method) => method.limitations.map((unit) => `${prefix}/${method.key}/${unit.key}`)),
    ],
    core: [
      ...digest.concepts.map((unit) => `${prefix}/${unit.key}`),
      ...digest.methods.map((unit) => `${prefix}/${unit.key}`),
      ...digest.mechanisms.map((unit) => `${prefix}/${unit.key}`),
    ],
  };
}

async function collectWorkflowProcessAudit(input: {
  readonly candidateRoot: string;
  readonly runRoot: string;
  readonly routeKey: string;
  readonly authorityRouteKey?: string;
  readonly profile: CurationProfile;
  readonly bookMaps: ReadonlyMap<string, BookMap>;
}): Promise<ProcessAuditInputs> {
  const run = workflowRunSchema.parse(JSON.parse(await readFile(join(input.runRoot, "workflow-run.json"), "utf8")));
  const affectedBookKeys: readonly string[] = "affectedBookKeys" in run
    ? run.affectedBookKeys
    : await readFile(join(input.runRoot, "curation-request.json"), "utf8")
      .then((raw) => curationRequestSchema.parse(JSON.parse(raw)).affectedBookKeys)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
  const lock = curationLockSchema.parse(JSON.parse(await readFile(
    join(input.candidateRoot, "curation/collections", input.routeKey, "curation.lock.json"),
    "utf8",
  )));
  const authorityRoot = dirname(dirname(dirname(resolve(input.runRoot))));
  const authorityCollectionBookKeys = new Set(await readFile(
    join(authorityRoot, "curation/collections", input.authorityRouteKey ?? input.routeKey, "collection.yaml"),
    "utf8",
  ).then((raw) => collectionCurationSchema.parse(parseYaml(raw)).bookKeys)
    .catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? [] : Promise.reject(error)));
  const changedBookKeys: string[] = [];
  if (run.status === "published") {
    // Once promotion has committed, candidate and authority are intentionally identical. The
    // durable commitments preserve the publication delta that the review originally audited.
    changedBookKeys.push(...lock.promotionCommitments.map((entry) => entry.bookKey));
  } else {
    for (const bookKey of input.bookMaps.keys()) {
      const candidatePath = join(input.candidateRoot, "curation/books", bookKey, "book-map.yaml");
      const authorityPath = join(authorityRoot, "curation/books", bookKey, "book-map.yaml");
      const candidateBytes = await readFile(candidatePath).catch((error: NodeJS.ErrnoException) =>
        error.code === "ENOENT" ? readFile(authorityPath) : Promise.reject(error),
      );
      const authorityBytes = await readFile(authorityPath).catch((error: NodeJS.ErrnoException) =>
        error.code === "ENOENT" ? null : Promise.reject(error),
      );
      if (!authorityCollectionBookKeys.has(bookKey) || authorityBytes === null || !candidateBytes.equals(authorityBytes)) changedBookKeys.push(bookKey);
    }
  }
  changedBookKeys.sort();
  const assessmentValues = await readJsonDirectory(join(input.runRoot, "agent-curation/candidates/promotion-assessments"));
  const assessments = assessmentValues.map((value) => promotionAssessmentFileSchema.parse(value));
  let expectedPromotionAssessmentCount = 0;
  const expectedPromotionAssessmentBookKeys: string[] = [];
  for (const bookKey of changedBookKeys) {
    const digestDir = join(input.candidateRoot, "curation/books", bookKey, "chapter-digests");
    const names = await readdir(digestDir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const refs: string[] = [];
    const coreRefs: string[] = [];
    for (const name of names.filter((entry) => entry.endsWith(".yaml")).sort()) {
      const digest = chapterDigestCurationSchema.parse(parseYaml(await readFile(join(digestDir, name), "utf8")));
      const found = digestRefs(bookKey, digest);
      refs.push(...found.all);
      coreRefs.push(...found.core);
    }
    expectedPromotionAssessmentCount += refs.length;
    if (refs.length > 0) expectedPromotionAssessmentBookKeys.push(bookKey);
    const assessment = assessments.find((entry) => entry.bookKey === bookKey);
    if (assessment) validateBookMapAssessments({
      profile: input.profile,
      bookKeys: [bookKey],
      digestCandidateRefs: refs,
      coreCandidateRefs: coreRefs,
      assessments: assessment.assessments,
    });
  }
  const allAssessmentRefs = new Set(assessments.flatMap((file) => file.assessments.map((entry) => entry.candidateRef)));
  const danglingConvergenceRefCount = assessments.flatMap((file) => file.assessments)
    .flatMap((entry) => entry.convergenceCandidateRefs)
    .filter((ref) => !allAssessmentRefs.has(ref)).length;

  const finalizationValues = await readJsonDirectory(join(input.runRoot, "agent-curation/candidates/promotion-finalizations"));
  const finalizations = finalizationValues.map((value) => parsePromotionFinalizationReceipt(JSON.stringify(value)));
  const commitments = new Map(lock.promotionCommitments.map((entry) => [entry.bookKey, entry]));
  let invalidIdentityTransitionCount = 0;
  const promotionCountsByBook: Record<string, number> = {};
  for (const receipt of finalizations) {
    const commitment = commitments.get(receipt.bookKey);
    if (!commitment || commitment.finalizationReceiptHash !== receipt.receiptHash ||
        commitment.assessmentSetHash !== receipt.assessmentSetHash || commitment.bookMapHash !== receipt.bookMapHash ||
        commitment.digestSetHash !== receipt.digestSetHash) invalidIdentityTransitionCount += 1;
    const bookMap = input.bookMaps.get(receipt.bookKey);
    const items = new Map(bookMap?.items.map((item) => [item.key, item]) ?? []);
    const seen = new Set<string>();
    for (const transition of receipt.identityTransitions) {
      if (seen.has(transition.itemKey)) invalidIdentityTransitionCount += 1;
      seen.add(transition.itemKey);
      const item = items.get(transition.itemKey);
      if (transition.status === "active" && (!item || transition.nodeContentHash !== hashCanonical(item))) {
        invalidIdentityTransitionCount += 1;
      }
    }
    promotionCountsByBook[receipt.bookKey] = receipt.identityTransitions.filter((entry) => entry.status === "active").length;
  }
  for (const bookKey of input.bookMaps.keys()) promotionCountsByBook[bookKey] ??= 0;

  const affectedMaps = new Map<string, BookMap>(affectedBookKeys.flatMap((bookKey) => {
    const map = input.bookMaps.get(bookKey);
    return map ? [[bookKey, map] as const] : [];
  }));
  const expectedThemeSummaryAssessmentCount = [...affectedMaps.values()].reduce((total, map) => total + map.themes.length, 0);
  let themeSummaryAssessmentCount = 0;
  try {
    const themeAssessment = themeSummaryAssessmentFileSchema.parse(JSON.parse(await readFile(
      join(input.runRoot, "agent-curation/candidates/theme-summary-assessments.json"),
      "utf8",
    )));
    themeSummaryAssessmentCount = validateThemeSummaryAssessments({ affectedBookMaps: affectedMaps, assessment: themeAssessment }).entries.length;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return {
    promotionAssessmentCount: assessments.reduce((total, file) => total + file.assessments.length, 0),
    expectedPromotionAssessmentCount,
    promotionAssessmentBookKeys: assessments.map((entry) => entry.bookKey).sort(),
    expectedPromotionAssessmentBookKeys: expectedPromotionAssessmentBookKeys.sort(),
    finalizationReceiptBookKeys: finalizations.map((entry) => entry.bookKey).sort(),
    commitmentBookKeys: [...commitments.keys()].sort(),
    changedBookKeys,
    danglingConvergenceRefCount,
    invalidIdentityTransitionCount,
    promotionCountsByBook,
    themeSummaryAssessmentCount,
    expectedThemeSummaryAssessmentCount,
  };
}

export type CollectQualityInputsOptions =
  | {
      readonly mode: "publication_candidate";
      readonly candidateRoot: string;
      readonly routeKey: string;
      readonly authorityRouteKey?: string;
      readonly profile: CurationProfile;
      readonly runRoot: string;
    }
  | {
      readonly mode: "stage_candidate";
      readonly workspaceRoot: string;
      readonly runCurationRoot: string;
      readonly runRoot: string;
      readonly routeKey: string;
      readonly profile: CurationProfile;
    };

/**
 * Reads the complete product candidate and derives Compiler-owned facts. The publication mode is
 * deliberately rooted only at candidateRoot; it never falls through to authority.
 */
export async function collectQualityInputs(options: CollectQualityInputsOptions): Promise<QualityInputs> {
  if (options.mode === "publication_candidate") {
    const anchorResolverFingerprint = await getCurrentAnchorResolverFingerprint(options.candidateRoot);
    const loaded = await loadCandidateCuration(options.candidateRoot, options.routeKey, { anchorResolverFingerprint });
    const stageInputs = await loadStageCandidateInputs({
      workspaceRoot: options.candidateRoot,
      runCurationRoot: options.candidateRoot,
      routeKey: options.routeKey,
    });
    const connections = await validatePublicationCandidateConnections(options.candidateRoot, options.routeKey);
    const processAudit = await collectWorkflowProcessAudit({
      candidateRoot: options.candidateRoot,
      runRoot: options.runRoot,
      routeKey: options.routeKey,
      ...(options.authorityRouteKey ? { authorityRouteKey: options.authorityRouteKey } : {}),
      profile: options.profile,
      bookMaps: new Map(loaded.books.map((book) => [book.manifest.bookKey, book.bookMap])),
    });
    return collectLoadedQualityInputs({
      loaded,
      profile: options.profile,
      connections,
      candidateHash: stageInputs.candidateHash,
      processAudit,
    });
  }

  const supplied = resolve(options.workspaceRoot, options.runCurationRoot);
  const runCandidateRoot = supplied.endsWith("/curation") ? dirname(supplied) : supplied;
  const stageInputs = await loadStageCandidateInputs({
    workspaceRoot: options.workspaceRoot,
    runCurationRoot: options.runCurationRoot,
    routeKey: options.routeKey,
  });
  const connections = await validateStageCandidateConnections({ stageInputs, runRoot: options.runRoot });
  const processAudit = await collectWorkflowProcessAudit({
    candidateRoot: runCandidateRoot,
    runRoot: resolve(options.workspaceRoot, options.runRoot),
    routeKey: options.routeKey,
    profile: options.profile,
    bookMaps: new Map(stageInputs.bookMaps.map((entry) => [entry.bookKey, entry.bookMap])),
  });
  const bookMapByKey = new Map(stageInputs.bookMaps.map((entry) => [entry.bookKey, entry.bookMap]));
  const loaded = {
    routeKey: stageInputs.routeKey,
    collection: stageInputs.collection,
    curationLock: null,
    books: stageInputs.books.map((book) => ({
      manifest: book.manifest,
      chapters: book.chapters,
      bookMap: bookMapByKey.get(book.bookKey)!,
      chapterDigests: { durable: book.chapterDigests, report: book.chapterCoverage },
    })),
    connections: stageInputs.connections,
    synthesis: stageInputs.synthesis,
    views: stageInputs.views,
    isolatedSourceRefs: [],
    anchorResolverFingerprint: await getCurrentAnchorResolverFingerprint(options.workspaceRoot),
    bookPackageContentFingerprints: {},
    curationFingerprint: stageInputs.candidateHash,
  } as unknown as LoadedCuration;
  return collectLoadedQualityInputs({
    loaded,
    profile: options.profile,
    connections,
    candidateHash: stageInputs.candidateHash,
    processAudit,
  });
}
