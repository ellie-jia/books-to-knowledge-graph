import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LegacyBookPackageV3Error,
  readLegacyBookAuthorityIdentity,
} from "./legacy-book-package-v3.js";

let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

async function freshWorkspace(): Promise<string> {
  workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-legacy-v3-"));
  return workspaceRoot;
}

/**
 * Real v3 on-disk shape, captured from `fixtures/ui/minimal/compiled/books/fixture-alpha/`
 * before the Book Package v4 cutover — this is what every currently-published Collection's
 * `compiled/books/<bookKey>/manifest.json` actually looks like.
 */
function legacyManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    bookKey: "fixture-alpha",
    title: "Fixture Alpha",
    author: "Fixture Author A",
    language: "zh-CN",
    sourceFile: "fixtures/ui/minimal/books/fixture-alpha.txt",
    sourceSha256: `sha256:${"a".repeat(64)}`,
    parserFingerprint: "parser_bf32e68437a7",
    parserDescriptor: {
      parserCodeVersion: "1.2.0",
      anchorSchemaVersion: 1,
      bookPackageSchemaVersion: 3,
      parserConfigHash: "cfg_b18861b87563",
      extractionBackend: "fixture-parser",
      normalizationConfig: {
        unicode_normalization: "NFC",
        extraction_backend: "fixture-parser",
        min_paragraph_characters: 2,
        min_paragraph_count: 1,
        min_body_character_count: 2,
        min_nav_coverage_ratio: 0.6,
        min_chapter_paragraphs: 1,
        max_archive_entries: 5000,
        max_entry_uncompressed_bytes: 52428800,
        max_total_uncompressed_bytes: 314572800,
        max_compression_ratio: 200,
        text_unit_contract: "unicode-scalar-v1",
        max_paragraph_unicode_scalars: 12000,
        max_paragraph_utf8_bytes: 36000,
      },
      pythonVersion: "3.12.0",
      unicodeVersion: "15.0.0",
      parserFingerprint: "parser_bf32e68437a7",
    },
    bookPackageSchemaVersion: 3,
    sourceGranularity: "paragraph",
    traceabilityStatus: "ready",
    contentType: "text",
    ...overrides,
  };
}

function legacyAnchors(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    bookKey: "fixture-alpha",
    anchors: [
      {
        anchorId: "pa_alpha01",
        spineHref: "fixture/ch01.xhtml",
        fragment: null,
        textHash: `sha256:${"a1".repeat(32)}`,
        occurrenceIndexAmongSameHash: 0,
        previousHash: null,
        nextHash: `sha256:${"a2".repeat(32)}`,
        chapterKey: "ch01",
        paragraphOrder: 1,
      },
      {
        anchorId: "pa_alpha02",
        spineHref: "fixture/ch01.xhtml",
        fragment: null,
        textHash: `sha256:${"a2".repeat(32)}`,
        occurrenceIndexAmongSameHash: 0,
        previousHash: `sha256:${"a1".repeat(32)}`,
        nextHash: null,
        chapterKey: "ch01",
        paragraphOrder: 2,
      },
    ],
    ...overrides,
  };
}

async function writeLegacyBook(
  root: string,
  bookKey: string,
  manifest: unknown,
  anchors: unknown,
): Promise<void> {
  const dir = join(root, "compiled", "books", bookKey);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest), "utf8");
  await writeFile(join(dir, "anchors.json"), JSON.stringify(anchors), "utf8");
}

describe("readLegacyBookAuthorityIdentity", () => {
  it("reads a real legacy v3 EPUB Book Package and derives migration identity", async () => {
    const root = await freshWorkspace();
    await writeLegacyBook(root, "fixture-alpha", legacyManifest(), legacyAnchors());

    const identity = await readLegacyBookAuthorityIdentity(root, "fixture-alpha");

    expect(identity.bookKey).toBe("fixture-alpha");
    expect(identity.sourceSha256).toBe(`sha256:${"a".repeat(64)}`);
    expect(identity.legacyParserFingerprint).toBe("parser_bf32e68437a7");
    expect(identity.legacyParserDescriptor.bookPackageSchemaVersion).toBe(3);
    expect(identity.sourceFormat).toBe("epub");
    expect(identity.parserProfile).toBe("epub-v3-legacy");
    expect(identity.anchorMigrationInputs).toHaveLength(2);
    expect(identity.anchorMigrationInputs[0]).toEqual({
      anchorId: "pa_alpha01",
      documentRef: "fixture/ch01.xhtml",
      fragment: null,
      textHash: `sha256:${"a1".repeat(32)}`,
      occurrenceIndexAmongSameHash: 0,
      previousHash: null,
      nextHash: `sha256:${"a2".repeat(32)}`,
      chapterKey: "ch01",
      paragraphOrder: 1,
    });
  });

  it("never returns anything shaped like a v4 BookManifest", async () => {
    const root = await freshWorkspace();
    await writeLegacyBook(root, "fixture-alpha", legacyManifest(), legacyAnchors());
    const identity = await readLegacyBookAuthorityIdentity(root, "fixture-alpha");
    for (const forbidden of [
      "title", "author", "language", "traceabilityStatus", "sourceGranularity", "contentType",
    ]) {
      expect(Object.hasOwn(identity, forbidden)).toBe(false);
    }
  });

  it("rejects a v2 manifest (no bookPackageSchemaVersion)", async () => {
    const root = await freshWorkspace();
    const { bookPackageSchemaVersion, ...v2Manifest } = legacyManifest();
    void bookPackageSchemaVersion;
    await writeLegacyBook(root, "fixture-alpha", v2Manifest, legacyAnchors());
    await expect(readLegacyBookAuthorityIdentity(root, "fixture-alpha")).rejects.toThrow(
      LegacyBookPackageV3Error,
    );
  });

  it("rejects a v4 manifest (bookPackageSchemaVersion: 4, sourceFormat present)", async () => {
    const root = await freshWorkspace();
    await writeLegacyBook(
      root,
      "fixture-alpha",
      legacyManifest({ bookPackageSchemaVersion: 4, sourceFormat: "epub", parserProfile: "epub-v1" }),
      legacyAnchors(),
    );
    await expect(readLegacyBookAuthorityIdentity(root, "fixture-alpha")).rejects.toThrow(
      LegacyBookPackageV3Error,
    );
  });

  it("rejects an unknown top-level field", async () => {
    const root = await freshWorkspace();
    await writeLegacyBook(
      root,
      "fixture-alpha",
      legacyManifest({ unexpectedField: "surprise" }),
      legacyAnchors(),
    );
    await expect(readLegacyBookAuthorityIdentity(root, "fixture-alpha")).rejects.toThrow(
      LegacyBookPackageV3Error,
    );
  });

  it("rejects an unknown field inside the descriptor's normalizationConfig", async () => {
    const root = await freshWorkspace();
    const manifest = legacyManifest();
    const descriptor = manifest.parserDescriptor as Record<string, unknown>;
    descriptor.normalizationConfig = { ...(descriptor.normalizationConfig as object), extra_field: 1 };
    await writeLegacyBook(root, "fixture-alpha", manifest, legacyAnchors());
    await expect(readLegacyBookAuthorityIdentity(root, "fixture-alpha")).rejects.toThrow(
      LegacyBookPackageV3Error,
    );
  });

  it("rejects a non-EPUB-shaped v3 descriptor (missing min_nav_coverage_ratio)", async () => {
    const root = await freshWorkspace();
    const manifest = legacyManifest();
    const descriptor = manifest.parserDescriptor as Record<string, unknown>;
    const { min_nav_coverage_ratio, ...rest } = descriptor.normalizationConfig as Record<string, unknown>;
    void min_nav_coverage_ratio;
    descriptor.normalizationConfig = rest;
    await writeLegacyBook(root, "fixture-alpha", manifest, legacyAnchors());
    await expect(readLegacyBookAuthorityIdentity(root, "fixture-alpha")).rejects.toThrow(
      LegacyBookPackageV3Error,
    );
  });

  it("rejects a bookKey that disagrees with the manifest recorded inside its own directory", async () => {
    const root = await freshWorkspace();
    await writeLegacyBook(
      root,
      "fixture-alpha",
      legacyManifest({ bookKey: "fixture-beta" }),
      legacyAnchors({ bookKey: "fixture-beta" }),
    );
    await expect(readLegacyBookAuthorityIdentity(root, "fixture-alpha")).rejects.toThrow(
      LegacyBookPackageV3Error,
    );
  });

  it("rejects an anchors.json bookKey that disagrees with manifest.json", async () => {
    const root = await freshWorkspace();
    await writeLegacyBook(
      root,
      "fixture-alpha",
      legacyManifest(),
      legacyAnchors({ bookKey: "fixture-beta" }),
    );
    await expect(readLegacyBookAuthorityIdentity(root, "fixture-alpha")).rejects.toThrow(
      LegacyBookPackageV3Error,
    );
  });

  it("rejects a bookKey that would resolve outside the workspace", async () => {
    const root = await freshWorkspace();
    await writeLegacyBook(root, "fixture-alpha", legacyManifest(), legacyAnchors());
    await expect(
      readLegacyBookAuthorityIdentity(root, "../../../../etc/passwd"),
    ).rejects.toThrow(LegacyBookPackageV3Error);
  });

  it("rejects a missing Book Package", async () => {
    const root = await freshWorkspace();
    await expect(readLegacyBookAuthorityIdentity(root, "missing-book")).rejects.toThrow(
      LegacyBookPackageV3Error,
    );
  });
});
