/**
 * The heading id algorithm shared by the Compiler and the Web Skill browser.
 * Keep this deliberately small: catalog fragments are a projection of the
 * rendered Markdown heading stream, not an independent slug namespace.
 */
export function slugifyMarkdownHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/gu, "-");
}

export function createMarkdownHeadingIdFactory(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base = slugifyMarkdownHeading(text);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };
}
