import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { collectionBuildManifestSchema } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { collectionCurrentRelativePath } from "../activation/transaction.js";
import { createActiveCollectionFixture } from "../collection-storage/active-collection.test-support.js";
import { verifyActiveBuild } from "../collection-storage/active-build.js";
import { collectionBuildRoot, librarySourceRoot } from "../collection-storage/paths.js";
import { sealBuild, type VerifiedSealedBuild } from "../collection-storage/sealed-build.js";
import { treeHash } from "../collection-storage/source-library.js";
import {
  migrateActiveBuildPackageTreeHashes,
  type PackageAttestationInput,
} from "./attest-package-tree-hashes.js";

const COLLECTION_A = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const COLLECTION_B = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
const ROUTE_A = "migration-a--a13f2c";
const ROUTE_B = "migration-b--b13f2c";
const SOURCE_BYTES = Buffer.from("prehash migration shared source\n", "utf8");
const SOURCE_SHA256 = `sha256:${createHash("sha256").update(SOURCE_BYTES).digest("hex")}`;

let roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

async function root(): Promise<string> {
  const value = await mkdtemp(join(tmpdir(), "bkg-prehash-migration-"));
  roots.push(value);
  return value;
}

async function writeSource(workspaceRoot: string): Promise<void> {
  const sourceRoot = librarySourceRoot(workspaceRoot, SOURCE_SHA256);
  await mkdir(sourceRoot, { recursive: true });
  await writeFile(join(sourceRoot, "original.epub"), SOURCE_BYTES);
}

async function downgrade(workspaceRoot: string, routeKey: string): Promise<{ buildId: string; bytes: string }> {
  const currentPath = join(workspaceRoot, collectionCurrentRelativePath(routeKey));
  const pointer = JSON.parse(await readFile(currentPath, "utf8")) as {
    collectionId: string;
    buildId: string;
    manifestHash: string;
  };
  const currentRoot = collectionBuildRoot(workspaceRoot, pointer.collectionId, pointer.buildId);
  const manifest = collectionBuildManifestSchema.parse(
    JSON.parse(await readFile(join(currentRoot, "build-manifest.json"), "utf8")),
  );
  const legacy = {
    ...manifest,
    books: manifest.books.map(({ packageTreeHash: _packageTreeHash, ...book }) => book),
  };
  const manifestHash = hashCanonical(legacy);
  const buildId = `build_${manifestHash.slice("sha256:".length)}`;
  const legacyRoot = collectionBuildRoot(workspaceRoot, pointer.collectionId, buildId);
  await rename(currentRoot, legacyRoot);
  await writeFile(join(legacyRoot, "build-manifest.json"), canonicalJsonFile(legacy));
  const bytes = canonicalJsonFile({
    schemaVersion: 1,
    collectionId: pointer.collectionId,
    routeKey,
    buildId,
    manifestHash,
  });
  await writeFile(currentPath, bytes);
  return { buildId, bytes };
}

async function fixture(): Promise<{
  workspaceRoot: string;
  oldA: { buildId: string; bytes: string };
  oldB: { buildId: string; bytes: string };
  attest: (input: PackageAttestationInput) => Promise<string>;
  calls: PackageAttestationInput[];
}> {
  const workspaceRoot = await root();
  await writeSource(workspaceRoot);
  await createActiveCollectionFixture({
    workspaceRoot,
    collectionId: COLLECTION_A,
    routeKey: ROUTE_A,
    books: [{ bookKey: "shared-a", sourcePath: "books/shared.epub", sourceSha256: SOURCE_SHA256 }],
  });
  await createActiveCollectionFixture({
    workspaceRoot,
    collectionId: COLLECTION_B,
    routeKey: ROUTE_B,
    books: [{ bookKey: "shared-b", sourcePath: "books/shared.epub", sourceSha256: SOURCE_SHA256 }],
  });
  for (const path of ["dist/sentinel.txt", "local-sources/sentinel.txt", ".agents/skills/sentinel.txt"]) {
    await mkdir(dirname(join(workspaceRoot, path)), { recursive: true });
    await writeFile(join(workspaceRoot, path), path);
  }
  const oldA = await downgrade(workspaceRoot, ROUTE_A);
  const oldB = await downgrade(workspaceRoot, ROUTE_B);
  const calls: PackageAttestationInput[] = [];
  const attest = async (input: PackageAttestationInput): Promise<string> => {
    calls.push(input);
    expect(input.sourceBytes).toEqual(SOURCE_BYTES);
    return treeHash(join(workspaceRoot, "library/book-packages", input.packageId));
  };
  return { workspaceRoot, oldA, oldB, attest, calls };
}

describe("migrateActiveBuildPackageTreeHashes", () => {
  it("attests a shared package once, seals every Collection, switches together, and reruns as a no-op", async () => {
    const { workspaceRoot, oldA, oldB, attest, calls } = await fixture();
    const visibleBefore = await Promise.all([
      treeHash(join(workspaceRoot, "dist")),
      treeHash(join(workspaceRoot, "local-sources")),
      treeHash(join(workspaceRoot, ".agents/skills")),
    ]);

    const result = await migrateActiveBuildPackageTreeHashes(workspaceRoot, { attestPackage: attest });
    expect(result.status).toBe("migrated");
    expect(result.migratedCollections).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(await readFile(join(workspaceRoot, collectionCurrentRelativePath(ROUTE_A)), "utf8")).not.toBe(oldA.bytes);
    expect(await readFile(join(workspaceRoot, collectionCurrentRelativePath(ROUTE_B)), "utf8")).not.toBe(oldB.bytes);
    const activeA = await verifyActiveBuild(workspaceRoot, { collectionId: COLLECTION_A, routeKey: ROUTE_A });
    const activeB = await verifyActiveBuild(workspaceRoot, { collectionId: COLLECTION_B, routeKey: ROUTE_B });
    expect(activeA?.manifest.books[0]?.packageTreeHash).toMatch(/^sha256:/);
    expect(activeB?.manifest.books[0]?.packageTreeHash).toBe(activeA?.manifest.books[0]?.packageTreeHash);
    expect(await Promise.all([
      treeHash(join(workspaceRoot, "dist")),
      treeHash(join(workspaceRoot, "local-sources")),
      treeHash(join(workspaceRoot, ".agents/skills")),
    ])).toEqual(visibleBefore);
    expect(await readFile(join(collectionBuildRoot(workspaceRoot, COLLECTION_A, oldA.buildId), "build-manifest.json"), "utf8"))
      .not.toContain("packageTreeHash");

    expect(await migrateActiveBuildPackageTreeHashes(workspaceRoot, { attestPackage: attest })).toEqual({
      status: "already_current",
      migratedCollections: [],
      attestedPackageIds: [],
    });
    expect(calls).toHaveLength(1);
  });

  it("rejects a failed/tampered package attestation before changing either live pointer", async () => {
    const { workspaceRoot, oldA, oldB } = await fixture();
    await expect(migrateActiveBuildPackageTreeHashes(workspaceRoot, {
      attestPackage: async () => { throw new Error("tampered regenerated package"); },
    })).rejects.toThrow(/tampered/);
    expect(await readFile(join(workspaceRoot, collectionCurrentRelativePath(ROUTE_A)), "utf8")).toBe(oldA.bytes);
    expect(await readFile(join(workspaceRoot, collectionCurrentRelativePath(ROUTE_B)), "utf8")).toBe(oldB.bytes);
  });

  it("leaves every live pointer unchanged when any candidate seal fails", async () => {
    const { workspaceRoot, oldA, oldB, attest } = await fixture();
    let seals = 0;
    const failingSeal: typeof sealBuild = async (params): Promise<VerifiedSealedBuild> => {
      seals += 1;
      if (seals === 2) throw new Error("candidate seal failed");
      return sealBuild(params);
    };
    await expect(migrateActiveBuildPackageTreeHashes(workspaceRoot, {
      attestPackage: attest,
      sealBuild: failingSeal,
    })).rejects.toThrow(/candidate seal failed/);
    expect(await readFile(join(workspaceRoot, collectionCurrentRelativePath(ROUTE_A)), "utf8")).toBe(oldA.bytes);
    expect(await readFile(join(workspaceRoot, collectionCurrentRelativePath(ROUTE_B)), "utf8")).toBe(oldB.bytes);
  });

  it("rolls back the whole collections tree when activation crashes before COMMITTED", async () => {
    const { workspaceRoot, oldA, oldB, attest } = await fixture();
    await expect(migrateActiveBuildPackageTreeHashes(workspaceRoot, {
      attestPackage: attest,
      onActivationStep: (label) => {
        if (label === "target:prehash-collection-pointers:promoted") throw new Error("activation crash");
      },
    })).rejects.toThrow(/activation crash/);
    expect(await readFile(join(workspaceRoot, collectionCurrentRelativePath(ROUTE_A)), "utf8")).toBe(oldA.bytes);
    expect(await readFile(join(workspaceRoot, collectionCurrentRelativePath(ROUTE_B)), "utf8")).toBe(oldB.bytes);
  });
});
