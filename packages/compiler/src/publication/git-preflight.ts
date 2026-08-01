import { execFile } from "node:child_process";

export type GitCommandResult = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
};

/** Injected so tests can simulate exit codes without a real repository. */
export type RunGit = (args: readonly string[], cwd: string) => Promise<GitCommandResult>;

export class GitPreflightError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitPreflightError";
  }
}

export type GitPreflightResult = { readonly status: "ok" } | { readonly status: "not_applicable" };

/** Directory pathspecs always carry a trailing slash so `--no-index` matches even before first publish creates them. */
const LOCAL_ONLY_DIRECTORIES = ["data", ".work", "compiled", "local-sources"] as const;
const LOCAL_ONLY_FILES = ["build-report.json"] as const;

/** `execFile`, never a shell string — arguments cannot be reinterpreted by a shell. */
export function defaultRunGit(args: readonly string[], cwd: string): Promise<GitCommandResult> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      "git",
      [...args],
      { cwd, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && typeof (error as NodeJS.ErrnoException).code !== "number") {
          reject(error);
          return;
        }
        const code = (error as { readonly code?: number } | null)?.code ?? 0;
        resolvePromise({ code, stdout, stderr });
      },
    );
  });
}

function fishCommand(args: readonly string[]): string {
  return `git ${args.join(" ")}`;
}

async function assertIgnored(runGit: RunGit, workspaceRoot: string, pathspec: string): Promise<void> {
  const args = ["check-ignore", "--no-index", "-q", "--", pathspec];
  const result = await runGit(args, workspaceRoot);
  if (result.code === 1) {
    throw new GitPreflightError(
      `本地专属路径未被 .gitignore 忽略，发布前必须先修复：${pathspec}\n` +
        `请手动运行核实：${fishCommand(["check-ignore", "-v", "--", pathspec])}`,
    );
  }
  if (result.code > 1) {
    throw new GitPreflightError(
      `${fishCommand(args)} 执行失败（exit ${result.code}）：${result.stderr.trim()}`,
    );
  }
}

/**
 * Read-only Git boundary check: local-only partitions must be ignored and untracked, and every
 * project-level Skill target's `references/` must not be swallowed by an unrelated ignore rule.
 * Never runs `git rm` or touches `.gitignore` — a violation is reported for a human to fix.
 */
export async function runGitPreflight(
  workspaceRoot: string,
  skillTargets: readonly { readonly relativePath: string }[],
  deps: { readonly runGit?: RunGit } = {},
): Promise<GitPreflightResult> {
  const runGit = deps.runGit ?? defaultRunGit;

  const workTree = await runGit(["rev-parse", "--is-inside-work-tree"], workspaceRoot);
  if (workTree.code !== 0 || workTree.stdout.trim() !== "true") {
    return { status: "not_applicable" };
  }

  for (const directory of LOCAL_ONLY_DIRECTORIES) {
    await assertIgnored(runGit, workspaceRoot, `${directory}/`);
  }
  for (const file of LOCAL_ONLY_FILES) {
    await assertIgnored(runGit, workspaceRoot, file);
  }

  const trackedPathspecs = [...LOCAL_ONLY_DIRECTORIES, ...LOCAL_ONLY_FILES];
  const lsFilesArgs = ["ls-files", "--", ...trackedPathspecs];
  const lsFiles = await runGit(lsFilesArgs, workspaceRoot);
  if (lsFiles.code !== 0) {
    throw new GitPreflightError(`${fishCommand(lsFilesArgs)} 执行失败（exit ${lsFiles.code}）：${lsFiles.stderr.trim()}`);
  }
  if (lsFiles.stdout.trim().length > 0) {
    throw new GitPreflightError(
      `以下本地专属路径仍被 Git 跟踪，发布前必须先从版本控制移除：\n${lsFiles.stdout.trim()}\n` +
        `请手动运行核实：${fishCommand(lsFilesArgs)}`,
    );
  }

  for (const target of skillTargets) {
    const referencesPathspec = `${target.relativePath}/references/`;
    const args = ["check-ignore", "--no-index", "-q", "--", referencesPathspec];
    const result = await runGit(args, workspaceRoot);
    if (result.code === 0) {
      throw new GitPreflightError(
        `Skill 目标的 references/ 被 Git 忽略，Agent 从版本控制检出后将读不到来源引用：${referencesPathspec}\n` +
          `请手动运行核实：${fishCommand(["check-ignore", "-v", "--", referencesPathspec])}`,
      );
    }
    if (result.code > 1) {
      throw new GitPreflightError(`${fishCommand(args)} 执行失败（exit ${result.code}）：${result.stderr.trim()}`);
    }
  }

  return { status: "ok" };
}
