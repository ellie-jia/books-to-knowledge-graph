import { describe, expect, it } from "vitest";
import type { ViewIndex } from "@bkg/schema";
import { buildNodeViewReferences } from "./node-view-references.js";

const index: ViewIndex = {
  schemaVersion: 2,
  routeKey: "fixture--f00001",
  books: [{ bookKey: "book-a", title: "示例书", displayIndex: 1 }],
  totalNodeCount: 2,
  entries: [
    {
      viewKey: "knowledge-canvas", presetKey: "full-graph", type: "canvas", kind: "full-graph", title: "知识全景", priority: 0, requiredForRelease: true, quickAccess: true, conclusion: null, reason: "全量", bookKeys: ["book-a"], nodeIds: ["n-1", "n-2"], nodeCount: 2, relationTypes: [],
    },
    {
      viewKey: "knowledge-canvas", presetKey: "common-question", type: "canvas", kind: "common-question", title: "如何推进？", priority: 2, requiredForRelease: true, quickAccess: true, conclusion: "结论", reason: "问题", bookKeys: ["book-a"], nodeIds: ["n-1"], nodeCount: 1, relationTypes: [],
    },
    {
      viewKey: "opening-moves", presetKey: null, type: "method-chain", kind: null, title: "开局步骤", priority: 3, requiredForRelease: false, quickAccess: false, conclusion: "结论", reason: "方法", bookKeys: ["book-a"], nodeIds: ["n-1"], nodeCount: 1, relationTypes: [],
    },
  ],
};

describe("buildNodeViewReferences", () => {
  it("excludes full-graph, preserves canonical keys, and sorts by priority", () => {
    expect(buildNodeViewReferences("fixture--f00001", "n-1", index)).toEqual([
      { key: "canvas:common-question", title: "如何推进？", category: "question", href: "/collections/fixture--f00001/explore/knowledge-canvas?preset=common-question" },
      { key: "method-chain:opening-moves", title: "开局步骤", category: "method", href: "/collections/fixture--f00001/explore/opening-moves" },
    ]);
  });

  it("returns an empty list when the node is not used by a topic view", () => {
    expect(buildNodeViewReferences("fixture--f00001", "missing", index)).toEqual([]);
  });
});
