import { describe, expect, it } from "vitest";
import { runChapterAnalysisCommand } from "./cli.js";

describe("chapter analysis CLI grammar", () => {
  it("rejects relative workspaces before reading a run", async () => {
    await expect(runChapterAnalysisCommand("validate-completions", ["--run", "run-a", "--workspace", "."]))
      .rejects.toThrow(/绝对路径/);
  });

  it("rejects unknown flags and positional arguments", async () => {
    await expect(runChapterAnalysisCommand("validate-completions", ["--run", "run-a", "--workspace", "/tmp", "--json"]))
      .rejects.toThrow(/--json/);
    await expect(runChapterAnalysisCommand("validate-completions", ["run-a", "--workspace", "/tmp"]))
      .rejects.toThrow(/run-a/);
  });

  it("requires the explicit finalization write acknowledgement", async () => {
    await expect(runChapterAnalysisCommand("finalize", ["--run", "run-a", "--workspace", "/tmp"]))
      .rejects.toThrow(/write-curation-complete/);
  });
});
