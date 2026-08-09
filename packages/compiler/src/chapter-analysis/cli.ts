import { isAbsolute } from "node:path";
import { finalizeChapterCoverage, validateChapterCompletions } from "./finalize.js";

export type ChapterAnalysisCommand = "validate-completions" | "finalize";

function flag(args: readonly string[], name: string): string {
  const index = args.indexOf(`--${name}`);
  const value = index >= 0 ? args[index + 1] : undefined;
  if (!value || value.startsWith("--")) throw new Error(`缺少必需参数 --${name}`);
  return value;
}

function assertArgs(command: ChapterAnalysisCommand, args: readonly string[]): void {
  const allowed = new Set(["run", "workspace", ...(command === "finalize" ? ["write-curation-complete"] : [])]);
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;
    if (!token.startsWith("--")) throw new Error(`${command}：无法识别的参数：${token}`);
    const name = token.slice(2);
    if (!allowed.has(name)) throw new Error(`${command}：无法识别的参数 --${name}`);
    if (name !== "write-curation-complete") index += 1;
  }
  if (command === "finalize" && !args.includes("--write-curation-complete")) {
    throw new Error("finalize：必须明确指定 --write-curation-complete");
  }
}

export async function runChapterAnalysisCommand(
  command: ChapterAnalysisCommand,
  args: readonly string[],
): Promise<string> {
  assertArgs(command, args);
  const runId = flag(args, "run");
  const workspace = flag(args, "workspace");
  if (!isAbsolute(workspace)) throw new Error(`--workspace 必须是绝对路径：${workspace}`);
  if (command === "validate-completions") {
    const result = await validateChapterCompletions(workspace, runId);
    return JSON.stringify({
      command,
      runId,
      chapters: result.chapters.map((chapter) => ({
        bookKey: chapter.bookKey,
        chapterKey: chapter.chapterKey,
        chunkCount: chapter.plannedChunks.length,
      })),
    });
  }
  const result = await finalizeChapterCoverage(workspace, runId);
  return JSON.stringify({ command, runId, curationCompletePath: result.curationCompletePath });
}

export async function main(args: readonly string[] = process.argv.slice(2)): Promise<void> {
  const command = args[0] as ChapterAnalysisCommand | undefined;
  if (command !== "validate-completions" && command !== "finalize") {
    throw new Error("用法：validate-completions|finalize --run <RUN_ID> --workspace <ABS> [--write-curation-complete]");
  }
  console.log(await runChapterAnalysisCommand(command, args.slice(1)));
}

if (process.argv[1]?.endsWith("chapter-analysis/cli.ts") || process.argv[1]?.endsWith("chapter-analysis/cli.js")) {
  await main();
}
