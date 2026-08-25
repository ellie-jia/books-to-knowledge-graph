import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import {
  bookMapSchema,
  chapterDigestCurationSchema,
  chapterDigestsLockSchema,
  collectionCurationSchema,
  curationLockSchema,
  promotionAssessmentFileSchema,
  semanticKeySchema,
  sha256Schema,
  type CurationLock,
  type PromotionAssessmentFile,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { buildCurationLock, parseCurationLock } from "./descriptor.js";

const transitionSchema = z.discriminatedUnion("status", [
  z.object({
    itemKey: semanticKeySchema,
    status: z.literal("active"),
    promotionOriginHash: sha256Schema,
    nodeContentHash: sha256Schema,
  }).strict(),
  z.object({
    itemKey: semanticKeySchema,
    status: z.literal("profile_inactive"),
    promotionOriginHash: sha256Schema.nullable(),
    nodeContentHash: sha256Schema.nullable(),
  }).strict(),
]);

export const promotionFinalizationReceiptSchema = z.object({
  schemaVersion: z.literal(1),
  bookKey: semanticKeySchema,
  assessmentSetHash: sha256Schema,
  bookMapHash: sha256Schema,
  digestSetHash: sha256Schema,
  mappings: z.array(z.object({ candidateRef: z.string().min(1), finalNodeRef: z.string().min(1).nullable(), status: z.enum(["active", "profile_inactive", "kept_in_digest"]) }).strict()),
  identityTransitions: z.array(transitionSchema),
  receiptHash: sha256Schema,
}).strict();

export type PromotionFinalizationReceipt = z.infer<typeof promotionFinalizationReceiptSchema>;

const promotionFinalizationPlanSchema = z.object({
  schemaVersion: z.literal(1),
  books: z.array(z.object({
    bookKey: semanticKeySchema,
    sourceDigests: z.array(chapterDigestCurationSchema),
    projectedDigests: z.array(chapterDigestCurationSchema),
    receipt: promotionFinalizationReceiptSchema,
  }).strict()).min(1),
  lock: curationLockSchema,
  planHash: sha256Schema,
}).strict();

type PromotionFinalizationPlan = z.infer<typeof promotionFinalizationPlanSchema>;

function withoutPlanHash(plan: PromotionFinalizationPlan): Omit<PromotionFinalizationPlan, "planHash"> {
  const { planHash: _hash, ...content } = plan;
  return content;
}

function parsePromotionFinalizationPlan(raw: string): PromotionFinalizationPlan {
  const plan = promotionFinalizationPlanSchema.parse(JSON.parse(raw));
  if (hashCanonical(withoutPlanHash(plan)) !== plan.planHash) throw new Error("promotion finalization planHash 不匹配");
  return plan;
}

function withoutReceiptHash(receipt: PromotionFinalizationReceipt): Omit<PromotionFinalizationReceipt, "receiptHash"> {
  const { receiptHash: _hash, ...content } = receipt;
  return content;
}

export function parsePromotionFinalizationReceipt(raw: string): PromotionFinalizationReceipt {
  const receipt = promotionFinalizationReceiptSchema.parse(JSON.parse(raw));
  if (hashCanonical(withoutReceiptHash(receipt)) !== receipt.receiptHash) throw new Error("promotion finalization receiptHash 不匹配");
  return receipt;
}

/** Verify the receipt against the external artifacts it commits, not only its self-hash. */
export function assertPromotionFinalizationReceiptBindings(
  receipt: PromotionFinalizationReceipt,
  assessmentFile: PromotionAssessmentFile,
  bookMap: ReturnType<typeof bookMapSchema.parse>,
  sourceDigests: readonly ReturnType<typeof chapterDigestCurationSchema.parse>[],
  projectedDigests: readonly ReturnType<typeof chapterDigestCurationSchema.parse>[],
): void {
  if (receipt.bookKey !== assessmentFile.bookKey ||
      receipt.assessmentSetHash !== hashCanonical(assessmentFile) ||
      receipt.bookMapHash !== hashCanonical(bookMap) ||
      assessmentFile.digestSetHash !== hashCanonical(sourceDigests) ||
      receipt.digestSetHash !== hashCanonical(projectedDigests)) {
    throw new Error(`promotion finalization receipt 与当前策展产物不一致：${receipt.bookKey}`);
  }
  const preliminary = sourceDigests.length === 0
    ? buildLegacyZeroDigestFinalizationReceipt(assessmentFile, bookMap)
    : buildPromotionFinalizationReceipt(assessmentFile, bookMap, sourceDigests);
  const expectedProjection = sourceDigests.length === 0
    ? []
    : projectPromotionDigests(receipt.bookKey, sourceDigests, preliminary.mappings);
  if (hashCanonical(expectedProjection) !== hashCanonical(projectedDigests)) {
    throw new Error(`promotion finalization Digest 投影与原始策展产物不一致：${receipt.bookKey}`);
  }
  const expectedContent = {
    ...withoutReceiptHash(preliminary),
    digestSetHash: hashCanonical(expectedProjection),
  };
  if (hashCanonical(withoutReceiptHash(receipt)) !== hashCanonical(expectedContent)) {
    throw new Error(`promotion finalization receipt 的语义投影与当前策展产物不一致：${receipt.bookKey}`);
  }
}

export async function loadPromotionFinalizationSourceDigests(
  runRoot: string,
  bookKey: string,
): Promise<Array<ReturnType<typeof chapterDigestCurationSchema.parse>>> {
  const plan = parsePromotionFinalizationPlan(await readFile(
    join(resolve(runRoot), "agent-curation/candidates/promotion-finalization-plan.json"),
    "utf8",
  ));
  const book = plan.books.find((entry) => entry.bookKey === bookKey);
  if (!book) throw new Error(`promotion finalization plan 缺少 book：${bookKey}`);
  return book.sourceDigests;
}

async function loadDigests(bookRoot: string): Promise<Array<ReturnType<typeof chapterDigestCurationSchema.parse>>> {
  const directory = join(bookRoot, "chapter-digests");
  const names = await readdir(directory)
    .then((entries) => entries.filter((name) => name.endsWith(".yaml")).sort())
    .catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? [] : Promise.reject(error));
  return Promise.all(names.map(async (name) => chapterDigestCurationSchema.parse(parseYaml(await readFile(join(directory, name), "utf8")))));
}

function itemKeyFromRef(bookKey: string, ref: string): string {
  const prefix = `${bookKey}/`;
  if (!ref.startsWith(prefix)) throw new Error(`节点 ref 不属于 ${bookKey}：${ref}`);
  return ref.slice(prefix.length);
}

function immutableSemanticUnitHash(unit: { readonly promotedNodeRefs: readonly string[] } & Record<string, unknown>): string {
  const { promotedNodeRefs: _projection, ...semanticContent } = unit;
  return hashCanonical(semanticContent);
}

export function buildPromotionFinalizationReceipt(
  assessmentFile: PromotionAssessmentFile,
  bookMap: ReturnType<typeof bookMapSchema.parse>,
  digests: readonly ReturnType<typeof chapterDigestCurationSchema.parse>[],
): PromotionFinalizationReceipt {
  const items = new Map(bookMap.items.map((item) => [item.key, item]));
  const digestUnitHashes = new Map<string, string>();
  for (const digest of digests) {
    const units = [...digest.concepts, ...digest.methods, ...digest.mechanisms, ...digest.conditions, ...digest.limitations];
    for (const unit of units) digestUnitHashes.set(`${assessmentFile.bookKey}/${digest.chapterKey}/${unit.key}`, immutableSemanticUnitHash(unit));
    for (const method of digest.methods) {
      for (const unit of method.limitations) digestUnitHashes.set(`${assessmentFile.bookKey}/${digest.chapterKey}/${method.key}/${unit.key}`, immutableSemanticUnitHash(unit));
    }
  }
  const mappings: PromotionFinalizationReceipt["mappings"] = [];
  const identityTransitions: PromotionFinalizationReceipt["identityTransitions"] = [];
  const selectedByCandidate = new Map(assessmentFile.assessments
    .filter((assessment) => assessment.decision !== "keep_in_digest")
    .map((assessment) => [assessment.candidateRef, assessment]));
  const supportingOwner = new Map<string, PromotionAssessmentFile["assessments"][number]>();
  for (const owner of selectedByCandidate.values()) {
    for (const supportedRef of owner.supportingCandidateRefs) {
      if (supportingOwner.has(supportedRef)) throw new Error(`supporting candidate 被多个节点声明：${supportedRef}`);
      supportingOwner.set(supportedRef, owner);
    }
  }
  for (const assessment of assessmentFile.assessments) {
    const owner = supportingOwner.get(assessment.candidateRef);
    const directSelectedRef = assessment.targetNodeRef ?? assessment.proposedNodeRef;
    const selectedRef = directSelectedRef ?? owner?.targetNodeRef ?? owner?.proposedNodeRef ?? null;
    const inactiveRef = assessment.reasonCode === "profile_cap_deferred" && assessment.eligiblePromotion?.kind === "reuse_node"
      ? assessment.eligiblePromotion.targetNodeRef
      : null;
    const finalNodeRef = selectedRef ?? inactiveRef;
    const status = selectedRef ? "active" : inactiveRef ? "profile_inactive" : "kept_in_digest";
    mappings.push({ candidateRef: assessment.candidateRef, finalNodeRef, status });
    // Supporting candidates project to the selected node but never create a second identity transition.
    if (!finalNodeRef || !directSelectedRef) continue;
    const itemKey = itemKeyFromRef(assessmentFile.bookKey, finalNodeRef);
    const item = items.get(itemKey);
    if (status === "active" && !item) throw new Error(`finalization mapping 未解析到 Book Map item：${finalNodeRef}`);
    const convergenceRefs = assessment.convergenceCandidateRefs.length > 0 ? assessment.convergenceCandidateRefs : [assessment.candidateRef];
    const memberRefs = [...new Set([...convergenceRefs, ...assessment.supportingCandidateRefs])];
    const immutableMembers = memberRefs.map((ref) => {
      const semanticUnitHash = digestUnitHashes.get(ref);
      if (!semanticUnitHash) throw new Error(`finalization 引用了不存在的 Digest semantic unit：${ref}`);
      return { candidateRef: ref, semanticUnitHash };
    }).sort((left, right) => left.candidateRef.localeCompare(right.candidateRef));
    const promotionOriginHash = hashCanonical(immutableMembers);
    identityTransitions.push(status === "active"
      ? { itemKey, status: "active", promotionOriginHash, nodeContentHash: hashCanonical(item) }
      : { itemKey, status: "profile_inactive", promotionOriginHash, nodeContentHash: null });
  }
  mappings.sort((left, right) => left.candidateRef.localeCompare(right.candidateRef));
  identityTransitions.sort((left, right) => left.itemKey.localeCompare(right.itemKey));
  if (new Set(identityTransitions.map((transition) => transition.itemKey)).size !== identityTransitions.length) throw new Error("多个 promotion group 映射到同一节点但未显式收敛");
  const content = {
    schemaVersion: 1 as const,
    bookKey: assessmentFile.bookKey,
    assessmentSetHash: hashCanonical(assessmentFile),
    bookMapHash: hashCanonical(bookMap),
    digestSetHash: hashCanonical(digests),
    mappings,
    identityTransitions,
  };
  if (assessmentFile.digestSetHash !== content.digestSetHash) throw new Error(`${assessmentFile.bookKey} 的 digestSetHash 与当前 Digest 集合不一致`);
  return promotionFinalizationReceiptSchema.parse({ ...content, receiptHash: hashCanonical(content) });
}

/** Canonical bridge for a policy=0 legacy Book Map whose authority predates ChapterDigests. */
export function buildLegacyZeroDigestFinalizationReceipt(
  assessmentFile: PromotionAssessmentFile,
  bookMap: ReturnType<typeof bookMapSchema.parse>,
): PromotionFinalizationReceipt {
  if (assessmentFile.assessments.length !== 0 || assessmentFile.digestSetHash !== hashCanonical([])) {
    throw new Error(`${assessmentFile.bookKey} 的 zero-Digest finalization 必须绑定空 assessment 与空 Digest 集合`);
  }
  const content = {
    schemaVersion: 1 as const,
    bookKey: assessmentFile.bookKey,
    assessmentSetHash: hashCanonical(assessmentFile),
    bookMapHash: hashCanonical(bookMap),
    digestSetHash: hashCanonical([]),
    mappings: [],
    identityTransitions: bookMap.items.map((item) => ({
      itemKey: item.key,
      status: "active" as const,
      promotionOriginHash: hashCanonical({ contract: "legacy-zero-digest-v1", bookKey: assessmentFile.bookKey, itemKey: item.key }),
      nodeContentHash: hashCanonical(item),
    })).sort((left, right) => left.itemKey.localeCompare(right.itemKey)),
  };
  return promotionFinalizationReceiptSchema.parse({ ...content, receiptHash: hashCanonical(content) });
}

export function projectPromotionDigests(
  bookKey: string,
  digests: readonly ReturnType<typeof chapterDigestCurationSchema.parse>[],
  mappings: readonly PromotionFinalizationReceipt["mappings"][number][],
): Array<ReturnType<typeof chapterDigestCurationSchema.parse>> {
  const byCandidate = new Map(mappings.map((mapping) => [mapping.candidateRef, mapping]));
  const project = <T extends { readonly key: string; readonly promotedNodeRefs: readonly string[] }>(unit: T, ref: string): T => {
    const mapping = byCandidate.get(ref);
    if (!mapping) throw new Error(`Digest semantic unit 缺少 finalization mapping：${ref}`);
    const promotedNodeRefs = mapping.status === "active" && mapping.finalNodeRef
      ? [itemKeyFromRef(bookKey, mapping.finalNodeRef)]
      : [];
    return { ...unit, promotedNodeRefs };
  };
  return digests.map((digest) => {
    const base = `${bookKey}/${digest.chapterKey}`;
    const projected = {
      ...digest,
      concepts: digest.concepts.map((unit) => project(unit, `${base}/${unit.key}`)),
      methods: digest.methods.map((method) => ({
        ...project(method, `${base}/${method.key}`),
        limitations: method.limitations.map((unit) => project(unit, `${base}/${method.key}/${unit.key}`)),
      })),
      mechanisms: digest.mechanisms.map((unit) => project(unit, `${base}/${unit.key}`)),
      conditions: digest.conditions.map((unit) => project(unit, `${base}/${unit.key}`)),
      limitations: digest.limitations.map((unit) => project(unit, `${base}/${unit.key}`)),
    };
    const units = [...projected.concepts, ...projected.methods, ...projected.mechanisms, ...projected.conditions, ...projected.limitations, ...projected.methods.flatMap((method) => method.limitations)];
    if (units.every((unit) => unit.promotedNodeRefs.length === 0)) {
      return chapterDigestCurationSchema.parse({ ...projected, zeroPromotionReason: "当前策展 profile 未将本章语义单元提升为图谱节点。" });
    }
    const { zeroPromotionReason: _reason, ...withPromotions } = projected;
    return chapterDigestCurationSchema.parse(withPromotions);
  });
}

async function persistDigestProjection(
  bookRoot: string,
  digests: readonly ReturnType<typeof chapterDigestCurationSchema.parse>[],
): Promise<void> {
  for (const digest of digests) {
    await writeFile(join(bookRoot, "chapter-digests", `${digest.chapterKey}.yaml`), stringifyYaml(digest), "utf8");
  }
  const lockPath = join(bookRoot, "chapter-digests.lock.json");
  try {
    const lock = chapterDigestsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
    const byChapter = new Map(digests.map((digest) => [digest.chapterKey, digest]));
    const entries = lock.entries.map((entry) => {
      const digest = byChapter.get(entry.chapterKey);
      if (!digest) return entry;
      const units = [...digest.concepts, ...digest.methods, ...digest.mechanisms, ...digest.conditions, ...digest.limitations, ...digest.methods.flatMap((method) => method.limitations)];
      return {
        ...entry,
        digestHash: hashCanonical(digest),
        sourceRefs: [...new Set([digest.summary.sourceRefs, ...units.map((unit) => unit.sourceRefs)].flat())].sort(),
        promotedNodeRefs: [...new Set(units.flatMap((unit) => unit.promotedNodeRefs))].sort(),
      };
    });
    await writeFile(lockPath, canonicalJsonFile(chapterDigestsLockSchema.parse({ ...lock, entries })), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function writeIdempotent(path: string, value: unknown): Promise<void> {
  const bytes = canonicalJsonFile(value);
  try {
    const existing = await readFile(path, "utf8");
    if (existing !== bytes) throw new Error(`既有 Compiler finalization 与重算结果不同：${path}`);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes, { encoding: "utf8", mode: 0o600 });
}

async function writeAtomicIdempotent(path: string, value: unknown): Promise<void> {
  const bytes = canonicalJsonFile(value);
  try {
    const existing = await readFile(path, "utf8");
    if (existing !== bytes) throw new Error(`既有 Compiler plan 与重算结果不同：${path}`);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}`;
  await writeFile(temporary, bytes, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, path);
}

export async function finalizePromotions(
  workspaceRoot: string,
  runId: string,
  candidateCurationRoot: string,
  routeKey: string,
  bookKeys: readonly string[],
): Promise<{ receipts: readonly PromotionFinalizationReceipt[]; lock: CurationLock }> {
  const root = resolve(workspaceRoot);
  const privateRoot = join(root, `.work/collections/${runId}/agent-curation/candidates`);
  const lockPath = join(root, candidateCurationRoot, "collections", routeKey, "curation.lock.json");
  const planPath = join(privateRoot, "promotion-finalization-plan.json");
  let plan: PromotionFinalizationPlan;
  try {
    plan = parsePromotionFinalizationPlan(await readFile(planPath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const books: PromotionFinalizationPlan["books"] = [];
    for (const bookKey of [...bookKeys].sort()) {
      const assessmentPath = join(privateRoot, "promotion-assessments", `${bookKey}.json`);
      const assessmentFile = promotionAssessmentFileSchema.parse(JSON.parse(await readFile(assessmentPath, "utf8")));
      const candidateBookRoot = join(root, candidateCurationRoot, "books", bookKey);
      const authorityBookRoot = join(root, "curation/books", bookKey);
      const bookMap = bookMapSchema.parse(parseYaml(await readFile(join(candidateBookRoot, "book-map.yaml"), "utf8")
        .catch((error: NodeJS.ErrnoException) => error.code === "ENOENT"
          ? readFile(join(authorityBookRoot, "book-map.yaml"), "utf8")
          : Promise.reject(error))));
      const originalDigests = await loadDigests(candidateBookRoot).then(async (digests) => {
        if (digests.length > 0) return digests;
        return loadDigests(authorityBookRoot);
      });
      const preliminaryReceipt = originalDigests.length === 0
        ? buildLegacyZeroDigestFinalizationReceipt(assessmentFile, bookMap)
        : buildPromotionFinalizationReceipt(assessmentFile, bookMap, originalDigests);
      const projectedDigests = originalDigests.length === 0
        ? []
        : projectPromotionDigests(bookKey, originalDigests, preliminaryReceipt.mappings);
      const receiptContent = { ...withoutReceiptHash(preliminaryReceipt), digestSetHash: hashCanonical(projectedDigests) };
      const receipt = promotionFinalizationReceiptSchema.parse({ ...receiptContent, receiptHash: hashCanonical(receiptContent) });
      books.push({ bookKey, sourceDigests: originalDigests, projectedDigests, receipt });
    }
    const current = parseCurationLock(await readFile(lockPath, "utf8"));
    const collection = collectionCurationSchema.parse(parseYaml(await readFile(
      join(root, candidateCurationRoot, "collections", routeKey, "collection.yaml"),
      "utf8",
    )));
    const currentCollectionBookKeys = new Set(collection.bookKeys);
    const lock = buildCurationLock(current.descriptor, books
      .filter(({ bookKey }) => currentCollectionBookKeys.has(bookKey))
      .map(({ receipt }) => ({
      bookKey: receipt.bookKey,
      assessmentSetHash: receipt.assessmentSetHash,
      finalizationReceiptHash: receipt.receiptHash,
      bookMapHash: receipt.bookMapHash,
      digestSetHash: receipt.digestSetHash,
      })));
    const content = { schemaVersion: 1 as const, books, lock };
    plan = promotionFinalizationPlanSchema.parse({ ...content, planHash: hashCanonical(content) });
    await writeAtomicIdempotent(planPath, plan);
  }
  const expectedBookKeys = [...bookKeys].sort();
  if (JSON.stringify(plan.books.map((book) => book.bookKey)) !== JSON.stringify(expectedBookKeys)) throw new Error("promotion finalization plan 与当前 bookKeys 不一致");
  const collection = collectionCurationSchema.parse(parseYaml(await readFile(
    join(root, candidateCurationRoot, "collections", routeKey, "collection.yaml"),
    "utf8",
  )));
  const currentCollectionBookKeys = new Set(collection.bookKeys);
  for (const book of plan.books) {
    const assessmentFile = promotionAssessmentFileSchema.parse(JSON.parse(await readFile(
      join(privateRoot, "promotion-assessments", `${book.bookKey}.json`),
      "utf8",
    )));
    const candidateBookRoot = join(root, candidateCurationRoot, "books", book.bookKey);
    const authorityBookRoot = join(root, "curation/books", book.bookKey);
    const bookMap = bookMapSchema.parse(parseYaml(await readFile(join(candidateBookRoot, "book-map.yaml"), "utf8")
      .catch((error: NodeJS.ErrnoException) => error.code === "ENOENT"
        ? readFile(join(authorityBookRoot, "book-map.yaml"), "utf8")
        : Promise.reject(error))));
    assertPromotionFinalizationReceiptBindings(
      book.receipt,
      assessmentFile,
      bookMap,
      book.sourceDigests,
      book.projectedDigests,
    );
    if (!currentCollectionBookKeys.has(book.bookKey)) {
      await writeIdempotent(join(privateRoot, "promotion-finalizations", `${book.bookKey}.json`), book.receipt);
      continue;
    }
    const bookRoot = join(root, candidateCurationRoot, "books", book.bookKey);
    await persistDigestProjection(bookRoot, book.projectedDigests);
    await writeIdempotent(join(privateRoot, "promotion-finalizations", `${book.bookKey}.json`), book.receipt);
  }
  await writeFile(lockPath, canonicalJsonFile(plan.lock), { encoding: "utf8", mode: 0o600 });
  return { receipts: plan.books.map((book) => book.receipt), lock: plan.lock };
}
