import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parserConfigHash, parserDescriptorFingerprint } from "@bkg/schema";
import {
  SourceLibraryCorruptionError,
  CANONICAL_PACKAGE_SOURCE_FILE,
  attestPackageCandidateAgainstLibrary,
  ingestSourcePackage,
  readOccurrenceDiagnostics,
  readProjectedBookPackage,
  treeHash,
  type IngestSourcePackageInput,
} from "./source-library.js";
import { libraryBookPackageRoot } from "./paths.js";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function tempCandidateWithBookKeyAndDiagnostics(
  bookKey: string,
  generatedAt: string,
  sourceFile: string = `incoming/${bookKey}.epub`,
): Promise<string> {
  const dir = await tempFullBookPackageCandidate(bookKey, sourceFile);
  await writeFile(
    join(dir, "parse-report.json"),
    JSON.stringify({
      bookKey,
      sourceFile,
      sourceFormat: "epub",
      parserProfile: "epub-v1",
      physicalUnitCount: 7,
      structureSource: "nav",
      generatedAt,
      durationSeconds: Math.random(),
    }),
    "utf8",
  );
  return dir;
}

const FORMAT_CONFIG = {
  sourceFormat: "epub" as const,
  unicode_normalization: "NFC",
  extraction_backend: "test-parser",
  min_paragraph_characters: 2,
  min_paragraph_count: 1,
  min_body_character_count: 2,
  min_nav_coverage_ratio: 0.6,
  min_chapter_paragraphs: 1,
  max_archive_entries: 1,
  max_entry_uncompressed_bytes: 1,
  max_total_uncompressed_bytes: 1,
  max_compression_ratio: 1,
  text_unit_contract: "unicode-scalar-v1" as const,
  max_paragraph_unicode_scalars: 12000 as const,
  max_paragraph_utf8_bytes: 36000 as const,
};
const PARSER_DESCRIPTOR_PAYLOAD = {
  parserCodeVersion: "test-1",
  anchorSchemaVersion: 1,
  bookPackageSchemaVersion: 4 as const,
  sourceFormat: "epub" as const,
  parserProfile: "epub-v1",
  parserConfigHash: parserConfigHash(FORMAT_CONFIG),
  extractionBackend: "test-parser",
  formatConfig: FORMAT_CONFIG,
  pythonVersion: "3.12.0",
  unicodeVersion: "15.0.0",
};
const PARSER_DESCRIPTOR = {
  ...PARSER_DESCRIPTOR_PAYLOAD,
  parserFingerprint: parserDescriptorFingerprint(PARSER_DESCRIPTOR_PAYLOAD),
};

function sha256Of(text: string): string {
  return `sha256:${createHash("sha256").update(text).digest("hex")}`;
}

/**
 * Writes a fully schema-valid Book Package candidate. `canonicalizePackageCandidate` normalizes
 * its three bookKey fields and occurrence-local sourceFile. Unlike the intentionally skeletal
 * `tempCandidateWithBookKeyAndDiagnostics`, this round-trips through the real
 * `readBookPackageFiles` Zod validation, which `readProjectedBookPackage` depends on.
 */
async function tempFullBookPackageCandidate(
  bookKey: string,
  sourceFile: string = "fixtures/shared-source.epub",
  sourceText: string = "shared-source-bytes",
): Promise<string> {
  const dir = await tempDir("bkg-source-library-candidate-");
  const manifest = {
    bookKey,
    title: "占位标题",
    author: "占位作者",
    language: "zh-CN",
    sourceFile,
    sourceSha256: sha256Of(sourceText),
    sourceFormat: "epub" as const,
    parserProfile: "epub-v1",
    parserFingerprint: PARSER_DESCRIPTOR.parserFingerprint,
    parserDescriptor: PARSER_DESCRIPTOR,
    bookPackageSchemaVersion: 4 as const,
    sourceGranularity: "paragraph" as const,
    traceabilityStatus: "ready" as const,
    contentType: "text" as const,
  };
  const chapters = {
    bookKey,
    chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: ["pa_01"] }],
  };
  const anchors = {
    bookKey,
    anchors: [
      {
        anchorId: "pa_01",
        documentRef: "fixture/ch01.xhtml",
        sourcePosition: { kind: "epub" as const, href: "fixture/ch01.xhtml", fragment: null },
        textHash: sha256Of("段落一"),
        occurrenceIndexAmongSameHash: 0,
        previousHash: null,
        nextHash: null,
        chapterKey: "ch01",
        paragraphOrder: 1,
      },
    ],
  };
  const paragraphs = [{ anchorId: "pa_01", chapterKey: "ch01", order: 1, text: "段落一。" }];

  await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest), "utf8");
  await writeFile(join(dir, "chapters.json"), JSON.stringify(chapters), "utf8");
  await writeFile(join(dir, "anchors.json"), JSON.stringify(anchors), "utf8");
  await writeFile(join(dir, "paragraphs.jsonl"), paragraphs.map((paragraph) => JSON.stringify(paragraph)).join("\n"), "utf8");
  await writeFile(
    join(dir, "parse-report.json"),
    JSON.stringify({
      sourceFormat: "epub",
      parserProfile: "epub-v1",
      physicalUnitCount: 1,
      structureSource: "nav",
    }),
    "utf8",
  );
  return dir;
}

async function baseInput(): Promise<IngestSourcePackageInput> {
  return {
    workspaceRoot: await tempDir("bkg-source-library-workspace-"),
    sourceBytes: new TextEncoder().encode("shared-source-bytes"),
    sourceExtension: ".epub",
    parserFingerprint: PARSER_DESCRIPTOR.parserFingerprint,
    packageCandidateRoot: await tempFullBookPackageCandidate("fixture-book"),
  };
}

async function expectNoLibrary(workspaceRoot: string): Promise<void> {
  await expect(lstat(join(workspaceRoot, "library"))).rejects.toMatchObject({ code: "ENOENT" });
}

async function expectNoCanonicalTemps(candidateRoot: string): Promise<void> {
  const prefix = `${basename(candidateRoot)}.canonical-tmp-`;
  expect((await readdir(dirname(candidateRoot))).filter((name) => name.startsWith(prefix))).toEqual([]);
}

describe("ingestSourcePackage", () => {
  it("reuses exact source and parser inputs", async () => {
    const input = await baseInput();
    const first = await ingestSourcePackage(input);
    const second = await ingestSourcePackage(input);
    expect(second.packageId).toBe(first.packageId);
    expect(await treeHash(second.packageRoot)).toBe(await treeHash(first.packageRoot));
  });

  it("does not overwrite an old package when source bytes change", async () => {
    const input = await baseInput();
    const oldPackage = await ingestSourcePackage(input);
    const newSourceText = "新的原文内容";
    const newPackage = await ingestSourcePackage({
      ...input,
      sourceBytes: new TextEncoder().encode(newSourceText),
      packageCandidateRoot: await tempFullBookPackageCandidate(
        "fixture-book",
        "fixtures/shared-source.epub",
        newSourceText,
      ),
    });

    expect(newPackage.packageId).not.toBe(oldPackage.packageId);
    expect(await treeHash(oldPackage.packageRoot)).toBe(oldPackage.treeHash);
  });

  it("writes the exact source bytes into library/sources/<sourceSha256>/", async () => {
    const input = await baseInput();
    const result = await ingestSourcePackage(input);

    const written = await readFile(join(result.sourceRoot, "original.epub"));
    expect(new Uint8Array(written)).toEqual(input.sourceBytes);
  });

  it("revalidates an existing original source instead of trusting its content address path", async () => {
    const input = await baseInput();
    const result = await ingestSourcePackage(input);
    await writeFile(join(result.sourceRoot, "original.epub"), "tampered", "utf8");

    await expect(ingestSourcePackage(input)).rejects.toThrow(SourceLibraryCorruptionError);
  });

  it("rejects a symlinked library ancestor without writing through it", async () => {
    const input = await baseInput();
    const outside = await tempDir("bkg-source-library-outside-");
    const linked = await symlink(outside, join(input.workspaceRoot, "library")).then(
      () => true,
      () => false,
    );
    if (!linked) return;

    await expect(ingestSourcePackage(input)).rejects.toThrow(/symbolic link|library/i);
    expect(await readdir(outside)).toEqual([]);
  });

  it("rejects a source extension that attempts to escape its content-addressed directory", async () => {
    const input = await baseInput();
    await expect(ingestSourcePackage({ ...input, sourceExtension: "/../../escaped.json" })).rejects.toThrow(
      SourceLibraryCorruptionError,
    );
    await expect(readFile(join(input.workspaceRoot, "library", "escaped.json"), "utf8")).rejects.toThrow();
  });

  it("accepts the source-snapshot text-family extensions without a duplicated allowlist drifting", async () => {
    for (const extension of [".htm", ".xhtml", ".md", ".markdown", ".text", ".rst", ".adoc", ".asciidoc"]) {
      const input = await baseInput();
      await expect(ingestSourcePackage({ ...input, sourceExtension: extension })).resolves.toMatchObject({
        sourceSha256: expect.stringMatching(/^sha256:/),
      });
    }
  });

  it("rejects an existing packageId whose stored bytes disagree with a fresh candidate", async () => {
    const input = await baseInput();
    await ingestSourcePackage(input);

    // Same source + parser fingerprint means the same packageId, but a candidate that now
    // parses to different bytes — the Parser's own byte-identical-rerun check should already
    // rule this out, so the library treats a mismatch as corruption rather than overwriting it.
    const mutatedCandidate = await tempFullBookPackageCandidate("fixture-book");
    const manifestPath = join(mutatedCandidate, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    await writeFile(manifestPath, JSON.stringify({ ...manifest, title: "mutated" }), "utf8");
    await expect(
      ingestSourcePackage({ ...input, packageCandidateRoot: mutatedCandidate }),
    ).rejects.toThrow(/不一致/);
  });

  it("attests a regenerated package without writing and rejects tampered library bytes", async () => {
    const input = await baseInput();
    const ingested = await ingestSourcePackage(input);
    const regenerated = await tempFullBookPackageCandidate("a-different-collection-book-key");
    await expect(attestPackageCandidateAgainstLibrary({
      workspaceRoot: input.workspaceRoot,
      packageId: ingested.packageId,
      sourceSha256: ingested.sourceSha256,
      parserFingerprint: input.parserFingerprint,
      packageCandidateRoot: regenerated,
    })).resolves.toBe(ingested.treeHash);

    await writeFile(join(ingested.packageRoot, "paragraphs.jsonl"), "tampered\n", "utf8");
    await expect(attestPackageCandidateAgainstLibrary({
      workspaceRoot: input.workspaceRoot,
      packageId: ingested.packageId,
      sourceSha256: ingested.sourceSha256,
      parserFingerprint: input.parserFingerprint,
      packageCandidateRoot: regenerated,
    })).rejects.toThrow(/不一致/);
  });

  it("shares one package between two Collections curating the same source+parser under different bookKeys", async () => {
    // Mirrors this repo's own real negotiation-strategy/negotiation-collection data: the same
    // physical book, curated under two different bookKeys across two Collections. Only the
    // bookKey (Collection-local) and the parse occurrence's own diagnostics (generatedAt,
    // durationSeconds) differ between the two candidates below — everything else is identical.
    const workspaceRoot = await tempDir("bkg-source-library-workspace-");
    const sourceBytes = new TextEncoder().encode("shared-source-bytes");
    const parserFingerprint = PARSER_DESCRIPTOR.parserFingerprint;

    const first = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes,
      sourceExtension: ".epub",
      parserFingerprint,
      packageCandidateRoot: await tempCandidateWithBookKeyAndDiagnostics(
        "advantage-tactics",
        "2026-01-01T00:00:00.000Z",
        "collection-one/advantage.epub",
      ),
    });
    const second = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes,
      sourceExtension: ".epub",
      parserFingerprint,
      packageCandidateRoot: await tempCandidateWithBookKeyAndDiagnostics(
        "advantage",
        "2026-06-15T12:30:00.000Z",
        "collection-two/renamed-copy.epub",
      ),
    });

    expect(second.packageId).toBe(first.packageId);
    expect(second.packageRoot).toBe(first.packageRoot);
    expect(await treeHash(second.packageRoot)).toBe(first.treeHash);
    expect(second.occurrenceDiagnostics?.occurrenceId).not.toBe(first.occurrenceDiagnostics?.occurrenceId);

    for (const fileName of ["manifest.json", "anchors.json", "chapters.json"]) {
      const stored = JSON.parse(await readFile(join(first.packageRoot, fileName), "utf8")) as { bookKey: string };
      expect(stored.bookKey, fileName).not.toBe("advantage-tactics");
      expect(stored.bookKey, fileName).not.toBe("advantage");
    }
    const storedManifest = JSON.parse(await readFile(join(first.packageRoot, "manifest.json"), "utf8")) as {
      sourceFile: string;
    };
    expect(storedManifest.sourceFile).toBe(CANONICAL_PACKAGE_SOURCE_FILE);
    await expect(readFile(join(first.packageRoot, "parse-report.json"), "utf8")).rejects.toThrow();

    const firstDiagnostics = await readOccurrenceDiagnostics(
      workspaceRoot,
      first.packageId,
      first.occurrenceDiagnostics!.occurrenceId,
    );
    const secondDiagnostics = await readOccurrenceDiagnostics(
      workspaceRoot,
      second.packageId,
      second.occurrenceDiagnostics!.occurrenceId,
    );
    expect(firstDiagnostics).toMatchObject({
      bookKey: "advantage-tactics",
      sourceFormat: "epub",
      parserProfile: "epub-v1",
      physicalUnitCount: 7,
      structureSource: "nav",
      generatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(secondDiagnostics).toMatchObject({
      bookKey: "advantage",
      generatedAt: "2026-06-15T12:30:00.000Z",
    });
    expect(first.occurrenceDiagnostics!.path.startsWith(first.packageRoot)).toBe(false);
    expect(await treeHash(first.packageRoot)).toBe(first.treeHash);
  });

  it("rejects a partial pre-existing occurrence and cleans its own publication temp", async () => {
    const input = await baseInput();
    const candidate = await tempCandidateWithBookKeyAndDiagnostics("alias-one", "2026-01-01T00:00:00.000Z");
    const first = await ingestSourcePackage({ ...input, packageCandidateRoot: candidate });
    expect(first.occurrenceDiagnostics).not.toBeNull();

    // Simulates a legacy/interrupted direct writer that left bytes at the final path. The new
    // hard-link publisher must never overwrite it, and must remove the fully-written temp it owns.
    await writeFile(first.occurrenceDiagnostics.path, JSON.stringify({ corrupted: true }), "utf8");
    await expect(ingestSourcePackage({ ...input, packageCandidateRoot: candidate })).rejects.toThrow(
      SourceLibraryCorruptionError,
    );
    expect((await readdir(dirname(first.occurrenceDiagnostics.path))).filter((name) => name.includes(".tmp-"))).toEqual(
      [],
    );
  });

  it("publishes one complete occurrence under concurrent writers without temp residue", async () => {
    const input = await baseInput();
    const first = await ingestSourcePackage(input);
    await unlink(first.occurrenceDiagnostics.path);

    const [left, right] = await Promise.all([ingestSourcePackage(input), ingestSourcePackage(input)]);
    expect(left.occurrenceDiagnostics).toEqual(right.occurrenceDiagnostics);
    await expect(
      readOccurrenceDiagnostics(input.workspaceRoot, left.packageId, left.occurrenceDiagnostics.occurrenceId),
    ).resolves.toMatchObject({ sourceFormat: "epub", parserProfile: "epub-v1" });
    expect((await readdir(dirname(left.occurrenceDiagnostics.path))).filter((name) => name.includes(".tmp-"))).toEqual(
      [],
    );
  });

  it("rejects an unsafe occurrence id before constructing a diagnostics path", async () => {
    const input = await baseInput();
    const result = await ingestSourcePackage(input);
    await expect(readOccurrenceDiagnostics(input.workspaceRoot, result.packageId, "../escape")).rejects.toThrow();
  });

  it("rejects ingestion when parse-report.json is missing", async () => {
    const input = await baseInput();
    const candidate = await tempFullBookPackageCandidate("fixture-book");
    await unlink(join(candidate, "parse-report.json"));

    await expect(ingestSourcePackage({ ...input, packageCandidateRoot: candidate })).rejects.toThrow(
      /parse-report\.json/,
    );
    await expectNoLibrary(input.workspaceRoot);
  });

  it.each(["sourceFormat", "parserProfile", "physicalUnitCount", "structureSource"])(
    "rejects ingestion when parse-report.json lacks %s",
    async (field) => {
      const input = await baseInput();
      const candidate = await tempFullBookPackageCandidate("fixture-book");
      const report = JSON.parse(await readFile(join(candidate, "parse-report.json"), "utf8")) as Record<
        string,
        unknown
      >;
      delete report[field];
      await writeFile(join(candidate, "parse-report.json"), JSON.stringify(report), "utf8");

      await expect(ingestSourcePackage({ ...input, packageCandidateRoot: candidate })).rejects.toThrow(
        /sourceFormat\/parserProfile\/physicalUnitCount\/structureSource/,
      );
      await expectNoLibrary(input.workspaceRoot);
    },
  );

  it("rejects invalid diagnostics field types during ingestion", async () => {
    const input = await baseInput();
    const candidate = await tempFullBookPackageCandidate("fixture-book");
    await writeFile(
      join(candidate, "parse-report.json"),
      JSON.stringify({ sourceFormat: "epub", parserProfile: "", physicalUnitCount: -1, structureSource: 42 }),
      "utf8",
    );

    await expect(ingestSourcePackage({ ...input, packageCandidateRoot: candidate })).rejects.toThrow(
      /sourceFormat\/parserProfile\/physicalUnitCount\/structureSource/,
    );
    await expectNoLibrary(input.workspaceRoot);
  });

  it("rejects malformed diagnostics JSON before touching library", async () => {
    const input = await baseInput();
    await writeFile(join(input.packageCandidateRoot, "parse-report.json"), "{ malformed", "utf8");

    await expect(ingestSourcePackage(input)).rejects.toThrow();
    await expectNoLibrary(input.workspaceRoot);
    await expectNoCanonicalTemps(input.packageCandidateRoot);
  });

  it.each(["manifest.json", "chapters.json", "anchors.json", "paragraphs.jsonl"])(
    "rejects a candidate missing required package file %s before touching library",
    async (fileName) => {
      const input = await baseInput();
      await unlink(join(input.packageCandidateRoot, fileName));

      await expect(ingestSourcePackage(input)).rejects.toThrow();
      await expectNoLibrary(input.workspaceRoot);
      await expectNoCanonicalTemps(input.packageCandidateRoot);
    },
  );

  it("rejects malformed package JSON and cleans the canonical temp", async () => {
    const input = await baseInput();
    await writeFile(join(input.packageCandidateRoot, "manifest.json"), "{ malformed", "utf8");

    await expect(ingestSourcePackage(input)).rejects.toThrow();
    await expectNoLibrary(input.workspaceRoot);
    await expectNoCanonicalTemps(input.packageCandidateRoot);
  });

  it("rejects schema-invalid and cross-bookKey package data before touching library", async () => {
    const invalidFieldInput = await baseInput();
    const manifestPath = join(invalidFieldInput.packageCandidateRoot, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    delete manifest.author;
    await writeFile(manifestPath, JSON.stringify(manifest), "utf8");
    await expect(ingestSourcePackage(invalidFieldInput)).rejects.toThrow();
    await expectNoLibrary(invalidFieldInput.workspaceRoot);

    const crossKeyInput = await baseInput();
    const chaptersPath = join(crossKeyInput.packageCandidateRoot, "chapters.json");
    const chapters = JSON.parse(await readFile(chaptersPath, "utf8")) as Record<string, unknown>;
    await writeFile(chaptersPath, JSON.stringify({ ...chapters, bookKey: "other-book" }), "utf8");
    await expect(ingestSourcePackage(crossKeyInput)).rejects.toThrow(/bookKey/);
    await expectNoLibrary(crossKeyInput.workspaceRoot);
  });

  it("rejects manifest source/parser identity mismatches before touching library", async () => {
    const sourceMismatch = await baseInput();
    await expect(
      ingestSourcePackage({ ...sourceMismatch, sourceBytes: new TextEncoder().encode("different-source") }),
    ).rejects.toThrow(/sourceSha256/);
    await expectNoLibrary(sourceMismatch.workspaceRoot);

    const parserMismatch = await baseInput();
    await expect(ingestSourcePackage({ ...parserMismatch, parserFingerprint: "parser_other" })).rejects.toThrow(
      /parserFingerprint/,
    );
    await expectNoLibrary(parserMismatch.workspaceRoot);
  });
});

describe("readProjectedBookPackage", () => {
  it("restores each Collection's own bookKey after ingesting a package shared across two aliases", async () => {
    const workspaceRoot = await tempDir("bkg-source-library-workspace-");
    const sourceBytes = new TextEncoder().encode("shared-source-bytes");
    const parserFingerprint = PARSER_DESCRIPTOR.parserFingerprint;

    const first = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes,
      sourceExtension: ".epub",
      parserFingerprint,
      packageCandidateRoot: await tempFullBookPackageCandidate("alias-one"),
    });
    const second = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes,
      sourceExtension: ".epub",
      parserFingerprint,
      packageCandidateRoot: await tempFullBookPackageCandidate("alias-two"),
    });
    expect(second.packageId).toBe(first.packageId);

    const projectedOne = await readProjectedBookPackage(workspaceRoot, first.packageId, "alias-one", first.treeHash);
    expect(projectedOne.manifest.bookKey).toBe("alias-one");
    expect(projectedOne.chapters.bookKey).toBe("alias-one");
    expect(projectedOne.anchors.bookKey).toBe("alias-one");

    const projectedTwo = await readProjectedBookPackage(workspaceRoot, first.packageId, "alias-two", first.treeHash);
    expect(projectedTwo.manifest.bookKey).toBe("alias-two");
    expect(projectedTwo.chapters.bookKey).toBe("alias-two");
    expect(projectedTwo.anchors.bookKey).toBe("alias-two");

    // Content besides bookKey is identical either way — same underlying package.
    expect(projectedTwo.paragraphs).toEqual(projectedOne.paragraphs);
    expect(projectedTwo.manifest.sourceSha256).toBe(projectedOne.manifest.sourceSha256);
  });

  it("refuses to project a library package whose stored bookKey isn't the canonical placeholder", async () => {
    const workspaceRoot = await tempDir("bkg-source-library-workspace-");
    const packageId = `pkg_${"0".repeat(64)}`;
    // Simulates corruption: content placed directly at the library path without ever going
    // through canonicalizePackageCandidate (e.g. a bug that bypassed ensurePackageIngested).
    const uncanonicalRoot = libraryBookPackageRoot(workspaceRoot, packageId);
    await mkdir(uncanonicalRoot, { recursive: true });
    const rawCandidate = await tempFullBookPackageCandidate("never-canonicalized");
    for (const fileName of ["manifest.json", "chapters.json", "anchors.json", "paragraphs.jsonl"]) {
      await writeFile(join(uncanonicalRoot, fileName), await readFile(join(rawCandidate, fileName)));
    }

    await expect(readProjectedBookPackage(workspaceRoot, packageId, "whatever", await treeHash(uncanonicalRoot))).rejects.toThrow(
      SourceLibraryCorruptionError,
    );
  });

  it("refuses to hide a non-canonical bookKey in anchors or chapters while projecting", async () => {
    for (const fileName of ["anchors.json", "chapters.json"]) {
      const workspaceRoot = await tempDir("bkg-source-library-workspace-");
      const ingested = await ingestSourcePackage({
        workspaceRoot,
        sourceBytes: new TextEncoder().encode("shared-source-bytes"),
        sourceExtension: ".epub",
        parserFingerprint: PARSER_DESCRIPTOR.parserFingerprint,
        packageCandidateRoot: await tempFullBookPackageCandidate("alias-one"),
      });
      const path = join(ingested.packageRoot, fileName);
      const parsed = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
      await writeFile(path, JSON.stringify({ ...parsed, bookKey: "leaked-alias" }), "utf8");

      await expect(readProjectedBookPackage(workspaceRoot, ingested.packageId, "alias-one", ingested.treeHash)).rejects.toThrow(
        SourceLibraryCorruptionError,
      );
    }
  });

  it("refuses to project a manifest carrying an occurrence-local sourceFile", async () => {
    const workspaceRoot = await tempDir("bkg-source-library-workspace-");
    const ingested = await ingestSourcePackage({
      workspaceRoot,
      sourceBytes: new TextEncoder().encode("shared-source-bytes"),
      sourceExtension: ".epub",
      parserFingerprint: PARSER_DESCRIPTOR.parserFingerprint,
      packageCandidateRoot: await tempFullBookPackageCandidate("alias-one"),
    });
    const path = join(ingested.packageRoot, "manifest.json");
    const parsed = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    await writeFile(path, JSON.stringify({ ...parsed, sourceFile: "collection-local/book.epub" }), "utf8");

    await expect(readProjectedBookPackage(workspaceRoot, ingested.packageId, "alias-one", ingested.treeHash)).rejects.toThrow(
      SourceLibraryCorruptionError,
    );
  });
});
