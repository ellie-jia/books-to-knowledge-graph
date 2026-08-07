import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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
});
