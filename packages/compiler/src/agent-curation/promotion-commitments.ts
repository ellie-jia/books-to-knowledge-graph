import type { LoadedCuration } from "../curation/load-curation.js";

/**
 * P1-C Agent 策展完成后，每本 Collection 书籍都有一条可审计的 promotion commitment。
 * 这套逐书承诺取代只适用于早期谈判 Demo 的一次性 Gate 1 assessment；缺失或不完整时
 * 仍必须走旧 Gate 1，不能因为存在一条零散 commitment 就绕过门禁。
 */
export function hasCompleteAgentPromotionCommitments(
  loaded: Pick<LoadedCuration, "collection" | "curationLock">,
): boolean {
  const commitments = loaded.curationLock?.promotionCommitments ?? [];
  if (commitments.length === 0) return false;
  const committedBookKeys = [...new Set(commitments.map((entry) => entry.bookKey))].sort();
  return JSON.stringify(committedBookKeys) === JSON.stringify([...loaded.collection.bookKeys].sort());
}
