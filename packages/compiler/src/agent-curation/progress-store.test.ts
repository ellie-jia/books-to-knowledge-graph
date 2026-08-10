import { readFile, stat } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeAgentProgress, readAgentProgress, hashAgentProgress } from "./progress-store.js";
import type { AgentCurationProgress } from "@bkg/schema";

const RUN = `run_${"b".repeat(32)}`;
const SHA = `sha256:${"b".repeat(64)}`;
const initial: AgentCurationProgress = {
  schemaVersion: 1, runId: RUN, requestHash: SHA, profile: "quick",
  requiredStages: ["book-maps", "connections"], currentStageIndex: 0, completedStageHashes: [],
  revision: 0, previousHash: null,
};

describe("Agent curation progress store", () => {
  it("writes canonical restricted progress and resumes with CAS", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-progress-"));
    const first = await writeAgentProgress(root, initial);
    expect((await readAgentProgress(root, RUN)).requestHash).toBe(SHA);
    const next = { ...initial, currentStageIndex: 1, completedStageHashes: [{ stage: "book-maps" as const, completionHash: SHA }], revision: 1, previousHash: first.hash };
    await writeAgentProgress(root, next, { expectedRevision: 0, expectedPreviousHash: first.hash });
    expect((await readAgentProgress(root, RUN)).currentStageIndex).toBe(1);
    await expect(writeAgentProgress(root, { ...next, revision: 2, previousHash: hashAgentProgress(next) }, { expectedRevision: 0, expectedPreviousHash: first.hash })).rejects.toThrow(/CAS/);
    const mode = (await stat(join(root, `.work/collections/${RUN}/agent-curation`))).mode & 0o777;
    expect(mode).toBe(0o700);
    expect((await stat(join(root, `.work/collections/${RUN}/agent-curation/progress.json`))).mode & 0o777).toBe(0o600);
    expect((await readFile(join(root, `.work/collections/${RUN}/agent-curation/progress.json`), "utf8")).endsWith("\n")).toBe(true);
  });

  it("does not silently overwrite an existing progress record", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-progress-"));
    await writeAgentProgress(root, initial);
    await expect(writeAgentProgress(root, initial)).rejects.toThrow(/已存在/);
  });
});
