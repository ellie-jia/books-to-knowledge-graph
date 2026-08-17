import { describe, expect, it } from "vitest";
import type { DistIndex } from "@bkg/schema";
import { filterAndSortCollections, parseCollectionListQuery } from "./collection-list-model.js";

const collections = [
  {
    collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    routeKey: "negotiation-strategy--a13f2c",
    name: "谈判策略",
    description: "哈佛商学院（Harvard 商学院）谈判课与优势谈判的方法比较。",
    books: [
      { bookKey: "advantage-negotiation", title: "优势谈判", displayIndex: 1, colorToken: "book-1" },
      { bookKey: "harvard-negotiation", title: "哈佛商学院（Harvard 商学院）谈判课", displayIndex: 2, colorToken: "book-2" },
    ],
    bookCount: 2,
    presentationCount: 3,
    crossBookEdgeCount: 8,
    hasSkill: true,
  },
  {
    collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9b",
    routeKey: "regenerative-growing--b24e3d",
    name: "再生种植知识",
    description: "土壤生态与阳台种植的循环工作法。",
    books: [{ bookKey: "regenerative-growing", title: "土壤生态的观察循环", displayIndex: 1, colorToken: "book-1" }],
    bookCount: 1,
    presentationCount: 2,
    crossBookEdgeCount: 2,
    hasSkill: false,
  },
] satisfies readonly DistIndex["collections"][number][];

describe("parseCollectionListQuery", () => {
  it("normalizes empty query and invalid sort", () => {
    expect(parseCollectionListQuery(new URLSearchParams("q=%20&sort=score"))).toEqual({ q: "", sort: "name" });
  });
});

describe("filterAndSortCollections", () => {
  it("matches NFKC-normalized name, description, and book title", () => {
    expect(
      filterAndSortCollections(
        collections,
        { q: "ＨＡＲＶＡＲＤ　商学院　谈判策略", sort: "name" },
        new Intl.Collator("zh-CN"),
      ),
    ).toEqual([collections[0]]);
  });

  it("defaults to locale name ordering and supports explicit count sorts", () => {
    expect(
      filterAndSortCollections(collections, { q: "", sort: "name" }, new Intl.Collator("zh-CN")).map(
        (entry) => entry.name,
      ),
    ).toEqual(["谈判策略", "再生种植知识"]);
    expect(filterAndSortCollections(collections, { q: "", sort: "relations" }, new Intl.Collator("zh-CN"))[0]!.crossBookEdgeCount).toBe(8);
    expect(filterAndSortCollections(collections, { q: "", sort: "books" }, new Intl.Collator("zh-CN"))[0]!.bookCount).toBe(2);
  });

  it("uses routeKey after a count tie and collator-equivalent names", () => {
    const equivalentNameCollator = { compare: () => 0 } as unknown as Intl.Collator;
    const tied = collections
      .map((entry, index) => ({
        ...entry,
        name: index === 0 ? "Alpha" : "Ａｌｐｈａ",
        crossBookEdgeCount: 4,
        bookCount: 2,
      }))
      .reverse();
    for (const sort of ["name", "relations", "books"] as const) {
      expect(filterAndSortCollections(tied, { q: "", sort }, equivalentNameCollator).map((entry) => entry.routeKey)).toEqual(
        [...tied.map((entry) => entry.routeKey)].sort(),
      );
    }
  });
});
