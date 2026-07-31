import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main, type CompileStagingDeps } from "./cli.js";

const FIXTURE_WORKSPACE = "fixtures/ui/minimal";
const FIXTURE_ROUTE = "fixture-collection--f00001";
const outputs: string[] = [];

afterEach(async () => {
  await Promise.all(outputs.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function freshOutput(label: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), `bkg-e1-${label}-`));
  outputs.push(path);
  return path;
}

async function snapshotTree(root: string): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else {
        snapshot[relative(root, full)] = createHash("sha256")
          .update(await readFile(full))
          .digest("hex");
      }
    }
  };
  await walk(root);
  return snapshot;
}

async function compileFixture(outRoot: string): Promise<void> {
  const deps: CompileStagingDeps = {
    workspaceRoot: FIXTURE_WORKSPACE,
    getAnchorResolverFingerprint: async () => "resolver_fixture000001",
    assertGate1Passed: async () => {},
  };
  const code = await main(
    [
      "staging",
      "--route",
      FIXTURE_ROUTE,
      "--staging",
      outRoot,
      "--allow-fixture",
    ],
    deps,
  );
  expect(code).toBe(0);
}

describe("compile staging determinism", () => {
  it("produces byte-identical output from the same input", async () => {
    const first = await freshOutput("first");
    const second = await freshOutput("second");

    await compileFixture(first);
    await compileFixture(second);

    expect(await snapshotTree(second)).toEqual(await snapshotTree(first));
  });

  it("writes no build time into deterministic artifacts", async () => {
    const output = await freshOutput("timestamps");
    await compileFixture(output);

    for (const path of Object.keys(await snapshotTree(output))) {
      const text = await readFile(join(output, path), "utf8");
      expect(text).not.toContain("generatedAt");
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    }
  });
});
