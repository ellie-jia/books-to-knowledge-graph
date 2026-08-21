import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("workflow publication trust root", () => {
  it("does not retain the progress-gated prior-authority shortcut", async () => {
    const source = await readFile(new URL("./workflow-publication.ts", import.meta.url), "utf8");
    expect(source).not.toContain("assertConnectionDispositionAuthoritySnapshot");
    expect(source).not.toContain("usesPromotionFinalization");
  });
});
