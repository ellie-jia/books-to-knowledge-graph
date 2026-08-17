import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { createSnapshotClosure, removeOwnedSnapshot, SnapshotClosureError } from "./snapshot-closure.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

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
    const shellHash = `sha256:${createHash("sha256").update("shell").digest("hex")}`;
    const shell = result.manifest.files.find((file) => file.root === "dist" && file.path === "index.html");
    expect(shell).toMatchObject({ sha256: shellHash, sourceSha256: shellHash, size: 5 });
    expect(result.manifest.files.map((file) => `${file.root}/${file.path}`)).toEqual([
      "dist/data/index.json",
      "dist/index.html",
      "local-sources/index.json",
    ]);
    roots.push(root);
  });

  it("records the original source hash when a declared index is projected in memory", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-snapshot-"));
    roots.push(root);
    await mkdir(join(root, "dist"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await writeFile(join(root, "dist/index.html"), "shell");
    const sourceBytes = Buffer.from('{"all":true}');
    const projectedBytes = Buffer.from('{"target":true}');
    await writeFile(join(root, "dist/data.json"), sourceBytes);
    await writeFile(join(root, "local-sources/index.json"), "{}");
    const result = await createSnapshotClosure({
      workspaceRoot: root, runId: "run_a", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["index.html", "data.json"], localSourceFiles: ["index.json"],
      virtualFiles: { "dist/data.json": { bytes: projectedBytes, sourceSha256: `sha256:${createHash("sha256").update(sourceBytes).digest("hex")}` } },
    });
    expect(await readFile(join(result.snapshotPath, "dist/data.json"))).toEqual(projectedBytes);
    expect(result.manifest.files.find((file) => file.root === "dist" && file.path === "data.json")).toMatchObject({
      sourceSha256: `sha256:${createHash("sha256").update(sourceBytes).digest("hex")}`,
      sha256: `sha256:${createHash("sha256").update(projectedBytes).digest("hex")}`,
    });
  });

  it.each(["", "/absolute", "../outside", "a/../b", "a//b", "a\\b", "a\0b"])("rejects unsafe declared path %j", async (path) => {
    const root = await mkdtemp(join(tmpdir(), "bkg-snapshot-"));
    roots.push(root);
    await mkdir(join(root, "dist"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await expect(createSnapshotClosure({
      workspaceRoot: root,
      runId: "run_a",
      routeKey: "route-a",
      publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64),
      outputManifestHash: "sha256:" + "b".repeat(64),
      collectionBookKeys: [],
      distFiles: [path],
      localSourceFiles: ["index.json"],
    })).rejects.toBeInstanceOf(SnapshotClosureError);
  });

  it("fails closed for duplicates, missing files, and symlink sources", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-snapshot-"));
    roots.push(root);
    await mkdir(join(root, "dist"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await writeFile(join(root, "dist/index.html"), "shell");
    await writeFile(join(root, "local-sources/index.json"), "{}");
    await expect(createSnapshotClosure({
      workspaceRoot: root, runId: "run_a", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["index.html", "index.html"], localSourceFiles: ["index.json"],
    })).rejects.toThrow(/重复/);
    await expect(createSnapshotClosure({
      workspaceRoot: root, runId: "run_a", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["missing.html"], localSourceFiles: ["index.json"],
    })).rejects.toThrow(/缺失/);
    await symlink(join(root, "dist/index.html"), join(root, "dist/link.html"));
    await expect(createSnapshotClosure({
      workspaceRoot: root, runId: "run_b", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["link.html"], localSourceFiles: ["index.json"],
    })).rejects.toThrow(/symlink/);
  });

  it("does not delete an unrelated partial directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-snapshot-"));
    roots.push(root);
    await mkdir(join(root, ".work/serve-snapshots/.other.partial"), { recursive: true });
    await writeFile(join(root, ".work/serve-snapshots/.other.partial/owner.json"), JSON.stringify({ schemaVersion: 1, sessionId: "other", pid: 1, createdAt: "2020-01-01T00:00:00.000Z", expiresAt: 0 }));
    await mkdir(join(root, "dist"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await writeFile(join(root, "dist/index.html"), "shell");
    await writeFile(join(root, "local-sources/index.json"), "{}");
    await expect(createSnapshotClosure({
      workspaceRoot: root, sessionId: "new", runId: "run_a", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["index.html"], localSourceFiles: ["index.json"],
    })).resolves.toBeTruthy();
    await expect(readFile(join(root, ".work/serve-snapshots/.other.partial/owner.json"), "utf8")).resolves.toContain("other");
  });

  it("cleans only an expired partial carrying the same owner session", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-snapshot-"));
    roots.push(root);
    await mkdir(join(root, ".work/serve-snapshots/.same.partial"), { recursive: true });
    await writeFile(join(root, ".work/serve-snapshots/.same.partial/owner.json"), JSON.stringify({ schemaVersion: 1, sessionId: "same", pid: 999999, createdAt: "1970-01-01T00:00:00.000Z", expiresAt: 10 }));
    await mkdir(join(root, "dist"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await writeFile(join(root, "dist/index.html"), "shell");
    await writeFile(join(root, "local-sources/index.json"), "{}");
    await expect(createSnapshotClosure({
      workspaceRoot: root, sessionId: "same", runId: "run_a", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["index.html"], localSourceFiles: ["index.json"], now: () => 100, partialTtlMs: 10,
    })).resolves.toBeTruthy();
  });

  it("deletes only the owned final snapshot on shutdown", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-snapshot-"));
    roots.push(root);
    await mkdir(join(root, "dist"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await writeFile(join(root, "dist/index.html"), "shell");
    await writeFile(join(root, "local-sources/index.json"), "{}");
    const result = await createSnapshotClosure({
      workspaceRoot: root, sessionId: "owned", runId: "run_a", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["index.html"], localSourceFiles: ["index.json"],
    });
    await removeOwnedSnapshot(result.snapshotPath, root);
    await expect(readFile(result.snapshotPath)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
