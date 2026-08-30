import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hashPromptBundle } from "./prompt-bundle.js";

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "prompt-bundle-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("hashPromptBundle", () => {
  it("hashes a single prompt file", () => {
    const dir = tempDir();
    const file = join(dir, "digest.md");
    writeFileSync(file, "first version");
    expect(hashPromptBundle(file)).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("changes when a single file's bytes change", () => {
    const dir = tempDir();
    const file = join(dir, "digest.md");
    writeFileSync(file, "first version");
    const before = hashPromptBundle(file);
    writeFileSync(file, "second version");
    expect(hashPromptBundle(file)).not.toBe(before);
  });

  it("hashes a directory tree deterministically regardless of enumeration order", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "a.md"), "alpha");
    writeFileSync(join(dir, "b.md"), "beta");
    const first = hashPromptBundle(dir);
    const second = hashPromptBundle(dir);
    expect(second).toBe(first);
  });

  it("changes when a nested file's bytes change", () => {
    const dir = tempDir();
    const nestedDir = join(dir, "examples");
    writeFileSync(join(dir, "root.md"), "root prompt");
    mkdirSync(nestedDir);
    writeFileSync(join(nestedDir, "example-1.md"), "one");
    const before = hashPromptBundle(dir);
    writeFileSync(join(nestedDir, "example-1.md"), "one changed");
    expect(hashPromptBundle(dir)).not.toBe(before);
  });

  it("changes when a file is renamed even with identical content", () => {
    const dirA = tempDir();
    writeFileSync(join(dirA, "digest.md"), "same content");
    const dirB = tempDir();
    writeFileSync(join(dirB, "renamed.md"), "same content");
    expect(hashPromptBundle(dirA)).not.toBe(hashPromptBundle(dirB));
  });

  it("is filesystem-path independent: two identical trees at different absolute paths match", () => {
    const dirA = tempDir();
    writeFileSync(join(dirA, "digest.md"), "shared content");
    const dirB = tempDir();
    writeFileSync(join(dirB, "digest.md"), "shared content");
    expect(hashPromptBundle(dirA)).toBe(hashPromptBundle(dirB));
  });

  it("throws for an absent path instead of silently reusing a stale fingerprint", () => {
    expect(() => hashPromptBundle(join(tmpdir(), "does-not-exist-prompt-bundle"))).toThrow(/不存在/);
  });

  it("rejects an empty directory", () => {
    const dir = tempDir();
    expect(() => hashPromptBundle(dir)).toThrow(/为空/);
  });

  it("rejects a symlinked file", () => {
    const dir = tempDir();
    const real = join(dir, "real.md");
    writeFileSync(real, "content");
    const link = join(dir, "linked.md");
    symlinkSync(real, link);
    expect(() => hashPromptBundle(link)).toThrow(/符号链接/);
  });

  it("rejects .DS_Store within a bundle directory", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "digest.md"), "content");
    writeFileSync(join(dir, ".DS_Store"), "junk");
    expect(() => hashPromptBundle(dir)).toThrow(/\.DS_Store/);
  });
});
