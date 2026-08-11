import { describe, expect, it } from "vitest";
import { createMarkdownHeadingIdFactory, slugifyMarkdownHeading } from "./markdown-heading.js";

describe("markdown heading ids", () => {
  it("uses the shared Unicode-safe slug algorithm", () => {
    expect(slugifyMarkdownHeading("  Hello, 世界!  ")).toBe("hello-世界");
    expect(slugifyMarkdownHeading("A   B — C")).toBe("a-b-c");
  });

  it("suffixes duplicate headings in document order", () => {
    const next = createMarkdownHeadingIdFactory();
    expect([next("Heading"), next("Heading"), next("Heading")]).toEqual(["heading", "heading-1", "heading-2"]);
    expect(next("背景")).toBe("背景");
    expect(next("背景")).toBe("背景-1");
  });
});
