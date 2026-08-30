import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BookKnowledge, BookManifest } from "@bkg/schema";
import { ingestSourcePackage, type OccurrenceDiagnosticsReference } from "../collection-storage/source-library.js";
import { TEST_PARSER_DESCRIPTOR, TEST_PARSER_FINGERPRINT, type BuiltAnchor } from "../curation/formal-workspace.test-support.js";
import type { PinnedSynthesisBook } from "./synthesis-adapter.js";

/**
 * Shared, minimal fixture builders for tests that need a *real* ingested Book Package (not just an
 * in-memory `PinnedSynthesisBook`) — `sealBuild`'s own verification cross-checks every book
 * against the content-addressed library, so both `learning-build.test.ts` and
 * `migration/rebuild-experiment.test.ts` need this same real-ingestion path. Only `.test.ts` files
 * import this.
 */

export function sha256Of(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

export function manifestFor(bookSlug: string, sourceSha256: string): BookManifest {
  return {
    bookKey: bookSlug,
    title: bookSlug,
    author: "Test Author",
    language: "zh-CN",
    sourceFile: `data/books/${bookSlug}.epub`,
    sourceSha256,
    sourceFormat: "epub",
    parserProfile: "epub-v1",
    parserFingerprint: TEST_PARSER_FINGERPRINT,
    parserDescriptor: TEST_PARSER_DESCRIPTOR,
    bookPackageSchemaVersion: 4,
    sourceGranularity: "paragraph",
    traceabilityStatus: "ready",
    contentType: "text",
  };
}

export function loadedBookFor(
  bookSlug: string,
  sourceSha256: string,
  anchors: readonly BuiltAnchor[],
): PinnedSynthesisBook["loadedBook"] {
  return {
    manifest: manifestFor(bookSlug, sourceSha256),
    chapters: {
      bookKey: bookSlug,
      chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: anchors.map((a) => a.anchorId) }],
    },
    anchors: {
      bookKey: bookSlug,
      anchors: anchors.map((a) => ({
        anchorId: a.anchorId,
        documentRef: a.documentRef,
        sourcePosition: { kind: "epub" as const, href: a.documentRef, fragment: null },
        textHash: a.textHash,
        occurrenceIndexAmongSameHash: a.occurrenceIndexAmongSameHash,
        previousHash: a.previousHash,
        nextHash: a.nextHash,
        chapterKey: a.chapterKey,
        paragraphOrder: a.paragraphOrder,
      })),
    },
    paragraphs: anchors.map((a) => ({
      anchorId: a.anchorId,
      chapterKey: a.chapterKey,
      order: a.paragraphOrder,
      text: a.text,
    })),
  };
}

export function bookKnowledgeFor(itemKey: string, anchors: readonly BuiltAnchor[]): BookKnowledge {
  return {
    schemaVersion: 1,
    packageId: `pkg_${"1".repeat(64)}`,
    chapterDigests: [{ chapterKey: "ch01", summary: "章节摘要说明内容。", itemKeys: [itemKey] }],
    nodes: [
      {
        itemKey,
        type: "method",
        title: itemKey,
        titleSource: "curated_label",
        summary: `${itemKey} 的摘要说明，介绍这一方法的核心用途。`,
        chapterKey: "ch01",
        evidenceRefs: [{ chapterKey: "ch01", anchorIds: [anchors[0]!.anchorId] }],
      },
    ],
    relations: [],
    coverage: { chapterCount: 1, coveredChapterCount: 1, nodeCount: 1 },
    generator: {
      contractFingerprint: "x",
      provider: "anthropic",
      model: "claude-test",
      generatedAt: "2026-08-28T00:00:00Z",
    },
  };
}

/**
 * Ingests a lightweight, synthetic Book Package into `workspaceRoot`'s real content-addressed
 * library. Mirrors `source-library.test.ts`'s own `tempFullBookPackageCandidate` + `baseInput`
 * pattern — the proven-working shape for a minimal candidate `readBookPackageFiles` accepts.
 * `registerTempDir` receives every temp directory this creates, so the caller's own `afterEach`
 * cleanup (already tracking its workspace root the same way) can remove them too.
 */
export async function ingestTestBook(
  workspaceRoot: string,
  bookSlug: string,
  anchors: readonly BuiltAnchor[],
  registerTempDir: (dir: string) => void,
): Promise<{
  readonly sourceSha256: string;
  readonly packageId: string;
  readonly packageTreeHash: string;
  readonly occurrenceDiagnostics: OccurrenceDiagnosticsReference;
}> {
  const sourceText = `${bookSlug}-source-bytes`;
  const sourceSha256 = sha256Of(sourceText);
  const candidateRoot = await mkdtemp(join(tmpdir(), "bkg-learning-build-candidate-"));
  registerTempDir(candidateRoot);
  await writeFile(join(candidateRoot, "manifest.json"), JSON.stringify(manifestFor(bookSlug, sourceSha256)), "utf8");
  await writeFile(
    join(candidateRoot, "chapters.json"),
    JSON.stringify({
      bookKey: bookSlug,
      chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: anchors.map((a) => a.anchorId) }],
    }),
    "utf8",
  );
  await writeFile(
    join(candidateRoot, "anchors.json"),
    JSON.stringify({
      bookKey: bookSlug,
      anchors: anchors.map((a) => ({
        anchorId: a.anchorId,
        documentRef: a.documentRef,
        sourcePosition: { kind: "epub", href: a.documentRef, fragment: null },
        textHash: a.textHash,
        occurrenceIndexAmongSameHash: a.occurrenceIndexAmongSameHash,
        previousHash: a.previousHash,
        nextHash: a.nextHash,
        chapterKey: a.chapterKey,
        paragraphOrder: a.paragraphOrder,
      })),
    }),
    "utf8",
  );
  await writeFile(
    join(candidateRoot, "paragraphs.jsonl"),
    anchors.map((a) => JSON.stringify({ anchorId: a.anchorId, chapterKey: a.chapterKey, order: a.paragraphOrder, text: a.text })).join("\n"),
    "utf8",
  );
  await writeFile(
    join(candidateRoot, "parse-report.json"),
    JSON.stringify({ sourceFormat: "epub", parserProfile: "epub-v1", physicalUnitCount: 1, structureSource: "nav" }),
    "utf8",
  );

  const result = await ingestSourcePackage({
    workspaceRoot,
    sourceBytes: new TextEncoder().encode(sourceText),
    sourceExtension: ".epub",
    parserFingerprint: TEST_PARSER_FINGERPRINT,
    packageCandidateRoot: candidateRoot,
  });
  return {
    sourceSha256: result.sourceSha256,
    packageId: result.packageId,
    packageTreeHash: result.treeHash,
    occurrenceDiagnostics: result.occurrenceDiagnostics,
  };
}
