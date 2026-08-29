import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCandidateAuthorityReader } from "./finalize.js";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

describe("chapter finalization candidate authority", () => {
  it("fails closed when candidate compiled bytes are missing even if legacy global bytes exist", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-finalize-authority-"));
    await mkdir(join(root, "compiled/books/book-a"), { recursive: true });
    await writeFile(join(root, "compiled/books/book-a/manifest.json"), "legacy-global", "utf8");
    await mkdir(join(root, "candidate-compiled"), { recursive: true });
    await mkdir(join(root, "candidate-curation"), { recursive: true });

    const reader = createCandidateAuthorityReader(
      join(root, "candidate-compiled"),
      join(root, "candidate-curation"),
    );
    await expect(reader.readText("compiled/books/book-a/manifest.json")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects paths outside the two run-private candidate trees", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-finalize-authority-"));
    const reader = createCandidateAuthorityReader(
      join(root, "candidate-compiled"),
      join(root, "candidate-curation"),
    );
    await expect(reader.readText("dist/data/index.json")).rejects.toThrow(/outside compiled\/curation/);
  });
});
