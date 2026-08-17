import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("serve-published-collection", () => {
  it("uses the verified snapshot launcher", async () => {
    const source = await readFile(new URL("./serve-published-collection.ts", import.meta.url), "utf8");
    expect(source).toContain("createVerifiedPublishedSnapshot");
    expect(source).toContain("servePublishedSnapshot");
  });
});
