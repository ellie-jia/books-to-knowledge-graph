import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const root = new URL("../../../", import.meta.url);

describe("P1-C2B product contract", () => {
  it("documents grounded routing and the Web boundary", async () => {
    const spec = await readFile(new URL("docs/product/product-spec.md", root), "utf8");
    expect(spec).toContain("P1-C2B");
    expect(spec).toContain("insufficient_evidence");
    expect(spec).toContain("modules → playbooks/glossary → catalog → chapter → references");
    expect(spec).toContain("不新增 Web 内问答页面、会话状态或持久化问答记录");
  });

  it("documents portable quote and local resolver boundaries", async () => {
    const copyright = await readFile(new URL("docs/product/copyright-and-source-boundaries.md", root), "utf8");
    expect(copyright).toContain("portable quote 不是完整章节");
    expect(copyright).toContain("本地 resolver");
  });
});
