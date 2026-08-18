import type { BookRuntime, KnowledgeNode, SourceSpan } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import {
  buildSourceEvidenceModel,
  resolveSourceEvidenceSelection,
  type SourceEvidenceModel,
} from "./source-evidence-model.js";
import {
  E2_BOOKS,
  E2_BOOK_A,
  E2_BOOK_B,
  E2_NODES,
  E2_SOURCES,
} from "../../e2e/runtime-fixtures.js";

const books = E2_BOOKS as unknown as readonly BookRuntime[];
const nodes = E2_NODES as readonly KnowledgeNode[];
const sources = E2_SOURCES as readonly SourceSpan[];

function modelFixture(): SourceEvidenceModel {
  return buildSourceEvidenceModel({ books, nodes, sources });
}

describe("buildSourceEvidenceModel", () => {
  it("projects real portable runtime fixtures into sorted chapter evidence and coverage", () => {
    const model = modelFixture();

    expect(model.totalSourceCount).toBe(2);
    expect(model.totalChapterCount).toBe(2);
    expect(model.books.map((book) => book.bookKey)).toEqual([E2_BOOK_A, E2_BOOK_B]);
    expect(model.books[0]).toMatchObject({
      bookKey: E2_BOOK_A,
      readyChapterCount: 0,
      totalChapterCount: 1,
      sourceCount: 1,
    });
    expect(model.books[0]!.chapters[0]!.sources[0]).toMatchObject({
      sourceKey: `${E2_BOOK_A}/s1`,
      quote: "q1",
      referencedNodes: [
        { nodeId: "n_a1", title: "识别谈判僵局" },
        { nodeId: "n_a2", title: "策略会改变对方反应" },
      ],
    });
  });

  it("keeps books with no sources and books with no ready chapters", () => {
    const emptyBook = {
      ...books[0]!,
      key: "empty-book",
      displayIndex: 3,
      title: "没有来源的书",
      nodeIds: ["n_a1"],
      themes: [],
      outline: [{ ...books[0]!.outline[0]!, digestState: "ready", digestPath: "empty.json" }],
    } as BookRuntime;

    const model = buildSourceEvidenceModel({ books: [...books, emptyBook], nodes, sources });

    expect(model.books[2]).toMatchObject({
      bookKey: "empty-book",
      readyChapterCount: 1,
      totalChapterCount: 1,
      sourceCount: 0,
    });
    expect(model.books[2]!.chapters).toHaveLength(1);
    expect(model.books[1]!.readyChapterCount).toBe(0);
  });

  it("sorts books, outline chapters, sources, and referenced nodes deterministically", () => {
    const unsortedBookA = {
      ...books[0]!,
      outline: [
        { ...books[0]!.outline[0]!, chapterKey: "ch02", title: "第二章", order: 2 },
        { ...books[0]!.outline[0]!, chapterKey: "ch01", order: 1 },
      ],
    };
    const sourceA1 = { ...sources[0]!, referencedByNodeIds: ["n_a2", "n_a1"] };
    const sourceA2 = {
      ...sources[0]!,
      key: `${E2_BOOK_A}/s2`,
      anchorIds: ["pa_2"],
      quote: "q2",
      referencedByNodeIds: [],
    };
    const model = buildSourceEvidenceModel({
      books: [books[1]!, unsortedBookA],
      nodes: [nodes[1]!, nodes[0]!, ...nodes.slice(2)],
      sources: [sourceA2, sourceA1, sources[1]!],
    });

    expect(model.books.map((book) => book.bookKey)).toEqual([E2_BOOK_A, E2_BOOK_B]);
    expect(model.books[0]!.chapters.map((chapter) => chapter.chapterKey)).toEqual(["ch01", "ch02"]);
    expect(model.books[0]!.chapters[0]!.sources.map((source) => source.sourceKey)).toEqual([
      `${E2_BOOK_A}/s1`,
      `${E2_BOOK_A}/s2`,
    ]);
    expect(model.books[0]!.chapters[0]!.sources[0]!.referencedNodes.map((node) => node.nodeId)).toEqual([
      "n_a1",
      "n_a2",
    ]);
  });

  it.each([
    ["duplicate book keys", () => ({ books: [books[0]!, books[0]!] })],
    ["duplicate display indexes", () => ({ books: [books[0]!, { ...books[1]!, displayIndex: books[0]!.displayIndex }] })],
    ["duplicate outline chapter keys", () => ({ books: [{ ...books[0]!, outline: [books[0]!.outline[0]!, { ...books[0]!.outline[0]!, order: 2 }] }] })],
    ["duplicate node ids", () => ({ nodes: [nodes[0]!, nodes[0]!] })],
    ["duplicate source keys", () => ({ sources: [sources[0]!, sources[0]!] })],
  ])("rejects %s before creating a projection", (_label, makeOverrides) => {
    expect(() => buildSourceEvidenceModel({ books, nodes, sources, ...makeOverrides() })).toThrow();
  });

  it.each([
    ["an unknown source book", { ...sources[0]!, bookKey: "missing-book" }],
    ["an unknown source chapter", { ...sources[0]!, chapterKey: "ch99" }],
    ["an unknown referenced node", { ...sources[0]!, referencedByNodeIds: ["n_missing"] }],
  ])("rejects %s", (_label, invalidSource) => {
    expect(() => buildSourceEvidenceModel({ books, nodes, sources: [invalidSource, sources[1]!] })).toThrow();
  });

  it("requires every node source reference to resolve to a source span", () => {
    const invalidNode = { ...nodes[0]!, sourceKeys: [...nodes[0]!.sourceKeys, `${E2_BOOK_A}/missing`] };

    expect(() => buildSourceEvidenceModel({ books, nodes: [invalidNode, ...nodes.slice(1)], sources })).toThrow();
  });

  it.each([
    ["an extra reverse reference", ["n_a1", "n_a2", "n_b1"]],
    ["a missing reverse reference", ["n_a1"]],
    ["a foreign-book reverse reference", ["n_a1", "n_b1"]],
    ["a synthesis reverse reference", ["n_a1", "n_syn"]],
  ])("rejects %s", (_label, referencedByNodeIds) => {
    const invalidSource = { ...sources[0]!, referencedByNodeIds };

    expect(() => buildSourceEvidenceModel({ books, nodes, sources: [invalidSource, sources[1]!] })).toThrow();
  });
});

describe("resolveSourceEvidenceSelection", () => {
  it("preserves a valid book, chapter, and source selection", () => {
    const model = modelFixture();

    expect(resolveSourceEvidenceSelection(model, {
      bookKey: E2_BOOK_A,
      chapterKey: "ch01",
      sourceKey: `${E2_BOOK_A}/s1`,
    })).toEqual({ bookKey: E2_BOOK_A, chapterKey: "ch01", sourceKey: `${E2_BOOK_A}/s1`, needsReplace: false });
  });

  it("falls back to the first book by display index and its first chapter", () => {
    const model = modelFixture();

    expect(resolveSourceEvidenceSelection(model, { bookKey: null, chapterKey: "missing", sourceKey: null })).toEqual({
      bookKey: E2_BOOK_A,
      chapterKey: "ch01",
      sourceKey: null,
      needsReplace: true,
    });
    expect(resolveSourceEvidenceSelection(model, { bookKey: "missing", chapterKey: null, sourceKey: null }).bookKey).toBe(E2_BOOK_A);
  });

  it("falls back from a foreign chapter and clears a foreign source", () => {
    const model = modelFixture();

    expect(resolveSourceEvidenceSelection(model, {
      bookKey: E2_BOOK_A,
      chapterKey: "foreign-chapter",
      sourceKey: `${E2_BOOK_B}/s1`,
    })).toEqual({ bookKey: E2_BOOK_A, chapterKey: "ch01", sourceKey: null, needsReplace: true });
  });
});
