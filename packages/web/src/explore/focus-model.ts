import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { KnowledgeEdgeType, ProvenanceNode } from "@bkg/schema/src/primitives.js";

/**
 * The three focus dimensions from regulation §6.4 「聚焦规则」. `null` means "全部" (no filter
 * on that dimension). `relation` additionally accepts the two structural buckets used by the
 * book/cross-book toggle — `followed_by`/`branches_to` never appear here directly (§5.4: they
 * are not a selectable relation-focus option).
 */
export type CanvasFocus = {
  readonly bookKey: string | null;
  readonly provenance: ProvenanceNode | null;
  readonly relation: "internal" | "cross-book" | KnowledgeEdgeType | null;
};

export type CanvasFocusResult = {
  readonly emphasizedNodeIds: ReadonlySet<string>;
  readonly emphasizedEdgeIds: ReadonlySet<string>;
};

export type CanvasFocusPresetCore = {
  readonly focusNodeIds: ReadonlySet<string>;
  readonly highlightEdgeIds: ReadonlySet<string>;
  readonly dimNonFocus: boolean;
};

export function edgeMatchesRelation(edge: KnowledgeEdge, relation: CanvasFocus["relation"]): boolean {
  if (relation === null) return true;
  if (relation === "internal") return !edge.crossBook;
  if (relation === "cross-book") return edge.crossBook;
  return edge.type === relation;
}

/**
 * Focus only ever changes visual weight — it never removes a node or edge (regulation §6.4).
 * This function computes membership in the "emphasized" set; callers keep every node/edge
 * mounted and toggle a dimmed style off of the returned sets.
 *
 * Emphasized nodes = preset.focusNodeIds ∪ { nodes matching book ∩ content ∩ relation }.
 * Emphasized edges = preset.highlightEdgeIds ∪ { edges whose both endpoints are already
 * emphasized }. Relation focus first constrains node membership, so a combined focus can never
 * leave an emphasized user-focus edge with a dimmed endpoint.
 */
export function applyCanvasFocus(
  nodes: readonly KnowledgeNode[],
  edges: readonly KnowledgeEdge[],
  preset: CanvasFocusPresetCore,
  focus: CanvasFocus,
): CanvasFocusResult {
  const hasUserFocus = focus.bookKey !== null || focus.provenance !== null || focus.relation !== null;
  const relationMatchingEdgeIds = new Set(
    edges.filter((edge) => edgeMatchesRelation(edge, focus.relation)).map((edge) => edge.id),
  );

  const participatesInMatchingRelation = new Set<string>();
  if (focus.relation !== null) {
    for (const edge of edges) {
      if (!relationMatchingEdgeIds.has(edge.id)) continue;
      participatesInMatchingRelation.add(edge.from);
      participatesInMatchingRelation.add(edge.to);
    }
  }

  const emphasizedNodeIds = new Set(preset.focusNodeIds);
  const userMatchingNodeIds = new Set<string>();
  if (hasUserFocus || !preset.dimNonFocus) {
    for (const node of nodes) {
      const matchesBook = focus.bookKey === null || node.bookKey === focus.bookKey;
      const matchesProvenance = focus.provenance === null || node.provenance === focus.provenance;
      const matchesRelation = focus.relation === null || participatesInMatchingRelation.has(node.id);
      if (matchesBook && matchesProvenance && matchesRelation) {
        userMatchingNodeIds.add(node.id);
        emphasizedNodeIds.add(node.id);
      }
    }
  }

  const emphasizedEdgeIds = new Set(preset.highlightEdgeIds);
  if (hasUserFocus || !preset.dimNonFocus) {
    for (const edge of edges) {
      if (
        relationMatchingEdgeIds.has(edge.id) &&
        userMatchingNodeIds.has(edge.from) &&
        userMatchingNodeIds.has(edge.to)
      ) {
        emphasizedEdgeIds.add(edge.id);
      }
    }
  }
  // Preserve declared edges between preset/user-emphasized endpoints when no relation dimension
  // is active. Once a relation is selected, its type constraint must remain authoritative.
  if (focus.relation === null) {
    for (const edge of edges) {
      if (emphasizedNodeIds.has(edge.from) && emphasizedNodeIds.has(edge.to)) {
        emphasizedEdgeIds.add(edge.id);
      }
    }
  }

  return { emphasizedNodeIds, emphasizedEdgeIds };
}
