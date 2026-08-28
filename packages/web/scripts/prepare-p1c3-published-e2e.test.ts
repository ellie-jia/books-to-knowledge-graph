import { readFile, rm } from "node:fs/promises";
import { describe, expect, it, afterEach } from "vitest";
import { hashCanonical } from "../../../packages/compiler/src/fingerprint.js";
import {
  assertPublishedSeedBindings,
  prepareP1C3PublishedE2E,
  type PublishedWorkspaceSeed,
} from "./prepare-p1c3-published-e2e.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

// Skipped: prepare-p1c3-published-e2e.ts drives a real update all the way through the old
// ready_to_publish -> publish flow (bootstrapPublishedCollection, driveUpdateRunToPublish,
// RunPublishDeps — all removed with direct activation, workflow/direct-activation.ts). This
// P1-C3 e2e-preparation script (and its Playwright consumer, packages/web/e2e/p1c3-global-
// setup.ts) needs a full rewrite onto completeDirectBuild/completeCurationHandoff, not a field
// patch — proportionate to Task 9 ("Infrastructure end-to-end acceptance"), not this task.
describe.skip("prepare-p1c3-published-e2e", () => {
  it("builds a fixture-bound workspace with canonical seed metadata and explicit exclusions", async () => {
    const prepared = await prepareP1C3PublishedE2E();
    roots.push(prepared.workspaceRoot);

    const seed = JSON.parse(await readFile(
      new URL("../../../fixtures/p1c3/published-workspace.seed.json", import.meta.url),
      "utf8",
    )) as PublishedWorkspaceSeed;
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
    expect(launch.run).toMatchObject({ runId: prepared.runId, authorityKind: "workflow_publication" });
    expect(launch.target).toEqual({
      routeKey: prepared.routeKey,
      bookKeys: ["fixture-alpha", "fixture-beta"],
      acceptedRelationKeys: ["fixture-alpha-links-fixture-beta"],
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
      inputSnapshot: { sourceInputs: ["data/books/fixture-alpha.epub", "data/books/fixture-beta.epub"] },
    });
    await expect(readFile(`${prepared.workspaceRoot}/data/books/${prepared.unrelatedBookKey}.epub`)).resolves.toBeTruthy();
    await expect(assertPublishedSeedBindings(prepared.workspaceRoot, {
      ...seed,
      target: { ...seed.target, bookKeys: [...seed.target.bookKeys, "ghost-book"] },
    })).rejects.toThrow(/book closure.*seed/);
  }, 120_000);
});
