// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function sha256(path: URL): string {
  return createHash("sha256").update(readFileSync(fileURLToPath(path))).digest("hex");
}

describe("Explore visual contract", () => {
  it("keeps the approved prototype and design system immutable", () => {
    expect(sha256(new URL("../../../../docs/design/explore-samples/g-knowledge-panorama-codex.html", import.meta.url)))
      .toBe("468e3b0a693aa43f380422c56eb6981a2f37b7aabc400da4d31a5dc5a77444b6");
    expect(sha256(new URL("../../../../docs/design/design-system.html", import.meta.url)))
      .toBe("82cd3324472dc12e4f91ba3215cba933fea039a3e7cce8e21e101f4c02404492");
  });

  it("locks the production presentation decisions", () => {
    const productSpec = readFileSync(fileURLToPath(new URL("../../../../docs/product/product-spec.md", import.meta.url)), "utf8");
    for (const token of [
      "Explore visual source of truth: g-knowledge-panorama-codex.html",
      "topic index: editorial rows, not a card grid",
      "panorama: horizontal book/theme stage plus sticky inspector",
      "full-graph node details render inline in the panorama inspector",
      "matrix viewport: max-height 68vh with sticky row and column headings",
    ]) expect(productSpec).toContain(token);
  });
});
