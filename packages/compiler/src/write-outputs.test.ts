import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MANAGED_ROOTS, writeAll } from "./write-outputs.js";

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
});
