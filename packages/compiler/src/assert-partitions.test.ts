import { createHash } from "node:crypto";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { countGraphemes, type LocalSourceChapter } from "@bkg/schema";
import { compile } from "./cli.js";
import { DIST_DIR, LOCAL_SOURCES_DIR } from "./paths.js";
import { MANAGED_ROOTS } from "./write-outputs.js";

const FIXTURE = "fixtures/ui/minimal";

let outDir = "";

afterEach(async () => {
  if (outDir) await rm(outDir, { recursive: true, force: true });
  outDir = "";
});

async function compileToTemp(): Promise<string> {
  outDir = await mkdtemp(join(tmpdir(), "bkg-partitions-"));
  await compile({ fixtureRoot: FIXTURE, outRoot: outDir });
  return outDir;
}

/** 目录下全部文件内容拼接成一个大字符串，用于子串检查。 */
async function readAllText(dir: string): Promise<string> {
  const chunks: string[] = [];
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else {
        chunks.push(await readFile(full, "utf8"));
      }
    }
  };
  await walk(dir);
  return chunks.join("\n");
}

async function readLocalSourceShards(localSourcesDir: string): Promise<LocalSourceChapter[]> {
  const shards: LocalSourceChapter[] = [];
  const booksDir = join(localSourcesDir, "books");
  for (const bookEntry of await readdir(booksDir, { withFileTypes: true })) {
    if (!bookEntry.isDirectory()) continue;
    const chaptersDir = join(booksDir, bookEntry.name, "chapters");
    for (const chapterFile of await readdir(chaptersDir)) {
      shards.push(JSON.parse(await readFile(join(chaptersDir, chapterFile), "utf8")));
    }
  }
  return shards;
}

/** 完整文件清单 + 逐文件内容 hash，用于比较一次构建前后某个目录是否逐字节一致。 */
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

describe("three-tier artifact partition", () => {
  it("keeps full paragraph text out of dist", async () => {
    const out = await compileToTemp();
    const distText = await readAllText(join(out, DIST_DIR));
    const shards = await readLocalSourceShards(join(out, LOCAL_SOURCES_DIR));
    const longParagraphs = shards
      .flatMap((shard) => shard.paragraphs)
      .filter((paragraph) => countGraphemes(paragraph.text) > 150);
    // 样本必须非空，否则下面的循环一次都不执行，测试会以"通过"的形式什么都没验证。
    expect(longParagraphs.length).toBeGreaterThan(0);
    for (const paragraph of longParagraphs) {
      expect(distText).not.toContain(paragraph.text);
    }
  });

  it("never references compiled/, curation/ or data/ from inside dist", async () => {
    const out = await compileToTemp();
    const distText = await readAllText(join(out, DIST_DIR));
    for (const forbidden of ["compiled/", "curation/", "data/books/", "local-sources/"]) {
      expect(distText).not.toContain(forbidden);
    }
  });

  it("writes nothing outside the three managed roots", async () => {
    const out = await compileToTemp();
    const roots = await readdir(out);
    // 直接对比 MANAGED_ROOTS 而不是硬编码列表：identity-next 由 Task 10 加入
    // MANAGED_ROOTS 时，这条断言不需要跟着改。
    expect(roots.slice().sort()).toEqual([...MANAGED_ROOTS].sort());
  });

  it("leaves curation untouched", async () => {
    /** curation/ 是策展真源，编译器只读。真实部署里 outRoot 就是 curation/ 的同级/
        同一个工作区根，这里用同一个临时目录同时充当 fixtureRoot 与 outRoot 来复现。 */
    const workspace = await mkdtemp(join(tmpdir(), "bkg-partitions-workspace-"));
    try {
      await cp(FIXTURE, workspace, { recursive: true });
      const before = await snapshotTree(join(workspace, "curation"));
      await compile({ fixtureRoot: workspace, outRoot: workspace });
      expect(await snapshotTree(join(workspace, "curation"))).toEqual(before);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });
});
