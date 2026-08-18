// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildDocumentTitle, type DocumentTitleInput } from "./document-title-model.js";

const labels = {
  appName: "Books to Knowledge Graph",
  collectionList: "书单",
  explore: "探索",
  skill: "知识技能",
  sources: "来源",
} as const;

const multiBook = {
  routeKey: "negotiation-strategy--a13f2c",
  name: "谈判策略",
  isMultiBook: true,
  singleBookKey: null,
} as const;

function title(overrides: Partial<DocumentTitleInput>): string {
  return buildDocumentTitle({
    pathname: "/collections",
    collection: null,
    bookTitle: null,
    exploreDetailTitle: null,
    labels,
    ...overrides,
  });
}

describe("buildDocumentTitle", () => {
  it("names the collection directory", () => {
    expect(title({ pathname: "/collections" })).toBe("书单 — Books to Knowledge Graph");
  });

  it("uses the collection name alone on its overview", () => {
    expect(title({ pathname: "/collections/negotiation-strategy--a13f2c", collection: multiBook }))
      .toBe("谈判策略 — Books to Knowledge Graph");
  });

  it("puts the page before the collection so narrow tabs stay legible", () => {
    expect(title({ pathname: "/collections/negotiation-strategy--a13f2c/sources", collection: multiBook }))
      .toBe("来源 · 谈判策略 — Books to Knowledge Graph");
    expect(title({ pathname: "/collections/negotiation-strategy--a13f2c/skill", collection: multiBook }))
      .toBe("知识技能 · 谈判策略 — Books to Knowledge Graph");
  });

  it("prefers a resolved explore view title over the generic label", () => {
    const pathname = "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas";
    expect(title({ pathname, collection: multiBook }))
      .toBe("探索 · 谈判策略 — Books to Knowledge Graph");
    expect(title({ pathname, collection: multiBook, exploreDetailTitle: "完整全景" }))
      .toBe("完整全景 · 谈判策略 — Books to Knowledge Graph");
  });

  it("treats /graph as the explore surface", () => {
    expect(title({ pathname: "/collections/negotiation-strategy--a13f2c/graph", collection: multiBook }))
      .toBe("探索 · 谈判策略 — Books to Knowledge Graph");
  });

  it("names the book on a nested book map", () => {
    expect(title({
      pathname: "/collections/negotiation-strategy--a13f2c/books/advantage",
      collection: multiBook,
      bookTitle: "优势谈判",
    })).toBe("优势谈判 · 谈判策略 — Books to Knowledge Graph");
  });

  it("does not repeat the book on a single-book collection's home", () => {
    const single = { routeKey: "solo--1", name: "再生种植知识", isMultiBook: false, singleBookKey: "soil" } as const;
    expect(title({ pathname: "/collections/solo--1/books/soil", collection: single, bookTitle: "土壤生态的观察循环" }))
      .toBe("再生种植知识 — Books to Knowledge Graph");
  });

  it("falls back to the app name when nothing matched", () => {
    expect(title({ pathname: "/collections/negotiation-strategy--a13f2c/no-such-page" })).toBe("Books to Knowledge Graph");
  });

  it("tolerates a trailing slash", () => {
    expect(title({ pathname: "/collections/", collection: null })).toBe("书单 — Books to Knowledge Graph");
  });
});
