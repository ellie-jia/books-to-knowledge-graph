import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import {
  chapterDigestLockEntrySchema,
  chapterDigestsLockSchema,
  chapterDigestCurationSchema,
  chapterKeySchema,
  anchorsLockSchema,
  bookMapSchema,
  sha256Schema,
  type AnchorsLock,
  type BookMap,
  type ChapterDigestCuration,
  type ChapterDigestsLock,
  type CurationCompleteSubmission,
  type GenerationDecision,
  type WorkflowRun,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { loadCuration, readBookPackageFiles } from "../curation/load-curation.js";
import { chapterContentHash, validateChapterDigestCuration } from "../curation/load-chapter-digests.js";
import {
  createFilesystemReader,
  isMissingPathError,
  type AuthorityReader,
} from "../publication/authority-inventory.js";
import {
  CURATION_BASELINE_FILE,
  allowedCurationScope,
  assertCurationCompleteMatchesCandidateDiff,
  diffCurationSnapshots,
  parseAndVerifyCurationBaseline,
  parseAndVerifyCurationRequest,
  snapshotCurationTree,
  hashCurationTreeSnapshot,
} from "../workflow/curation-handoff.js";
import { readRun } from "../workflow/run-store.js";
import { parseAndVerifyConfirmedGenerationRequest } from "../workflow/generation-request.js";
import { assertSelfChecksForScope, SELF_CHECK_REGISTRY, type SelfCheckId } from "./self-check-registry.js";
import { assertChapterRequestHash, chapterChunkRequestSchema, type ChapterChunkRequest } from "./request.js";
import { parseBoundedChapterChunkCompletionJson, validateChapterChunkCompletion, type ChapterChunkCompletion } from "./completion.js";
import {
  chapterMergeReceiptSchema,
  evidenceAnchorIdsFor,
  parseBoundedChapterMergeReceiptJson,
  validateChapterMergeReceiptAgainstCompletions,
  type ChapterMergeReceipt,
} from "./merge-receipt.js";
import { readAgentSelfCheckSubmission, type AgentSelfCheckResult } from "./agent-attestation.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";
import { parseBootstrapAnchorInventory, parseChapterSourceRegistry } from "../agent-curation/bootstrap-contract.js";
import {
  computeChapterChunkPlanHash,
  computeChapterChunkPlannerFingerprint,
} from "./chunk-plan.js";

export class ChapterFinalizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChapterFinalizeError";
  }
}

/**
 * The self-check IDs this chapter finalizer owns. Task 6's `SELF_CHECK_REGISTRY` remains the sole
 * source of truth for each id's `deterministic`/`agent_semantic` classification — this list only
 * says *which* ids belong to the chapter finalizer; splitting it into the two exported sets below
 * is a `.filter()` against the registry, not an independent re-declaration of its `kind`s. A
 * request that names any deterministic ID outside `CHAPTER_DETERMINISTIC_IDS` (e.g.
 * `connections_resolve`) must be completed through the pre-existing Agent-authored
 * `curation-complete.json` flow instead — this finalizer never fabricates a result for a check it
 * cannot itself mechanically verify.
 */
const CHAPTER_OWNED_IDS = [
  "chapter_digest_schema_valid",
  "chapter_candidate_disposition_complete",
  "chapter_sources_resolve",
  "chapter_promotions_resolve",
  "no_isolated_left_unreviewed",
  "chapter_source_faithfulness",
  "chapter_promotion_selection_reasonable",
  "chapter_relation_changes_reviewed",
  "chapter_discarded_candidates_reviewed",
] as const satisfies readonly SelfCheckId[];

export const CHAPTER_DETERMINISTIC_IDS = CHAPTER_OWNED_IDS.filter(
  (id) => SELF_CHECK_REGISTRY[id].kind === "deterministic",
);
export const CHAPTER_AGENT_SEMANTIC_IDS = CHAPTER_OWNED_IDS.filter(
  (id) => SELF_CHECK_REGISTRY[id].kind === "agent_semantic",
);

export function computeGenerationDecisionHash(decision: GenerationDecision): string {
  return hashCanonical(decision);
}

// --- Private on-disk shape of `<chapterAnalysisRoot>/<bookKey>/chunk-plan.json` -------------------
// Compiler-authored only (never Agent-edited), so a lighter structural schema is sufficient here —
// unlike request/completion/merge-receipt, which cross the Agent trust boundary and get the full
// strict contract defined in their own modules.

const chapterChunkSchema = z
  .object({
    bookKey: z.string().min(1),
    chapterKey: chapterKeySchema,
    ordinal: z.number().int().positive(),
    chunkKey: z.string().min(1),
    firstAnchorId: z.string().min(1),
    lastAnchorId: z.string().min(1),
    previousAnchorId: z.string().min(1).nullable(),
    nextAnchorId: z.string().min(1).nullable(),
    paragraphCount: z.number().int().positive(),
    unicodeScalarCount: z.number().int().nonnegative(),
    utf8ByteCount: z.number().int().nonnegative(),
    paragraphAnchorIds: z.array(z.string().min(1)).min(1),
    paragraphTextHashes: z.array(z.string().min(1)).min(1),
  })
  .strict();

const chapterChunkPlanSchema = z
  .object({
    plannerVersion: z.string().min(1),
    textUnitContract: z.literal("unicode-scalar-v1"),
    targetUnicodeScalars: z.number().int().positive(),
    maxParagraphs: z.number().int().positive(),
    maxParagraphUnicodeScalars: z.number().int().positive(),
    maxParagraphUtf8Bytes: z.number().int().positive(),
    chunks: z.array(chapterChunkSchema),
    chunkPlanHash: sha256Schema,
  })
  .strict();

type ChapterChunkPlanFile = z.infer<typeof chapterChunkPlanSchema>;
type PlannedChunk = z.infer<typeof chapterChunkSchema>;

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

type AwaitingCurationRun = Extract<WorkflowRun, { status: "awaiting_curation" }> & {
  readonly generationDecision: GenerationDecision;
  readonly chapterAnalysisRoot: string;
};

function assertAbsolute(workspaceRoot: string): void {
  if (workspaceRoot !== resolve(workspaceRoot)) {
    throw new ChapterFinalizeError(`--workspace 必须是绝对路径：${workspaceRoot}`);
  }
}

function candidateOverlayReader(workspaceRoot: string, run: AwaitingCurationRun): AuthorityReader {
  const authority = createFilesystemReader(workspaceRoot);
  const candidateCompiled = createFilesystemReader(join(workspaceRoot, run.candidateRoot));
  const candidateCuration = createFilesystemReader(join(workspaceRoot, run.curationRoot));

  const selected = (path: string): { reader: AuthorityReader; relativePath: string } | null => {
    if (path === "compiled" || path.startsWith("compiled/")) {
      return { reader: candidateCompiled, relativePath: path === "compiled" ? "" : path.slice("compiled/".length) };
    }
    if (path === "curation" || path.startsWith("curation/")) {
      return { reader: candidateCuration, relativePath: path === "curation" ? "" : path.slice("curation/".length) };
    }
    return null;
  };

  return {
    async readText(path) {
      const candidate = selected(path);
      if (candidate) {
        if (path === "curation" || path.startsWith("curation/")) {
          return candidate.reader.readText(candidate.relativePath);
        }
        try {
          return await candidate.reader.readText(candidate.relativePath);
        } catch (error) {
          if (!isMissingPathError(error)) throw error;
        }
      }
      return authority.readText(path);
    },
    async list(path) {
      const candidate = selected(path);
      if (candidate) {
        if (path === "curation" || path.startsWith("curation/")) {
          return candidate.reader.list(candidate.relativePath);
        }
        try {
          return await candidate.reader.list(candidate.relativePath);
        } catch (error) {
          if (!isMissingPathError(error)) throw error;
        }
      }
      return authority.list(path);
    },
  };
}

async function loadFinalizableRun(workspaceRoot: string, runId: string): Promise<AwaitingCurationRun> {
  assertAbsolute(workspaceRoot);
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_curation" || run.curationScope !== "source_changes") {
    throw new ChapterFinalizeError(`run ${runId} 必须处于 awaiting_curation/source_changes，当前是 ${run.status}/${run.curationScope}`);
  }
  if (run.affectedChapters.length === 0 || run.chapterAnalysisRoot === null) {
    throw new ChapterFinalizeError(`run ${runId} 没有绑定任何 affectedChapters/chapterAnalysisRoot，chapter finalizer 无事可做`);
  }
  if (!run.generationDecision) {
    throw new ChapterFinalizeError(`run ${runId} 缺少 generationDecision，无法确定绑定的 generationDecisionHash`);
  }
  return run as AwaitingCurationRun;
}

/** Validates the request against Task 6's shared registry; this finalizer adds no check vocabulary. */
function assertRequestUsesRegisteredSelfChecks(requiredSelfChecks: readonly string[]): void {
  try {
    assertSelfChecksForScope("source_changes", requiredSelfChecks);
  } catch (error) {
    throw new ChapterFinalizeError(error instanceof Error ? error.message : String(error));
  }
}

async function loadChapterPlan(chapterAnalysisRoot: string, bookKey: string): Promise<ChapterChunkPlanFile> {
  const path = join(chapterAnalysisRoot, bookKey, "chunk-plan.json");
  let raw: unknown;
  try {
    raw = await readJson(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ChapterFinalizeError(`chunk-plan.json 缺失：${path}`);
    }
    throw error;
  }
  const plan = chapterChunkPlanSchema.parse(raw);
  if (computeChapterChunkPlanHash(plan.chunks) !== plan.chunkPlanHash) {
    throw new ChapterFinalizeError(`chunk-plan.json 的 chunkPlanHash 与其内容不一致（可能已被篡改）：${path}`);
  }
  return plan;
}

async function assertExactChunkFileSet(
  chapterAnalysisRoot: string,
  bookKey: string,
  expectedChunkKeys: readonly string[],
): Promise<void> {
  const chunksRoot = join(chapterAnalysisRoot, bookKey, "chunks");
  let names: string[];
  try {
    names = (await readdir(chunksRoot)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ChapterFinalizeError(`chunk requests directory 缺失：${chunksRoot}`);
    }
    throw error;
  }
  const expected = new Set(expectedChunkKeys.flatMap((key) => [`${key}-request.json`, `${key}-complete.json`]));
  const unexpected = names.filter((name) => !expected.has(name));
  const missing = [...expected].filter((name) => !names.includes(name));
  if (unexpected.length > 0 || missing.length > 0) {
    throw new ChapterFinalizeError(
      `chunk 文件集合与当前 affected chapters 不一致：${bookKey}; ` +
        `missing=[${missing.sort().join(", ")}] unexpected=[${unexpected.join(", ")}]`,
    );
  }
}

export type ChapterFinalizeChapterResult = {
  readonly bookKey: string;
  readonly chapterKey: string;
  readonly digest: ChapterDigestCuration;
  readonly digestHash: string;
  readonly mergeReceipt: ChapterMergeReceipt;
  readonly mergeReceiptHash: string;
  readonly plannedChunks: readonly PlannedChunk[];
  readonly completions: readonly ChapterChunkCompletion[];
  readonly chunkPlanHash: string;
  readonly plannerFingerprint: string;
};

/**
 * Every atomic candidate origin (a non-method root, or a method's nested limitation) traces to a
 * merge-receipt unit by `{chunkKey, candidateKey}`. Joining that back to a merge-receipt unit's
 * `semanticKey` lets a Digest item declare the same key and inherit provenance — see
 * `assertDigestMatchesMergeReceipt` below for how this is used to catch a Digest item with no
 * matching merge-receipt disposition (or vice versa).
 */
function unitRootKeys(unit: ChapterMergeReceipt["units"][number]): ReadonlySet<string> {
  return new Set(unit.candidateRefs.map((ref) => `${ref.chunkKey}\u0000${ref.candidateKey}`));
}

function candidateRootKey(ref: ChapterMergeReceipt["units"][number]["candidateRefs"][number]): string {
  return `${ref.chunkKey}\u0000${ref.candidateKey}`;
}

type DigestItem = {
  readonly key: string;
  readonly category: "concept" | "method" | "mechanism" | "condition" | "limitation";
  readonly sourceRefs: readonly string[];
  readonly ownerMethodKey: string | null;
};

function collectDigestItems(digest: ChapterDigestCuration): readonly DigestItem[] {
  const items: DigestItem[] = [];
  for (const concept of digest.concepts) {
    items.push({ key: concept.key, category: "concept", sourceRefs: concept.sourceRefs, ownerMethodKey: null });
  }
  for (const method of digest.methods) {
    items.push({ key: method.key, category: "method", sourceRefs: method.sourceRefs, ownerMethodKey: null });
    for (const limitation of method.limitations) {
      items.push({ key: limitation.key, category: "limitation", sourceRefs: limitation.sourceRefs, ownerMethodKey: method.key });
    }
  }
  for (const mechanism of digest.mechanisms) {
    items.push({ key: mechanism.key, category: "mechanism", sourceRefs: mechanism.sourceRefs, ownerMethodKey: null });
  }
  for (const condition of digest.conditions) {
    items.push({ key: condition.key, category: "condition", sourceRefs: condition.sourceRefs, ownerMethodKey: null });
  }
  for (const limitation of digest.limitations) {
    items.push({ key: limitation.key, category: "limitation", sourceRefs: limitation.sourceRefs, ownerMethodKey: null });
  }
  return items;
}

/**
 * Structural cross-check between the Agent's hand-authored Digest and the merge receipt's audit
 * trail — always enforced (not gated behind a specific self-check ID) as part of assembling a
 * valid candidate, mirroring how `validateChapterMergeReceiptAgainstCompletions` is itself
 * unconditional. Three properties, all mechanically checkable from data already validated above:
 *
 *  - Digest/merge-receipt mismatch: every Digest item's `key`+category must match exactly one
 *    merge-receipt unit (and vice versa) — an item cannot appear in one without the other.
 *  - Evidence-anchor disjointness: a Digest item's resolved evidence (via its `sourceRefs`
 *    against `anchorsLock`) must share at least one anchor with the merge-receipt unit's adopted
 *    candidates' evidence — never a wholly disjoint set.
 *  - Method-field provenance mismatch: a method's inline `limitations[]` must trace back (via the
 *    merge receipt) to a limitation nested under that *same* method's own adopted root candidate,
 *    never a different method's or a free-standing candidate's.
 */
function assertDigestMatchesMergeReceipt(
  digest: ChapterDigestCuration,
  receipt: ChapterMergeReceipt,
  completions: readonly ChapterChunkCompletion[],
  anchorsLock: AnchorsLock,
): void {
  const items = collectDigestItems(digest);
  const unitByKey = new Map(receipt.units.map((unit) => [unit.semanticKey, unit] as const));

  const digestKeys = new Set(items.map((item) => item.key));
  const unitKeys = new Set(receipt.units.map((unit) => unit.semanticKey));
  const missingFromReceipt = [...digestKeys].filter((key) => !unitKeys.has(key)).sort();
  if (missingFromReceipt.length > 0) {
    throw new ChapterFinalizeError(`Digest 引用了 merge receipt 中不存在的语义单元：${missingFromReceipt.join(", ")}`);
  }
  const missingFromDigest = [...unitKeys].filter((key) => !digestKeys.has(key)).sort();
  if (missingFromDigest.length > 0) {
    throw new ChapterFinalizeError(`merge receipt 中以下已采纳的语义单元从未出现在 Digest 中：${missingFromDigest.join(", ")}`);
  }

  const methodRootKeysByMethod = new Map(
    digest.methods.map((method) => [method.key, unitRootKeys(unitByKey.get(method.key)!)] as const),
  );

  for (const item of items) {
    const unit = unitByKey.get(item.key)!;
    if (unit.category !== item.category) {
      throw new ChapterFinalizeError(
        `Digest 语义单元 ${item.key} 的 category（${item.category}）与 merge receipt 中的 category（${unit.category}）不一致`,
      );
    }
    if (item.ownerMethodKey !== null) {
      const rootKeys = methodRootKeysByMethod.get(item.ownerMethodKey);
      if (!rootKeys) throw new ChapterFinalizeError(`method ${item.ownerMethodKey} 缺少对应的 merge receipt 单元`);
      const foreign = unit.candidateRefs
        .map(candidateRootKey)
        .filter((key) => !rootKeys.has(key));
      if (foreign.length > 0) {
        throw new ChapterFinalizeError(
          `method-field provenance mismatch：method ${item.ownerMethodKey} 内联的 limitation ${item.key} 溯源到了另一个 candidate（不属于该 method 自己被采纳的 root candidate）`,
        );
      }
    }

    const evidenceFromReceipt = new Set(evidenceAnchorIdsFor(unit.candidateRefs, completions));
    const evidenceFromDigest = new Set<string>();
    for (const label of item.sourceRefs) {
      const entry = anchorsLock[label];
      if (!entry) continue; // already asserted elsewhere (validateDigestRefs); avoid double-reporting here.
      for (const anchor of entry.confirmed.anchors) evidenceFromDigest.add(anchor.anchorId);
    }
    const intersects = [...evidenceFromDigest].some((anchorId) => evidenceFromReceipt.has(anchorId));
    if (!intersects) {
      throw new ChapterFinalizeError(
        `evidence-anchor disjointness：Digest 语义单元 ${item.key} 引用的证据锚点与 merge receipt 中已采纳候选的证据锚点完全不相交`,
      );
    }
  }

  const summaryEvidence = new Set(evidenceAnchorIdsFor(receipt.summaryCandidateRefs, completions));
  const summaryFromDigest = new Set<string>();
  for (const label of digest.summary.sourceRefs) {
    const entry = anchorsLock[label];
    if (!entry) continue;
    for (const anchor of entry.confirmed.anchors) summaryFromDigest.add(anchor.anchorId);
  }
  if (![...summaryFromDigest].some((anchorId) => summaryEvidence.has(anchorId))) {
    throw new ChapterFinalizeError("evidence-anchor disjointness：Digest summary 引用的证据锚点与 merge receipt 的 summaryCandidateRefs 完全不相交");
  }
}

/**
 * Validates one chapter's complete candidate — every planned chunk has a bound, non-stale
 * completion; the merge receipt accounts for every candidate exactly once; the Digest YAML is
 * schema-valid and its sources/promotions resolve; and the Digest is structurally consistent with
 * the merge receipt. Read-only: never writes anything. Throws `ChapterFinalizeError` (or a
 * `ZodError`/plain `Error` surfaced from a reused validator) identifying the first violation.
 */
async function validateOneChapter(
  workspaceRoot: string,
  run: AwaitingCurationRun,
  bookKey: string,
  chapterKey: string,
  generationDecisionHash: string,
): Promise<ChapterFinalizeChapterResult> {
  const chapterAnalysisRoot = join(resolve(workspaceRoot), run.chapterAnalysisRoot);
  const plan = await loadChapterPlan(chapterAnalysisRoot, bookKey);
  const plannedChunks = plan.chunks
    .filter((chunk) => chunk.chapterKey === chapterKey)
    .sort((a, b) => a.ordinal - b.ordinal);
  if (plannedChunks.length === 0) {
    throw new ChapterFinalizeError(`chunk-plan.json 中没有属于章节 ${bookKey}/${chapterKey} 的任何 chunk`);
  }

  const completions: ChapterChunkCompletion[] = [];
  for (const chunk of plannedChunks) {
    const requestPath = join(chapterAnalysisRoot, bookKey, "chunks", `${chunk.chunkKey}-request.json`);
    const completionPath = join(chapterAnalysisRoot, bookKey, "chunks", `${chunk.chunkKey}-complete.json`);
    let requestRaw: unknown;
    try {
      requestRaw = await readJson(requestPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new ChapterFinalizeError(`missing chunk request：${bookKey}/${chapterKey}/${chunk.chunkKey}`);
      }
      throw error;
    }
    const request = chapterChunkRequestSchema.parse(requestRaw) as ChapterChunkRequest;
    assertChapterRequestHash(request);
    if (request.generationDecisionHash !== generationDecisionHash) {
      throw new ChapterFinalizeError(
        `stale request：${chunk.chunkKey} 绑定的 generationDecisionHash 与 run 当前确认的 decision 不一致`,
      );
    }
    let completionRaw: unknown;
    try {
      completionRaw = parseBoundedChapterChunkCompletionJson(await readFile(completionPath, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new ChapterFinalizeError(`missing chunk completion：${bookKey}/${chapterKey}/${chunk.chunkKey}`);
      }
      throw error;
    }
    const completion = validateChapterChunkCompletion(completionRaw, request);
    if (completion.receipt.generationDecisionHash !== generationDecisionHash) {
      throw new ChapterFinalizeError(`stale completion：${chunk.chunkKey} 绑定的 generationDecisionHash 与 run 当前确认的 decision 不一致`);
    }
    completions.push(completion);
  }

  const mergeReceiptPath = join(chapterAnalysisRoot, bookKey, `${chapterKey}-merge.json`);
  let mergeReceiptRaw: string;
  try {
    mergeReceiptRaw = await readFile(mergeReceiptPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ChapterFinalizeError(`missing chapter merge receipt：${bookKey}/${chapterKey}`);
    }
    throw error;
  }
  const mergeReceipt = chapterMergeReceiptSchema.parse(parseBoundedChapterMergeReceiptJson(mergeReceiptRaw));
  if (mergeReceipt.runId !== run.runId || mergeReceipt.bookKey !== bookKey || mergeReceipt.chapterKey !== chapterKey) {
    throw new ChapterFinalizeError(`chapter merge receipt 未绑定到当前 run/book/chapter：${bookKey}/${chapterKey}`);
  }
  if (mergeReceipt.digestContractFingerprint !== DIGEST_CONTRACT_FINGERPRINT) {
    throw new ChapterFinalizeError(`chapter merge receipt 使用了不受支持的 Digest contract：${bookKey}/${chapterKey}`);
  }
  validateChapterMergeReceiptAgainstCompletions(mergeReceipt, completions);

  const candidateCurationRoot = join(resolve(workspaceRoot), run.curationRoot);
  const reader = createFilesystemReader(candidateCurationRoot);
  const packageDir = join(resolve(workspaceRoot), run.candidateRoot, "books", bookKey);
  const bookPackage = await readBookPackageFiles(packageDir);

  const digestPath = `books/${bookKey}/chapter-digests/${chapterKey}.yaml`;
  let digest: ChapterDigestCuration;
  try {
    digest = chapterDigestCurationSchema.parse(parseYaml(await reader.readText(digestPath)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ChapterFinalizeError(`candidate curation 中缺少章节 Digest：${bookKey}/${chapterKey}`);
    }
    throw error;
  }
  let bookMap: BookMap | null = null;
  let anchorsLock: AnchorsLock | null = null;
  let bookMapMissing = false;
  let anchorsLockMissing = false;
  try {
    bookMap = bookMapSchema.parse(parseYaml(await reader.readText(`books/${bookKey}/book-map.yaml`)));
  } catch (error) {
    if (isMissingPathError(error)) bookMapMissing = true;
    else throw error;
  }
  try {
    anchorsLock = anchorsLockSchema.parse(JSON.parse(await reader.readText(`books/${bookKey}/anchors.lock.json`)));
  } catch (error) {
    if (isMissingPathError(error)) anchorsLockMissing = true;
    else throw error;
  }
  if (bookMapMissing !== anchorsLockMissing) {
    throw new ChapterFinalizeError(`bootstrap candidate 不得只存在 Book Map 或 anchors lock：${bookKey}`);
  }
  if (bookMap && anchorsLock) {
    validateChapterDigestCuration(digest, { bookMap, anchorsLock, anchors: bookPackage.anchors });
  } else {
    const inventory = parseBootstrapAnchorInventory(await readFile(
      join(resolve(workspaceRoot), `.work/collections/${run.runId}/agent-curation/bootstrap/books/${bookKey}/anchor-inventory.json`),
      "utf8",
    ));
    const registry = parseChapterSourceRegistry(await readFile(
      join(resolve(workspaceRoot), `.work/collections/${run.runId}/agent-curation/candidates/chapter-sources/${bookKey}.json`),
      "utf8",
    ));
    if (inventory.bookKey !== bookKey || registry.bookKey !== bookKey || registry.bookPackageHash !== inventory.bookPackageHash) {
      throw new ChapterFinalizeError(`bootstrap inventory/registry 未绑定当前 Book Package：${bookKey}`);
    }
    const inventoryById = new Map(inventory.anchors.map((anchor) => [anchor.anchorId, anchor]));
    const digestItems = [
      ...digest.concepts,
      ...digest.methods,
      ...digest.mechanisms,
      ...digest.conditions,
      ...digest.limitations,
      ...digest.methods.flatMap((method) => method.limitations),
    ];
    if (digestItems.some((item) => item.promotedNodeRefs.length > 0)) {
      throw new ChapterFinalizeError(`bootstrap Digest 在 Book Map stage 前不得包含 promotedNodeRefs：${bookKey}/${chapterKey}`);
    }
    const usedSourceRefs = new Set([...digest.summary.sourceRefs, ...digestItems.flatMap((item) => item.sourceRefs)]);
    for (const sourceRef of usedSourceRefs) {
      const source = registry.sources[sourceRef];
      const bindings = registry.bindings[sourceRef];
      if (!source || !bindings || source.chapterKey !== chapterKey) {
        throw new ChapterFinalizeError(`bootstrap Digest sourceRef 未解析到当前章节 registry：${bookKey}/${chapterKey}/${sourceRef}`);
      }
      for (const binding of bindings) {
        const anchor = inventoryById.get(binding.anchorId);
        if (!anchor || anchor.textHash !== binding.textHash) {
          throw new ChapterFinalizeError(`bootstrap registry binding 与 anchor inventory 不一致：${bookKey}/${sourceRef}`);
        }
      }
    }
    anchorsLock = anchorsLockSchema.parse(Object.fromEntries(Object.entries(registry.bindings).map(([label, bindings]) => [label, {
      confirmed: {
        anchors: bindings.map((binding) => {
          const anchor = inventoryById.get(binding.anchorId)!;
          return { anchorId: binding.anchorId, textHash: binding.textHash, previousHash: anchor.previousHash, nextHash: anchor.nextHash };
        }),
        sourceSha256: bookPackage.manifest.sourceSha256,
        parserFingerprint: bookPackage.manifest.parserFingerprint,
      },
      migration: {
        status: "unchanged",
        anchorOutcomes: bindings.map((binding) => ({ anchorId: binding.anchorId, status: "unchanged", candidateAnchorIds: [binding.anchorId], candidateBasis: "exact_hash", candidatesTruncated: false })),
        sourceSha256: bookPackage.manifest.sourceSha256,
        parserFingerprint: bookPackage.manifest.parserFingerprint,
        anchorResolverFingerprint: bookPackage.manifest.parserFingerprint,
      },
    }])));
  }

  assertDigestMatchesMergeReceipt(digest, mergeReceipt, completions, anchorsLock);

  return {
    bookKey,
    chapterKey,
    digest,
    digestHash: hashCanonical(digest),
    mergeReceipt,
    mergeReceiptHash: hashCanonical(mergeReceipt),
    plannedChunks,
    completions,
    chunkPlanHash: computeChapterChunkPlanHash(plannedChunks),
    plannerFingerprint: computeChapterChunkPlannerFingerprint(plan),
  };
}

export type ValidateChapterCompletionsResult = {
  readonly chapters: readonly ChapterFinalizeChapterResult[];
};

/** Read-only: `validate-completions`. Never writes; safe to call repeatedly against the same run. */
export async function validateChapterCompletions(
  workspaceRoot: string,
  runId: string,
): Promise<ValidateChapterCompletionsResult> {
  const run = await loadFinalizableRun(workspaceRoot, runId);
  const requestRaw = await readFile(join(resolve(workspaceRoot), run.requestPath), "utf8");
  const request = parseAndVerifyCurationRequest(requestRaw, run.curationRequestHash);
  assertRequestUsesRegisteredSelfChecks(request.requiredSelfChecks);

  const decisionHash = computeGenerationDecisionHash(run.generationDecision);
  const chapters: ChapterFinalizeChapterResult[] = [];
  for (const group of run.affectedChapters) {
    const plan = await loadChapterPlan(join(resolve(workspaceRoot), run.chapterAnalysisRoot), group.bookKey);
    const affected = new Set(group.chapterKeys);
    const expected = plan.chunks.filter((chunk) => affected.has(chunk.chapterKey)).map((chunk) => chunk.chunkKey);
    await assertExactChunkFileSet(join(resolve(workspaceRoot), run.chapterAnalysisRoot), group.bookKey, expected);
  }
  for (const group of run.affectedChapters) {
    for (const chapterKey of group.chapterKeys) {
      chapters.push(await validateOneChapter(workspaceRoot, run, group.bookKey, chapterKey, decisionHash));
    }
  }
  return { chapters };
}

function aggregateDigestRefs(digest: ChapterDigestCuration): { sourceRefs: readonly string[]; promotedNodeRefs: readonly string[] } {
  const items = [
    ...digest.concepts,
    ...digest.methods,
    ...digest.mechanisms,
    ...digest.conditions,
    ...digest.limitations,
    ...digest.methods.flatMap((method) => method.limitations),
  ];
  const sourceRefs = new Set(digest.summary.sourceRefs);
  const promotedNodeRefs = new Set<string>();
  for (const item of items) {
    for (const ref of item.sourceRefs) sourceRefs.add(ref);
    for (const ref of item.promotedNodeRefs) promotedNodeRefs.add(ref);
  }
  return { sourceRefs: [...sourceRefs].sort(), promotedNodeRefs: [...promotedNodeRefs].sort() };
}

/** Reconstructs the chapter's anchor/textHash pairs in reading order so `chapterContentHash` (the
 * same function `crossValidateChapterDigestsWithBookPackage` will later use to detect drift) can
 * be computed here without re-reading the Book Package a second time. */
function chapterAnchorRecordsForHash(
  chapterKey: string,
  chunks: readonly PlannedChunk[],
): Array<{ anchorId: string; chapterKey: string; textHash: string; paragraphOrder: number }> {
  const anchors: Array<{ anchorId: string; chapterKey: string; textHash: string; paragraphOrder: number }> = [];
  let order = 0;
  for (const chunk of chunks) {
    for (const [index, anchorId] of chunk.paragraphAnchorIds.entries()) {
      order += 1;
      anchors.push({ anchorId, chapterKey, textHash: chunk.paragraphTextHashes[index]!, paragraphOrder: order });
    }
  }
  return anchors;
}

function buildLockEntry(chapter: ChapterFinalizeChapterResult) {
  const refs = aggregateDigestRefs(chapter.digest);
  return chapterDigestLockEntrySchema.parse({
    chapterKey: chapter.chapterKey,
    chapterContentHash: chapterContentHash({
      anchors: chapterAnchorRecordsForHash(chapter.chapterKey, chapter.plannedChunks),
      chapterKey: chapter.chapterKey,
    }),
    plannerFingerprint: chapter.plannerFingerprint,
    digestContractFingerprint: chapter.mergeReceipt.digestContractFingerprint,
    chunkPlanHash: chapter.chunkPlanHash,
    chunkCount: chapter.plannedChunks.length,
    chunkCompletions: chapter.completions
      .map((completion) => ({
        chunkKey: completion.chunkKey,
        requestHash: completion.requestHash,
        completionHash: hashCanonical(completion),
      }))
      .sort((a, b) => (a.chunkKey < b.chunkKey ? -1 : a.chunkKey > b.chunkKey ? 1 : 0)),
    mergeReceiptHash: chapter.mergeReceiptHash,
    digestHash: chapter.digestHash,
    sourceRefs: refs.sourceRefs,
    promotedNodeRefs: refs.promotedNodeRefs,
  });
}

async function persistChapterDigestLocks(
  workspaceRoot: string,
  run: AwaitingCurationRun,
  chapters: readonly ChapterFinalizeChapterResult[],
): Promise<void> {
  const root = resolve(workspaceRoot);
  const byBook = new Map<string, ChapterFinalizeChapterResult[]>();
  for (const chapter of chapters) {
    const entries = byBook.get(chapter.bookKey) ?? [];
    entries.push(chapter);
    byBook.set(chapter.bookKey, entries);
  }

  const curationRoot = join(root, run.curationRoot);
  for (const [bookKey, bookChapters] of byBook) {
    const lockPath = join(curationRoot, "books", bookKey, "chapter-digests.lock.json");
    let existingLock: ChapterDigestsLock | null = null;
    try {
      existingLock = chapterDigestsLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const touchedChapterKeys = new Set(bookChapters.map((chapter) => chapter.chapterKey));
    const packageDir = join(root, run.candidateRoot, "books", bookKey);
    const currentPackage = await readBookPackageFiles(packageDir);
    const currentChapterKeys = new Set(currentPackage.chapters.chapters.map((chapter) => chapter.chapterKey));
    const untouchedEntries = (existingLock?.entries ?? []).filter(
      (entry) => !touchedChapterKeys.has(entry.chapterKey) && currentChapterKeys.has(entry.chapterKey),
    );
    const newEntries = bookChapters.map(buildLockEntry);
    const entries = [...untouchedEntries, ...newEntries].sort((a, b) =>
      a.chapterKey < b.chapterKey ? -1 : a.chapterKey > b.chapterKey ? 1 : 0,
    );
    const lock = chapterDigestsLockSchema.parse({ schemaVersion: 2, bookKey, entries });
    await writeAtomically(lockPath, `${JSON.stringify(lock)}\n`);
  }
}

/**
 * Compiler-owned second phase for staged Agent curation. It validates the private P1-B
 * completions again against the final (promotion-projected) Digest leaves and writes only the
 * durable chapter locks. It deliberately does not create `curation-complete.json`; the generic
 * six-stage runner owns that handoff after every required stage has passed.
 */
export async function finalizeChapterDigestLocks(workspaceRoot: string, runId: string): Promise<void> {
  const run = await loadFinalizableRun(workspaceRoot, runId);
  const validated = await validateChapterCompletions(workspaceRoot, runId);
  await persistChapterDigestLocks(workspaceRoot, run, validated.chapters);
}

async function writeAtomically(absolutePath: string, bytes: string): Promise<void> {
  const tempPath = join(dirname(absolutePath), `.${randomUUID()}.tmp`);
  await writeFile(tempPath, bytes, "utf8");
  await rename(tempPath, absolutePath);
}

/**
 * `finalize --write-curation-complete`: validates exactly as `validateChapterCompletions` does,
 * then derives `chapter-digests.lock.json` for every affected book (preserving untouched
 * chapters already present in an existing lock) and writes the run's `curation-complete.json`.
 * Updates only files inside the run's private candidate/curation directory — P0-F's existing
 * scan/seal/commit/receipt flow (`completeCurationHandoff` and beyond) is untouched and still
 * performs the actual publish-time transaction. Re-running this after a crash is safe: every step
 * is a pure recomputation from already-validated inputs, and both writes land via
 * write-temp-then-rename, so a crash mid-write never leaves a half-written lock or completion file.
 */
export async function finalizeChapterCoverage(
  workspaceRoot: string,
  runId: string,
): Promise<{ readonly curationCompletePath: string }> {
  const run = await loadFinalizableRun(workspaceRoot, runId);
  const root = resolve(workspaceRoot);
  const requestRaw = await readFile(join(root, run.requestPath), "utf8");
  const request = parseAndVerifyCurationRequest(requestRaw, run.curationRequestHash);
  assertRequestUsesRegisteredSelfChecks(request.requiredSelfChecks);

  const baselineRaw = await readFile(join(root, `.work/collections/${runId}/${CURATION_BASELINE_FILE}`), "utf8");
  const baseline = parseAndVerifyCurationBaseline(baselineRaw, run.curationBaselineHash);

  const decisionHash = computeGenerationDecisionHash(run.generationDecision);
  const validated = await validateChapterCompletions(workspaceRoot, runId);
  await persistChapterDigestLocks(workspaceRoot, run, validated.chapters);

  const curationRoot = join(root, run.curationRoot);

  // A source-change curation request also asks the existing non-chapter deterministic checks.
  // Validate the complete candidate overlay now that its generated Digest locks exist, rather
  // than manufacturing `passed:true` for connections/sources/guides. `loadCuration` performs the
  // same cross-file checks used by formal publication, with candidate bytes preferred and
  // unchanged books falling back to authority.
  const generationRequestRaw = await readFile(join(root, `.work/collections/${runId}/generation-request.json`), "utf8");
  const generationRequest = parseAndVerifyConfirmedGenerationRequest(
    generationRequestRaw,
    run.generationDecision.requestHash,
    run.generationDecision.requestHash,
  );
  await loadCuration(root, run.targetRouteKey, {
    anchorResolverFingerprint: generationRequest.anchorResolverFingerprint,
    reader: candidateOverlayReader(root, run),
  });

  const before = new Map(Object.entries(baseline));
  const after = await snapshotCurationTree(curationRoot);
  const diff = diffCurationSnapshots(before, after);
  const scope = allowedCurationScope(run.targetRouteKey, run.affectedBookKeys);
  const modifiedFiles = [...diff.changed, ...diff.added, ...diff.removed].sort();
  assertCurationCompleteMatchesCandidateDiff(diff, modifiedFiles, scope);

  const allChapters = validated.chapters;
  const deterministicResults: AgentSelfCheckResult[] = request.requiredSelfChecks
    .filter((id): id is SelfCheckId => SELF_CHECK_REGISTRY[id as SelfCheckId]?.kind === "deterministic")
    .map((id) => ({
      checkId: id,
      passed: true,
      notes: CHAPTER_DETERMINISTIC_IDS.includes(id as (typeof CHAPTER_DETERMINISTIC_IDS)[number])
        ? `deterministic chapter validation completed for ${allChapters.length} chapter(s): ${allChapters.map((c) => `${c.bookKey}/${c.chapterKey}`).sort().join(", ") || "none"}`
        : `deterministic complete-candidate validation completed by loadCuration for ${run.targetRouteKey}`,
    }));

  const requiredAgentSemanticIds = request.requiredSelfChecks
    .filter((id): id is SelfCheckId => SELF_CHECK_REGISTRY[id as SelfCheckId]?.kind === "agent_semantic");
  const agentResults = await readAgentSelfCheckSubmission(
    join(root, run.chapterAnalysisRoot),
    { runId: run.runId, curationRequestHash: run.curationRequestHash, generationDecisionHash: decisionHash },
    requiredAgentSemanticIds,
  );

  const selfCheckResults = [
    ...deterministicResults,
    ...requiredAgentSemanticIds.map((id) => {
      const result = agentResults.get(id);
      if (!result) throw new ChapterFinalizeError(`internal: missing agent attestation for ${id}`);
      return { checkId: id, passed: true as const, notes: result.notes };
    }),
  ].sort((a, b) => (a.checkId < b.checkId ? -1 : a.checkId > b.checkId ? 1 : 0));

  const submission: CurationCompleteSubmission = {
    requestHash: request.requestHash,
    executionMode: run.generationDecision.executionMode,
    provider: run.generationDecision.provider,
    candidateCurationHash: hashCurationTreeSnapshot(after),
    modifiedFiles,
    selfCheckResults,
  };

  const curationCompletePath = join(root, `.work/collections/${runId}/curation-complete.json`);
  await writeAtomically(curationCompletePath, `${JSON.stringify(submission)}\n`);
  return { curationCompletePath: `.work/collections/${runId}/curation-complete.json` };
}
