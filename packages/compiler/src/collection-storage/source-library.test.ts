import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ingestSourcePackage, treeHash, type IngestSourcePackageInput } from "./source-library.js";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function tempCandidate(contents: string): Promise<string> {
  const dir = await tempDir("bkg-source-library-candidate-");
  await writeFile(join(dir, "manifest.json"), contents, "utf8");
  return dir;
}

async function baseInput(): Promise<IngestSourcePackageInput> {
  return {
    workspaceRoot: await tempDir("bkg-source-library-workspace-"),
    sourceBytes: new TextEncoder().encode("原文内容"),
    sourceExtension: ".epub",
    parserFingerprint: "parser_abc123def456",
    packageCandidateRoot: await tempCandidate('{"chapters":[]}'),
  };
}

describe("ingestSourcePackage", () => {
  it("reuses exact source and parser inputs", async () => {
    const input = await baseInput();
    const first = await ingestSourcePackage(input);
    const second = await ingestSourcePackage(input);
    expect(second.packageId).toBe(first.packageId);
    expect(await treeHash(second.packageRoot)).toBe(await treeHash(first.packageRoot));
  });

  it("does not overwrite an old package when source bytes change", async () => {
    const input = await baseInput();
    const oldPackage = await ingestSourcePackage(input);
    const newPackage = await ingestSourcePackage({
      ...input,
      sourceBytes: new TextEncoder().encode("新的原文内容"),
    });

    expect(newPackage.packageId).not.toBe(oldPackage.packageId);
    expect(await treeHash(oldPackage.packageRoot)).toBe(oldPackage.treeHash);
  });

  it("writes the exact source bytes into library/sources/<sourceSha256>/", async () => {
    const input = await baseInput();
    const result = await ingestSourcePackage(input);

    const written = await readFile(join(result.sourceRoot, "original.epub"));
    expect(new Uint8Array(written)).toEqual(input.sourceBytes);
  });

  it("rejects an existing packageId whose stored bytes disagree with a fresh candidate", async () => {
    const input = await baseInput();
    await ingestSourcePackage(input);

    // Same source + parser fingerprint means the same packageId, but a candidate that now
    // parses to different bytes — the Parser's own byte-identical-rerun check should already
    // rule this out, so the library treats a mismatch as corruption rather than overwriting it.
    const mutatedCandidate = await tempCandidate('{"chapters":["mutated"]}');
    await expect(
      ingestSourcePackage({ ...input, packageCandidateRoot: mutatedCandidate }),
    ).rejects.toThrow(/不一致/);
  });
});
