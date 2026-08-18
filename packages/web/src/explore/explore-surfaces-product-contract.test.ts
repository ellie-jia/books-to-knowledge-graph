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

  it("locks the three guided reading categories and their truth sources", () => {
    expect(spec).toContain("问题探索使用 guide 步骤与 authored Canvas 图版");
    expect(spec).toContain("跨书主题按 guide.steps 的声明顺序阅读");
    expect(spec).toContain("方法路径的顺序、角色、阶段、转换与分支只来自 MethodChainRuntime");
    expect(spec).toContain("浏览器不得从位置、相似度或边方向生成新的阅读顺序");
  });

  it("locks the guided reading type roles", () => {
    expect(spec).toContain("专题阅读页使用共享十级字阶");
    expect(spec).toContain("页面标题使用 display，结论使用 lede，正文使用 prose");
  });

  it("locks the normative guided layouts", () => {
    expect(spec).toContain("Guided visual source of truth: h-question-solving-codex.html");
    expect(spec).toContain("question: one ruled step stack followed by the authored figure");
    expect(spec).toContain("cross-book and method: one shared vertical path template");
    expect(spec).toContain("guided pages do not render a local Explore mode switch");
    expect(spec).toContain("guided pages use normal reading density, not panorama expert density");
    expect(spec).toContain("prototype selector roles map one-to-one to guided production components");
  });
});
