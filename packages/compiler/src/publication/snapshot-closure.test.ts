import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { createSnapshotClosure } from "./snapshot-closure.js";

describe("snapshot closure", () => {
  it("copies declared files as independent bytes and records sourceSha256", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-snapshot-"));
    await mkdir(join(root, "dist/data"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await writeFile(join(root, "dist/index.html"), "shell");
    await writeFile(join(root, "dist/data/index.json"), "{}");
    await writeFile(join(root, "local-sources/index.json"), "{}");
    const result = await createSnapshotClosure({
      workspaceRoot: root,
      runId: "run_" + "a".repeat(32),
      routeKey: "route--a00001",
      publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64),
      outputManifestHash: "sha256:" + "b".repeat(64),
      collectionBookKeys: ["book-a"],
      distFiles: ["index.html", "data/index.json"],
      localSourceFiles: ["index.json"],
    });
    expect(await readFile(join(result.snapshotPath, "dist/index.html"), "utf8")).toBe("shell");
    expect(result.manifest.files.every((file) => file.sourceSha256.startsWith("sha256:"))).toBe(true);
  });
});
