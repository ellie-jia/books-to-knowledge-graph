import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WORKFLOW_RUN_SCHEMA_VERSION } from "@bkg/schema";

vi.mock("../../../compiler/src/collection-storage/active-build.js", () => ({
  verifyActiveBuild: vi.fn(async () => ({ verified: true })),
}));

import { preparePublishedE2E, type PublishedE2ECommandRunner } from "../../scripts/prepare-published-e2e.js";

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const BUILD_ID = `build_${"a".repeat(64)}`;
const MANIFEST_HASH = `sha256:${"b".repeat(64)}`;

async function workspace(routes: string[]): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-active-e2e-"));
  for (const route of routes) {
    await mkdir(join(root, "collections", route), { recursive: true });
    await writeFile(join(root, "collections", route, "current.json"), JSON.stringify({ schemaVersion: 1, collectionId: COLLECTION_ID, routeKey: route, buildId: BUILD_ID, manifestHash: MANIFEST_HASH }));
  }
  return root;
}

describe("preparePublishedE2E", () => {
  it("builds the Web shell once around sorted, verified active routes", async () => {
    const projectRoot = await workspace(["z-route--z00001", "a-route--a00001"]);
    const calls: Array<{ command: string; args: readonly string[]; cwd: string }> = [];
    const runner: PublishedE2ECommandRunner = async (command, args, options) => { calls.push({ command, args, cwd: options.cwd }); };
    await expect(preparePublishedE2E(projectRoot, runner)).resolves.toEqual(["a-route--a00001", "z-route--z00001"]);
    expect(calls).toEqual([{ command: "npm", args: ["run", "build"], cwd: projectRoot }]);
  });

  it("fails before orchestration when no active route exists", async () => {
    const projectRoot = await workspace([]);
    await expect(preparePublishedE2E(projectRoot, async () => { throw new Error("must not run"); })).rejects.toThrow(/at least one/);
  });

  it("opens only the newest completed run whose build is still current", async () => {
    const projectRoot = await workspace(["agent-route--a00001"]);
    const older = `run_${"a".repeat(32)}`;
    const newer = `run_${"b".repeat(32)}`;
    for (const [runId, updatedAt] of [[older, "2026-08-10T00:00:00.000Z"], [newer, "2026-08-10T01:00:00.000Z"]] as const) {
      await mkdir(join(projectRoot, ".work/collections", runId), { recursive: true });
      await writeFile(join(projectRoot, ".work/collections", runId, "workflow-run.json"), JSON.stringify({
        schemaVersion: WORKFLOW_RUN_SCHEMA_VERSION,
        status: "completed",
        updatedAt,
        completedBuild: { routeKey: "agent-route--a00001", buildId: BUILD_ID },
      }));
    }
    const calls: Array<readonly string[]> = [];
    await preparePublishedE2E(projectRoot, async (_command, args) => { calls.push(args); });
    expect(calls).toEqual([
      ["run", "build"],
      ["run", "compile", "--", "open-collection", "--workspace", projectRoot, "--run-id", newer, "--view", "full_graph"],
    ]);
  });

  it("ignores obsolete workflow schemas and superseded completed builds", async () => {
    const projectRoot = await workspace(["agent-route--a00001"]);
    for (const [runId, schemaVersion, buildId] of [
      [`run_${"c".repeat(32)}`, WORKFLOW_RUN_SCHEMA_VERSION - 1, BUILD_ID],
      [`run_${"d".repeat(32)}`, WORKFLOW_RUN_SCHEMA_VERSION, `build_${"e".repeat(64)}`],
    ] as const) {
      await mkdir(join(projectRoot, ".work/collections", runId), { recursive: true });
      await writeFile(join(projectRoot, ".work/collections", runId, "workflow-run.json"), JSON.stringify({ schemaVersion, status: "completed", updatedAt: "2026-08-10T02:00:00.000Z", completedBuild: { routeKey: "agent-route--a00001", buildId } }));
    }
    const calls: Array<readonly string[]> = [];
    await preparePublishedE2E(projectRoot, async (_command, args) => { calls.push(args); });
    expect(calls).toEqual([["run", "build"]]);
  });
});
