import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MANAGED_ROOTS, assertValidStagingRoot, writeAll } from "./write-outputs.js";

let outDir = "";

afterEach(async () => {
  if (outDir) await rm(outDir, { recursive: true, force: true });
  outDir = "";
});

async function tempOutDir(): Promise<string> {
  outDir = await mkdtemp(join(tmpdir(), "bkg-write-outputs-"));
  return outDir;
}

describe("writeAll", () => {
  it("writes a well-formed file under its managed root", async () => {
    const root = await tempOutDir();
    await writeAll(root, [{ path: "dist/data/index.json", contents: "{}" }]);
    expect(await readFile(join(root, "dist/data/index.json"), "utf8")).toBe("{}");
  });

  it("rejects a file path that escapes the staging directory via ..", async () => {
    const root = await tempOutDir();
    await expect(
      writeAll(root, [{ path: "../escaped.txt", contents: "escaped" }]),
    ).rejects.toThrow(/越界|escape/i);
    expect(await readFile(join(root, "..", "escaped.txt"), "utf8").catch(() => null)).toBeNull();
  });

  it("rejects a file path that escapes further up through a managed root prefix", async () => {
    const root = await tempOutDir();
    await expect(
      writeAll(root, [{ path: "dist/../../escaped.txt", contents: "escaped" }]),
    ).rejects.toThrow(/越界|escape/i);
    expect(await readFile(join(root, "escaped.txt"), "utf8").catch(() => null)).toBeNull();
  });

  it("rejects an absolute file path", async () => {
    const root = await tempOutDir();
    await expect(
      writeAll(root, [{ path: "/etc/escaped.txt", contents: "escaped" }]),
    ).rejects.toThrow(/越界|escape/i);
  });

  it("leaves no partial output on disk after rejecting a bad path", async () => {
    const root = await tempOutDir();
    await expect(
      writeAll(root, [
        { path: "dist/data/index.json", contents: "{}" },
        { path: "../escaped.txt", contents: "escaped" },
      ]),
    ).rejects.toThrow();
    expect(await readFile(join(root, "dist/data/index.json"), "utf8").catch(() => null)).toBeNull();
  });

  it("never manages the curation root", () => {
    /** writeAll 对每个 managed root 先 rm -rf 再 rename 整棵树。
        把 curation 加进去会删掉两本书的 Book Map 与 anchor lock。 */
    expect(MANAGED_ROOTS).not.toContain("curation");
    expect(MANAGED_ROOTS).not.toContain("compiled");
  });

  it("remains root-agnostic: still accepts an arbitrary temp directory as outRoot", async () => {
    /** D3 transaction 不调用 writeAll 发布；这里的行为不宣称跨根原子，只保证 fixture/staging
        调用方现有的自由度不受 assertValidStagingRoot 影响——那是一个独立、按需调用的 guard。 */
    const root = await tempOutDir();
    await writeAll(root, [{ path: "dist/data/index.json", contents: "{}" }]);
    expect(await readFile(join(root, "dist/data/index.json"), "utf8")).toBe("{}");
  });
});

describe("assertValidStagingRoot", () => {
  let workspaceRoot = "";

  afterEach(async () => {
    if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
    workspaceRoot = "";
  });

  async function freshWorkspace(): Promise<string> {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-staging-root-"));
    return workspaceRoot;
  }

  it("accepts <workspaceRoot>/.work/staging/<name>", async () => {
    const root = await freshWorkspace();
    await expect(assertValidStagingRoot(root, join(root, ".work/staging/e1"))).resolves.toBeUndefined();
  });

  it("accepts a name that does not yet exist on disk (first-ever staging build)", async () => {
    const root = await freshWorkspace();
    await expect(assertValidStagingRoot(root, join(root, ".work/staging/brand-new"))).resolves.toBeUndefined();
  });

  it("rejects a staging root outside the workspace", async () => {
    const root = await freshWorkspace();
    const outside = await mkdtemp(join(tmpdir(), "bkg-outside-"));
    try {
      await expect(assertValidStagingRoot(root, join(outside, ".work/staging/e1"))).rejects.toThrow(/工作区之内/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it.each([
    ["missing name (.work/staging itself)", ".work/staging"],
    ["current-dir name", ".work/staging/."],
    ["parent-dir name", ".work/staging/.."],
    ["reserved name dist", ".work/staging/dist"],
    ["wrong shape entirely", "dist"],
    ["extra nesting", ".work/staging/e1/nested"],
    ["missing staging segment", ".work/e1"],
  ])("rejects %s", async (_label, suffix) => {
    const root = await freshWorkspace();
    await expect(assertValidStagingRoot(root, join(root, suffix))).rejects.toThrow();
  });

  it("rejects a staging root whose ancestor is a symlink", async () => {
    const root = await freshWorkspace();
    const outside = await mkdtemp(join(tmpdir(), "bkg-outside-"));
    try {
      await mkdir(join(root, ".work"), { recursive: true });
      const linked = await symlink(outside, join(root, ".work/staging")).then(
        () => true,
        () => false,
      );
      if (!linked) return;

      await expect(assertValidStagingRoot(root, join(root, ".work/staging/e1"))).rejects.toThrow(/symbolic link/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("does not touch the filesystem: only validates, never creates or deletes", async () => {
    const root = await freshWorkspace();
    await assertValidStagingRoot(root, join(root, ".work/staging/e1"));
    await expect(readFile(join(root, ".work/staging/e1"))).rejects.toThrow();
  });
});
