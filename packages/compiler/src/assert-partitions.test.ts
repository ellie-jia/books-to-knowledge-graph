import { createHash } from "node:crypto";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { countGraphemes, type LocalSourceChapter } from "@bkg/schema";
import { assertPortableTree } from "./assert-partitions.js";
import { compile } from "./cli.js";
import { DIST_DIR, LOCAL_SOURCES_DIR } from "./paths.js";
import { MANAGED_ROOTS, type OutputFile } from "./write-outputs.js";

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

describe("assertPortableTree", () => {
  function cleanCandidate(): OutputFile[] {
    return [
      { path: "dist/data/books/book-a.json", contents: JSON.stringify({ key: "book-a", localSourceFingerprint: "fp_abc" }) },
      { path: "dist/skills/route-a/SKILL.md", contents: "# Safe Reference\n" },
      {
        path: "dist/skills/route-a/references/index.json",
        contents: JSON.stringify({ schemaVersion: 1, references: {} }),
      },
      {
        path: "local-sources/books/book-a/index.json",
        contents: JSON.stringify({ bookKey: "book-a", localSourceFingerprint: "fp_abc" }),
      },
      { path: "local-sources/books/book-a/chapters/ch01.json", contents: JSON.stringify({ text: "compiled/ mentioned safely here" }) },
    ];
  }

  it("accepts a well-formed candidate with matching local-source fingerprints", () => {
    expect(() => assertPortableTree(cleanCandidate())).not.toThrow();
  });

  it.each([
    ["absolute path", "/dist/data/books/book-a.json"],
    ["empty path", ""],
    ["parent-traversal segment", "dist/../secrets.json"],
    ["current-dir segment", "dist/./book-a.json"],
    ["NUL byte", "dist/data/books/book-a\0.json"],
    ["backslash", "dist\\data\\books\\book-a.json"],
  ])("rejects a candidate file path that is a %s", (_label, path) => {
    expect(() => assertPortableTree([{ path, contents: "{}" }])).toThrow();
  });

  it.each([
    "dist/skills/route-a/full-text.md",
    "dist/data/books/book-a/paragraphs.jsonl",
    "dist/local-sources-mirror/book-a.epub",
    "dist/data/search-index.json",
  ])("rejects a full-text artifact under dist/: %s", (path) => {
    expect(() => assertPortableTree([{ path, contents: "{}" }])).toThrow(/全文产物/);
  });

  it.each(["compiled/", "curation/", "data/books/", ".work/", "local-sources/"])(
    "rejects a portable file whose text references the forbidden partition path %s",
    (forbidden) => {
      expect(() =>
        assertPortableTree([{ path: "dist/skills/route-a/SKILL.md", contents: `see ${forbidden}book-a` }]),
      ).toThrow(/不应出现的路径引用/);
    },
  );

  it("rejects a portable file containing an absolute local filesystem path", () => {
    expect(() =>
      assertPortableTree([
        { path: "dist/skills/route-a/SKILL.md", contents: "resolved at /Users/example/books/book-a.epub" },
      ]),
    ).toThrow(/本机绝对路径/);
  });

  it("allows local-sources/ text to contain the same substrings, since original text is expected there", () => {
    expect(() =>
      assertPortableTree([
        {
          path: "local-sources/books/book-a/chapters/ch01.json",
          contents: JSON.stringify({ text: "The manuscript was compiled/ curated at /Users/example/desk." }),
        },
      ]),
    ).not.toThrow();
  });

  it("allows compiled/ SourceManifest content to record real data/books/ paths, since that is its job", () => {
    expect(() =>
      assertPortableTree([
        {
          path: "compiled/collections/019c1e7a-4db2-7a68-bc37-12825b7b3c9a/source-manifest.json",
          contents: JSON.stringify({ sourceInputs: ["data/books/book-a.epub"], files: [{ relativePath: "data/books/book-a.epub" }] }),
        },
      ]),
    ).not.toThrow();
  });

  it("rejects a portable JSON file that carries a localPath field", () => {
    expect(() =>
      assertPortableTree([
        {
          path: "dist/skills/route-a/references/index.json",
          contents: JSON.stringify({ references: { "book-a/source-a": { sourceKey: "book-a/source-a", localPath: "book-a.epub" } } }),
        },
      ]),
    ).toThrow(/localPath/);
  });

  it("rejects mismatched localSourceFingerprint between local-sources and dist book runtime", () => {
    const files = cleanCandidate().map((file) =>
      file.path === "dist/data/books/book-a.json"
        ? { ...file, contents: JSON.stringify({ key: "book-a", localSourceFingerprint: "fp_DIFFERENT" }) }
        : file,
    );

    expect(() => assertPortableTree(files)).toThrow(/localSourceFingerprint 不一致/);
  });

  it("does not require a dist book runtime file to be present to pass", () => {
    const files = cleanCandidate().filter((file) => file.path !== "dist/data/books/book-a.json");

    expect(() => assertPortableTree(files)).not.toThrow();
  });
});
