import { createHash } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { collectionBuildManifestSchema } from "@bkg/schema";
import { stringify as stringifyYaml } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { collectionCurrentRelativePath } from "../activation/transaction.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { verifyActiveBuild } from "./active-build.js";
import { collectionBuildRoot } from "./paths.js";
import { sealBuild, SealedBuildCorruptionError, verifySealedBuild } from "./sealed-build.js";
import {
  CANONICAL_PACKAGE_BOOK_KEY,
  CANONICAL_PACKAGE_SOURCE_FILE,
  parserPackageRequestKey,
  treeHash,
} from "./source-library.js";

const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const ROUTE_KEY = "fixture--a13f2c";
const SOURCE_SHA256 = `sha256:${"2".repeat(64)}`;
const REPO_ROOT = resolve(new URL("../../../..", import.meta.url).pathname);
let roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

async function fixture() {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-sealed-build-"));
  roots.push(workspaceRoot);
  const stagedRoot = join(workspaceRoot, ".candidate");
  const authorityRoot = join(stagedRoot, "authority");
  const runtimeRoot = join(stagedRoot, "runtime");
  const skillRoot = join(stagedRoot, "skill");
  const ledger = canonicalJsonFile({
    schemaVersion: 1,
    publishedKeys: { items: {}, relations: {}, sources: {}, presentations: {} },
  });
  await mkdir(join(authorityRoot, "collections", ROUTE_KEY), { recursive: true });
  await writeFile(join(authorityRoot, "collections", ROUTE_KEY, "collection.yaml"), stringifyYaml({
    id: COLLECTION_ID,
    name: "Fixture Collection",
    description: "用于 sealed build 测试的 fixture。",
    skill_name: "fixture-skill",
    slug: "fixture-skill",
    contentLocale: "zh-CN",
    bookKeys: ["book-a"],
    sourceInputs: ["books"],
    skillOutputPath: ".agents/skills/fixture-skill",
    purpose: "synthesis",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  }), "utf8");
  await writeFile(join(authorityRoot, "collections", ROUTE_KEY, "identity.lock.json"), ledger, "utf8");
  await mkdir(join(authorityRoot, "books/book-a"), { recursive: true });
  await writeFile(join(authorityRoot, "books/book-a/identity.lock.json"), ledger, "utf8");
  const occurrenceRaw = canonicalJsonFile({
    sourceFormat: "epub",
    parserProfile: "fixture",
    physicalUnitCount: 1,
    structureSource: "nav",
  });
  const occurrenceId = `occ_${createHash("sha256").update(occurrenceRaw).digest("hex")}`;
  await mkdir(join(authorityRoot, "books/book-a/occurrences", occurrenceId), { recursive: true });
  await writeFile(
    join(authorityRoot, "books/book-a/occurrences", occurrenceId, "parse-report.json"),
    occurrenceRaw,
    "utf8",
  );
  const sourcePackage = join(REPO_ROOT, "fixtures/ui/minimal/compiled/books/fixture-alpha");
  const sourceManifest = JSON.parse(await readFile(join(sourcePackage, "manifest.json"), "utf8")) as {
    parserFingerprint: string;
    sourceFormat: string;
    parserProfile: string;
    [key: string]: unknown;
  };
  const packageId = `pkg_${parserPackageRequestKey(SOURCE_SHA256, sourceManifest.parserFingerprint)}`;
  const packageRoot = join(workspaceRoot, "library/book-packages", packageId);
  await cp(sourcePackage, packageRoot, { recursive: true });
  await writeFile(join(packageRoot, "manifest.json"), canonicalJsonFile({
    ...sourceManifest,
    bookKey: CANONICAL_PACKAGE_BOOK_KEY,
    sourceFile: CANONICAL_PACKAGE_SOURCE_FILE,
    sourceSha256: SOURCE_SHA256,
  }), "utf8");
  for (const fileName of ["chapters.json", "anchors.json"] as const) {
    const value = JSON.parse(await readFile(join(packageRoot, fileName), "utf8")) as Record<string, unknown>;
    await writeFile(
      join(packageRoot, fileName),
      canonicalJsonFile({ ...value, bookKey: CANONICAL_PACKAGE_BOOK_KEY }),
      "utf8",
    );
  }
  const libraryOccurrence = join(
    workspaceRoot,
    "library/book-package-occurrences",
    packageId,
    occurrenceId,
    "parse-report.json",
  );
  await mkdir(dirname(libraryOccurrence), { recursive: true });
  await writeFile(libraryOccurrence, occurrenceRaw, "utf8");
  await mkdir(join(runtimeRoot, "data/collections", ROUTE_KEY), { recursive: true });
  await writeFile(join(runtimeRoot, "data/collections", ROUTE_KEY, "collection.json"), canonicalJsonFile({
    id: COLLECTION_ID,
    name: "Fixture Collection",
    description: "用于 sealed build 测试的 fixture。",
    slug: "fixture-skill",
    routeKey: ROUTE_KEY,
    contentLocale: "zh-CN",
    skillName: "fixture-skill",
    skillBrowsePath: `dist/skills/${ROUTE_KEY}`,
    bookKeys: ["book-a"],
    defaultCanvasPresetKey: "full-graph",
    sourceMaintenanceStatus: null,
    schemaVersion: 1,
  }), "utf8");
  await mkdir(join(runtimeRoot, "data/collections", ROUTE_KEY, "books"), { recursive: true });
  await writeFile(join(runtimeRoot, "data/collections", ROUTE_KEY, "books/book-a.json"), canonicalJsonFile({ key: "book-a" }), "utf8");
  await mkdir(skillRoot, { recursive: true });
  await writeFile(join(skillRoot, "SKILL.md"), "---\nname: fixture-skill\ndescription: Fixture\n---\n# Fixture\n", "utf8");
  const manifest = collectionBuildManifestSchema.parse({
    schemaVersion: 1,
    collectionId: COLLECTION_ID,
    routeKey: ROUTE_KEY,
    curationDescriptorFingerprint: `sha256:${"1".repeat(64)}`,
    sourceInputs: ["books"],
    books: [{
      bookKey: "book-a",
      relativePath: "books/book-a.epub",
      sourceSha256: SOURCE_SHA256,
      sourceFormat: sourceManifest.sourceFormat,
      parserProfile: sourceManifest.parserProfile,
      parserFingerprint: sourceManifest.parserFingerprint,
      packageId,
      packageTreeHash: await treeHash(packageRoot),
      occurrenceId,
    }],
    artifacts: {
      authority: await treeHash(authorityRoot),
      runtime: await treeHash(runtimeRoot),
      skill: await treeHash(skillRoot),
    },
    validation: { passed: true, checkedRules: ["runtime-schema"] },
  });
  const buildId = `build_${hashCanonical(manifest).slice("sha256:".length)}`;
  return {
    workspaceRoot,
    stagedRoot,
    authorityRoot,
    runtimeRoot,
    skillRoot,
    manifest,
    buildId,
    occurrenceId,
    libraryOccurrence,
    packageId,
  };
}

async function writeCurrent(workspaceRoot: string, buildId: string, manifestHash: string): Promise<void> {
  const path = join(workspaceRoot, collectionCurrentRelativePath(ROUTE_KEY));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, canonicalJsonFile({
    schemaVersion: 1,
    collectionId: COLLECTION_ID,
    routeKey: ROUTE_KEY,
    buildId,
    manifestHash,
  }), "utf8");
}

describe("immutable sealed Collection builds", () => {
  it("writes a complete build, verifies all trees, and remains usable after staging is deleted", async () => {
    const input = await fixture();
    const sealed = await sealBuild(input);
    await rm(input.stagedRoot, { recursive: true, force: true });

    expect(JSON.parse(await readFile(join(sealed.runtimeRoot, "data/collections", ROUTE_KEY, "collection.json"), "utf8"))).toMatchObject({ id: COLLECTION_ID, routeKey: ROUTE_KEY, bookKeys: ["book-a"] });
    expect(await readFile(join(sealed.skillRoot, "SKILL.md"), "utf8")).toContain("name: fixture-skill");
    expect((await verifySealedBuild({
      workspaceRoot: input.workspaceRoot,
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      buildId: input.buildId,
      expectedManifestHash: hashCanonical(input.manifest),
    })).manifest).toEqual(input.manifest);
  });

  it("reuses an existing identical build but fails closed instead of repairing corrupted bytes", async () => {
    const input = await fixture();
    const first = await sealBuild(input);
    expect((await sealBuild(input)).buildRoot).toBe(first.buildRoot);
    await writeFile(join(first.runtimeRoot, "data/collections", ROUTE_KEY, "collection.json"), "corrupt\n", "utf8");

    await expect(sealBuild(input)).rejects.toThrow(SealedBuildCorruptionError);
    expect(await readFile(join(first.runtimeRoot, "data/collections", ROUTE_KEY, "collection.json"), "utf8")).toBe("corrupt\n");
  });

  it("rejects schema-valid canonical package content changed after the build pinned its tree hash", async () => {
    const input = await fixture();
    await sealBuild(input);
    const paragraphsPath = join(
      input.workspaceRoot,
      "library/book-packages",
      input.packageId,
      "paragraphs.jsonl",
    );
    const paragraphs = await readFile(paragraphsPath, "utf8");
    await writeFile(paragraphsPath, paragraphs.replace("占位", "篡改"), "utf8");

    await expect(verifySealedBuild({
      workspaceRoot: input.workspaceRoot,
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      buildId: input.buildId,
    })).rejects.toThrow(/package tree hash/);
  });

  it("never overwrites an occupied empty destination and serializes concurrent publishers", async () => {
    const occupied = await fixture();
    const occupiedRoot = join(
      occupied.workspaceRoot,
      "compiled/collections",
      COLLECTION_ID,
      "builds",
      occupied.buildId,
    );
    await mkdir(occupiedRoot, { recursive: true });
    await expect(sealBuild(occupied)).rejects.toThrow(SealedBuildCorruptionError);
    expect(await readFile(join(occupiedRoot, "build-manifest.json"), "utf8").catch(() => null)).toBeNull();

    const racing = await fixture();
    const [left, right] = await Promise.all([sealBuild(racing), sealBuild(racing)]);
    expect(left.buildRoot).toBe(right.buildRoot);
    expect((await verifySealedBuild({
      workspaceRoot: racing.workspaceRoot,
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      buildId: racing.buildId,
    })).buildId).toBe(racing.buildId);
  });

  it("validates the temp build before publish and leaves finalRoot absent on package failure", async () => {
    const input = await fixture();
    await rm(join(input.workspaceRoot, "library/book-packages", input.packageId), { recursive: true, force: true });
    const finalRoot = collectionBuildRoot(input.workspaceRoot, COLLECTION_ID, input.buildId);

    await expect(sealBuild(input)).rejects.toThrow(/canonical package/);
    await expect(lstat(finalRoot)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each(["authority", "runtime", "skill"] as const)(
    "rejects an internally hashed but cross-file inconsistent %s identity",
    async (kind) => {
      const input = await fixture();
      if (kind === "authority") {
        const path = join(input.authorityRoot, "collections", ROUTE_KEY, "collection.yaml");
        const raw = await readFile(path, "utf8");
        await writeFile(path, raw.replace("sourceInputs:\n  - books", "sourceInputs:\n  - other-books"), "utf8");
      } else if (kind === "runtime") {
        const path = join(input.runtimeRoot, "data/collections", ROUTE_KEY, "collection.json");
        const value = JSON.parse(await readFile(path, "utf8"));
        await writeFile(path, canonicalJsonFile({ ...value, skillName: "wrong-skill" }), "utf8");
      } else {
        await writeFile(join(input.skillRoot, "SKILL.md"), "---\nname: wrong-skill\ndescription: Fixture\n---\n", "utf8");
      }
      const manifest = collectionBuildManifestSchema.parse({
        ...input.manifest,
        artifacts: {
          authority: await treeHash(input.authorityRoot),
          runtime: await treeHash(input.runtimeRoot),
          skill: await treeHash(input.skillRoot),
        },
      });
      const buildId = `build_${hashCanonical(manifest).slice("sha256:".length)}`;
      await expect(sealBuild({ ...input, manifest, buildId })).rejects.toThrow(/不一致/);
    },
  );

  it("rejects a manifest-derived traversal bookKey before any path can escape", async () => {
    const input = await fixture();
    const manifest = {
      ...input.manifest,
      books: input.manifest.books.map((book) => ({ ...book, bookKey: "../escape" })),
    } as unknown as typeof input.manifest;
    const buildId = `build_${hashCanonical(manifest).slice("sha256:".length)}`;

    await expect(sealBuild({ ...input, manifest, buildId })).rejects.toThrow(/manifest 非法|key/);
    await expect(lstat(join(input.stagedRoot, "escape"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("recovers stale/crashed claims, retries after an owner disappears, and rejects invalid claim nodes", async () => {
    const stale = await fixture();
    const staleParent = dirname(collectionBuildRoot(stale.workspaceRoot, COLLECTION_ID, stale.buildId));
    await mkdir(staleParent, { recursive: true });
    const staleClaim = join(staleParent, `.${stale.buildId}.seal-claim`);
    await writeFile(staleClaim, canonicalJsonFile({ pid: 2_147_483_647, token: "dead" }), "utf8");
    expect((await sealBuild(stale)).buildId).toBe(stale.buildId);

    const acquisitionCrash = await fixture();
    const crashParent = dirname(
      collectionBuildRoot(acquisitionCrash.workspaceRoot, COLLECTION_ID, acquisitionCrash.buildId),
    );
    await mkdir(crashParent, { recursive: true });
    await writeFile(join(crashParent, `.${acquisitionCrash.buildId}.seal-claim`), "", "utf8");
    expect((await sealBuild(acquisitionCrash)).buildId).toBe(acquisitionCrash.buildId);

    const waiting = await fixture();
    const waitingParent = dirname(collectionBuildRoot(waiting.workspaceRoot, COLLECTION_ID, waiting.buildId));
    await mkdir(waitingParent, { recursive: true });
    const waitingClaim = join(waitingParent, `.${waiting.buildId}.seal-claim`);
    await writeFile(waitingClaim, canonicalJsonFile({ pid: process.pid, token: "owner" }), "utf8");
    const release = new Promise<void>((resolveRelease) => {
      setTimeout(() => void rm(waitingClaim, { force: true }).then(() => resolveRelease()), 25);
    });
    const waited = await sealBuild(waiting);
    await release;
    expect(waited.buildId).toBe(waiting.buildId);

    const invalid = await fixture();
    const invalidParent = dirname(collectionBuildRoot(invalid.workspaceRoot, COLLECTION_ID, invalid.buildId));
    await mkdir(invalidParent, { recursive: true });
    const invalidClaim = join(invalidParent, `.${invalid.buildId}.seal-claim`);
    await mkdir(invalidClaim);
    await expect(sealBuild(invalid)).rejects.toThrow(/seal claim/);
  });

  it("requires canonical package bytes and exact source identity", async () => {
    const input = await fixture();
    const manifest = collectionBuildManifestSchema.parse({
      ...input.manifest,
      books: input.manifest.books.map((book) => ({ ...book, sourceSha256: `sha256:${"8".repeat(64)}` })),
    });
    const buildId = `build_${hashCanonical(manifest).slice("sha256:".length)}`;
    await expect(sealBuild({ ...input, manifest, buildId })).rejects.toThrow(/sourceSha256/);
  });

  it("rejects malformed library occurrence diagnostics even when build authority bytes hash", async () => {
    const input = await fixture();
    const malformed = canonicalJsonFile({ sourceFormat: "epub" });
    await rm(join(input.authorityRoot, "books/book-a/occurrences"), { recursive: true, force: true });
    await rm(join(input.workspaceRoot, "library/book-package-occurrences", input.packageId), { recursive: true, force: true });
    const malformedId = `occ_${createHash("sha256").update(malformed).digest("hex")}`;
    const authorityOccurrence = join(
      input.authorityRoot,
      "books/book-a/occurrences",
      malformedId,
      "parse-report.json",
    );
    await mkdir(dirname(authorityOccurrence), { recursive: true });
    await writeFile(
      authorityOccurrence,
      malformed,
      "utf8",
    );
    const libraryOccurrence = join(
      input.workspaceRoot,
      "library/book-package-occurrences",
      input.packageId,
      malformedId,
      "parse-report.json",
    );
    await mkdir(dirname(libraryOccurrence), { recursive: true });
    await writeFile(libraryOccurrence, malformed, "utf8");
    const manifest = collectionBuildManifestSchema.parse({
      ...input.manifest,
      books: input.manifest.books.map((book) => ({ ...book, occurrenceId: malformedId })),
      artifacts: { ...input.manifest.artifacts, authority: await treeHash(input.authorityRoot) },
    });
    const buildId = `build_${hashCanonical(manifest).slice("sha256:".length)}`;
    await expect(
      sealBuild({ ...input, manifest, buildId }),
    ).rejects.toThrow(/缺少有效/);
  });

  it("rejects an occurrence that exists only under a different packageId", async () => {
    const input = await fixture();
    const otherPackageId = `pkg_${"9".repeat(64)}`;
    const manifest = collectionBuildManifestSchema.parse({
      ...input.manifest,
      books: input.manifest.books.map((book) => ({ ...book, packageId: otherPackageId })),
    });
    const buildId = `build_${hashCanonical(manifest).slice("sha256:".length)}`;
    await expect(sealBuild({ ...input, manifest, buildId })).rejects.toThrow(/package/);
  });

  it("returns null only without current.json and verifies the full active build once it exists", async () => {
    const input = await fixture();
    expect(await verifyActiveBuild(input.workspaceRoot, { collectionId: COLLECTION_ID, routeKey: ROUTE_KEY })).toBeNull();
    await sealBuild(input);
    await writeCurrent(input.workspaceRoot, input.buildId, hashCanonical(input.manifest));

    const active = await verifyActiveBuild(input.workspaceRoot, { collectionId: COLLECTION_ID, routeKey: ROUTE_KEY });
    expect(active?.buildId).toBe(input.buildId);
    await rm(join(active!.authorityRoot, "books/book-a/identity.lock.json"));
    await expect(
      verifyActiveBuild(input.workspaceRoot, { collectionId: COLLECTION_ID, routeKey: ROUTE_KEY }),
    ).rejects.toThrow(/hash mismatch|identity/);
  });

  it("rejects a symlinked current.json rather than following it", async () => {
    const input = await fixture();
    const outside = join(input.workspaceRoot, "outside-current.json");
    await writeFile(outside, "{}\n", "utf8");
    const current = join(input.workspaceRoot, collectionCurrentRelativePath(ROUTE_KEY));
    await mkdir(dirname(current), { recursive: true });
    const linked = await symlink(outside, current).then(() => true, () => false);
    if (!linked) return;

    await expect(
      verifyActiveBuild(input.workspaceRoot, { collectionId: COLLECTION_ID, routeKey: ROUTE_KEY }),
    ).rejects.toThrow(/symlink/);
  });
});
