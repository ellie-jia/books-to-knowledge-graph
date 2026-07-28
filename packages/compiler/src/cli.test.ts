import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compile } from "./cli.js";

const FIXTURE = "fixtures/ui/minimal";
let outDir = "";

afterEach(async () => {
  if (outDir) await rm(outDir, { recursive: true, force: true });
  outDir = "";
});

async function compileToTemp(options: Parameters<typeof compile>[0] = {}) {
  outDir = await mkdtemp(join(tmpdir(), "bkg-"));
  await compile({ fixtureRoot: FIXTURE, outRoot: outDir, ...options });
  return outDir;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** 完整文件清单 + 逐文件内容 hash，用于比较两次构建是否逐字节一致。 */
async function snapshotTree(root: string): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else {
        const contents = await readFile(full);
        snapshot[relative(root, full)] = createHash("sha256").update(contents).digest("hex");
      }
    }
  };
  await walk(root);
  return snapshot;
}

describe("compile", () => {
  it("writes all three partitions", async () => {
    const out = await compileToTemp();
    expect(await exists(join(out, "dist/data/index.json"))).toBe(true);
    expect(await exists(join(out, "dist/data/collections/fixture-collection--f00001/nodes.json"))).toBe(true);
    expect(await exists(join(out, "dist/data/collections/fixture-collection--f00001/excerpt-registry.json"))).toBe(true);
    expect(await exists(join(out, "dist/skills/fixture-collection--f00001/SKILL.md"))).toBe(true);
    expect(await exists(join(out, "local-sources/books/fixture-alpha/chapters/ch01.json"))).toBe(true);
  });

  it("keeps local-sources outside dist", async () => {
    const out = await compileToTemp();
    expect(await exists(join(out, "dist/local-sources"))).toBe(false);
    expect(await exists(join(out, "local-sources"))).toBe(true);
  });

  it("pairs fingerprints across the publishable and local tiers", async () => {
    const out = await compileToTemp();
    const published = JSON.parse(await readFile(join(out, "dist/data/books/fixture-alpha.json"), "utf8"));
    const local = JSON.parse(await readFile(join(out, "local-sources/books/fixture-alpha/index.json"), "utf8"));
    expect(published.localSourceFingerprint).toBe(local.localSourceFingerprint);
  });

  it("produces a byte-identical tree on a second run", async () => {
    const first = await compileToTemp();
    const treeA = await snapshotTree(first);
    await rm(first, { recursive: true, force: true });
    const second = await compileToTemp();
    const treeB = await snapshotTree(second);
    // 比较完整文件清单与逐文件内容 hash，而不是只比一个文件
    expect(treeB).toEqual(treeA);
  });

  it("replaces the whole tree so stale artifacts cannot survive", async () => {
    const out = await compileToTemp();
    const stale = join(out, "dist/data/collections/fixture-collection--f00001/stale.json");
    await writeFile(stale, "{}", "utf8");
    expect(await exists(stale)).toBe(true);

    await compile({ fixtureRoot: FIXTURE, outRoot: out });
    expect(await exists(stale)).toBe(false);
    expect(await exists(join(out, "dist/data/index.json"))).toBe(true);
  });

  it("leaves no staging directory behind", async () => {
    const out = await compileToTemp();
    expect(await exists(join(out, ".bkg-staging"))).toBe(false);
  });

  it("keeps each source span scoped to its own anchor range, not the full chapter", async () => {
    const out = await compileToTemp();
    const sources = JSON.parse(
      await readFile(
        join(out, "dist/data/collections/fixture-collection--f00001/sources.json"),
        "utf8",
      ),
    ) as Array<{ key: string; quote: string }>;
    // "return-to-core-issue" 只解析到 pa_alpha03；不应包含属于 pa_alpha02
    // （deadlock-peripheral-issues 的锚点范围）的正文——否则说明摘录泄露了整章内容。
    const returnToCoreIssue = sources.find((span) => span.key === "fixture-alpha/return-to-core-issue");
    expect(returnToCoreIssue?.quote).not.toContain("占位段落 A2：外围议题达成一致后");
  });

  it("refuses a synthetic fixture when building for release", async () => {
    await expect(compileToTemp({ release: true })).rejects.toThrow(/synthetic_fixture/);
  });
});
