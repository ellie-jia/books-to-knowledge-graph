import { parse as parseYaml } from "yaml";
import {
  chapterDigestCurationSchema,
  chapterDigestsLockSchema,
  type ChapterDigestCuration,
  type ChapterDigestsLock,
  type BookMap,
  type AnchorsLock,
  type ChaptersFile,
  type ParagraphRecord,
  type AnchorsFile,
  type ChapterCoverageReport,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "../chapter-analysis/contract.js";
import { isMissingPathError, type AuthorityReader } from "../publication/authority-inventory.js";

export const MAX_DIGEST_YAML_BYTES = 262_144;
export const MAX_DIGEST_LOCK_BYTES = 16_777_216;

export type DurableChapterDigestCuration =
  | { readonly state: "absent"; readonly digests: readonly []; readonly lock: null }
  | { readonly state: "present"; readonly digests: readonly ChapterDigestCuration[]; readonly lock: ChapterDigestsLock };

export type CrossValidatedChapterDigests = {
  readonly durable: DurableChapterDigestCuration;
  readonly report: ChapterCoverageReport;
};

function aggregateDigestRefs(digest: ChapterDigestCuration): {
  readonly sourceRefs: readonly string[];
  readonly promotedNodeRefs: readonly string[];
} {
  const items = [
    ...digest.concepts,
    ...digest.methods,
    ...digest.mechanisms,
    ...digest.conditions,
    ...digest.limitations,
    ...digest.methods.flatMap((method) => method.limitations),
  ];
  return {
    sourceRefs: [...new Set([digest.summary.sourceRefs, ...items.map((item) => item.sourceRefs)].flat())].sort(),
    promotedNodeRefs: [...new Set(items.flatMap((item) => item.promotedNodeRefs))].sort(),
  };
}

async function readBounded(reader: AuthorityReader, path: string, limit: number): Promise<string | null> {
  try {
    const value = await reader.readText(path);
    if (Buffer.byteLength(value, "utf8") > limit) throw new Error(`${path} exceeds ${limit} UTF-8 bytes`);
    return value;
  } catch (error) {
    if (isMissingPathError(error)) return null;
    throw error;
  }
}

export async function loadDurableChapterDigestCuration(
  reader: AuthorityReader,
  bookKey: string,
  bookMap: BookMap,
  options: { readonly curationPrefix?: string } = {},
): Promise<DurableChapterDigestCuration> {
  const rawPrefix = options.curationPrefix === undefined ? "curation" : options.curationPrefix;
  const prefix = rawPrefix.length === 0 ? "" : `${rawPrefix.replace(/\/+$/, "")}/`;
  const dir = `${prefix}books/${bookKey}/chapter-digests`;
  const lockPath = `${prefix}books/${bookKey}/chapter-digests.lock.json`;
  const lockRaw = await readBounded(reader, lockPath, MAX_DIGEST_LOCK_BYTES);
  const names = await reader.list(dir).catch((error) => {
    if (isMissingPathError(error)) return [] as string[];
    throw error;
  });
  if (lockRaw === null && names.length === 0) return { state: "absent", digests: [], lock: null };
  if (lockRaw === null || names.length === 0) throw new Error("chapter Digest directory and lock must be present together");

  const lock = chapterDigestsLockSchema.parse(JSON.parse(lockRaw));
  if (lock.bookKey !== bookKey || lock.entries.some((entry) => entry.digestContractFingerprint !== DIGEST_CONTRACT_FINGERPRINT)) {
    throw new Error("chapter Digest lock identity or contract mismatch");
  }
  const digestFiles = names.filter((name) => name.endsWith(".yaml")).sort();
  if (digestFiles.length !== names.length) throw new Error("chapter-digests contains an unexpected member");
  const digests: ChapterDigestCuration[] = [];
  for (const name of digestFiles) {
    const chapterKey = name.slice(0, -".yaml".length);
    const raw = await readBounded(reader, `${dir}/${name}`, MAX_DIGEST_YAML_BYTES);
    if (raw === null) throw new Error(`missing Digest ${name}`);
    const digest = chapterDigestCurationSchema.parse(parseYaml(raw));
    if (digest.bookKey !== bookKey || digest.chapterKey !== chapterKey) throw new Error(`Digest path/key mismatch: ${name}`);
    validateDigestRefs(digest, bookMap);
    const lockEntry = lock.entries.find((entry) => entry.chapterKey === chapterKey);
    if (hashCanonical(digest) !== lockEntry?.digestHash) {
      throw new Error(`Digest hash mismatch: ${chapterKey}`);
    }
    const refs = aggregateDigestRefs(digest);
    if (
      JSON.stringify(refs.sourceRefs) !== JSON.stringify(lockEntry.sourceRefs) ||
      JSON.stringify(refs.promotedNodeRefs) !== JSON.stringify(lockEntry.promotedNodeRefs)
    ) {
      throw new Error(`Digest reference commitments mismatch: ${chapterKey}`);
    }
    digests.push(digest);
  }
  if (new Set(digests.map((digest) => digest.chapterKey)).size !== digests.length) throw new Error("duplicate chapter Digest");
  if (new Set(lock.entries.map((entry) => entry.chapterKey)).size !== lock.entries.length) throw new Error("duplicate lock chapter");
  if (lock.entries.length !== digests.length || lock.entries.some((entry) => !digests.some((digest) => digest.chapterKey === entry.chapterKey))) {
    throw new Error("Digest and lock membership mismatch");
  }
  return { state: "present", digests, lock };
}

function validateDigestRefs(digest: ChapterDigestCuration, bookMap: BookMap): void {
  const sources = new Set(Object.keys(bookMap.sources));
  const nodes = new Set(bookMap.items.map((item) => item.key));
  const items = [
    ...digest.concepts,
    ...digest.methods,
    ...digest.mechanisms,
    ...digest.conditions,
    ...digest.limitations,
    ...digest.methods.flatMap((method) => method.limitations),
  ];
  for (const item of items) {
    if (item.sourceRefs.some((ref) => !sources.has(ref))) throw new Error(`unknown Digest source ref: ${item.key}`);
    if (item.promotedNodeRefs.some((ref) => !nodes.has(ref))) throw new Error(`unknown Digest node ref: ${item.key}`);
    if (!item.promotedNodeRefs.every((ref) => bookMap.items.find((node) => node.key === ref)?.sourceRefs.some((source) => item.sourceRefs.includes(source)))) {
      throw new Error(`Digest promotion has no shared source evidence: ${item.key}`);
    }
  }
  if (digest.summary.sourceRefs.some((ref) => !sources.has(ref))) throw new Error("unknown Digest summary source ref");
}

/**
 * Every Digest semantic statement must resolve to confirmed sources within its own
 * chapter (Gate 6 #5). A source label's chapter membership is only knowable from the
 * Book Package's `anchors.json` (anchor → chapterKey), which is why this check lives in
 * the cross-validator rather than the durable-only loader.
 */
function assertSameChapterEvidence(
  digest: ChapterDigestCuration,
  bookMap: BookMap,
  anchorsLock: AnchorsLock,
  chapterKeyByAnchorId: ReadonlyMap<string, string>,
): void {
  const items = [
    ...digest.concepts,
    ...digest.methods,
    ...digest.mechanisms,
    ...digest.conditions,
    ...digest.limitations,
    ...digest.methods.flatMap((method) => method.limitations),
  ];
  const allSourceRefs = [digest.summary.sourceRefs, ...items.map((item) => item.sourceRefs)];
  for (const sourceRefs of allSourceRefs) {
    for (const label of sourceRefs) {
      const entry = anchorsLock[label];
      if (!entry) throw new Error(`${digest.chapterKey}: source label ${label} 在 anchors.lock.json 中缺失`);
      for (const anchor of entry.confirmed.anchors) {
        const anchorChapterKey = chapterKeyByAnchorId.get(anchor.anchorId);
        if (!anchorChapterKey) {
          throw new Error(`${digest.chapterKey}: source label ${label} 引用的 anchor 在当前 Book Package 中不存在：${anchor.anchorId}`);
        }
        if (anchorChapterKey !== digest.chapterKey) {
          throw new Error(
            `${digest.chapterKey}: source label ${label} 解析到了其它章节（${anchorChapterKey}）的 SourceSpan，Digest 只能引用同章证据`,
          );
        }
      }
    }
  }
}

/** Validates one candidate Digest before its generated lock exists. */
export function validateChapterDigestCuration(
  digest: ChapterDigestCuration,
  input: {
    readonly bookMap: BookMap;
    readonly anchorsLock: AnchorsLock;
    readonly anchors: AnchorsFile;
  },
): void {
  validateDigestRefs(digest, input.bookMap);
  assertSameChapterEvidence(
    digest,
    input.bookMap,
    input.anchorsLock,
    new Map(input.anchors.anchors.map((anchor) => [anchor.anchorId, anchor.chapterKey])),
  );
}

export function crossValidateChapterDigestsWithBookPackage(
  durable: DurableChapterDigestCuration,
  input: {
    readonly manifest: { readonly bookKey: string };
    readonly chapters: ChaptersFile;
    readonly paragraphs: readonly ParagraphRecord[];
    readonly anchors: AnchorsFile;
    readonly bookMap: BookMap;
    readonly anchorsLock: AnchorsLock;
  },
): CrossValidatedChapterDigests {
  const digestByChapter = new Map(durable.digests.map((digest) => [digest.chapterKey, digest]));
  const lockByChapter = new Map(durable.lock?.entries.map((entry) => [entry.chapterKey, entry]) ?? []);
  const chapterKeyByAnchorId = new Map(input.anchors.anchors.map((anchor) => [anchor.anchorId, anchor.chapterKey]));
  const chapters = [...input.chapters.chapters].sort((a, b) => a.order - b.order);
  let analyzed = 0;
  let semanticUnitCount = 0;
  let promotedNodeCount = 0;
  const reportChapters = chapters.map((chapter) => {
    const digest = digestByChapter.get(chapter.chapterKey);
    const lock = lockByChapter.get(chapter.chapterKey);
    if (!digest || !lock) {
      return {
        chapterKey: chapter.chapterKey,
        state: "unavailable" as const,
        chunkCount: lock?.chunkCount ?? 0,
        semanticUnitCount: 0,
        promotedNodeIds: [],
        zeroPromotionReason: null,
        digestPath: null,
      };
    }
    assertSameChapterEvidence(digest, input.bookMap, input.anchorsLock, chapterKeyByAnchorId);
    analyzed += 1;
    const units = digest.concepts.length + digest.methods.length + digest.methods.reduce((sum, method) => sum + method.limitations.length, 0) +
      digest.mechanisms.length + digest.conditions.length + digest.limitations.length;
    semanticUnitCount += units;
    const promoted = [...new Set([
      ...digest.concepts.flatMap((item) => item.promotedNodeRefs),
      ...digest.methods.flatMap((item) => item.promotedNodeRefs),
      ...digest.methods.flatMap((method) => method.limitations.flatMap((item) => item.promotedNodeRefs)),
      ...digest.mechanisms.flatMap((item) => item.promotedNodeRefs),
      ...digest.conditions.flatMap((item) => item.promotedNodeRefs),
      ...digest.limitations.flatMap((item) => item.promotedNodeRefs),
    ])];
    promotedNodeCount += promoted.length;
    return {
      chapterKey: chapter.chapterKey,
      state: "ready" as const,
      chunkCount: lock.chunkCount,
      semanticUnitCount: units,
      promotedNodeIds: promoted.map((key) => `n_${input.bookMap.book}_${key}`),
      zeroPromotionReason: digest.zeroPromotionReason ?? null,
      digestPath: `books/${input.manifest.bookKey}/chapter-digests/${chapter.chapterKey}.json`,
    };
  });
  const report = {
    schemaVersion: 1 as const,
    bookKey: input.manifest.bookKey,
    parsedChapterCount: chapters.length,
    analyzedChapterCount: analyzed,
    semanticUnitCount,
    promotedNodeCount,
    unavailableChapterCount: chapters.length - analyzed,
    coverageRatio: chapters.length === 0 ? 0 : analyzed / chapters.length,
    chapters: reportChapters,
  };
  return { durable, report };
}

export function chapterContentHash(input: {
  readonly anchors: readonly Pick<AnchorsFile["anchors"][number], "anchorId" | "chapterKey" | "textHash" | "paragraphOrder">[];
  readonly chapterKey: string;
}): string {
  return hashCanonical(
    input.anchors
      .filter((anchor) => anchor.chapterKey === input.chapterKey)
      .sort((a, b) => a.paragraphOrder - b.paragraphOrder)
      .map((anchor) => ({ anchorId: anchor.anchorId, textHash: anchor.textHash })),
  );
}
