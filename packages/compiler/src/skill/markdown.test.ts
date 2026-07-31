import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import {
  escapeMarkdownText,
  markdownHeading,
  renderFrontmatter,
  renderMarkdown,
} from "./markdown.js";

describe("Markdown serialization", () => {
  it("quotes YAML frontmatter values containing quotes and newlines", () => {
    const frontmatter = renderFrontmatter([
      ["name", "demo"],
      ["description", "a \"quoted\" value\n---\n<script>"],
    ]);

    expect(frontmatter).toMatch(/^---\nname: "demo"\ndescription: /);
    expect(frontmatter.match(/^---$/gm)).toHaveLength(2);
    expect(parseYaml(frontmatter.slice(4, -4))).toEqual({
      name: "demo",
      description: "a \"quoted\" value\n---\n<script>",
    });
  });

  it("renders hostile headings as inert Markdown text", () => {
    const heading = markdownHeading(2, "---\n<script>alert(`x`)</script>");

    expect(heading).toBe("## --- &lt;script&gt;alert(\\`x\\`)&lt;/script&gt;");
    expect(heading).not.toContain("\n---");
    expect(heading).not.toContain("<script>");
  });

  it("escapes inline HTML and Markdown control characters", () => {
    expect(escapeMarkdownText("<b>`value` * [x] \\ ok")).toBe(
      "&lt;b&gt;\\`value\\` \\* \\[x\\] \\\\ ok",
    );
  });

  it("normalizes blank lines and writes exactly one trailing newline", () => {
    expect(renderMarkdown(["# Title\n\n", "\nBody\n\n\n", ""])).toBe(
      "# Title\n\nBody\n",
    );
  });
});
