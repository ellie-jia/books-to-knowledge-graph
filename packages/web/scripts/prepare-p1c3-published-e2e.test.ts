import { readFile, rm } from "node:fs/promises";
import { describe, expect, it, afterEach } from "vitest";
import { hashCanonical } from "../../../packages/compiler/src/fingerprint.js";
import { prepareP1C3PublishedE2E } from "./prepare-p1c3-published-e2e.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("prepare-p1c3-published-e2e", () => {
  it("builds a fixture-bound workspace with canonical seed metadata and explicit exclusions", async () => {
    const prepared = await prepareP1C3PublishedE2E();
    roots.push(prepared.workspaceRoot);

    const seed = JSON.parse(await readFile(new URL("../../../fixtures/p1c3/published-workspace.seed.json", import.meta.url), "utf8")) as unknown;
    const launch = JSON.parse(await readFile(prepared.launchPath, "utf8")) as {
      fixtureBound: boolean;
      humanAcceptance: string;
      seed: { relativePath: string; canonicalHash: string };
      run: { runId: string; authorityKind: string };
      target: { routeKey: string; bookKeys: string[] };
      excluded: { routeKeys: string[]; bookKeys: string[] };
    };

    expect(launch.fixtureBound).toBe(true);
    expect(launch.humanAcceptance).toBe("NOT RUN");
    expect(launch.seed).toEqual({
      relativePath: "fixtures/p1c3/published-workspace.seed.json",
      canonicalHash: hashCanonical(seed),
    });
    expect(launch.run).toMatchObject({ runId: prepared.runId, authorityKind: "synthetic_fixture" });
    expect(launch.target).toEqual({
      routeKey: prepared.routeKey,
      bookKeys: ["fixture-alpha", "fixture-beta"],
      acceptedRelationKeys: ["suspend-supports-reframe"],
      collectionId: expect.any(String),
    });
    expect(launch.excluded).toEqual({ routeKeys: [prepared.unrelatedRouteKey], bookKeys: [prepared.unrelatedBookKey] });

    await expect(readFile(`${prepared.workspaceRoot}/dist/data/books/${prepared.unrelatedBookKey}.json`)).resolves.toBeTruthy();
    await expect(readFile(`${prepared.workspaceRoot}/dist/data/collections/${prepared.unrelatedRouteKey}/collection.json`)).resolves.toBeTruthy();
    const distIndex = JSON.parse(await readFile(`${prepared.workspaceRoot}/dist/data/index.json`, "utf8")) as { collections: Array<{ routeKey: string }> };
    expect(distIndex.collections.map((entry) => entry.routeKey)).toEqual([prepared.routeKey, prepared.unrelatedRouteKey].sort());

    const workflowRun = JSON.parse(await readFile(`${prepared.workspaceRoot}/.work/collections/${prepared.runId}/workflow-run.json`, "utf8")) as {
      runId: string;
      targetRouteKey: string;
      inputSnapshot: { sourceInputs: string[] };
    };
    expect(workflowRun).toMatchObject({
      runId: prepared.runId,
      targetRouteKey: prepared.routeKey,
      inputSnapshot: { sourceInputs: ["fixtures/ui/minimal"] },
    });
  });
});
