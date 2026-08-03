import { describe, expect, it } from "vitest";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import { buildRelations } from "./node-details-model.js";

function node(id: string, bookKey: string | null): KnowledgeNode {
  return {
    id,
    type: "method",
    title: `title-${id}`,
    summary: "占位概要。",
    bookKey,
    sourceKeys: bookKey === null ? [] : [`${bookKey}/s`],
    provenance: bookKey === null ? "ai_synthesis" : "author_explicit",
    titleSource: "curated_label",
    ...(bookKey === null ? { supportedBy: ["n_a", "n_b"] } : {}),
  };
}

const nodeA = node("n_a", "alpha");
const nodeB = node("n_b", "alpha");
const nodeC = node("n_c", "beta");
const nodeSyn = node("n_syn", null);

const nodeById = new Map([nodeA, nodeB, nodeC, nodeSyn].map((n) => [n.id, n]));

function edge(id: string, from: string, to: string): KnowledgeEdge {
  return {
    id,
    from,
    to,
    type: "followed_by",
    explanation: `explains-${id}`,
    evidenceSourceKeys: ["alpha/s"],
    provenance: "author_explicit",
    crossBook: false,
  };
}

describe("buildRelations", () => {
  it("only includes edges where the node is an endpoint", () => {
    const edges = [edge("e_ab", "n_a", "n_b"), edge("e_bc", "n_b", "n_c")];
    const relations = buildRelations(nodeA, edges, nodeById, "single-book", "alpha");
    expect(relations.map((r) => r.edgeId)).toEqual(["e_ab"]);
  });

  it("reports outgoing when the node is edge.from and incoming when it is edge.to", () => {
    const edges = [edge("e_ab", "n_a", "n_b"), edge("e_ba", "n_b", "n_a")];
    const relations = buildRelations(nodeA, edges, nodeById, "single-book", "alpha");
    expect(relations.find((r) => r.edgeId === "e_ab")?.direction).toBe("outgoing");
    expect(relations.find((r) => r.edgeId === "e_ba")?.direction).toBe("incoming");
  });

  describe("single-book policy", () => {
    it("resolves a same-book relation to a same-page link target", () => {
      const relations = buildRelations(nodeA, [edge("e_ab", "n_a", "n_b")], nodeById, "single-book", "alpha");
      expect(relations[0]!.linkTarget).toEqual({ kind: "same-page" });
    });

    it("resolves a cross-book relation to a book-page link target naming the other book", () => {
      const relations = buildRelations(nodeA, [edge("e_ac", "n_a", "n_c")], nodeById, "single-book", "alpha");
      expect(relations[0]!.linkTarget).toEqual({ kind: "book-page", bookKey: "beta" });
    });

    it("resolves a relation to an ai_synthesis node (no book) to a text-only link target", () => {
      const relations = buildRelations(nodeA, [edge("e_asyn", "n_a", "n_syn")], nodeById, "single-book", "alpha");
      expect(relations[0]!.linkTarget).toEqual({ kind: "text-only" });
    });
  });

  describe("unified-canvas policy", () => {
    it("resolves every relation to a same-page link target, including cross-book ones", () => {
      const relations = buildRelations(nodeA, [edge("e_ac", "n_a", "n_c")], nodeById, "unified-canvas", null);
      expect(relations[0]!.linkTarget).toEqual({ kind: "same-page" });
    });

    it("resolves a relation to an ai_synthesis node to a same-page link target too", () => {
      const relations = buildRelations(nodeA, [edge("e_asyn", "n_a", "n_syn")], nodeById, "unified-canvas", null);
      expect(relations[0]!.linkTarget).toEqual({ kind: "same-page" });
    });
  });

  it("carries the other node's id, title, and bookKey through unchanged", () => {
    const relations = buildRelations(nodeA, [edge("e_ac", "n_a", "n_c")], nodeById, "single-book", "alpha");
    expect(relations[0]!.otherNode).toEqual({ id: "n_c", title: "title-n_c", bookKey: "beta" });
  });
});
