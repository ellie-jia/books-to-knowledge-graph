import type { AnchorsFile, ChapterDigestsLock } from "@bkg/schema";
import { chapterContentHash } from "../curation/load-chapter-digests.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "./contract.js";
import {
  computeChapterChunkPlanHash,
  computeChapterChunkPlannerFingerprint,
} from "./chunk-plan.js";
import type { ChapterChunkPlan } from "./types.js";

export type ChapterReusePlan = {
  readonly affectedChapterKeys: readonly string[];
  readonly reusableChapterKeys: readonly string[];
  readonly removedChapterKeys: readonly string[];
};

/**
 * Selects the smallest safe analysis set from the durable lock and the current Book Package.
 * Private completion/merge files are intentionally unnecessary: their hashes remain durable
 * commitments in the lock, while any content/planner/Digest-contract drift forces fresh requests.
 */
export function planChapterReuse(
  plan: ChapterChunkPlan,
  anchors: AnchorsFile,
  lock: ChapterDigestsLock | null,
): ChapterReusePlan {
  const currentKeys = [...new Set(plan.chunks.map((chunk) => chunk.chapterKey))].sort();
  if (!lock) {
    return { affectedChapterKeys: currentKeys, reusableChapterKeys: [], removedChapterKeys: [] };
  }
  const entryByKey = new Map(lock.entries.map((entry) => [entry.chapterKey, entry]));
  const plannerFingerprint = computeChapterChunkPlannerFingerprint(plan);
  const affectedChapterKeys: string[] = [];
  const reusableChapterKeys: string[] = [];

  for (const chapterKey of currentKeys) {
    const entry = entryByKey.get(chapterKey);
    const chunks = plan.chunks.filter((chunk) => chunk.chapterKey === chapterKey);
    const reusable = Boolean(entry) &&
      entry!.chapterContentHash === chapterContentHash({ anchors: anchors.anchors, chapterKey }) &&
      entry!.plannerFingerprint === plannerFingerprint &&
      entry!.chunkPlanHash === computeChapterChunkPlanHash(chunks) &&
      entry!.digestContractFingerprint === DIGEST_CONTRACT_FINGERPRINT;
    (reusable ? reusableChapterKeys : affectedChapterKeys).push(chapterKey);
  }

  const currentSet = new Set(currentKeys);
  const removedChapterKeys = lock.entries
    .map((entry) => entry.chapterKey)
    .filter((chapterKey) => !currentSet.has(chapterKey))
    .sort();
  return { affectedChapterKeys, reusableChapterKeys, removedChapterKeys };
}
