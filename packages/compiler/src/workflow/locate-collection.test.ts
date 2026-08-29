import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createActiveCollectionFixture } from "../collection-storage/active-collection.test-support.js";
import { LocateCollectionError, locateCollection, readActiveSourceInventory } from "./locate-collection.js";

let tempRoot = "";
afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});
async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-locate-collection-"));
  return tempRoot;
}

const COLLECTION_ID_A = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const COLLECTION_ID_B = "019c1e7a-4db2-7a68-bc37-12825b7b3c9b";
const ROUTE_KEY = "negotiation-strategy--a13f2c";

describe("locateCollection", () => {
  it("locates a verified active build by route key or UUID", async () => {
    const root = await freshWorkspace();
    await createActiveCollectionFixture({ workspaceRoot: root, collectionId: COLLECTION_ID_A, routeKey: ROUTE_KEY });
    expect((await locateCollection(root, ROUTE_KEY)).collection.id).toBe(COLLECTION_ID_A);
    expect((await locateCollection(root, COLLECTION_ID_A)).routeKey).toBe(ROUTE_KEY);
  });

  it("ignores legacy authority and dist indexes", async () => {
    const root = await freshWorkspace();
    await mkdir(join(root, "curation/collections/fake--999999"), { recursive: true });
    await writeFile(join(root, "curation/collections/fake--999999/collection.yaml"), `id: ${COLLECTION_ID_A}\n`, "utf8");
    await mkdir(join(root, "dist/data"), { recursive: true });
    await writeFile(join(root, "dist/data/index.json"), JSON.stringify({ collections: [{ id: COLLECTION_ID_A, routeKey: ROUTE_KEY }] }), "utf8");
    await expect(locateCollection(root, ROUTE_KEY)).rejects.toThrow(LocateCollectionError);
  });

  it("rejects display names and unknown identities", async () => {
    const root = await freshWorkspace();
    await createActiveCollectionFixture({ workspaceRoot: root, collectionId: COLLECTION_ID_A, routeKey: ROUTE_KEY });
    await expect(locateCollection(root, "谈判策略")).rejects.toThrow(LocateCollectionError);
    await expect(locateCollection(root, COLLECTION_ID_B)).rejects.toThrow(LocateCollectionError);
    await expect(locateCollection(root, "unknown-route--000000")).rejects.toThrow(LocateCollectionError);
  });

  it("keeps the same bookKey isolated across two active Collections", async () => {
    const root = await freshWorkspace();
    await createActiveCollectionFixture({ workspaceRoot: root, collectionId: COLLECTION_ID_A, routeKey: ROUTE_KEY, bookKey: "shared-book" });
    await createActiveCollectionFixture({ workspaceRoot: root, collectionId: COLLECTION_ID_B, routeKey: "second-collection--b00002", bookKey: "shared-book" });

    const left = await locateCollection(root, COLLECTION_ID_A);
    const right = await locateCollection(root, COLLECTION_ID_B);
    expect(left.active.booksByKey.get("shared-book")?.packageId).not.toBe(
      right.active.booksByKey.get("shared-book")?.packageId,
    );
    expect(left.active.build.buildRoot).not.toBe(right.active.build.buildRoot);
  });

  it("fails closed when the active build is corrupted", async () => {
    const root = await freshWorkspace();
    const fixture = await createActiveCollectionFixture({ workspaceRoot: root, collectionId: COLLECTION_ID_A, routeKey: ROUTE_KEY });
    await writeFile(
      join(root, "compiled/collections", COLLECTION_ID_A, "builds", fixture.buildId, "runtime/data/collections", ROUTE_KEY, "collection.json"),
      "corrupt\n",
      "utf8",
    );
    await expect(locateCollection(root, ROUTE_KEY)).rejects.toThrow();
  });

  it("fails closed on unexpected or symlinked route entries", async () => {
    const root = await freshWorkspace();
    await mkdir(join(root, "collections"), { recursive: true });
    await writeFile(join(root, "collections/unexpected.txt"), "noise\n", "utf8");
    await expect(locateCollection(root, COLLECTION_ID_A)).rejects.toThrow(/非法 entry/);
    await rm(join(root, "collections/unexpected.txt"));
    await mkdir(join(root, "outside-route"), { recursive: true });
    await symlink(join(root, "outside-route"), join(root, "collections/symlink-route--a00001"));
    await expect(locateCollection(root, COLLECTION_ID_A)).rejects.toThrow(/非法 entry/);
  });
});

describe("readActiveSourceInventory", () => {
  it("reads source inventory from the verified build manifest", async () => {
    const root = await freshWorkspace();
    await createActiveCollectionFixture({ workspaceRoot: root, collectionId: COLLECTION_ID_A, routeKey: ROUTE_KEY });
    const inventory = readActiveSourceInventory(await locateCollection(root, ROUTE_KEY));
    expect(inventory.sourceInputs).toEqual(["data/books/fixture-alpha.epub"]);
    expect(inventory.files).toEqual([
      expect.objectContaining({ bookKey: "fixture-alpha", relativePath: "data/books/fixture-alpha.epub" }),
    ]);
  });

  it("never reads a legacy compiled/collections source manifest", async () => {
    const root = await freshWorkspace();
    await mkdir(join(root, "compiled/collections", COLLECTION_ID_A), { recursive: true });
    await writeFile(join(root, "compiled/collections", COLLECTION_ID_A, "source-manifest.json"), "not json", "utf8");
    await expect(locateCollection(root, COLLECTION_ID_A)).rejects.toThrow(LocateCollectionError);
    await expect(readFile(join(root, "compiled/collections", COLLECTION_ID_A, "source-manifest.json"), "utf8")).resolves.toBe("not json");
  });
});
