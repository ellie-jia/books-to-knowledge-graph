import { describe, expect, it } from "vitest";
import { deriveChapterDependencyClosure } from "./dependencies.js";

describe("deriveChapterDependencyClosure", () => {
  it("propagates promoted node changes to edges, guides and views without fabricating graph impact", () => {
    const graph = {
      nodes: [
        { key: "node-a", sourceRefs: ["source-a"] },
        { key: "node-b", sourceRefs: ["source-b"] },
      ],
      edges: [{ key: "edge-a-b", fromNodeKey: "node-a", toNodeKey: "node-b", sourceRefs: [] }],
      guides: [{ key: "guide-a", nodeRefs: ["node-a"] }],
      views: [{ key: "view-a", nodeRefs: ["node-a"] }],
    };

    expect(
      deriveChapterDependencyClosure({ sourceRefs: ["source-a"], promotedNodeRefs: [] }, graph),
    ).toEqual({
      sourceRefs: ["source-a"],
      nodeKeys: ["node-a"],
      edgeKeys: ["edge-a-b"],
      guideKeys: ["guide-a"],
      viewKeys: ["view-a"],
    });
    expect(
      deriveChapterDependencyClosure({ sourceRefs: ["source-a"], promotedNodeRefs: [] }, {
        ...graph,
        nodes: [],
      }),
    ).toEqual({
      sourceRefs: ["source-a"],
      nodeKeys: [],
      edgeKeys: [],
      guideKeys: [],
      viewKeys: [],
    });
  });

  it("does not fabricate impact when a changed Digest's sources match no existing node", () => {
    const graph = {
      nodes: [{ key: "node-a", sourceRefs: ["source-a"] }],
      edges: [{ key: "edge-a-b", fromNodeKey: "node-a", toNodeKey: "node-a", sourceRefs: [] }],
      guides: [{ key: "guide-a", nodeRefs: ["node-a"] }],
      views: [{ key: "view-a", nodeRefs: ["node-a"] }],
    };
    expect(deriveChapterDependencyClosure({ sourceRefs: ["source-unrelated"], promotedNodeRefs: [] }, graph)).toEqual({
      sourceRefs: ["source-unrelated"],
      nodeKeys: [],
      edgeKeys: [],
      guideKeys: [],
      viewKeys: [],
    });
  });

  it("reaches an edge through its own evidenceSourceRefs even when neither endpoint node is directly touched", () => {
    const graph = {
      nodes: [
        { key: "node-a", sourceRefs: ["source-a"] },
        { key: "node-b", sourceRefs: ["source-b"] },
      ],
      edges: [{ key: "cross-edge", fromNodeKey: "node-a", toNodeKey: "node-b", sourceRefs: ["source-c"] }],
      guides: [],
      views: [],
    };
    // sourceRefs alone (not promotedNodeRefs, and not overlapping node-a/node-b) still reaches
    // the edge because the edge's own evidenceSourceRefs include source-c.
    const closure = deriveChapterDependencyClosure({ sourceRefs: ["source-c"], promotedNodeRefs: [] }, graph);
    expect(closure.edgeKeys).toEqual(["cross-edge"]);
    expect(closure.nodeKeys).toEqual([]);
  });

  it("sorts and deduplicates every closure array", () => {
    const graph = {
      nodes: [{ key: "node-b", sourceRefs: ["source-a"] }],
      edges: [],
      guides: [],
      views: [],
    };
    const closure = deriveChapterDependencyClosure(
      { sourceRefs: ["source-a", "source-a"], promotedNodeRefs: ["node-b", "node-b"] },
      graph,
    );
    expect(closure.sourceRefs).toEqual(["source-a"]);
    expect(closure.nodeKeys).toEqual(["node-b"]);
  });
});
