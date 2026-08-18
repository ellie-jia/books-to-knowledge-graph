import { describe, expect, it } from "vitest";
import type { BookRuntime, CanvasRuntimePreset, KnowledgeNode, ViewIndex } from "@bkg/schema";
import { buildCanvasGuidedReadingModel, resolveGuidedEntry } from "./guided-reading-model.js";
import type { ViewGuideEvidenceModel } from "./view-guide-model.js";

const books = new Map<string, BookRuntime>([
  ["book-a", { key: "book-a", title: "第一本书", displayIndex: 1, colorToken: "book-1" } as BookRuntime],
  ["book-b", { key: "book-b", title: "第二本书", displayIndex: 2, colorToken: "book-2" } as BookRuntime],
]);
const node = (id: string, bookKey: string): KnowledgeNode => ({ id, type: "claim", title: id, summary: id, bookKey, sourceKeys: [], provenance: "author_explicit", titleSource: "author_term" });
const guide: ViewGuideEvidenceModel = { summary: "总结", conclusion: "结论", steps: [{ key: "first", title: "先读", explanation: "一", why: "因", how: ["做"], nodes: [{ id: "n_a", title: "n_a", summary: "", book: books.get("book-a") as never }], edgeIds: [], sources: [] }, { key: "second", title: "再读", explanation: "二", why: "因", how: ["做"], nodes: [{ id: "n_b", title: "n_b", summary: "", book: books.get("book-b") as never }], edgeIds: [], sources: [] }], conditions: [], limitations: [] };
const entry = { type: "canvas", viewKey: "knowledge-canvas", presetKey: "bridge", title: "桥", reason: "解释关联", requiredForRelease: false, bookKeys: ["book-b", "book-a"] } as ViewIndex["entries"][number];
const preset = { key: "bridge", kind: "local-bridge", title: "桥", positions: { n_a: { x: 20, y: 200 }, n_b: { x: 10, y: 20 }, n_ctx: { x: 0, y: 0 } } } as unknown as CanvasRuntimePreset;

describe("guided reading projections", () => {
  it("uses guide order and authored positions only for membership", () => {
    const model = buildCanvasGuidedReadingModel({ entry, preset, guide, nodesById: new Map([["n_a", node("n_a", "book-a")], ["n_b", node("n_b", "book-b")], ["n_ctx", node("n_ctx", "book-a")]]), edgesById: new Map(), booksByKey: books });
    expect(model.category).toBe("cross-book");
    if (model.category !== "cross-book") throw new Error("expected bridge");
    expect(model.blocks.map((block) => block.nodes.map((item) => item.id))).toEqual([["n_a"], ["n_b"]]);
    expect(model.contextNodes.map((item) => item.id)).toEqual(["n_ctx"]);
    expect(model.books.map((book) => book.key)).toEqual(["book-a", "book-b"]);
  });

  it("requires an exact target entry", () => {
    const index = { entries: [entry] } as ViewIndex;
    expect(resolveGuidedEntry(index, { type: "canvas", presetKey: "bridge" })).toBe(entry);
    expect(() => resolveGuidedEntry(index, { type: "canvas", presetKey: "missing" })).toThrow(/应恰好匹配/);
  });
});
