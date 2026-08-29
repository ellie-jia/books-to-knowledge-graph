import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyRenameToCandidateCuration } from "./workflow-publication.js";

describe("workflow publication trust root", () => {
  it("does not retain the progress-gated prior-authority shortcut", async () => {
    const source = await readFile(new URL("./workflow-publication.ts", import.meta.url), "utf8");
    expect(source).not.toContain("assertConnectionDispositionAuthoritySnapshot");
    expect(source).not.toContain("usesPromotionFinalization");
  });
});

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

describe("applyRenameToCandidateCuration", () => {
  it("fails closed instead of adopting global-only authority bytes", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-rename-candidate-"));
    const routeKey = "legacy-route--a00001";
    const globalRoot = join(root, "curation/collections", routeKey);
    await mkdir(globalRoot, { recursive: true });
    await writeFile(join(globalRoot, "collection.yaml"), "global-only: true\n", "utf8");

    await expect(applyRenameToCandidateCuration(
      root,
      "run_fixture",
      routeKey,
      "renamed-skill",
      ".agents/skills/renamed-skill",
    )).rejects.toThrow(/run-private collection\.yaml/);
  });
});
