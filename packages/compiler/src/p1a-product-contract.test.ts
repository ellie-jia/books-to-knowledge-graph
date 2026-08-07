import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("P1-A product contract", () => {
  it("defines evidence-backed guides without a second graph truth source", async () => {
    const spec = await readFile("docs/product/product-spec.md", "utf8");
    for (const token of [
      "P1-A 证据化视图导读",
      "guide.steps[].nodeKeys",
      "MethodChain 的 `steps`/`transitions`/`branches` 仍是方法顺序真源",
      "--recurate-guides",
      "view_guides",
      "guide-recuration-authority-snapshot.json",
      "证据闭包",
      "gate-5-published-reasoning.spec.ts",
      "Gate 5 通过标准",
      "recuration-required",
    ]) {
      expect(spec).toContain(token);
    }
  });

  it("keeps guide prose portable and source quotes budgeted", async () => {
    const boundary = await readFile("docs/product/copyright-and-source-boundaries.md", "utf8");
    expect(boundary).toContain("P1-A 的证据化视图导读");
    expect(boundary).toContain("已注册 SourceSpan 的限长 `quote`");
  });
});
