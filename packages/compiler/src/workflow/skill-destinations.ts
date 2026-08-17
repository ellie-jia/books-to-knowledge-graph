import { lstat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { semanticKeySchema } from "@bkg/schema";
import { APPROVED_SKILL_ROOTS } from "../skill/manifest.js";

export type SkillDestinationChoice = {
  readonly root: string;
  readonly skillOutputPath: string;
  readonly rootState: "existing" | "creatable";
  readonly recommended: boolean;
};

export class SkillDestinationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillDestinationError";
  }
}

/** Rejects a symlinked or non-directory workspace root without changing missing-root behavior. */
async function inspectWorkspaceRoot(workspaceRoot: string): Promise<void> {
  let stats;
  try {
    stats = await lstat(workspaceRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (stats.isSymbolicLink()) throw new SkillDestinationError("workspaceRoot 是 symlink，拒绝使用");
  if (!stats.isDirectory()) throw new SkillDestinationError("workspaceRoot 必须是目录");
}

/** Rejects a symlinked ancestor at any depth; returns false only for a genuinely absent path. */
async function inspectRoot(workspaceRoot: string, root: string): Promise<"existing" | "creatable"> {
  const segments = root.split("/");
  let current = workspaceRoot;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    let stats;
    try {
      stats = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "creatable";
      throw error;
    }
    if (stats.isSymbolicLink()) throw new SkillDestinationError(`Skill 根目录祖先是 symlink，拒绝使用：${root}`);
    if (!stats.isDirectory()) {
      if (index === segments.length - 1) throw new SkillDestinationError(`Skill 根目录不是目录：${root}`);
      throw new SkillDestinationError(`Skill 根目录祖先不是目录：${root}`);
    }
  }
  return "existing";
}

export async function discoverSkillDestinations(
  workspaceRoot: string,
  skillName: string,
): Promise<readonly SkillDestinationChoice[]> {
  if (workspaceRoot.length === 0 || !workspaceRoot.startsWith(sep)) {
    throw new SkillDestinationError("workspaceRoot 必须是绝对路径");
  }
  if (!semanticKeySchema.safeParse(skillName).success) {
    throw new SkillDestinationError("skillName 必须是合法的 semantic slug");
  }
  const normalizedWorkspaceRoot = resolve(workspaceRoot);
  await inspectWorkspaceRoot(normalizedWorkspaceRoot);
  const collected: SkillDestinationChoice[] = [];
  const failures: string[] = [];
  for (const root of APPROVED_SKILL_ROOTS) {
    let rootState: "existing" | "creatable";
    try {
      rootState = await inspectRoot(normalizedWorkspaceRoot, root);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    collected.push({ root, skillOutputPath: `${root}/${skillName}`, rootState, recommended: false });
  }
  if (collected.length === 0) {
    throw new SkillDestinationError(`没有安全的 Skill 落点：${failures.join("；")}`);
  }
  // Return every safe option. The user cannot choose a destination that was never displayed, so
  // trimming the list here would reintroduce the very failure this task exists to fix. Exactly one
  // entry is marked recommended: the first existing approved root, else the first creatable one.
  const existing = collected.filter((choice) => choice.rootState === "existing");
  const recommendedPath = (existing[0] ?? collected[0])!.skillOutputPath;
  const withRecommendation = collected.map((choice) => ({
    ...choice,
    recommended: choice.skillOutputPath === recommendedPath,
  }));
  return withRecommendation.sort((left, right) => left.skillOutputPath < right.skillOutputPath ? -1 : 1);
}
