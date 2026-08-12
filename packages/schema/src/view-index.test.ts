import { describe, expect, it } from "vitest";
import { viewIndexSchema } from "./view-index.js";

const entry = {
  viewKey: "knowledge-canvas",
  presetKey: "full-graph",
  type: "canvas" as const,
  kind: "full-graph" as const,
  title: "知识全景",
  priority: 0,
  requiredForRelease: true,
  quickAccess: true,
  conclusion: null,
  reason: "查看完整策展切片。",
  bookKeys: ["book-a"],
  nodeIds: ["n_1"],
  nodeCount: 1,
  relationTypes: ["supports"] as const,
};
const validV2 = {
  schemaVersion: 2 as const,
  routeKey: "fixture--f00001",
  books: [{ bookKey: "book-a", title: "示例书", displayIndex: 1 }],
  totalNodeCount: 1,
  entries: [entry],
};

describe("viewIndexSchema v2", () => {
  it("rejects old, empty, negative, and inconsistent shapes", () => {
    expect(() => viewIndexSchema.parse({ ...validV2, schemaVersion: 1 })).toThrow();
    expect(() => viewIndexSchema.parse({ ...validV2, books: [] })).toThrow();
    expect(() => viewIndexSchema.parse({ ...validV2, books: [validV2.books[0], validV2.books[0]] })).toThrow();
    expect(() => viewIndexSchema.parse({ ...validV2, totalNodeCount: -1 })).toThrow();
    expect(() => viewIndexSchema.parse({ ...validV2, entries: [{ ...entry, nodeCount: 2, nodeIds: ["n_1"] }] })).toThrow();
    expect(() => viewIndexSchema.parse({ ...validV2, entries: [{ ...entry, bookKeys: ["missing-book"] }] })).toThrow();
    expect(() => viewIndexSchema.parse({
      ...validV2,
      entries: [{ ...entry, nodeIds: ["n_1", "n_2"], nodeCount: 2 }],
    })).toThrow();
    expect(() => viewIndexSchema.parse({
      ...validV2,
      entries: [{ ...entry, nodeIds: ["n_1", "n_1"], nodeCount: 2 }],
    })).toThrow();
    expect(() => viewIndexSchema.parse({
      ...validV2,
      entries: [{ ...entry, relationTypes: ["supports", "supports"] }],
    })).toThrow();
    expect(() => viewIndexSchema.parse({
      ...validV2,
      entries: [{ ...entry, conclusion: "不允许" }],
    })).toThrow();
    expect(() => viewIndexSchema.parse({
      ...validV2,
      entries: [entry, { ...entry, presetKey: "other" }],
    })).toThrow();
    expect(() => viewIndexSchema.parse({
      ...validV2,
      entries: [{ ...entry, type: "method-chain", viewKey: "chain", presetKey: null, kind: null }],
    })).toThrow();
  });

  it("accepts the exact v2 shape", () => {
    expect(viewIndexSchema.parse(validV2)).toEqual(validV2);
  });

  it("rejects duplicate or non-canonical discovery ordering", () => {
    const canonical = {
      ...validV2,
      books: [
        { bookKey: "book-a", title: "示例书 A", displayIndex: 1 },
        { bookKey: "book-b", title: "示例书 B", displayIndex: 2 },
      ],
      entries: [{
        ...entry,
        bookKeys: ["book-a", "book-b"],
        nodeIds: ["n_1", "n_2"],
        nodeCount: 2,
        relationTypes: ["contradicts", "supports"] as const,
      }, {
        ...entry,
        presetKey: "question",
        kind: "common-question" as const,
        priority: 1,
        conclusion: "共同结论",
        bookKeys: ["book-a"],
        nodeIds: ["n_1"],
        nodeCount: 1,
      }],
      totalNodeCount: 2,
    };
    expect(viewIndexSchema.parse(canonical)).toEqual(canonical);
    expect(() => viewIndexSchema.parse({ ...canonical, books: [...canonical.books].reverse() })).toThrow(/规范排序/);
    expect(() => viewIndexSchema.parse({ ...canonical, books: canonical.books.map((book) => ({ ...book, displayIndex: 1 })) })).toThrow(/displayIndex/);
    expect(() => viewIndexSchema.parse({ ...canonical, entries: [{ ...canonical.entries[0]!, bookKeys: ["book-b", "book-a"] }] })).toThrow(/bookKey 规范排序/);
    expect(() => viewIndexSchema.parse({ ...canonical, entries: [{ ...canonical.entries[0]!, nodeIds: ["n_2", "n_1"] }] })).toThrow(/nodeId 规范排序/);
    expect(() => viewIndexSchema.parse({ ...canonical, entries: [{ ...canonical.entries[0]!, relationTypes: ["supports", "contradicts"] }] })).toThrow(/relationType 规范排序/);
    expect(() => viewIndexSchema.parse({ ...canonical, entries: [...canonical.entries].reverse() })).toThrow(/entries 必须/);
  });
});
