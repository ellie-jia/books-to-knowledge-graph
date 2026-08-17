// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (path: string): string => readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), "utf8");
const bookMap = source("docs/design/explore-samples/i-book-map-codex.html");
const question = source("docs/design/explore-samples/h-question-solving.html");
const css = source("packages/web/src/styles.css");

describe("single-book map visual reference contract", () => {
  it("pins the exact approved prototype sources", () => {
    expect(createHash("sha256").update(bookMap).digest("hex")).toBe("aafb01e3a25d3fccd31e46404e79e1c556b95b78ff3d8e45c9dbb17cd2cba111");
    expect(createHash("sha256").update(question).digest("hex")).toBe("2e28654ff719c03a595cf528cd8114d48fd3747d3b5d58a2bc3ae19a95961312");
  });

  it("keeps the book-map source structure explicit", () => {
    expect(bookMap).toMatch(/theme|strand/i);
    expect(bookMap).toMatch(/chapter|row/i);
    expect(bookMap).toMatch(/gap|non-contiguous|coverage/i);
    expect(bookMap).toMatch(/source|paragraph|location/i);
    expect(bookMap).toMatch(/summary|details|disclosure/i);
  });

  it("pins the question prototype rail and narrow sheet contracts", () => {
    expect(question).toContain(".npanel");
    expect(question).toMatch(/bottom-sheet|bottom sheet/i);
    expect(question).toMatch(/backdrop|overlay/i);
  });

  it("requires production CSS to use repository tokens for these surfaces", () => {
    expect(css).toContain("--page-gutter");
    expect(css).toContain("--font-serif");
    expect(css).toContain("--font-mono");
    expect(css).toContain("--rule");
    expect(css).not.toContain("prototype-only");
  });
});
