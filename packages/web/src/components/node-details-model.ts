import type { KnowledgeEdge, KnowledgeEdgeType, KnowledgeNode } from "@bkg/schema";

/**
 * `single-book` is the Book Map's E1 policy: same-book relations open in-page, cross-book
 * relations navigate to the other book's page. `unified-canvas` is the Canvas/MethodChain policy
 * (regulation §7「关键设计决定 7」): every relation stays on the current explore page and only
 * updates `?node=`, because that page can already render any node's details regardless of book.
 */
export type RelationLinkPolicy = "single-book" | "unified-canvas";

export type RelationOtherNode = {
  readonly id: string;
  readonly title: string;
  readonly bookKey: string | null;
};

export type RelationLinkTarget =
  | { readonly kind: "same-page" }
  | { readonly kind: "book-page"; readonly bookKey: string }
  | { readonly kind: "text-only" };

export type RelationView = {
  readonly edgeId: string;
  readonly type: KnowledgeEdgeType;
  /** outgoing：本节点是 edge.from；incoming：本节点是 edge.to。 */
  readonly direction: "outgoing" | "incoming";
  readonly explanation: string;
  readonly otherNode: RelationOtherNode;
  readonly linkTarget: RelationLinkTarget;
};

function computeLinkTarget(
  otherNode: RelationOtherNode,
  policy: RelationLinkPolicy,
  currentBookKey: string | null,
): RelationLinkTarget {
  if (policy === "unified-canvas") return { kind: "same-page" };
  if (otherNode.bookKey === null) return { kind: "text-only" };
  if (otherNode.bookKey === currentBookKey) return { kind: "same-page" };
  return { kind: "book-page", bookKey: otherNode.bookKey };
}

/**
 * Relations only ever come from real edge endpoint hits — never from theme order, spatial
 * layout, or perceived similarity (regulation §6.3). Callers are responsible for validating
 * referential integrity beforehand; a dangling endpoint here is a loader bug, not a state this
 * function recovers from.
 */
export function buildRelations(
  node: KnowledgeNode,
  edges: readonly KnowledgeEdge[],
  nodeById: ReadonlyMap<string, KnowledgeNode>,
  policy: RelationLinkPolicy,
  currentBookKey: string | null,
): RelationView[] {
  const relations: RelationView[] = [];
  for (const edge of edges) {
    if (edge.from !== node.id && edge.to !== node.id) continue;
    const direction: "outgoing" | "incoming" = edge.from === node.id ? "outgoing" : "incoming";
    const otherId = direction === "outgoing" ? edge.to : edge.from;
    const otherNodeFull = nodeById.get(otherId)!;
    const otherNode: RelationOtherNode = {
      id: otherNodeFull.id,
      title: otherNodeFull.title,
      bookKey: otherNodeFull.bookKey,
    };
    relations.push({
      edgeId: edge.id,
      type: edge.type,
      direction,
      explanation: edge.explanation,
      otherNode,
      linkTarget: computeLinkTarget(otherNode, policy, currentBookKey),
    });
  }
  return relations;
}
