import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { SourceSnapshotError, captureSourceSnapshot } from "./source-snapshot.js";

// packages/compiler/src/publication/ → 仓库根目录，向上 4 层。见 curation/resolver-fingerprint.ts。
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const SHARED_FIXTURE_PATH = join(REPO_ROOT, "fixtures", "workflow", "source-scan-cases.json");

type SharedCase = {
  readonly name: string;
  readonly files: readonly string[];
  readonly expressions: readonly string[];
  readonly expandedPaths: readonly string[];
};

// 与 pytest 的 parametrize 一样，测试 case 必须在收集阶段（同步）就绪，因此在模块顶层
// 同步读取，不放进 async describe 回调。
const SHARED_CASES: readonly SharedCase[] = (
  JSON.parse(readFileSync(SHARED_FIXTURE_PATH, "utf8")) as { cases: SharedCase[] }
).cases;

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-source-snapshot-"));
  return tempRoot;
}

async function writePlaceholder(root: string, relativePath: string): Promise<void> {
  const target = join(root, relativePath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `placeholder:${relativePath}`, "utf8");
}

describe("captureSourceSnapshot — shared cross-language fixture", () => {
  it.each(SHARED_CASES)("$name", async (testCase) => {
    const workspaceRoot = await freshWorkspace();
    for (const relativePath of testCase.files) {
      await writePlaceholder(workspaceRoot, relativePath);
    }
    const snapshot = await captureSourceSnapshot(testCase.expressions, { workspaceRoot });
    expect(snapshot.files.map((file) => file.relativePath)).toEqual(testCase.expandedPaths);
  });
});

describe("captureSourceSnapshot", () => {
  it("requires an absolute workspace", async () => {
    await expect(captureSourceSnapshot(["a.epub"], { workspaceRoot: "relative" })).rejects.toThrow(
      SourceSnapshotError,
    );
  });

  it("preserves sourceInputs insertion order and dedupes exact duplicates", async () => {
    const workspaceRoot = await freshWorkspace();
    await writePlaceholder(workspaceRoot, "a.epub");
    const snapshot = await captureSourceSnapshot(["b/dir", "a.epub", "b/dir"], { workspaceRoot });
    expect(snapshot.sourceInputs).toEqual(["b/dir", "a.epub"]);
  });

  it("marks the first-batch ready formats eligible, keeping recognized-but-unready formats in the snapshot", async () => {
    // .rtf 停留在"被识别但没有 adapter"——.pdf 本身已经是 first-batch ready 格式，不能再
    // 用来断言 ineligible（Task 7 §Step 3）。
    const workspaceRoot = await freshWorkspace();
    await writePlaceholder(workspaceRoot, "a.epub");
    await writePlaceholder(workspaceRoot, "b.pdf");
    await writePlaceholder(workspaceRoot, "c.docx");
    await writePlaceholder(workspaceRoot, "d.html");
    await writePlaceholder(workspaceRoot, "e.md");
    await writePlaceholder(workspaceRoot, "notes.rtf");
    const snapshot = await captureSourceSnapshot([workspaceRoot], { workspaceRoot });
    const byPath = new Map(snapshot.files.map((file) => [file.relativePath, file]));
    expect(byPath.get("a.epub")?.eligible).toBe(true);
    expect(byPath.get("b.pdf")?.eligible).toBe(true);
    expect(byPath.get("c.docx")?.eligible).toBe(true);
    expect(byPath.get("d.html")?.eligible).toBe(true);
    expect(byPath.get("e.md")?.eligible).toBe(true);
    expect(byPath.get("notes.rtf")?.eligible).toBe(false);
  });

  it("keeps mobi/azw family recognized but not eligible", async () => {
    const workspaceRoot = await freshWorkspace();
    await writePlaceholder(workspaceRoot, "a.mobi");
    await writePlaceholder(workspaceRoot, "b.azw");
    await writePlaceholder(workspaceRoot, "c.azw3");
    const snapshot = await captureSourceSnapshot([workspaceRoot], { workspaceRoot });
    expect(snapshot.files.every((file) => !file.eligible)).toBe(true);
    expect(snapshot.files.map((file) => file.relativePath)).toEqual(["a.mobi", "b.azw", "c.azw3"]);
  });

  it("computes a stable sha256/size/mtime for each file and never derives a bookKey", async () => {
    const workspaceRoot = await freshWorkspace();
    await writePlaceholder(workspaceRoot, "a.epub");
    const snapshot = await captureSourceSnapshot(["a.epub"], { workspaceRoot });
    const [file] = snapshot.files;
    expect(file!.sha256).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(file!.size).toBeGreaterThan(0);
    expect(file!.mtimeMs).toBeGreaterThan(0);
    expect(Object.keys(file!)).not.toContain("bookKey");
  });

  it("rejects an expression that directly targets a symlink", async () => {
    const workspaceRoot = await freshWorkspace();
    await writePlaceholder(workspaceRoot, "real.epub");
    await symlink(join(workspaceRoot, "real.epub"), join(workspaceRoot, "link.epub"));
    await expect(
      captureSourceSnapshot([join(workspaceRoot, "link.epub")], { workspaceRoot }),
    ).rejects.toThrow(/symbolic link/);
  });

  it("silently skips a symlink encountered while recursing a directory", async () => {
    const workspaceRoot = await freshWorkspace();
    await writePlaceholder(workspaceRoot, "real.epub");
    await symlink(join(workspaceRoot, "real.epub"), join(workspaceRoot, "link.epub"));
    const snapshot = await captureSourceSnapshot([workspaceRoot], { workspaceRoot });
    expect(snapshot.files.map((f) => f.relativePath)).toEqual(["real.epub"]);
  });

  it("yields an empty snapshot when an expression resolves entirely outside the workspace", async () => {
    const outsideRoot = await mkdtemp(join(tmpdir(), "bkg-source-snapshot-outside-"));
    try {
      await writePlaceholder(outsideRoot, "escaped.epub");
      const workspaceRoot = await freshWorkspace();
      const snapshot = await captureSourceSnapshot([outsideRoot], { workspaceRoot });
      expect(snapshot.files).toEqual([]);
    } finally {
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });

  it("rerunning the same scan produces an identical snapshot", async () => {
    const workspaceRoot = await freshWorkspace();
    await writePlaceholder(workspaceRoot, "优势谈判.epub");
    const first = await captureSourceSnapshot([workspaceRoot], { workspaceRoot });
    const second = await captureSourceSnapshot([workspaceRoot], { workspaceRoot });
    expect(first).toEqual(second);
  });
});
