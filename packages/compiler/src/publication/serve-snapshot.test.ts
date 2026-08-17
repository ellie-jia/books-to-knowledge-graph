import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSnapshotClosure } from "./snapshot-closure.js";
import { createVerifiedPublishedSnapshot, servePublishedSnapshot } from "./serve-snapshot.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("serve snapshot", () => {
  it("exports locked snapshot and serving entry points", () => {
    expect(createVerifiedPublishedSnapshot).toBeTypeOf("function");
    expect(servePublishedSnapshot).toBeTypeOf("function");
  });

  it("serves only manifest bytes, keeps static misses terminal, and limits SPA fallback", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-serve-snapshot-"));
    roots.push(root);
    await mkdir(join(root, "dist/assets"), { recursive: true });
    await mkdir(join(root, "dist/data"), { recursive: true });
    await mkdir(join(root, "dist/skills"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await writeFile(join(root, "dist/index.html"), "<title>shell</title>");
    await writeFile(join(root, "dist/assets/app.js"), "app");
    await writeFile(join(root, "dist/data/index.json"), "{}");
    await writeFile(join(root, "dist/skills/SKILL.md"), "skill");
    await writeFile(join(root, "local-sources/index.json"), "source");
    const closure = await createSnapshotClosure({
      workspaceRoot: root, runId: "run_a", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["index.html", "assets/app.js", "data/index.json", "skills/SKILL.md"], localSourceFiles: ["index.json"],
    });
    const served = await servePublishedSnapshot(closure.snapshotPath);
    try {
      await expect(fetch(`${served.origin}/assets/app.js`)).resolves.toMatchObject({ status: 200 });
      await expect(fetch(`${served.origin}/data/missing.json`)).resolves.toMatchObject({ status: 404 });
      await expect(fetch(`${served.origin}/local-sources/missing.json`)).resolves.toMatchObject({ status: 404 });
      await expect(fetch(`${served.origin}/route/deep`)).resolves.toMatchObject({ status: 200 });
      await expect(fetch(`${served.origin}/route/missing.js`)).resolves.toMatchObject({ status: 404 });
      await writeFile(join(closure.snapshotPath, "dist/index.html"), "tampered");
      await expect((await fetch(`${served.origin}/`)).text()).resolves.toContain("shell");
    } finally {
      await new Promise<void>((resolve) => served.server.close(() => resolve()));
    }
  });

  it("rejects a snapshot whose copied bytes no longer match its manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-serve-snapshot-"));
    roots.push(root);
    await mkdir(join(root, "dist"), { recursive: true });
    await mkdir(join(root, "local-sources"), { recursive: true });
    await writeFile(join(root, "dist/index.html"), "shell");
    await writeFile(join(root, "local-sources/index.json"), "source");
    const closure = await createSnapshotClosure({
      workspaceRoot: root, runId: "run_a", routeKey: "route-a", publicationFingerprint: "pub_test",
      actionHash: "sha256:" + "a".repeat(64), outputManifestHash: "sha256:" + "b".repeat(64), collectionBookKeys: [],
      distFiles: ["index.html"], localSourceFiles: ["index.json"],
    });
    await writeFile(join(closure.snapshotPath, "dist/index.html"), "tampered");
    await expect(servePublishedSnapshot(closure.snapshotPath)).rejects.toThrow(/hash/);
  });
});
