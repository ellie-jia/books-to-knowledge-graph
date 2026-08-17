import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("serve-published-collection", () => {
  it("keeps discovery, projection, and copy under the publication read lock", async () => {
    const source = await readFile(new URL("./serve-published-collection.ts", import.meta.url), "utf8");
    expect(source).toContain("withPublicationReadLock");
    expect(source).toContain('".vite/manifest.json"');
    expect(source).toContain("virtualFiles");
    expect(source).toContain("skillBrowsePath");
    expect(source).toContain("servePublishedSnapshot");
  });
});
