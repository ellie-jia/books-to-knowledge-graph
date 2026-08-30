import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { semanticKeySchema } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { containedJoin } from "../collection-storage/paths.js";

const sourceReuseDecisionsSchema = z.object({
  schemaVersion: z.literal(1),
  keepPreviousBookKeys: z.array(semanticKeySchema).superRefine((keys, context) => {
    if (new Set(keys).size !== keys.length || keys.some((key, index) => index > 0 && keys[index - 1]!.localeCompare(key) >= 0)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "keepPreviousBookKeys 必须排序且唯一" });
    }
  }),
}).strict();

function decisionsPath(runId: string): string {
  return `.work/collections/${runId}/source-reuse-decisions.json`;
}

export async function writeSourceReuseDecisions(
  workspaceRoot: string,
  runId: string,
  keepPreviousBookKeys: readonly string[],
): Promise<void> {
  const path = containedJoin(workspaceRoot, decisionsPath(runId));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, canonicalJsonFile(sourceReuseDecisionsSchema.parse({
    schemaVersion: 1,
    keepPreviousBookKeys: [...keepPreviousBookKeys].sort(),
  })), "utf8");
}

export async function readSourceReuseDecisions(
  workspaceRoot: string,
  runId: string,
): Promise<ReadonlySet<string>> {
  const path = containedJoin(workspaceRoot, decisionsPath(runId));
  const raw = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (raw === null) return new Set();
  return new Set(sourceReuseDecisionsSchema.parse(JSON.parse(raw) as unknown).keepPreviousBookKeys);
}
