import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("P1-C2A product contract", () => {
  it("documents the progressive Collection Skill architecture", async () => {
    const spec = await readFile(resolve("docs/product/product-spec.md"), "utf8");
    expect(spec).toContain("P1-C2A");
    expect(spec).toContain("catalog/index.json");
    expect(spec).toContain("single_book");
    expect(spec).toContain("Skill 只是确定性投影");
    expect(spec).toContain("SKILL.md 不随书籍数量线性增长");
  });
});
