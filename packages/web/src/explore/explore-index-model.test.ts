import { describe, expect, it } from "vitest";
import type { ViewIndex } from "@bkg/schema";
import {
  classifyExploreEntry,
  coveredNodeCount,
  exploreEntryKey,
  exploreEntryHref,
  filterExploreEntries,
  groupExploreEntries,
  exploreSurfaceStats,
} from "./explore-index-model.js";

const terms = {
  question: ["问题探索", "question"],
  "cross-book": ["跨书", "cross-book"],
  method: ["方法链", "method path"],
} as const;

const index: ViewIndex = {
  schemaVersion: 2,
  routeKey: "fixture--f00001",
  books: [
    { bookKey: "book-a", title: "Alpha Book", displayIndex: 1 },
    { bookKey: "book-b", title: "Beta Book", displayIndex: 2 },
  ],
  totalNodeCount: 5,
  entries: [
    {
      viewKey: "knowledge-canvas", presetKey: "full-graph", type: "canvas", kind: "full-graph",
      title: "完整全景", priority: 0, requiredForRelease: true, quickAccess: true,
      conclusion: null, reason: "全部知识点", bookKeys: ["book-a", "book-b"], nodeIds: ["n_1", "n_2", "n_3"], nodeCount: 3, relationTypes: ["supports"],
    },
    {
      viewKey: "knowledge-canvas", presetKey: "question", type: "canvas", kind: "common-question",
      title: "共同问题", priority: 2, requiredForRelease: true, quickAccess: true,
      conclusion: "共同结论", reason: "问题探索", bookKeys: ["book-a", "book-b"], nodeIds: ["n_1", "n_2"], nodeCount: 2, relationTypes: ["supports"],
    },
    {
      viewKey: "knowledge-canvas", presetKey: "layered", type: "canvas", kind: "layered",
      title: "分层视角", priority: 1, requiredForRelease: false, quickAccess: true,
      conclusion: "分层结论", reason: "跨书比较", bookKeys: ["book-a"], nodeIds: ["n_1", "n_4"], nodeCount: 2, relationTypes: ["followed_by"],
    },
    {
      viewKey: "knowledge-canvas", presetKey: "perspectives", type: "canvas", kind: "multi-perspective",
      title: "多重视角", priority: 4, requiredForRelease: false, quickAccess: true,
      conclusion: "视角结论", reason: "问题探索", bookKeys: ["book-a", "book-b"], nodeIds: ["n_3", "n_5"], nodeCount: 2, relationTypes: ["supports"],
    },
    {
      viewKey: "method-path", presetKey: null, type: "method-chain", kind: null,
      title: "行动路径", priority: 3, requiredForRelease: false, quickAccess: false,
      conclusion: "行动结论", reason: "方法路径", bookKeys: ["book-b"], nodeIds: ["n_2", "n_5"], nodeCount: 2, relationTypes: ["supports"],
    },
  ],
};

describe("explore index model", () => {
  it("classifies and excludes the full graph", () => {
    expect(classifyExploreEntry(index.entries[0]!)).toBeNull();
    expect(classifyExploreEntry(index.entries[1]!)).toBe("question");
    expect(classifyExploreEntry(index.entries[2]!)).toBe("cross-book");
    expect(classifyExploreEntry(index.entries[3]!)).toBe("question");
    expect(classifyExploreEntry(index.entries[4]!)).toBe("method");
    expect(filterExploreEntries(index, { query: "", kinds: new Set(), bookKeys: new Set() }, terms).map((item) => item.key)).toEqual([
      "canvas:layered", "canvas:question", "method-chain:method-path", "canvas:perspectives",
    ]);
  });

  it("normalizes search, uses union within facets, and intersection across facets", () => {
    expect(filterExploreEntries(index, { query: "  ＭＥＴＨＯＤ   ＰＡＴＨ ", kinds: new Set(), bookKeys: new Set() }, terms).map((item) => item.key)).toEqual(["method-chain:method-path"]);
    expect(filterExploreEntries(index, { query: "", kinds: new Set(["question", "method"]), bookKeys: new Set() }, terms).map((item) => item.key)).toEqual(["canvas:question", "method-chain:method-path", "canvas:perspectives"]);
    expect(filterExploreEntries(index, { query: "", kinds: new Set(), bookKeys: new Set(["book-a", "book-b"]) }, terms)).toHaveLength(4);
    expect(filterExploreEntries(index, { query: "共同", kinds: new Set(["question"]), bookKeys: new Set(["book-a"]) }, terms)).toHaveLength(1);
    expect(filterExploreEntries(index, { query: "行动", kinds: new Set(["question"]), bookKeys: new Set(["book-b"]) }, terms)).toHaveLength(0);
  });

  it("creates stable unique keys, coverage, groups, and links", () => {
    const items = filterExploreEntries(index, { query: "", kinds: new Set(), bookKeys: new Set() }, terms);
    expect(new Set(items.map((item) => item.key)).size).toBe(4);
    expect(coveredNodeCount(items)).toBe(5);
    expect(groupExploreEntries(items).question).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "canvas:question" }),
      expect.objectContaining({ key: "canvas:perspectives" }),
    ]));
    expect(groupExploreEntries(items)["cross-book"]).toEqual([expect.objectContaining({ key: "canvas:layered" })]);
    expect(groupExploreEntries(items).method).toEqual([expect.objectContaining({ key: "method-chain:method-path" })]);
    expect(exploreEntryKey(index.entries[1]!)).toBe("canvas:question");
    expect(exploreEntryHref(index.routeKey, index.entries[1]!)).toBe("/collections/fixture--f00001/explore/knowledge-canvas?preset=question");
    expect(exploreEntryHref(index.routeKey, index.entries[4]!)).toBe("/collections/fixture--f00001/explore/method-path");
    expect(groupExploreEntries(items).question).toEqual(expect.arrayContaining([expect.objectContaining({ key: "canvas:perspectives" })]));
  });

  it("counts the unfiltered topic surface separately from the full graph", () => {
    expect(exploreSurfaceStats(index)).toEqual({ topicViewCount: 4, coveredNodeCount: 5, totalNodeCount: 5 });
    const filtered = filterExploreEntries(index, { query: "共同", kinds: new Set(["question"]), bookKeys: new Set() }, terms);
    expect(coveredNodeCount(filtered)).toBe(2);
    expect(exploreSurfaceStats(index).topicViewCount).toBe(4);
  });
});
