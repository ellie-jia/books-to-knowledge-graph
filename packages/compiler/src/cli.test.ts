import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compile } from "./cli.js";
import { DIST_DATA_DIR, DIST_DIR, LOCAL_SOURCES_DIR } from "./paths.js";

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
    expect(
      await exists(
        join(out, "dist/data/collections/fixture-collection--f00001/skill.json"),
      ),
    ).toBe(true);
    expect(
      await exists(
        join(
          out,
          "dist/skills/fixture-collection--f00001/references/books/fixture-alpha/deadlock-peripheral-issues.md",
        ),
      ),
    ).toBe(true);
    expect(
      await exists(
        join(out, "local-sources/collections/fixture-collection--f00001/books/fixture-alpha/chapters/ch01.json"),
      ),
    ).toBe(true);
  });

  it("writes the Skill-registered excerpt registry used by the actual compile output", async () => {
    const out = await compileToTemp();
    const registry = JSON.parse(
      await readFile(
        join(out, "dist/data/collections/fixture-collection--f00001/excerpt-registry.json"),
        "utf8",
      ),
    ) as { books: Array<{ entries: Array<{ sourceKeys: string[]; usedBy: string[] }> }> };
    for (const entry of registry.books.flatMap((book) => book.entries)) {
      expect(entry.usedBy).toContain(
        "dist/skills/fixture-collection--f00001/references/index.json",
      );
      expect(entry.usedBy).toContain(
        "agent-skill:019c1e7a-4db2-7a68-bc37-12825b7b3c9a/references/index.json",
      );
      for (const sourceKey of entry.sourceKeys) {
        expect(entry.usedBy).toContain(
          `dist/skills/fixture-collection--f00001/references/books/${sourceKey}.md`,
        );
        expect(entry.usedBy).toContain(
          `agent-skill:019c1e7a-4db2-7a68-bc37-12825b7b3c9a/references/books/${sourceKey}.md`,
        );
      }
    }
  });

  it("keeps local-sources outside dist", async () => {
    const out = await compileToTemp();
    expect(await exists(join(out, "dist/local-sources"))).toBe(false);
    expect(await exists(join(out, "local-sources"))).toBe(true);
  });

  it("pairs fingerprints across the publishable and local tiers", async () => {
    const out = await compileToTemp();
    const published = JSON.parse(await readFile(join(out, "dist/data/collections/fixture-collection--f00001/books/fixture-alpha.json"), "utf8"));
    const local = JSON.parse(
      await readFile(
        join(out, "local-sources/collections/fixture-collection--f00001/books/fixture-alpha/index.json"),
        "utf8",
      ),
    );
    expect(published.localSourceFingerprint).toBe(local.localSourceFingerprint);
  });

  it("writes the same fingerprint into dist and local-sources for every book", async () => {
    const out = await compileToTemp();
    const localRoot = join(out, LOCAL_SOURCES_DIR, "collections", "fixture-collection--f00001");
    const rootIndex = JSON.parse(
      await readFile(join(localRoot, "index.json"), "utf8"),
    ) as { books: Array<{ bookKey: string; path: string }> };
    for (const entry of rootIndex.books) {
      const local = JSON.parse(await readFile(join(localRoot, entry.path), "utf8"));
      const runtime = JSON.parse(
        await readFile(
          join(out, DIST_DATA_DIR, "collections", "fixture-collection--f00001", "books", `${entry.bookKey}.json`),
          "utf8",
        ),
      );
      expect(runtime.localSourceFingerprint).toBe(local.localSourceFingerprint);
      expect(runtime.localSourceFingerprint).not.toBe("lsrc_000000000000");
    }
  });

  it("keeps local-sources out of dist so `deploy dist/` needs no exclusion rules", async () => {
    const out = await compileToTemp();
    const inside = await readdir(join(out, DIST_DIR), { recursive: true });
    expect(inside.some((name) => String(name).includes("local-sources"))).toBe(false);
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
