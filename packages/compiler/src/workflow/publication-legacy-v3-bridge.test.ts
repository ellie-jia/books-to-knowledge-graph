import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  anchorsFileSchema,
  anchorsLockSchema,
  bookManifestSchema,
  publicationSourceManifestSchema,
} from "@bkg/schema";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJsonFile } from "../canonical-json.js";
import { stageCarriedLegacyAuthorityForPublication } from "./publication-legacy-v3-bridge.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixtureRoot = join(repositoryRoot, "fixtures/ui/minimal");
const temporaryRoots: string[] = [];

async function createCandidateRoot(): Promise<string> {
  const candidateRoot = await mkdtemp(join(tmpdir(), "bkg-publication-v3-bridge-"));
  temporaryRoots.push(candidateRoot);
  await cp(
    join(fixtureRoot, "compiled/books/fixture-alpha"),
    join(candidateRoot, "compiled/books/fixture-alpha"),
    { recursive: true },
  );
  await cp(
    join(fixtureRoot, "curation/books/fixture-alpha"),
    join(candidateRoot, "curation/books/fixture-alpha"),
    { recursive: true },
  );
  return candidateRoot;
}

async function downgradeFixtureBookToV3(candidateRoot: string): Promise<{
  readonly legacyParserFingerprint: string;
  readonly sourceSha256: string;
}> {
  const packageRoot = join(candidateRoot, "compiled/books/fixture-alpha");
  const currentManifest = bookManifestSchema.parse(
    JSON.parse(await readFile(join(packageRoot, "manifest.json"), "utf8")),
  );
  const {
    sourceFormat: _manifestSourceFormat,
    parserProfile: _manifestParserProfile,
    parserDescriptor,
    ...manifestRest
  } = currentManifest;
  const {
    sourceFormat: _descriptorSourceFormat,
    parserProfile: _descriptorParserProfile,
    formatConfig,
    ...descriptorRest
  } = parserDescriptor;
  const { sourceFormat: _configSourceFormat, ...normalizationConfig } = formatConfig;
  await writeFile(join(packageRoot, "manifest.json"), canonicalJsonFile({
    ...manifestRest,
    parserDescriptor: {
      ...descriptorRest,
      bookPackageSchemaVersion: 3,
      normalizationConfig,
    },
    bookPackageSchemaVersion: 3,
  }), "utf8");

  const currentAnchors = anchorsFileSchema.parse(
    JSON.parse(await readFile(join(packageRoot, "anchors.json"), "utf8")),
  );
  await writeFile(join(packageRoot, "anchors.json"), canonicalJsonFile({
    bookKey: currentAnchors.bookKey,
    anchors: currentAnchors.anchors.map(({ documentRef, sourcePosition, ...anchor }) => ({
      ...anchor,
      spineHref: documentRef,
      fragment: sourcePosition.kind === "epub" ? sourcePosition.fragment : null,
    })),
  }), "utf8");

  return {
    legacyParserFingerprint: currentManifest.parserFingerprint,
    sourceSha256: currentManifest.sourceSha256,
  };
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("stageCarriedLegacyAuthorityForPublication", () => {
  it("stages a carried v3 Book Package for strict publication and restores source-manifest bytes", async () => {
    const candidateRoot = await createCandidateRoot();
    const { legacyParserFingerprint, sourceSha256 } = await downgradeFixtureBookToV3(candidateRoot);
    const collectionId = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
    const sourceManifestPath = join(candidateRoot, "compiled/collections", collectionId, "source-manifest.json");
    await mkdir(dirname(sourceManifestPath), { recursive: true });
    const legacySourceManifest = canonicalJsonFile({
      collectionId,
      sourceInputs: ["fixtures/ui/minimal/books/fixture-alpha.txt"],
      parserVersion: "1.2.0",
      parserConfigHash: "cfg_legacy000000",
      parserFingerprint: legacyParserFingerprint,
      anchorResolverFingerprint: "resolver_fixture0",
      scannedAt: "2026-08-24T00:00:00.000Z",
      files: [{
        sourceKey: "fixture-alpha-source",
        relativePath: "fixtures/ui/minimal/books/fixture-alpha.txt",
        format: "epub",
        size: 123,
        modifiedAt: "2026-08-24T00:00:00.000Z",
        sha256: sourceSha256,
        bookKey: "fixture-alpha",
        sourceGranularity: "paragraph",
        traceabilityStatus: "ready",
      }],
    });
    await writeFile(sourceManifestPath, legacySourceManifest, "utf8");

    const bridge = await stageCarriedLegacyAuthorityForPublication(candidateRoot, [{
      routeKey: "carried-route--3c9a",
      collectionId,
      bookKeys: ["fixture-alpha"],
    }]);

    expect([...bridge.legacyRouteKeys]).toEqual(["carried-route--3c9a"]);

    const stagedManifest = bookManifestSchema.parse(JSON.parse(
      await readFile(join(candidateRoot, "compiled/books/fixture-alpha/manifest.json"), "utf8"),
    ));
    expect(stagedManifest.bookPackageSchemaVersion).toBe(4);
    expect(stagedManifest.parserProfile).toBe("epub-v3-publication-bridge");
    expect(stagedManifest.parserFingerprint).not.toBe(legacyParserFingerprint);
    expect(anchorsFileSchema.parse(JSON.parse(
      await readFile(join(candidateRoot, "compiled/books/fixture-alpha/anchors.json"), "utf8"),
    )).bookKey).toBe("fixture-alpha");
    const stagedLock = anchorsLockSchema.parse(JSON.parse(
      await readFile(join(candidateRoot, "curation/books/fixture-alpha/anchors.lock.json"), "utf8"),
    ));
    for (const entry of Object.values(stagedLock)) {
      expect(entry.confirmed.parserFingerprint).toBe(stagedManifest.parserFingerprint);
      expect(entry.migration.parserFingerprint).toBe(stagedManifest.parserFingerprint);
    }
    const stagedSourceManifest = publicationSourceManifestSchema.parse(JSON.parse(
      await readFile(sourceManifestPath, "utf8"),
    ));
    expect(stagedSourceManifest.files[0]).toMatchObject({
      bookKey: "fixture-alpha",
      parserProfile: stagedManifest.parserProfile,
      parserFingerprint: stagedManifest.parserFingerprint,
    });

    await bridge.restoreTransactionTargets();
    expect(await readFile(sourceManifestPath, "utf8")).toBe(legacySourceManifest);
  });

  it("fails closed when a carried source manifest does not match the declared book inventory", async () => {
    const candidateRoot = await createCandidateRoot();
    const { legacyParserFingerprint, sourceSha256 } = await downgradeFixtureBookToV3(candidateRoot);
    const collectionId = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
    const sourceManifestPath = join(candidateRoot, "compiled/collections", collectionId, "source-manifest.json");
    await mkdir(dirname(sourceManifestPath), { recursive: true });
    await writeFile(sourceManifestPath, canonicalJsonFile({
      collectionId,
      sourceInputs: ["fixture-alpha.epub"],
      parserVersion: "1.2.0",
      parserConfigHash: "cfg_legacy000000",
      parserFingerprint: legacyParserFingerprint,
      anchorResolverFingerprint: "resolver_fixture0",
      scannedAt: "2026-08-24T00:00:00.000Z",
      files: [{
        sourceKey: "wrong-book-source",
        relativePath: "wrong-book.epub",
        format: "epub",
        size: 123,
        modifiedAt: "2026-08-24T00:00:00.000Z",
        sha256: sourceSha256,
        bookKey: "wrong-book",
        sourceGranularity: "paragraph",
        traceabilityStatus: "ready",
      }],
    }), "utf8");

    await expect(stageCarriedLegacyAuthorityForPublication(candidateRoot, [{
      routeKey: "carried-route--3c9a",
      collectionId,
      bookKeys: ["fixture-alpha"],
    }])).rejects.toThrow(/source manifest 书目不一致/);
  });
});
