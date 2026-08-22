import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJsonFile } from "../canonical-json.js";
import { LocateCollectionError, locateCollection, readAuthoritativeSourceManifest } from "./locate-collection.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-locate-collection-"));
  return tempRoot;
}

async function writeCollectionYaml(
  root: string,
  routeKey: string,
  id: string,
  overrides: Record<string, string> = {},
): Promise<void> {
  const dir = join(root, "curation/collections", routeKey);
  await mkdir(dir, { recursive: true });
  const fields = {
    id,
    name: "Fixture Collection",
    description: "用于 locate-collection 测试的合成 fixture Collection。",
    skill_name: routeKey.split("--")[0]!,
    slug: routeKey.split("--")[0]!,
    contentLocale: "zh-CN",
    bookKeys: "[fixture-alpha]",
    sourceInputs: "[data/books/fixture-alpha.epub]",
    skillOutputPath: `.agents/skills/${routeKey.split("--")[0]}/`,
    purpose: "synthesis",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: "{ minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 }",
    ...overrides,
  };
  const yaml = Object.entries(fields)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
  await writeFile(join(dir, "collection.yaml"), `${yaml}\n`, "utf8");
}

const COLLECTION_ID_A = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const COLLECTION_ID_B = "019c1e7a-4db2-7a68-bc37-12825b7b3c9b";

describe("locateCollection", () => {
  it("locates by full route key", async () => {
    const root = await freshWorkspace();
    await writeCollectionYaml(root, "negotiation-strategy--a13f2c", COLLECTION_ID_A);

    const located = await locateCollection(root, "negotiation-strategy--a13f2c");

    expect(located.routeKey).toBe("negotiation-strategy--a13f2c");
    expect(located.collection.id).toBe(COLLECTION_ID_A);
  });

  it("locates by full UUID", async () => {
    const root = await freshWorkspace();
    await writeCollectionYaml(root, "negotiation-strategy--a13f2c", COLLECTION_ID_A);

    const located = await locateCollection(root, COLLECTION_ID_A);

    expect(located.routeKey).toBe("negotiation-strategy--a13f2c");
  });

  it("rejects a plain display name, even one that happens to match the Collection's name", async () => {
    const root = await freshWorkspace();
    await writeCollectionYaml(root, "negotiation-strategy--a13f2c", COLLECTION_ID_A, {
      name: "谈判策略",
    });

    await expect(locateCollection(root, "谈判策略")).rejects.toThrow(LocateCollectionError);
    await expect(locateCollection(root, "negotiation-strategy")).rejects.toThrow(LocateCollectionError);
  });

  it("rejects an unknown route key", async () => {
    const root = await freshWorkspace();
    await writeCollectionYaml(root, "negotiation-strategy--a13f2c", COLLECTION_ID_A);

    await expect(locateCollection(root, "unknown-route--000000")).rejects.toThrow(LocateCollectionError);
  });

  it("rejects an unknown UUID", async () => {
    const root = await freshWorkspace();
    await writeCollectionYaml(root, "negotiation-strategy--a13f2c", COLLECTION_ID_A);

    await expect(locateCollection(root, COLLECTION_ID_B)).rejects.toThrow(LocateCollectionError);
  });

  it("rejects a UUID that two different routes both claim (corrupted authority manifest)", async () => {
    const root = await freshWorkspace();
    await writeCollectionYaml(root, "route-one--111111", COLLECTION_ID_A);
    await writeCollectionYaml(root, "route-two--222222", COLLECTION_ID_A);

    await expect(locateCollection(root, COLLECTION_ID_A)).rejects.toThrow(/多个 route/);
  });

  it("scans only curation/collections/*/collection.yaml, never dist/data/index.json", async () => {
    const root = await freshWorkspace();
    await writeCollectionYaml(root, "negotiation-strategy--a13f2c", COLLECTION_ID_A);
    // 一份内容完全不同的 dist 索引：定位器必须完全不读它。
    await mkdir(join(root, "dist/data"), { recursive: true });
    await writeFile(
      join(root, "dist/data/index.json"),
      JSON.stringify({ collections: [{ id: COLLECTION_ID_B, routeKey: "fake--999999" }] }),
      "utf8",
    );

    await expect(locateCollection(root, "fake--999999")).rejects.toThrow(LocateCollectionError);
    const located = await locateCollection(root, COLLECTION_ID_A);
    expect(located.routeKey).toBe("negotiation-strategy--a13f2c");
  });
});

function sourceManifestFixture(collectionId: string): unknown {
  return {
    schemaVersion: 2,
    collectionId,
    sourceInputs: ["data/books/fixture-alpha.epub"],
    anchorResolverFingerprint: "resolver_a",
    scannedAt: "2026-01-01T00:00:00.000Z",
    files: [
      {
        sourceKey: "fixture-alpha",
        relativePath: "data/books/fixture-alpha.epub",
        format: "epub",
        parserProfile: "epub-v1",
        parserFingerprint: "parser_a",
        parserDescriptorHash: `sha256:${"b".repeat(64)}`,
        size: 1,
        modifiedAt: "2026-01-01T00:00:00.000Z",
        sha256: `sha256:${"a".repeat(64)}`,
        bookKey: "fixture-alpha",
        sourceGranularity: "paragraph",
        traceabilityStatus: "ready",
      },
    ],
  };
}

describe("readAuthoritativeSourceManifest", () => {
  it("reads the last published source manifest", async () => {
    const root = await freshWorkspace();
    const dir = join(root, "compiled/collections", COLLECTION_ID_A);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "source-manifest.json"), canonicalJsonFile(sourceManifestFixture(COLLECTION_ID_A)), "utf8");

    const manifest = await readAuthoritativeSourceManifest(root, COLLECTION_ID_A);

    expect(manifest.sourceInputs).toEqual(["data/books/fixture-alpha.epub"]);
  });

  it("blocks explicitly instead of falling back to anything else when no manifest was ever published", async () => {
    const root = await freshWorkspace();
    await expect(readAuthoritativeSourceManifest(root, COLLECTION_ID_A)).rejects.toThrow(LocateCollectionError);
    await expect(readAuthoritativeSourceManifest(root, COLLECTION_ID_A)).rejects.toThrow(/不会回退/);
  });

  it("rejects a corrupted (non-JSON) source manifest instead of silently ignoring it", async () => {
    const root = await freshWorkspace();
    const dir = join(root, "compiled/collections", COLLECTION_ID_A);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "source-manifest.json"), "not json", "utf8");

    await expect(readAuthoritativeSourceManifest(root, COLLECTION_ID_A)).rejects.toThrow(LocateCollectionError);
  });
});
