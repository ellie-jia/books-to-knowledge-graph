// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const spec = readFileSync(
  fileURLToPath(new URL("../../../docs/product/product-spec.md", import.meta.url)),
  "utf8",
);

describe("Collection discovery and delivery product contract", () => {
  it("locks local Collection search and neutral default ordering", () => {
    expect(spec).toContain("Collection 列表搜索只匹配 index.json 已发布的名称、说明和策展短书名");
    expect(spec).toContain("默认按当前 UI locale 的名称排序，不以跨书关系数量作为价值排名");
  });

  it("locks compiler-authored Skill module delivery metadata", () => {
    expect(spec).toContain("Skill 模块标题、类别、结论和网页目标由 Compiler 写入严格 manifest");
    expect(spec).toContain("Web 不从文件名或 Markdown 标题猜测模块展示信息");
    expect(spec).toContain("单书 MethodChain 模块的 webPath 为 null，不生成会被重定向的虚假导读链接");
  });

  it("separates local reading from portable evidence audit", () => {
    expect(spec).toContain("原文阅读受 ready / unavailable / mismatch 三态约束");
    expect(spec).toContain("证据索引只读取 portable runtime，在本地原文不可用时仍可浏览");
    expect(spec).toContain("SourceSpan.quote 是限长定位片段，不冒充完整章节原文");
  });

  it("locks the three delivery layouts to their approved prototypes", () => {
    expect(spec).toContain("Collection delivery visual source: o-collection-list-codex.html");
    expect(spec).toContain("Collection directory: one full-width ruled list, never a card grid");
    expect(spec).toContain("Skill delivery: one invocation panel followed by capability grid and ruled modules");
    expect(spec).toContain("Sources: segmented mode, horizontal books, sticky chapter rail and one content column");
    expect(spec).toContain("delivery routes use normal reading density, not panorama expert density");
    expect(spec).toContain("prototype selector roles map one-to-one to delivery production components");
  });
});
