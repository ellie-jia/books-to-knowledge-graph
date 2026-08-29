import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createActiveCollectionFixture } from "../collection-storage/active-collection.test-support.js";
import { listActiveCollectionContexts } from "../collection-storage/active-collection.js";
import { hashCanonical } from "../fingerprint.js";
import { assertRelevantPriorSnapshotCurrent } from "../workflow/direct-activation.js";
import { ensurePriorAuthoritySnapshot, loadPriorAuthoritySnapshot, persistPriorAuthoritySnapshot } from "./prior-authority-snapshot.js";

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});
async function seedAuthority(routeKey: string, bookKey: string): Promise<string> {
  const seed = join(root, ".seed", routeKey);
  await mkdir(join(seed, "collections", routeKey), { recursive: true });
  await writeFile(join(seed, "collections", routeKey, "connections.yaml"), "connections: []\n", "utf8");
  await mkdir(join(seed, "books", bookKey), { recursive: true });
  await cp(
    resolve("fixtures/ui/minimal/curation/books/fixture-alpha/book-map.yaml"),
    join(seed, "books", bookKey, "book-map.yaml"),
  );
  return seed;
}

describe("run-bound prior authority snapshot", () => {
  it("freezes verified active builds and is unchanged by a later activation", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-prior-snapshot-"));
    const firstRoute = "first--a00001";
    await createActiveCollectionFixture({
      workspaceRoot: root,
      collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
      routeKey: firstRoute,
      authoritySeedRoot: await seedAuthority(firstRoute, "fixture-alpha"),
    });
    const runId = `run_${"a".repeat(32)}`;
    const frozen = await ensurePriorAuthoritySnapshot(root, runId);

    const secondRoute = "second--b00002";
    await createActiveCollectionFixture({
      workspaceRoot: root,
      collectionId: "019fea68-8479-7c08-880e-4c89bb9f7564",
      routeKey: secondRoute,
      bookKey: "fixture-beta",
      authoritySeedRoot: await seedAuthority(secondRoute, "fixture-beta"),
    });

    const reread = await ensurePriorAuthoritySnapshot(root, runId);
    expect(hashCanonical(reread)).toBe(hashCanonical(frozen));
    expect((await loadPriorAuthoritySnapshot(root, runId)).entries.map((entry) => entry.routeKey)).toEqual([firstRoute]);
  });

  it("lets concurrent same-process writers converge on one durable winner", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-prior-snapshot-race-"));
    const routeKey = "first--a00001";
    await createActiveCollectionFixture({
      workspaceRoot: root,
      collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
      routeKey,
      authoritySeedRoot: await seedAuthority(routeKey, "fixture-alpha"),
    });
    const runId = `run_${"b".repeat(32)}`;
    const values = await Promise.all(Array.from({ length: 8 }, () => ensurePriorAuthoritySnapshot(root, runId)));
    expect(new Set(values.map(hashCanonical))).toHaveLength(1);
    const parent = join(root, ".work/collections", runId, "agent-curation");
    expect((await readdir(parent)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("cleans its exclusive temporary file when a corrupt winner makes verification fail", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-prior-snapshot-fault-"));
    const runId = `run_${"c".repeat(32)}`;
    const destination = join(root, "prior.json");
    await mkdir(destination);
    const snapshot = {
      schemaVersion: 1 as const,
      runId,
      entries: [],
      snapshotHash: hashCanonical({ schemaVersion: 1, runId, entries: [] }),
    };
    await expect(persistPriorAuthoritySnapshot(destination, snapshot, runId)).rejects.toThrow();
    expect((await readdir(root)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it.each(["connections.yaml", "books/fixture-alpha/book-map.yaml"])(
    "rejects a self-rehashed snapshot whose %s bytes do not match sealed authority",
    async (suffix) => {
      root = await mkdtemp(join(tmpdir(), "bkg-prior-snapshot-tamper-"));
      const routeKey = "first--a00001";
      await createActiveCollectionFixture({
        workspaceRoot: root,
        collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
        routeKey,
        authoritySeedRoot: await seedAuthority(routeKey, "fixture-alpha"),
      });
      const runId = `run_${"d".repeat(32)}`;
      const frozen = await ensurePriorAuthoritySnapshot(root, runId);
      const entries = frozen.entries.map((entry) => ({
        ...entry,
        files: entry.files.map((file) => {
          const matches = suffix.startsWith("books/")
            ? file.relativePath === suffix
            : file.relativePath.endsWith(suffix);
          if (!matches) return file;
          const contentsUtf8 = `${file.contentsUtf8}\n# self-rehashed tamper\n`;
          return { ...file, contentsUtf8, sha256: hashCanonical(contentsUtf8) };
        }),
      }));
      const content = { schemaVersion: 1 as const, runId, entries };
      const tampered = { ...content, snapshotHash: hashCanonical(content) };
      const contexts = await listActiveCollectionContexts(root);

      await expect(assertRelevantPriorSnapshotCurrent(tampered, contexts, ["fixture-alpha"]))
        .rejects.toThrow(/bytes 已过期/);
    },
  );
});
