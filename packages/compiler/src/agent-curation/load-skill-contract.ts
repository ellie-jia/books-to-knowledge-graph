import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";

const stageSchema = z.enum(["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"]);
const contractSchema = z.object({
  schemaVersion: z.literal(1),
  skillVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  profileContractVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  promptVersions: z.object({
    chapterDigest: z.string(), bookMap: z.string(), connections: z.string(), presentations: z.string(), viewGuide: z.string(), qualityReview: z.string(),
  }).strict(),
  dependencyScopes: z.object({
    curationProfile: z.array(stageSchema), chapterDigest: z.array(stageSchema), bookMap: z.array(stageSchema),
    connections: z.array(stageSchema), presentations: z.array(stageSchema), viewGuide: z.array(stageSchema), qualityReview: z.array(stageSchema),
  }).strict(),
}).strict();

export type SkillContract = z.infer<typeof contractSchema>;
export type LoadedSkillContract = SkillContract & { readonly skillRoot: string; readonly name: "curate-book-collection"; readonly treeHash: string; readonly semanticFiles: readonly string[] };

function assertRegularFile(path: string): void {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Skill 文件必须是普通文件：${path}`);
}

function readSkillName(skillPath: string): string {
  const text = readFileSync(skillPath, "utf8");
  const match = text.match(/^---\s*\nname:\s*([^\n]+)\s*\n/m);
  if (!match) throw new Error("SKILL.md 缺少 name frontmatter");
  return match[1]!.trim();
}

function semanticFiles(root: string): string[] {
  const skill = join(root, "SKILL.md");
  const references = join(root, "references");
  assertRegularFile(skill);
  const names = readdirSync(references, { withFileTypes: true }).map((entry) => {
    if (!entry.isFile() || entry.isSymbolicLink() || entry.name === ".DS_Store") {
      throw new Error(`Skill references 只能包含普通文件且不得包含 .DS_Store：${entry.name}`);
    }
    return `references/${entry.name}`;
  }).sort();
  return ["SKILL.md", ...names];
}

export function computeSkillTreeHash(skillRoot: string): string {
  const root = resolve(skillRoot);
  const hash = createHash("sha256");
  for (const path of semanticFiles(root)) {
    const bytes = readFileSync(join(root, path));
    hash.update(path, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(bytes);
    hash.update(Buffer.from([0]));
  }
  return `sha256:${hash.digest("hex")}`;
}

export function loadSkillContract(skillRoot: string, expectedName = "curate-book-collection"): LoadedSkillContract {
  const root = resolve(skillRoot);
  const skillPath = join(root, "SKILL.md");
  const contractPath = join(root, "references", "contract.json");
  assertRegularFile(skillPath);
  assertRegularFile(contractPath);
  const name = readSkillName(skillPath);
  if (name !== expectedName || resolve(root).split("/").at(-1) !== expectedName) {
    throw new Error(`Skill 名称或目录不匹配：${name}`);
  }
  const contract = contractSchema.parse(JSON.parse(readFileSync(contractPath, "utf8")));
  const files = semanticFiles(root);
  return { ...contract, skillRoot: root, name: "curate-book-collection", treeHash: computeSkillTreeHash(root), semanticFiles: files };
}

export { contractSchema as skillContractSchema };
