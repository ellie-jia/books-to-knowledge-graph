import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main, type CompileCliDeps } from "../compile/cli.js";
import {
  createSourceResolutionTestWorkspace,
  TEST_COLLECTION_ID,
  TEST_SOURCE_KEY,
  type SourceResolutionTestWorkspace,
} from "./test-support.js";

vi.mock("../publication/publication-lock.js", () => ({
  withPublicationReadLock: async <T>(_workspaceRoot: string, fn: () => Promise<T>) => fn(),
}));

let workspace: SourceResolutionTestWorkspace;
let deps: CompileCliDeps;

beforeEach(async () => {
  workspace = await createSourceResolutionTestWorkspace();
  deps = {
    workspaceRoot: workspace.root,
    getAnchorResolverFingerprint: async () => "fingerprint",
    assertGate1Passed: async () => undefined,
    assertGate1PassedForPublish: async () => undefined,
  };
});

afterEach(async () => {
  await workspace.cleanup();
  vi.restoreAllMocks();
});

describe("resolve CLI contract", () => {
  it("requires --json and accepts only span or chapter context", async () => {
    expect(await main(["resolve", "--collection", TEST_COLLECTION_ID, "--source", TEST_SOURCE_KEY, "--context", "span"], deps)).toBe(1);
    expect(await main(["resolve", "--collection", TEST_COLLECTION_ID, "--source", TEST_SOURCE_KEY, "--context", "paragraph", "--json"], deps)).toBe(1);
  });

  it("rejects a relative explicit workspace and unknown flags", async () => {
    expect(await main(["resolve", "--workspace", "relative", "--collection", TEST_COLLECTION_ID, "--source", TEST_SOURCE_KEY, "--context", "span", "--json"], deps)).toBe(1);
    expect(await main(["resolve", "--wat", "x", "--json"], deps)).toBe(1);
  });

  it("prints a machine-readable ready result", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await main(["resolve", "--collection", TEST_COLLECTION_ID, "--source", TEST_SOURCE_KEY, "--context", "span", "--json"], deps)).toBe(0);
    expect(output).toHaveBeenCalledWith(expect.stringContaining('"status":"ready"'));
  });

  it("returns structured unavailable JSON with exit code zero", async () => {
    await rm(`${workspace.root}/local-sources/index.json`);
    const output = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await main(["resolve", "--collection", TEST_COLLECTION_ID, "--source", TEST_SOURCE_KEY, "--context", "span", "--json"], deps)).toBe(0);
    expect(output).toHaveBeenCalledWith(expect.stringContaining('"status":"unavailable"'));
  });
});
