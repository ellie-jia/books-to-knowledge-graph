import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LegacySourceManifestError, readAuthoritySourceInventoryForUpdate } from "./legacy-source-manifest.js";

let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

async function freshWorkspace(): Promise<string> {
  workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-legacy-source-manifest-"));
  return workspaceRoot;
}

const COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";

async function writeManifest(root: string, collectionId: string, value: unknown): Promise<void> {
  const dir = join(root, "compiled/collections", collectionId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "source-manifest.json"), JSON.stringify(value), "utf8");
}

/** The real, current on-disk shape of every already-published Collection in this repo (captured
 * from `compiled/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/source-manifest.json`) — no
 * `schemaVersion`, a single collection-level parser identity, `files[]` with no per-file parser
 * fields at all. */
function realLegacyManifest() {
  return {
    anchorResolverFingerprint: "resolver_c5252b37e551",
    collectionId: COLLECTION_ID,
    files: [
      {
        bookKey: "advantage", format: "epub", modifiedAt: "2026-06-24T12:04:16.452Z",
        relativePath: "data/books/advantage.epub",
        sha256: `sha256:${"9".repeat(64)}`, size: 530029,
        sourceGranularity: "paragraph", sourceKey: "advantage", traceabilityStatus: "ready",
      },
      {
        bookKey: "harvard", format: "epub", modifiedAt: "2026-06-25T03:36:14.518Z",
        relativePath: "data/books/harvard.epub",
        sha256: `sha256:${"8".repeat(64)}`, size: 586532,
        sourceGranularity: "paragraph", sourceKey: "harvard", traceabilityStatus: "ready",
      },
    ],
    parserConfigHash: "cfg_0ccffee7c32f",
    parserFingerprint: "parser_d3bda2e74bb2",
    parserVersion: "1.2.0",
    scannedAt: "2026-08-18T14:01:26.577Z",
    sourceInputs: ["data/books/advantage.epub", "data/books/harvard.epub"],
  };
}

function v2Manifest() {
  return {
    schemaVersion: 2,
    collectionId: COLLECTION_ID,
    sourceInputs: ["data/books/alpha.pdf"],
    anchorResolverFingerprint: "resolver_aaaaaaaaaaaa",
    scannedAt: "2026-08-20T00:00:00.000Z",
    files: [
      {
        sourceKey: "alpha", relativePath: "data/books/alpha.pdf", format: "pdf", parserProfile: "pdf-text-v1",
        parserFingerprint: "parser_aaaaaaaaaaaa", parserDescriptorHash: `sha256:${"a".repeat(64)}`,
        size: 100, modifiedAt: "2026-08-20T00:00:00.000Z", sha256: `sha256:${"1".repeat(64)}`,
        bookKey: "alpha", sourceGranularity: "paragraph", traceabilityStatus: "ready",
      },
    ],
  };
}

describe("readAuthoritySourceInventoryForUpdate", () => {
  it("reads the real current legacy v1 shape and normalizes every file to epub/epub-v3-legacy", async () => {
    const root = await freshWorkspace();
    await writeManifest(root, COLLECTION_ID, realLegacyManifest());

    const result = await readAuthoritySourceInventoryForUpdate(root, COLLECTION_ID);

    expect(result.requiresSchemaMigration).toBe(true);
    expect(result.collectionId).toBe(COLLECTION_ID);
    expect(result.sourceInputs).toEqual(["data/books/advantage.epub", "data/books/harvard.epub"]);
    expect(result.anchorResolverFingerprint).toBe("resolver_c5252b37e551");
    expect(result.files).toHaveLength(2);
    for (const file of result.files) {
      expect(file.sourceFormat).toBe("epub");
      expect(file.parserProfile).toBe("epub-v3-legacy");
      expect(file.parserFingerprint).toBe("parser_d3bda2e74bb2");
    }
    expect(result.files.map((f) => f.bookKey).sort()).toEqual(["advantage", "harvard"]);
  });

  it("reads a real v2 manifest without migration, keeping each file's own parser identity", async () => {
    const root = await freshWorkspace();
    await writeManifest(root, COLLECTION_ID, v2Manifest());

    const result = await readAuthoritySourceInventoryForUpdate(root, COLLECTION_ID);

    expect(result.requiresSchemaMigration).toBe(false);
    expect(result.files).toEqual([
      {
        sourceKey: "alpha", relativePath: "data/books/alpha.pdf", sourceFormat: "pdf",
        parserProfile: "pdf-text-v1", parserFingerprint: "parser_aaaaaaaaaaaa",
        size: 100, modifiedAt: "2026-08-20T00:00:00.000Z", sha256: `sha256:${"1".repeat(64)}`,
        bookKey: "alpha", sourceGranularity: "paragraph", traceabilityStatus: "ready",
      },
    ]);
  });

  it("never returns anything shaped like a v2 PublicationSourceManifest — field names differ (sourceFormat not format)", async () => {
    const root = await freshWorkspace();
    await writeManifest(root, COLLECTION_ID, realLegacyManifest());
    const result = await readAuthoritySourceInventoryForUpdate(root, COLLECTION_ID);
    expect(Object.hasOwn(result.files[0]!, "format")).toBe(false);
    expect(Object.hasOwn(result, "parserVersion")).toBe(false);
    expect(Object.hasOwn(result, "parserConfigHash")).toBe(false);
  });

  it("rejects a legacy-shaped manifest whose files mix in a non-epub format — v1 was EPUB-only", async () => {
    const root = await freshWorkspace();
    const mixed = realLegacyManifest();
    mixed.files[0]!.format = "pdf";
    await writeManifest(root, COLLECTION_ID, mixed);

    await expect(readAuthoritySourceInventoryForUpdate(root, COLLECTION_ID)).rejects.toThrow(LegacySourceManifestError);
  });

  it("rejects a legacy manifest with an unknown top-level field", async () => {
    const root = await freshWorkspace();
    await writeManifest(root, COLLECTION_ID, { ...realLegacyManifest(), unexpectedField: true });

    await expect(readAuthoritySourceInventoryForUpdate(root, COLLECTION_ID)).rejects.toThrow(LegacySourceManifestError);
  });

  it("rejects a manifest missing parser identity entirely — neither v2 per-file nor legacy top-level fingerprints", async () => {
    const root = await freshWorkspace();
    const { parserFingerprint: _f, parserConfigHash: _c, parserVersion: _v, ...withoutParserIdentity } = realLegacyManifest();
    await writeManifest(root, COLLECTION_ID, withoutParserIdentity);

    await expect(readAuthoritySourceInventoryForUpdate(root, COLLECTION_ID)).rejects.toThrow(LegacySourceManifestError);
  });

  it("throws a clear error when no manifest has ever been published, not a raw ENOENT", async () => {
    const root = await freshWorkspace();
    await expect(readAuthoritySourceInventoryForUpdate(root, COLLECTION_ID)).rejects.toThrow(/没有已发布的/);
  });

  it("throws for malformed JSON", async () => {
    const root = await freshWorkspace();
    const dir = join(root, "compiled/collections", COLLECTION_ID);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "source-manifest.json"), "{not json", "utf8");

    await expect(readAuthoritySourceInventoryForUpdate(root, COLLECTION_ID)).rejects.toThrow(/合法 JSON/);
  });
});
