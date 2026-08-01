import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile as execFileCallback } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { GitPreflightError, defaultRunGit, runGitPreflight, type GitCommandResult, type RunGit } from "./git-preflight.js";

const execFile = promisify(execFileCallback);

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-git-preflight-"));
  return tempRoot;
}

async function initRealRepo(gitignoreBody: string): Promise<string> {
  const root = await freshRoot();
  await execFile("git", ["init", "-q"], { cwd: root });
  await execFile("git", ["config", "user.email", "test@example.com"], { cwd: root });
  await execFile("git", ["config", "user.name", "Test"], { cwd: root });
  await writeFile(join(root, ".gitignore"), gitignoreBody, "utf8");
  return root;
}

function ok(stdout = ""): GitCommandResult {
  return { code: 0, stdout, stderr: "" };
}

/** Builds a fake `runGit` that answers `check-ignore --no-index` per-pathspec and records every call. */
function fakeGit(options: {
  readonly ignored?: readonly string[];
  readonly notIgnored?: readonly string[];
  readonly commandErrorPathspecs?: readonly string[];
  readonly lsFilesStdout?: string;
  readonly lsFilesCode?: number;
  readonly notInsideWorkTree?: boolean;
  readonly calls?: { args: readonly string[]; cwd: string }[];
}): RunGit {
  const ignored = new Set(options.ignored ?? []);
  const notIgnored = new Set(options.notIgnored ?? []);
  const commandErrors = new Set(options.commandErrorPathspecs ?? []);
  return async (args, cwd) => {
    options.calls?.push({ args, cwd });
    if (args[0] === "rev-parse") {
      return options.notInsideWorkTree ? { code: 128, stdout: "", stderr: "fatal: not a git repository" } : ok("true\n");
    }
    if (args[0] === "check-ignore") {
      const pathspec = args[args.length - 1]!;
      if (commandErrors.has(pathspec)) return { code: 128, stdout: "", stderr: "fatal: bad pathspec" };
      if (ignored.has(pathspec)) return { code: 0, stdout: `${pathspec}\n`, stderr: "" };
      if (notIgnored.has(pathspec)) return { code: 1, stdout: "", stderr: "" };
      throw new Error(`unexpected check-ignore pathspec in test double: ${pathspec}`);
    }
    if (args[0] === "ls-files") {
      return { code: options.lsFilesCode ?? 0, stdout: options.lsFilesStdout ?? "", stderr: "" };
    }
    throw new Error(`unexpected git subcommand in test double: ${args[0]}`);
  };
}

const ALL_LOCAL_ONLY = ["data/", ".work/", "compiled/", "local-sources/", "build-report.json"];

describe("runGitPreflight (injected runGit)", () => {
  it("returns ok when every local-only path is ignored, untracked, and Skill references/ is not ignored", async () => {
    const calls: { args: readonly string[]; cwd: string }[] = [];
    const runGit = fakeGit({
      ignored: ALL_LOCAL_ONLY,
      notIgnored: [".agents/skills/demo/references/"],
      calls,
    });

    const result = await runGitPreflight("/workspace", [{ relativePath: ".agents/skills/demo" }], { runGit });

    expect(result).toEqual({ status: "ok" });
    const subcommands = new Set(calls.map((call) => call.args[0]));
    expect(subcommands).toEqual(new Set(["rev-parse", "check-ignore", "ls-files"]));
  });

  it("uses trailing-slash directory pathspecs and no-trailing-slash for the file pathspec", async () => {
    const calls: { args: readonly string[]; cwd: string }[] = [];
    const runGit = fakeGit({ ignored: ALL_LOCAL_ONLY, notIgnored: [], calls });

    await runGitPreflight("/workspace", [], { runGit });

    const checkIgnoreCalls = calls.filter((call) => call.args[0] === "check-ignore");
    const pathspecs = checkIgnoreCalls.map((call) => call.args[call.args.length - 1]);
    expect(pathspecs).toEqual(expect.arrayContaining(["data/", ".work/", "compiled/", "local-sources/", "build-report.json"]));
  });

  it("returns not_applicable outside a Git work tree without pretending success", async () => {
    const runGit = fakeGit({ notInsideWorkTree: true });

    const result = await runGitPreflight("/workspace", [{ relativePath: ".agents/skills/demo" }], { runGit });

    expect(result).toEqual({ status: "not_applicable" });
  });

  it("throws when a local-only directory is not ignored (exit code 1)", async () => {
    const runGit = fakeGit({
      ignored: ALL_LOCAL_ONLY.filter((path) => path !== "compiled/"),
      notIgnored: ["compiled/"],
    });

    const failure = runGitPreflight("/workspace", [], { runGit });

    await expect(failure).rejects.toThrow(GitPreflightError);
    await expect(failure).rejects.toThrow(/compiled\//);
  });

  it("throws on a check-ignore command error (exit code > 1), distinct from exit code 1", async () => {
    const runGit = fakeGit({
      ignored: ALL_LOCAL_ONLY.filter((path) => path !== "data/"),
      commandErrorPathspecs: ["data/"],
    });

    await expect(runGitPreflight("/workspace", [], { runGit })).rejects.toThrow(/执行失败/);
  });

  it("throws with the tracked-file list when ls-files reports non-empty stdout", async () => {
    const runGit = fakeGit({
      ignored: ALL_LOCAL_ONLY,
      lsFilesStdout: "build-report.json\n",
    });

    await expect(runGitPreflight("/workspace", [], { runGit })).rejects.toThrow(/build-report\.json/);
  });

  it("throws when ls-files itself fails", async () => {
    const runGit = fakeGit({ ignored: ALL_LOCAL_ONLY, lsFilesCode: 128 });

    await expect(runGitPreflight("/workspace", [], { runGit })).rejects.toThrow(/执行失败/);
  });

  it("throws when a Skill target's references/ is ignored, without hardcoding .agents/skills", async () => {
    const runGit = fakeGit({
      ignored: [...ALL_LOCAL_ONLY, ".claude/skills/custom/references/"],
    });

    await expect(
      runGitPreflight("/workspace", [{ relativePath: ".claude/skills/custom" }], { runGit }),
    ).rejects.toThrow(/references\//);
  });

  it("throws on a command error while checking a Skill target's references/", async () => {
    const runGit = fakeGit({
      ignored: ALL_LOCAL_ONLY,
      commandErrorPathspecs: [".agents/skills/demo/references/"],
    });

    await expect(
      runGitPreflight("/workspace", [{ relativePath: ".agents/skills/demo" }], { runGit }),
    ).rejects.toThrow(/执行失败/);
  });

  it("never invokes git rm or writes .gitignore", async () => {
    const calls: { args: readonly string[]; cwd: string }[] = [];
    const runGit = fakeGit({ ignored: ALL_LOCAL_ONLY, notIgnored: [".agents/skills/demo/references/"], calls });

    await runGitPreflight("/workspace", [{ relativePath: ".agents/skills/demo" }], { runGit });

    expect(calls.some((call) => call.args[0] === "rm")).toBe(false);
    expect(calls.some((call) => call.args.includes(".gitignore"))).toBe(false);
  });
});

describe("runGitPreflight (real git binary)", () => {
  it("passes against this project's own workspace root and .gitignore", async () => {
    const workspaceRoot = new URL("../../../../", import.meta.url).pathname;

    const result = await runGitPreflight(workspaceRoot, []);

    expect(result).toEqual({ status: "ok" });
  });

  it("reports not_applicable for a plain directory with no .git", async () => {
    const root = await freshRoot();

    const result = await runGitPreflight(root, []);

    expect(result).toEqual({ status: "not_applicable" });
  });

  it("passes in a fresh repo whose .gitignore matches the project convention, including a not-yet-created directory", async () => {
    const root = await initRealRepo(
      ["/data/", "/.work/", "/compiled/", "/local-sources/", "/build-report.json", ""].join("\n"),
    );
    await mkdir(join(root, ".agents/skills/demo/references"), { recursive: true });
    await writeFile(join(root, ".agents/skills/demo/references/index.json"), "{}", "utf8");

    const result = await runGitPreflight(root, [{ relativePath: ".agents/skills/demo" }]);

    expect(result).toEqual({ status: "ok" });
  });

  it("fails when a local-only directory is missing from .gitignore", async () => {
    const root = await initRealRepo(["/data/", "/.work/", "/build-report.json", ""].join("\n"));

    await expect(runGitPreflight(root, [])).rejects.toThrow(/compiled\//);
  });

  it("fails when build-report.json is tracked despite being ignored", async () => {
    const root = await initRealRepo(["/data/", "/.work/", "/compiled/", "/local-sources/", ""].join("\n"));
    await writeFile(join(root, "build-report.json"), "{}", "utf8");
    await execFile("git", ["add", "-f", "build-report.json"], { cwd: root });

    await expect(runGitPreflight(root, [])).rejects.toThrow(/build-report\.json/);
  });

  it("fails when a Skill target's references/ is accidentally ignored by a blanket rule", async () => {
    const root = await initRealRepo(
      ["/data/", "/.work/", "/compiled/", "/local-sources/", "/build-report.json", "references/", ""].join("\n"),
    );
    await mkdir(join(root, ".agents/skills/demo/references"), { recursive: true });

    await expect(runGitPreflight(root, [{ relativePath: ".agents/skills/demo" }])).rejects.toThrow(/references\//);
  });
});

describe("defaultRunGit", () => {
  it("returns the process exit code instead of throwing for a normal git failure", async () => {
    const root = await freshRoot();

    const result = await defaultRunGit(["check-ignore", "--no-index", "-q", "--", "anything"], root);

    expect(result.code).toBe(128); // not a git repository
  });
});
