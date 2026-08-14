// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

const SPEC = source("docs/product/product-spec.md");
const PROTOTYPE = source("docs/design/explore-samples/j-collection-overview-codex.html");

describe("Collection overview product contract", () => {
  it("removes the standalone connection catalog route", () => {
    expect(SPEC).not.toContain("/collections/:collectionSlug--:shortId/connections");
    expect(SPEC).toContain("旧 `/connections` 深链不重定向，统一显示找不到页面");
    expect(SPEC).toContain("connections.yaml 仍是跨书关系的策展真源");
  });

  it("locks the overview interaction boundary", () => {
    expect(SPEC).toContain("书架按书籍纵向排列，不使用横向轮播");
    expect(SPEC).toContain("同一本书一次最多展开一个主题摘要");
    expect(SPEC).toContain("首屏展示前 4 条关系");
    expect(SPEC).toContain("不读取 recommendedConnectionKeys 决定概览呈现");
    expect(SPEC).toContain("target 为空时不得生成伪链接");
  });

  it("pins the approved visual source", () => {
    expect(createHash("sha256").update(PROTOTYPE).digest("hex")).toBe(
      "e473594ad7df6ac2f0b1a5e4103645bfe4b799e1f4ed94cc9e06aa18eef632c2",
    );
  });
});
