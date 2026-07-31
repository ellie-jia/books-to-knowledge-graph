const YAML_KEY = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** JSON string literals are valid YAML double-quoted scalars and escape embedded newlines. */
function yamlString(value: string): string {
  return JSON.stringify(value).replace(/[\u2028\u2029]/g, (character) =>
    character === "\u2028" ? "\\u2028" : "\\u2029",
  );
}

export function renderFrontmatter(
  entries: readonly (readonly [key: string, value: string])[],
): string {
  const seen = new Set<string>();
  const lines = entries.map(([key, value]) => {
    if (!YAML_KEY.test(key) || seen.has(key)) {
      throw new Error(`invalid or duplicate frontmatter key: ${key}`);
    }
    seen.add(key);
    return `${key}: ${yamlString(value)}`;
  });
  return ["---", ...lines, "---", ""].join("\n");
}

/** Render authored text as Markdown text, never as raw HTML or Markdown structure. */
export function escapeMarkdownText(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([`*_[\]])/g, "\\$1")
    .replace(/[\r\n]+/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

export function markdownHeading(level: number, title: string): string {
  if (!Number.isInteger(level) || level < 1 || level > 6) {
    throw new Error(`invalid Markdown heading level: ${level}`);
  }
  return `${"#".repeat(level)} ${escapeMarkdownText(title)}`;
}

/** Join semantic blocks with stable spacing and exactly one final newline. */
export function renderMarkdown(blocks: readonly string[]): string {
  const normalized = blocks
    .map((block) => block.replace(/\r\n?/g, "\n").trim())
    .filter((block) => block.length > 0)
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n");
  return `${normalized}\n`;
}
