import { chmod, lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { agentCurationProgressSchema, type AgentCurationProgress } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";

function progressPath(workspaceRoot: string, runId: string): string {
  const root = resolve(workspaceRoot);
  const target = resolve(root, `.work/collections/${runId}/agent-curation/progress.json`);
  if (target !== root && !target.startsWith(`${root}${sep}`)) throw new Error("Agent progress 路径逃出 workspace");
  return target;
}

async function assertNoSymlink(path: string): Promise<void> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error(`Agent progress 不得是 symlink：${path}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function hashAgentProgress(progress: AgentCurationProgress): string {
  return hashCanonical(progress);
}

export async function readAgentProgress(workspaceRoot: string, runId: string): Promise<AgentCurationProgress> {
  const path = progressPath(workspaceRoot, runId);
  await assertNoSymlink(path);
  return agentCurationProgressSchema.parse(JSON.parse(await readFile(path, "utf8")));
}

export async function writeAgentProgress(
  workspaceRoot: string,
  progress: AgentCurationProgress,
  options: { readonly expectedRevision?: number; readonly expectedPreviousHash?: string | null } = {},
): Promise<{ readonly progress: AgentCurationProgress; readonly hash: string }> {
  const parsed = agentCurationProgressSchema.parse(progress);
  const path = progressPath(workspaceRoot, parsed.runId);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await chmod(dirname(path), 0o700);
  let current: AgentCurationProgress | null = null;
  try { current = await readAgentProgress(workspaceRoot, parsed.runId); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (options.expectedRevision !== undefined) {
    if (!current || current.revision !== options.expectedRevision || hashAgentProgress(current) !== options.expectedPreviousHash) {
      throw new Error("Agent progress CAS 失败：revision 或 previousHash 已变化");
    }
  } else if (current) {
    throw new Error("Agent progress 已存在，必须显式使用 CAS 更新");
  }
  const temporary = `${path}.tmp-${process.pid}`;
  await assertNoSymlink(temporary);
  await writeFile(temporary, canonicalJsonFile(parsed), { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
  return { progress: parsed, hash: hashAgentProgress(parsed) };
}
