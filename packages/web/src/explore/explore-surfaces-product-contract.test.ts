import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const spec = readFileSync("docs/product/product-spec.md", "utf8");

describe("explore discovery product contract", () => {
  it("locks the index, panorama, and filter semantics", () => {
    for (const token of [
      "/collections/:collectionSlug--:shortId/explore` | 专题视图索引",
      "同一筛选维度内取并集",
      "不同筛选维度之间取交集",
      "最多同时选择两本书",
      "full-graph 使用书籍—主题矩阵",
    ]) expect(spec).toContain(token);
  });
});
