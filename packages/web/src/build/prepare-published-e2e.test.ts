import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WORKFLOW_RUN_SCHEMA_VERSION } from "@bkg/schema";
import { preparePublishedE2E, type PublishedE2ECommandRunner } from "../../scripts/prepare-published-e2e.js";

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

async function workspace(routes: string[]): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-published-e2e-"));
  await mkdir(join(root, "curation/collections"), { recursive: true });
  for (const route of routes) {
    await mkdir(join(root, "curation/collections", route), { recursive: true });
    await writeFile(join(root, "curation/collections", route, "collection.yaml"), "id: fixture\n", "utf8");
  }
  return root;
}

describe("preparePublishedE2E", () => {
  it("builds once and publishes every authority route in sorted order", async () => {
    const projectRoot = await workspace(["z-route", "a-route"]);
    const calls: Array<{ command: string; args: readonly string[]; cwd: string }> = [];
    const runner: PublishedE2ECommandRunner = async (command, args, options) => {
      calls.push({ command, args, cwd: options.cwd });
    };
    await expect(preparePublishedE2E(projectRoot, runner)).resolves.toEqual(["a-route", "z-route"]);
    expect(calls).toEqual([
      { command: "npm", args: ["run", "build"], cwd: projectRoot },
      {
        command: "npm",
        args: ["run", "compile", "--", "publish", "--route", "a-route", "--route", "z-route"],
        cwd: projectRoot,
      },
    ]);
  });

  it("fails before build/server orchestration when no authority route exists", async () => {
    const projectRoot = await workspace([]);
    const runner: PublishedE2ECommandRunner = async () => {
      throw new Error("runner must not be called");
    };
    await expect(preparePublishedE2E(projectRoot, runner)).rejects.toThrow(/at least one/);
  });

  it("passes the latest completed Agent-curation run as an explicit publish authorization", async () => {
    const projectRoot = await workspace(["agent-route"]);
    const runId = `run_${"a".repeat(32)}`;
    await mkdir(join(projectRoot, `.work/collections/${runId}/agent-curation`), { recursive: true });
    await writeFile(join(projectRoot, `.work/collections/${runId}/agent-curation/progress.json`), "{}\n", "utf8");
    await writeFile(join(projectRoot, `.work/collections/${runId}/workflow-run.json`), JSON.stringify({ schemaVersion: WORKFLOW_RUN_SCHEMA_VERSION, status: "published", targetRouteKey: "agent-route", revision: 6, updatedAt: "2026-08-10T00:00:00.000Z" }), "utf8");
    const calls: Array<readonly string[]> = [];
    await preparePublishedE2E(projectRoot, async (_command, args) => { calls.push(args); });
    expect(calls[1]).toEqual(["run", "compile", "--", "publish", "--route", "agent-route", "--agent-run", runId]);
    expect(calls[2]).toEqual(["run", "compile", "--", "open-collection", "--workspace", projectRoot, "--run-id", runId, "--view", "full_graph"]);
  });

  it("selects the newest terminal run by updatedAt rather than comparing unrelated revision counters", async () => {
    const projectRoot = await workspace(["agent-route"]);
    const olderHighRevision = `run_${"a".repeat(32)}`;
    const newerLowRevision = `run_${"b".repeat(32)}`;
    for (const [runId, revision, updatedAt] of [
      [olderHighRevision, 99, "2026-08-10T00:00:00.000Z"],
      [newerLowRevision, 5, "2026-08-10T01:00:00.000Z"],
    ] as const) {
      await mkdir(join(projectRoot, `.work/collections/${runId}/agent-curation`), { recursive: true });
      await writeFile(join(projectRoot, `.work/collections/${runId}/agent-curation/progress.json`), "{}\n", "utf8");
      await writeFile(join(projectRoot, `.work/collections/${runId}/workflow-run.json`), JSON.stringify({ schemaVersion: WORKFLOW_RUN_SCHEMA_VERSION, status: "published", targetRouteKey: "agent-route", revision, updatedAt }), "utf8");
    }
    const calls: Array<readonly string[]> = [];
    await preparePublishedE2E(projectRoot, async (_command, args) => { calls.push(args); });
    expect(calls[1]).toContain(newerLowRevision);
    expect(calls[1]).not.toContain(olderHighRevision);
  });

  it("ignores terminal runs from an obsolete workflow schema", async () => {
    const projectRoot = await workspace(["agent-route"]);
    const runId = `run_${"c".repeat(32)}`;
    await mkdir(join(projectRoot, `.work/collections/${runId}/agent-curation`), { recursive: true });
    await writeFile(join(projectRoot, `.work/collections/${runId}/agent-curation/progress.json`), "{}\n", "utf8");
    await writeFile(
      join(projectRoot, `.work/collections/${runId}/workflow-run.json`),
      JSON.stringify({
        schemaVersion: WORKFLOW_RUN_SCHEMA_VERSION - 1,
        status: "published",
        targetRouteKey: "agent-route",
        updatedAt: "2026-08-10T02:00:00.000Z",
      }),
      "utf8",
    );
    const calls: Array<readonly string[]> = [];
    await preparePublishedE2E(projectRoot, async (_command, args) => { calls.push(args); });
    expect(calls[1]).toEqual(["run", "compile", "--", "publish", "--route", "agent-route"]);
  });
});
