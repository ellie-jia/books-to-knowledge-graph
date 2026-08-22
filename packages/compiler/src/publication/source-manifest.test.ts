import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BookManifest, CollectionCuration } from "@bkg/schema";
import {
  COLLECTION_ID,
  TEST_PARSER_DESCRIPTOR,
  TEST_PARSER_FINGERPRINT,
} from "../curation/formal-workspace.test-support.js";
import { captureAuthorityInventory, type AuthorityInventory } from "./authority-inventory.js";
import { buildPublicationSourceManifest, SourceManifestError, type SourceManifestBookInput } from "./source-manifest.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-source-manifest-"));
  return tempRoot;
}

function sha256Hex(contents: string): string {
  return `sha256:${createHash("sha256").update(contents, "utf8").digest("hex")}`;
}

async function writeRawInput(root: string, relativePath: string, contents: string): Promise<string> {
  const target = join(root, ...relativePath.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, "utf8");
  return sha256Hex(contents);
}

function manifest(
  bookKey: string,
  sourceFile: string,
  sourceSha256: string,
  overrides: Partial<BookManifest> = {},
): BookManifest {
  return {
    bookKey,
    title: `Title ${bookKey}`,
    author: "Author",
    language: "zh",
    sourceFile,
    sourceSha256,
    sourceFormat: "epub",
    parserProfile: "epub-v1",
    parserFingerprint: TEST_PARSER_FINGERPRINT,
    parserDescriptor: TEST_PARSER_DESCRIPTOR,
    bookPackageSchemaVersion: 4,
    sourceGranularity: "paragraph",
    traceabilityStatus: "ready",
    contentType: "text",
    ...overrides,
  };
}

function collection(sourceInputs: readonly string[], bookKeys: readonly string[]): CollectionCuration {
  return {
    id: COLLECTION_ID,
    name: "Source Manifest Fixture",
    description: "用于 source manifest 测试的合成 fixture Collection。",
    skill_name: "source-manifest-fixture",
    slug: "source-manifest-fixture",
    contentLocale: "zh-CN",
    bookKeys: [...bookKeys],
    sourceInputs: [...sourceInputs],
    skillOutputPath: ".agents/skills/source-manifest-fixture/",
    purpose: "synthesis",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  };
}

/**
 * `captureAuthorityInventory` expands each `sourceInputs` expression it discovers from a
 * routeKey's `collection.yaml` and stream-hashes every match; reusing that real discovery path
 * (instead of re-implementing expansion/hashing here) keeps this test bound to the same code the
 * production `buildPublicationSourceManifest` caller will actually run through. The placeholder
 * bookKeys in this throwaway route are never read by `buildPublicationSourceManifest` — it binds
 * books to files by content SHA-256, not by anything recorded in this fixture route.
 */
async function inventoryWithSourceInputs(root: string, sourceInputs: readonly string[]): Promise<AuthorityInventory> {
  const routeKey = "source-manifest-fixture--f00009";
  const placeholderBookKeys = sourceInputs.map((_, index) => `placeholder-${index}`);
  const collectionYaml = [
    `id: ${COLLECTION_ID}`,
    "name: Source Manifest Fixture",
    "description: 用于 source manifest 测试的合成 fixture Collection。",
    "skill_name: source-manifest-fixture",
    "slug: source-manifest-fixture",
    "contentLocale: zh-CN",
    `bookKeys: [${placeholderBookKeys.join(", ")}]`,
    `sourceInputs: [${sourceInputs.join(", ")}]`,
    "skillOutputPath: .agents/skills/source-manifest-fixture/",
    "purpose: synthesis",
    "depth: study",
    "curationProfile: standard",
    "defaultCanvasPresetKey: full-graph",
    "releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 }",
    "",
  ].join("\n");
  await mkdir(join(root, "curation/collections", routeKey), { recursive: true });
  await writeFile(join(root, "curation/collections", routeKey, "collection.yaml"), collectionYaml, "utf8");
  for (const bookKey of placeholderBookKeys) {
    await mkdir(join(root, "curation/books", bookKey), { recursive: true });
    await writeFile(
      join(root, "curation/books", bookKey, "book-map.yaml"),
      "book: placeholder\nsources: {}\nitems: []\nrelations: []\nthemes: []\n",
      "utf8",
    );
    await mkdir(join(root, "compiled/books", bookKey), { recursive: true });
  }
  return captureAuthorityInventory(root, [routeKey], {
    getAnchorResolverFingerprint: async () => "resolver_aaaaaaaaaaaa",
  });
}

describe("buildPublicationSourceManifest", () => {
  it("binds sourceInputs to books by content SHA-256, independent of array order or filename", async () => {
    const root = await freshRoot();
    const alphaHash = await writeRawInput(root, "data/books/alpha.epub", "alpha bytes");
    const betaHash = await writeRawInput(root, "data/books/beta.epub", "beta bytes");
    const books: SourceManifestBookInput[] = [
      { manifest: manifest("alpha", "alpha.epub", alphaHash) },
      { manifest: manifest("beta", "beta.epub", betaHash) },
    ];
    // sourceInputs 顺序刻意与 books 相反，证明绑定不依赖数组下标对齐。
    const curation = collection(["data/books/beta.epub", "data/books/alpha.epub"], ["alpha", "beta"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    const result = buildPublicationSourceManifest(curation, books, inventory, {
      now: () => "2026-01-01T00:00:00.000Z",
    });

    expect(result.files.map((file) => file.bookKey).sort()).toEqual(["alpha", "beta"]);
    expect(result.files.find((file) => file.bookKey === "alpha")?.relativePath).toBe("data/books/alpha.epub");
    expect(result.files.find((file) => file.bookKey === "beta")?.relativePath).toBe("data/books/beta.epub");
    expect(result.scannedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(result.schemaVersion).toBe(2);
    expect(result.files.every((file) => file.parserFingerprint === TEST_PARSER_FINGERPRINT)).toBe(true);
    expect(result.files.every((file) => file.parserProfile === "epub-v1")).toBe(true);
    expect(result.anchorResolverFingerprint).toBe("resolver_aaaaaaaaaaaa");
  });

  it("binds correctly even when the declared sourceFile basename no longer matches the current path", async () => {
    // manifest.sourceFile 记录的是历史文件名（"alpha-renamed.epub"），当前磁盘上的文件叫
    // "alpha.epub"；内容 hash 一致就应该正确绑定——这正是 rename 场景需要的行为。
    const root = await freshRoot();
    const hash = await writeRawInput(root, "data/books/alpha.epub", "alpha bytes");
    const books: SourceManifestBookInput[] = [{ manifest: manifest("alpha", "alpha-renamed.epub", hash) }];
    const curation = collection(["data/books/alpha.epub"], ["alpha"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    const result = buildPublicationSourceManifest(curation, books, inventory);

    expect(result.files).toHaveLength(1);
    expect(result.files[0]!.relativePath).toBe("data/books/alpha.epub");
  });

  it("handles non-ASCII filenames", async () => {
    const root = await freshRoot();
    const hash = await writeRawInput(root, "data/books/优势谈判.epub", "real book bytes");
    const books: SourceManifestBookInput[] = [{ manifest: manifest("advantage", "优势谈判.epub", hash) }];
    const curation = collection(["data/books/优势谈判.epub"], ["advantage"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    const result = buildPublicationSourceManifest(curation, books, inventory);

    expect(result.files).toHaveLength(1);
    expect(result.files[0]!.relativePath).toBe("data/books/优势谈判.epub");
    expect(result.files[0]!.format).toBe("epub");
  });

  it("throws when the current raw file's SHA-256 no longer matches the Book Package manifest", async () => {
    const root = await freshRoot();
    await writeRawInput(root, "data/books/alpha.epub", "original bytes");
    const books: SourceManifestBookInput[] = [
      { manifest: manifest("alpha", "alpha.epub", sha256Hex("a different, stale hash")) },
    ];
    const curation = collection(["data/books/alpha.epub"], ["alpha"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    expect(() => buildPublicationSourceManifest(curation, books, inventory)).toThrow(/SHA-256/);
  });

  it("throws when no expanded file's content hash matches a declared book at all", async () => {
    const root = await freshRoot();
    await writeRawInput(root, "data/books/alpha.epub", "alpha bytes");
    const books: SourceManifestBookInput[] = [
      { manifest: manifest("alpha", "alpha.epub", sha256Hex("content that was never written to disk")) },
    ];
    const curation = collection(["data/books/alpha.epub"], ["alpha"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    expect(() => buildPublicationSourceManifest(curation, books, inventory)).toThrow(SourceManifestError);
  });

  it("throws when two expanded files share identical content, so a book cannot be uniquely bound", async () => {
    const root = await freshRoot();
    // 两份文件字节完全相同（不只是同名），book 的 sourceSha256 同时匹配两者。
    await writeRawInput(root, "data/books/shared.epub", "identical bytes");
    await writeRawInput(root, "data/books/other/shared.epub", "identical bytes");
    const books: SourceManifestBookInput[] = [
      { manifest: manifest("alpha", "shared.epub", sha256Hex("identical bytes")) },
    ];
    const curation = collection(["data/books/shared.epub", "data/books/other/shared.epub"], ["alpha"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    expect(() => buildPublicationSourceManifest(curation, books, inventory)).toThrow(/无法唯一绑定/);
  });

  it("allows a mixed-format Collection — each book keeps its own sourceFormat/parserProfile/parserFingerprint (Task 8/9)", async () => {
    const root = await freshRoot();
    const alphaHash = await writeRawInput(root, "data/books/alpha.epub", "alpha bytes");
    const betaHash = await writeRawInput(root, "data/books/beta.pdf", "beta bytes");
    const pdfDescriptor = { ...TEST_PARSER_DESCRIPTOR, sourceFormat: "pdf" as const, parserProfile: "pdf-text-v1", parserFingerprint: "parser_pdf000001" };
    const books: SourceManifestBookInput[] = [
      { manifest: manifest("alpha", "alpha.epub", alphaHash) },
      {
        manifest: manifest("beta", "beta.pdf", betaHash, {
          sourceFormat: "pdf",
          parserProfile: "pdf-text-v1",
          parserFingerprint: "parser_pdf000001",
          parserDescriptor: pdfDescriptor as never,
        }),
      },
    ];
    const curation = collection(["data/books/alpha.epub", "data/books/beta.pdf"], ["alpha", "beta"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    const result = buildPublicationSourceManifest(curation, books, inventory);

    const alphaFile = result.files.find((file) => file.bookKey === "alpha")!;
    const betaFile = result.files.find((file) => file.bookKey === "beta")!;
    expect(alphaFile.format).toBe("epub");
    expect(alphaFile.parserFingerprint).toBe(TEST_PARSER_FINGERPRINT);
    expect(betaFile.format).toBe("pdf");
    expect(betaFile.parserProfile).toBe("pdf-text-v1");
    expect(betaFile.parserFingerprint).toBe("parser_pdf000001");
    expect(betaFile.parserDescriptorHash).not.toBe(alphaFile.parserDescriptorHash);
  });

  it("preserves the original sourceInputs order while still sorting files by code point", async () => {
    const root = await freshRoot();
    const zetaHash = await writeRawInput(root, "data/books/zeta.epub", "zeta bytes");
    const alphaHash = await writeRawInput(root, "data/books/alpha.epub", "alpha bytes");
    const books: SourceManifestBookInput[] = [
      { manifest: manifest("zeta", "zeta.epub", zetaHash) },
      { manifest: manifest("alpha", "alpha.epub", alphaHash) },
    ];
    const curation = collection(["data/books/zeta.epub", "data/books/alpha.epub"], ["zeta", "alpha"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    const result = buildPublicationSourceManifest(curation, books, inventory);

    // sourceInputs 是用户表达式，保持原始顺序——不像 files[] 那样按 relativePath 排序。
    expect(result.sourceInputs).toEqual(["data/books/zeta.epub", "data/books/alpha.epub"]);
    expect(result.files.map((file) => file.relativePath)).toEqual([
      "data/books/alpha.epub",
      "data/books/zeta.epub",
    ]);
  });

  it("carries sourceGranularity and traceabilityStatus through from each book's manifest", async () => {
    const root = await freshRoot();
    const hash = await writeRawInput(root, "data/books/alpha.epub", "alpha bytes");
    const books: SourceManifestBookInput[] = [
      {
        manifest: manifest("alpha", "alpha.epub", hash, {
          sourceGranularity: "chapter",
          traceabilityStatus: "degraded",
        }),
      },
    ];
    const curation = collection(["data/books/alpha.epub"], ["alpha"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    const result = buildPublicationSourceManifest(curation, books, inventory);

    expect(result.files[0]!.sourceGranularity).toBe("chapter");
    expect(result.files[0]!.traceabilityStatus).toBe("degraded");
  });

  it("binds books from a single directory sourceInput expanding to multiple files", async () => {
    const root = await freshRoot();
    const advantageHash = await writeRawInput(root, "data/books/negotiation/advantage.epub", "advantage bytes");
    const harvardHash = await writeRawInput(root, "data/books/negotiation/harvard.epub", "harvard bytes");
    const books: SourceManifestBookInput[] = [
      { manifest: manifest("advantage", "advantage.epub", advantageHash) },
      { manifest: manifest("harvard", "harvard.epub", harvardHash) },
    ];
    const curation = collection(["data/books/negotiation"], ["advantage", "harvard"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    const result = buildPublicationSourceManifest(curation, books, inventory);

    expect(result.sourceInputs).toEqual(["data/books/negotiation"]);
    expect(result.files.map((file) => file.relativePath)).toEqual([
      "data/books/negotiation/advantage.epub",
      "data/books/negotiation/harvard.epub",
    ]);
  });

  it("binds books from a quoted glob sourceInput", async () => {
    const root = await freshRoot();
    const alphaHash = await writeRawInput(root, "data/books/alpha.epub", "alpha bytes");
    await writeRawInput(root, "data/books/notes.txt", "not a book");
    const books: SourceManifestBookInput[] = [{ manifest: manifest("alpha", "alpha.epub", alphaHash) }];
    const curation = collection([`${root}/data/books/*.epub`], ["alpha"]);
    const inventory = await inventoryWithSourceInputs(root, curation.sourceInputs);

    const result = buildPublicationSourceManifest(curation, books, inventory);

    expect(result.files).toHaveLength(1);
    expect(result.files[0]!.relativePath).toBe("data/books/alpha.epub");
  });
});
