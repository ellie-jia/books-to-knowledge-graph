import { bookKnowledgeRelationSchema, type BookKnowledgeNode, type BookKnowledgeRelation } from "@bkg/schema";
import type { z } from "zod";

/**
 * Validates book-local relations between already-assembled Book Knowledge nodes.
 * Collection-independent, over itemKey pairs rather than Collection-scoped node ids (ADR 0006).
 *
 * New file, for the same reason as chapter-digests.ts: no existing book-maps.ts existed to
 * modify. The existing bookKey-scoped book-map/relation pipeline (validate-book-maps.ts,
 * book-map-retrieval-quality.ts) stays in place, unmodified, until the Task 9 migration.
 */

export type RawBookRelation = z.infer<typeof bookKnowledgeRelationSchema>;

export class BookMapValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookMapValidationError";
  }
}

/**
 * `bookKnowledgeRelationSchema` itself already rejects a relation from an item to itself; this
 * adds the cross-reference check that only makes sense once the full node set is known — the
 * schema alone cannot see across sibling relations and nodes to confirm both endpoints exist.
 */
export function assembleBookRelations(
  raw: readonly RawBookRelation[],
  nodes: readonly BookKnowledgeNode[],
): readonly BookKnowledgeRelation[] {
  const knownItemKeys = new Set(nodes.map((node) => node.itemKey));
  const relations = raw.map((relation) => bookKnowledgeRelationSchema.parse(relation));
  for (const relation of relations) {
    if (!knownItemKeys.has(relation.fromItemKey)) {
      throw new BookMapValidationError(`relation 引用了不存在的 fromItemKey：${relation.fromItemKey}`);
    }
    if (!knownItemKeys.has(relation.toItemKey)) {
      throw new BookMapValidationError(`relation 引用了不存在的 toItemKey：${relation.toItemKey}`);
    }
  }
  return relations;
}
