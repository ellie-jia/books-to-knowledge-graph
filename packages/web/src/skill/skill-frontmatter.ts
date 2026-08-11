export type SkillFrontmatter = {
  readonly name: string | null;
  readonly description: string | null;
};

export type ParsedSkillMarkdown = {
  readonly frontmatter: SkillFrontmatter;
  readonly body: string;
};

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 2) return trimmed;
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if (first !== last || (first !== '"' && first !== "'")) return trimmed;
  if (first === '"') {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed.slice(1, -1);
}

/** Remove the small, fixed frontmatter contract emitted by the Skill compiler. */
export function parseSkillFrontmatter(content: string): ParsedSkillMarkdown {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return { frontmatter: { name: null, description: null }, body: content };

  let name: string | null = null;
  let description: string | null = null;
  for (const line of match[1]!.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    const value = unquote(line.slice(separator + 1));
    if (key === "name") name = value;
    if (key === "description") description = value;
  }

  return { frontmatter: { name, description }, body: content.slice(match[0].length) };
}
