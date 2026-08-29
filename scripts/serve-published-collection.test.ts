import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, afterEach } from "vitest";
import { compile } from "../packages/compiler/src/cli.js";
import { createSnapshotClosure, loadVerifiedSnapshot } from "../packages/compiler/src/activation/snapshot-closure.js";
import { collectActiveBookFiles } from "./serve-published-collection.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("serve-published-collection", () => {
  it("keeps discovery, projection, and copy under the activation read lock", async () => {
    const source = await readFile(new URL("./serve-published-collection.ts", import.meta.url), "utf8");
    expect(source).toContain("withWorkspaceReadLock");
    expect(source).toContain('".vite/manifest.json"');
    expect(source).toContain("virtualFiles");
    expect(source).toContain("skillBrowsePath");
    expect(source).toContain("serveActiveSnapshot");
  });

  it("includes the real book runtime and optional book directory in the snapshot closure", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-published-book-runtime-"));
    roots.push(root);
    await compile({ fixtureRoot: "fixtures/ui/minimal", outRoot: root });

    const bookKey = "fixture-alpha";
    const runtimePath = `data/books/${bookKey}.json`;
    const runtimeBytes = await readFile(join(root, "dist/data/collections/fixture-collection--f00001/books", `${bookKey}.json`));
    await mkdir(join(root, "dist/data/books"), { recursive: true });
    await writeFile(join(root, "dist", runtimePath), runtimeBytes);
    await rm(join(root, "dist", "data/books", bookKey), { recursive: true, force: true });
    await expect(collectActiveBookFiles(join(root, "dist"), bookKey)).resolves.toEqual([runtimePath]);

    const optionalPath = `${runtimePath.replace(/\.json$/, "")}/chapter-digests/ch01.json`;
    await mkdir(join(root, "dist", "data/books", bookKey, "chapter-digests"), { recursive: true });
    await writeFile(join(root, "dist", optionalPath), JSON.stringify({ bookKey, chapterKey: "ch01" }), "utf8");
    const distFiles = await collectActiveBookFiles(join(root, "dist"), bookKey);
    expect(distFiles).toEqual([runtimePath, optionalPath]);

    const closure = await createSnapshotClosure({
      workspaceRoot: root,
      runId: "run_fixture",
      routeKey: "fixture-route",
      buildId: "build_" + "c".repeat(64),
      actionHash: `sha256:${"a".repeat(64)}`,
      manifestHash: `sha256:${"b".repeat(64)}`,
      collectionBookKeys: [bookKey],
      distFiles,
      localSourceFiles: [],
    });
    const snapshot = await loadVerifiedSnapshot(closure.snapshotPath);
    expect(snapshot.files.get(`dist/${runtimePath}`)).toEqual(runtimeBytes);
    expect(snapshot.files.has(`dist/${optionalPath}`)).toBe(true);
    expect(snapshot.manifest.files.map((file) => `${file.root}/${file.path}`)).toEqual([
      `dist/${runtimePath}`,
      `dist/${optionalPath}`,
    ]);
  });
});
