import { z } from "zod";

export const COLLECTION_SKILL_BYTE_BUDGETS = {
  entry: 24_576,
  index: 32_768,
  bookOverview: 65_536,
  core: 131_072,
  glossary: 131_072,
  playbook: 131_072,
  chapter: 65_536,
  module: 65_536,
  catalogIndex: 262_144,
  openaiMetadata: 4_096,
} as const;

export const collectionSkillByteBudgetSchema = z.object({
  path: z.string().min(1),
  actualBytes: z.number().int().nonnegative(),
  maxBytes: z.number().int().positive(),
}).strict();

export type CollectionSkillByteBudget = z.infer<typeof collectionSkillByteBudgetSchema>;

export function collectionSkillByteBudget(path: string): number | null {
  if (path === "SKILL.md") return COLLECTION_SKILL_BYTE_BUDGETS.entry;
  if (path === "agents/openai.yaml") return COLLECTION_SKILL_BYTE_BUDGETS.openaiMetadata;
  if (path === "catalog/index.json") return COLLECTION_SKILL_BYTE_BUDGETS.catalogIndex;
  if (path === "catalog.md" || path.endsWith("/index.md")) return COLLECTION_SKILL_BYTE_BUDGETS.index;
  if (/^books\/[^/]+\.md$/.test(path)) return COLLECTION_SKILL_BYTE_BUDGETS.bookOverview;
  if (/^books\/[^/]+\/core\.md$/.test(path) || /^catalog\/core\/[^/]+\.json$/.test(path)) {
    return COLLECTION_SKILL_BYTE_BUDGETS.core;
  }
  if (/^glossary\/[^/]+\.md$/.test(path)) return COLLECTION_SKILL_BYTE_BUDGETS.glossary;
  if (/^playbooks\/[^/]+\.md$/.test(path)) return COLLECTION_SKILL_BYTE_BUDGETS.playbook;
  if (/^books\/[^/]+\/chapters\/[^/]+\.md$/.test(path) || /^catalog\/books\/[^/]+\/[^/]+\.json$/.test(path)) {
    return COLLECTION_SKILL_BYTE_BUDGETS.chapter;
  }
  if (/^modules\/[^/]+\.md$/.test(path)) return COLLECTION_SKILL_BYTE_BUDGETS.module;
  return null;
}

export function assertCollectionSkillByteBudget(path: string, contents: string): CollectionSkillByteBudget | null {
  const maxBytes = collectionSkillByteBudget(path);
  if (maxBytes === null) return null;
  const actualBytes = Buffer.byteLength(contents, "utf8");
  if (actualBytes > maxBytes) {
    throw new Error(`Skill file exceeds byte budget: ${path} actual=${actualBytes} max=${maxBytes}`);
  }
  return { path, actualBytes, maxBytes };
}

// Short aliases make the contract convenient for callers without duplicating
// the byte-counting implementation.
export const skillFileBudgetForPath = collectionSkillByteBudget;
export const assertSkillFileByteBudget = assertCollectionSkillByteBudget;
