import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { LoadedCuration } from "../curation/load-curation.js";
import { assertCurrentGate1Passed } from "./gate-1-binding.js";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

describe("assertCurrentGate1Passed", () => {
  it("refuses formal compilation when the current Gate 1 artifacts are absent", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-gate-binding-"));
    const loaded = {
      collection: { id: "019d02d4-8a10-7a68-bc37-12825b7b3caa" },
    } as LoadedCuration;

    await expect(assertCurrentGate1Passed(root, loaded)).rejects.toThrow(
      /Gate 1 assessment 与 report/,
    );
  });
});
