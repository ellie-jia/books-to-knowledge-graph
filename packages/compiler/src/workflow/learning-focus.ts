import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { canonicalJsonFile } from "../canonical-json.js";
import { containedJoin } from "../collection-storage/paths.js";

const learningFocusSchema = z.object({
  schemaVersion: z.literal(1),
  focus: z.string().trim().min(1).max(500).nullable(),
}).strict();

function focusPath(runId: string): string {
  return `.work/collections/${runId}/learning-focus.json`;
}

export async function writeLearningFocus(workspaceRoot: string, runId: string, focus?: string): Promise<void> {
  const path = containedJoin(workspaceRoot, focusPath(runId));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, canonicalJsonFile(learningFocusSchema.parse({
    schemaVersion: 1,
    focus: focus?.trim() || null,
  })), "utf8");
}

export async function readLearningFocus(workspaceRoot: string, runId: string): Promise<string | null> {
  const raw = await readFile(containedJoin(workspaceRoot, focusPath(runId)), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    },
  );
  return raw === null ? null : learningFocusSchema.parse(JSON.parse(raw) as unknown).focus;
}
