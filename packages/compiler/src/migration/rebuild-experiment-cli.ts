import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import type { CollectionLearningSynthesis } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import type { PreparedLearningBuild } from "../runtime/learning-build.js";
import {
  acceptRebuildExperimentCandidate,
  prepareRebuildExperimentCandidate,
  type RebuildExperimentBook,
} from "./rebuild-experiment.js";

/**
 * TEMPORARY (plan Task 9). Thin CLI wrapper over `rebuild-experiment.ts`'s core orchestration —
 * delete this file, `rebuild-experiment.ts`, and `packages/schema/src/rebuild-experiment.ts` once
 * every existing Collection has accepted or rejected its migration candidate, and remove the
 * `rebuild-experiment` case from `compile/cli.ts`'s switch.
 *
 * `prepare` writes the resulting `PreparedLearningBuild` to a JSON file under
 * `.work/rebuild-experiments/` so a later, separate `accept` invocation (run only after a human
 * has reviewed the sealed candidate) can read it back — `PreparedLearningBuild` is plain,
 * JSON-safe data, and `acceptRebuildExperimentCandidate`/`activatePreparedBuild` re-verify the
 * sealed build's integrity regardless, so this file is a convenience handoff, not a trust boundary.
 */

function readFlag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function requireFlag(args: readonly string[], name: string): string {
  const value = readFlag(args, name);
  if (value === undefined) throw new Error(`缺少必需参数 --${name}`);
  return value;
}

function assertAbsoluteWorkspace(command: string, value: string): string {
  if (!isAbsolute(value)) throw new Error(`${command}：--workspace 必须是绝对路径：${value}`);
  return value;
}

async function readJsonFile<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

function preparedFilePath(workspaceRoot: string, candidateBuildId: string): string {
  return resolve(workspaceRoot, ".work/rebuild-experiments", `${candidateBuildId}.json`);
}

async function runPrepare(args: readonly string[]): Promise<Record<string, unknown>> {
  const workspaceRoot = assertAbsoluteWorkspace("rebuild-experiment prepare", requireFlag(args, "workspace"));
  const books = await readJsonFile<readonly RebuildExperimentBook[]>(requireFlag(args, "books-file"));
  const synthesis = await readJsonFile<CollectionLearningSynthesis>(requireFlag(args, "synthesis-file"));
  const { prepared, result } = await prepareRebuildExperimentCandidate({
    workspaceRoot,
    legacyCollectionRef: requireFlag(args, "legacy-collection"),
    collectionName: requireFlag(args, "collection-name"),
    description: requireFlag(args, "description"),
    skillName: requireFlag(args, "skill-name"),
    skillOutputPath: requireFlag(args, "skill-output-path"),
    books,
    synthesis,
    curationFingerprint: requireFlag(args, "curation-fingerprint"),
  });
  const preparedPath = preparedFilePath(workspaceRoot, result.candidateBuildId);
  await mkdir(dirname(preparedPath), { recursive: true });
  await writeFile(preparedPath, canonicalJsonFile(prepared), "utf8");
  return { ...result, preparedFile: preparedPath };
}

async function runAccept(args: readonly string[]): Promise<Record<string, unknown>> {
  const workspaceRoot = assertAbsoluteWorkspace("rebuild-experiment accept", requireFlag(args, "workspace"));
  const prepared = await readJsonFile<PreparedLearningBuild>(requireFlag(args, "prepared-file"));
  if (prepared.workspaceRoot !== workspaceRoot) {
    throw new Error("rebuild-experiment accept：prepared-file 的 workspaceRoot 与 --workspace 不一致");
  }
  return acceptRebuildExperimentCandidate(prepared);
}

export async function runRebuildExperimentCommand(args: readonly string[]): Promise<Record<string, unknown>> {
  const [subcommand, ...rest] = args;
  if (subcommand === "prepare") return runPrepare(rest);
  if (subcommand === "accept") return runAccept(rest);
  throw new Error("rebuild-experiment：子命令必须是 prepare 或 accept");
}
