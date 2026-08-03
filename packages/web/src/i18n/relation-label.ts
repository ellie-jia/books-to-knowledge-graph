import type { KnowledgeEdgeType } from "@bkg/schema";
import { RELATION_TYPE_KEYS, STRUCTURAL_RELATION_KEYS } from "./relation-keys.js";

/**
 * All 16 `KnowledgeEdgeType` values can appear on a book-internal edge (规格 §6.10):
 * the 14 semantic types use `RELATION_TYPE_KEYS`; `followed_by`/`branches_to` use their own
 * `structure.*` copy instead of borrowing a semantic label like "互补搭配".
 */
export function relationTypeLabel(type: KnowledgeEdgeType, t: (key: string) => string): string {
  if (type in RELATION_TYPE_KEYS) {
    const key = RELATION_TYPE_KEYS[type as keyof typeof RELATION_TYPE_KEYS];
    return t(`relations:${key.replace("relations.", "")}`);
  }
  const key = STRUCTURAL_RELATION_KEYS[type as keyof typeof STRUCTURAL_RELATION_KEYS];
  return t(`relations:${key.replace("relations.", "")}`);
}
