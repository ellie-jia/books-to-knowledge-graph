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
      .toBe("67bc66e5a3dc61bc5a50ab607187c85e53e496cdfad8c6f37e3d588b7374426c");
    expect(sha256(new URL("../../../../docs/design/design-system.html", import.meta.url)))
      .toBe("82cd3324472dc12e4f91ba3215cba933fea039a3e7cce8e21e101f4c02404492");
  });

  it("locks the production presentation decisions", () => {
    const productSpec = readFileSync(fileURLToPath(new URL("../../../../docs/product/product-spec.md", import.meta.url)), "utf8");
    for (const token of [
      "Explore visual source of truth: g-knowledge-panorama-codex.html",
      "topic index: editorial rows, not a card grid",
      "panorama: horizontal book/theme stage plus sticky inspector",
      "full-graph、Authored Canvas、MethodChain 和单书地图统一使用 NodeDetails",
      "48rem` 以上使用 desktop non-modal rail",
      "PanoramaInspector 只负责主题和关系",
      "matrix viewport: max-height 68vh with sticky row and column headings",
    ]) expect(productSpec).toContain(token);
  });
});
