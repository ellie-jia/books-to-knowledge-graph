// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const spec = readFileSync(fileURLToPath(new URL("../../../../docs/product/product-spec.md", import.meta.url)), "utf8");

describe("single-book map and node detail rail product contract", () => {
  it("defines the list-first, authored projection and evidence drill-down", () => {
    expect(spec).toContain("单书知识地图是主题分组、章节锚定的阅读列表");
    expect(spec).toContain("主题摘要 → 节点摘要 → ChapterDigest → 段落定位");
    expect(spec).toContain("Book Map 模型只携带 ChapterDigest descriptor");
    expect(spec).toContain("ready 行被展开时才调用现有可取消的 ChapterDigest lazy loader");
    expect(spec).toContain("非连续章节覆盖必须显式显示 gap");
    expect(spec).toContain("不再提供 cards / graph toggle");
  });

  it("defines canonical relation selection and complete loader authority", () => {
    expect(spec).toContain("矩阵 cell 保持多关系选择状态");
    expect(spec).toContain("Loader 必须同时校验 `collection.bookKeys`、完整 BookRuntime roster");
    expect(spec).toContain("ViewIndex.books");
    expect(spec).toContain("参数按 BookRuntime `displayIndex` 排列");
    expect(spec).toContain("repeated `book`");
    expect(spec).toContain("不创建新的");
    expect(spec).toContain("知识或关系 authority");
  });

  it("defines responsive rail ownership and accessibility boundaries", () => {
    expect(spec).toContain("48rem 内容断点");
    expect(spec).toContain("51.9375rem shell density 断点不决定 NodeDetails");
    expect(spec).toContain("CollectionWorkspaceRailProvider");
    expect(spec).toContain("railOpen");
    expect(spec).toContain("provider 外打开 rail 必须抛出明确 invariant");
    expect(spec).toContain("prototype 的说明文字不是产品内容");
  });

  it("does not preserve the retired single-book graph contract", () => {
    expect(spec).not.toContain("/books/<bookKey>?view=graph");
    expect(spec).not.toContain("图形结构写入\n  `?view=graph`");
    expect(spec).not.toContain("full-graph node details render inline in the panorama inspector");
    expect(spec).toContain("不接受 `?view=graph`");
    expect(spec).toContain("PanoramaInspector 只负责主题和关系");
    expect(spec).toContain("`/books/<bookKey>` Book Map");
  });
});
