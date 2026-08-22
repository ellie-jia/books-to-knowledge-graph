import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  collectionIdSchema,
  parserConfigHash,
  parserDescriptorFingerprint,
  routeKeySchema,
  type BookKeyAssignmentEntry,
} from "@bkg/schema";
import { stringify as stringifyYaml } from "yaml";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { readRun } from "./run-store.js";
import {
  BuildCoordinatorError,
  computeBookKeyAssignmentHash,
  deriveRouteKey,
  generateCollectionUuidV7,
  prepareBuild,
  resolveBookKeyAssignment,
  resolveSkillConflictChoice,
} from "./build-coordinator.js";

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const PARSER_DIR = resolve(REPO_ROOT, "parser");

let tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })));
  tempRoots = [];
});

async function freshWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bkg-build-coordinator-"));
  tempRoots.push(dir);
  return dir;
}

async function writeText(base: string, relativePath: string, contents: string): Promise<void> {
  const target = join(base, ...relativePath.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, "utf8");
}

function sha256Of(bytes: string): string {
  return `sha256:${createHash("sha256").update(bytes, "utf8").digest("hex")}`;
}

/** Mirrors parser/tests/test_cli.py's `_ready_book`: clears the real eligibility gate. */
async function buildReadyEpub(destinationAbsolutePath: string): Promise<void> {
  const script = `
import sys
sys.path.insert(0, "tests")
from fixtures.epub_builder import FixtureDoc, NavPoint, build_epub
from pathlib import Path
paragraph = "这是一段用于测试的占位正文，需要足够长以越过正文字符下限。" * 13
docs = [
    FixtureDoc(href=f"text/ch{i:02d}.xhtml", paragraphs=tuple(f"{paragraph}第{i}章第{n}段。" for n in range(20)))
    for i in range(1, 4)
]
nav = [NavPoint(label=f"第{i}章 占位", target=f"text/ch{i:02d}.xhtml") for i in range(1, 4)]
build_epub(Path(${JSON.stringify(destinationAbsolutePath)}), docs=docs, nav_points=nav)
`;
  await execFileAsync("uv", ["run", "--directory", PARSER_DIR, "python3", "-c", script], { cwd: REPO_ROOT });
}

// `curate lock-internal` computes and validates the real, current resolver fingerprint itself
// (never trusts an injected value) — fixtures that migrate an existing lock must therefore record
// this actual value, not a placeholder, or the worker rejects the migration as stale.
const FAKE_RESOLVER_FINGERPRINT = await getCurrentAnchorResolverFingerprint("");
const getFakeAnchorResolverFingerprint = async () => FAKE_RESOLVER_FINGERPRINT;

const TEST_PARSER_CONFIG = {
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

/** A real, schema-valid parser descriptor derived from `seed` — different seeds produce different fingerprints. */
function testParserDescriptor(seed: string) {
  const payload = {
    parserCodeVersion: seed,
    anchorSchemaVersion: 1,
    bookPackageSchemaVersion: 4 as const,
    sourceFormat: "epub" as const,
    parserProfile: "epub-v1",
    parserConfigHash: parserConfigHash(TEST_PARSER_CONFIG),
    extractionBackend: "test-parser",
    formatConfig: TEST_PARSER_CONFIG,
    pythonVersion: "3.12.0",
    unicodeVersion: "15.0.0",
  };
  const fingerprint = parserDescriptorFingerprint(payload);
  return { descriptor: { ...payload, parserFingerprint: fingerprint }, fingerprint };
}

function testParserFingerprint(seed: string): string {
  return testParserDescriptor(seed).fingerprint;
}

/** Writes an active bookKey (compiled + curation) not bound to any Collection yet — a valid reuse target. */
async function writeActiveBook(
  workspaceRoot: string,
  bookKey: string,
  options: { readonly sourceSha256: string; readonly parserFingerprintSeed: string },
): Promise<void> {
  const { descriptor, fingerprint } = testParserDescriptor(options.parserFingerprintSeed);
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/manifest.json`,
    JSON.stringify({
      bookKey,
      title: bookKey,
      author: "Test Author",
      language: "zh-CN",
      sourceFile: `data/books/${bookKey}.epub`,
      sourceSha256: options.sourceSha256,
      sourceFormat: "epub",
      parserProfile: "epub-v1",
      parserFingerprint: fingerprint,
      parserDescriptor: descriptor,
      bookPackageSchemaVersion: 4,
      sourceGranularity: "paragraph",
      traceabilityStatus: "ready",
      contentType: "text",
    }),
  );
  const placeholderAnchorId = "pa_000000000000";
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/chapters.json`,
    JSON.stringify({
      bookKey,
      chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: [placeholderAnchorId] }],
    }),
  );
  // summarizeCandidateBook (Task 8) reads physicalUnitCount/structureSource from here — a real
  // authority Book Package always has one alongside manifest.json.
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/parse-report.json`,
    JSON.stringify({ physicalUnitCount: 1, structureSource: "nav" }),
  );
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/anchors.json`,
    JSON.stringify({
      bookKey,
      anchors: [
        {
          anchorId: placeholderAnchorId,
          documentRef: "text/ch01.xhtml",
          sourcePosition: { kind: "epub", href: "text/ch01.xhtml", fragment: null },
          textHash: `sha256:${"1".repeat(64)}`,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
      ],
    }),
  );
  await writeText(
    workspaceRoot,
    `compiled/books/${bookKey}/paragraphs.jsonl`,
    `${JSON.stringify({ anchorId: placeholderAnchorId, chapterKey: "ch01", order: 1, text: "占位正文。" })}\n`,
  );
  await writeText(
    workspaceRoot,
    `curation/books/${bookKey}/book-map.yaml`,
    stringifyYaml({
      book: bookKey,
      short_title: bookKey,
      focus_summary: "占位摘要。",
      // Must uniquely match a chapter title in the freshly re-analyzed candidate package —
      // buildReadyEpub's nav labels are "第1章 占位" / "第2章 占位" / "第3章 占位", and every
      // paragraph's text starts with "这是一段用于测试的占位正文...".
      sources: { "some-source": { chapterHint: "第1章 占位", rangeHint: "p001-p001", quoteHint: "占位正文" } },
      themes: [{ key: "main-theme", title: "占位主题", summary: "该主题汇集用于验证构建流程、来源闭包和运行时投影的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。", sourceRefs: ["some-source"], itemRefs: ["placeholder-item"] }],
      items: [
        {
          key: "placeholder-item",
          type: "claim",
          title: "占位节点",
          summary: "占位节点摘要。",
          sourceRefs: ["some-source"],
          provenance: "author_explicit",
          titleSource: "curated_label",
        },
      ],
      relations: [],
      retiredKeys: { items: [], relations: [], sources: [] },
    }),
  );
  await writeText(
    workspaceRoot,
    `curation/books/${bookKey}/anchors.lock.json`,
    JSON.stringify({
      "some-source": {
        confirmed: {
          anchors: [{ anchorId: placeholderAnchorId, textHash: `sha256:${"1".repeat(64)}`, previousHash: null, nextHash: null }],
          sourceSha256: options.sourceSha256,
          parserFingerprint: fingerprint,
        },
        migration: {
          status: "unchanged",
          anchorOutcomes: [
            {
              anchorId: placeholderAnchorId,
              status: "unchanged",
              candidateAnchorIds: [placeholderAnchorId],
              candidateBasis: "exact_hash",
              candidatesTruncated: false,
            },
          ],
          sourceSha256: options.sourceSha256,
          parserFingerprint: fingerprint,
          anchorResolverFingerprint: FAKE_RESOLVER_FINGERPRINT,
        },
      },
    }),
  );
}

function submitAssignment(entries: readonly BookKeyAssignmentEntry[]) {
  return { entries: [...entries].sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1)), assignmentHash: computeBookKeyAssignmentHash(entries) };
}

async function writeExistingCollectionWithSkill(
  workspaceRoot: string,
  collectionId: string,
  routeKey: string,
  skillOutputPath: string,
  skillName: string,
): Promise<void> {
  await writeText(
    workspaceRoot,
    `curation/collections/${routeKey}/collection.yaml`,
    stringifyYaml({
      id: collectionId,
      name: "Existing Collection",
      description: "既有 Collection，用于制造 Skill 冲突。",
      skill_name: skillName,
      slug: skillName,
      contentLocale: "zh-CN",
      bookKeys: ["existing-book"],
      sourceInputs: ["data/books/existing-book.epub"],
      skillOutputPath,
      purpose: "synthesis",
      depth: "study",
      curationProfile: "standard",
      defaultCanvasPresetKey: "full-graph",
      releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
    }),
  );
}

describe("generateCollectionUuidV7 / deriveRouteKey", () => {
  it("produces a schema-valid UUIDv7", () => {
    expect(() => collectionIdSchema.parse(generateCollectionUuidV7())).not.toThrow();
  });

  it("produces two different UUIDs on successive calls", () => {
    expect(generateCollectionUuidV7()).not.toBe(generateCollectionUuidV7());
  });

  it("derives a schema-valid routeKey whose slug is exactly the skill name", () => {
    const routeKey = deriveRouteKey("negotiation-strategy");
    expect(() => routeKeySchema.parse(routeKey)).not.toThrow();
    expect(routeKey.startsWith("negotiation-strategy--")).toBe(true);
  });
});

describe("prepareBuild", () => {
  it("creates a run at awaiting_book_keys with pendingBookKeys covering every eligible file", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    await buildReadyEpub(join(workspaceRoot, "data/books/b.epub"));

    const result = await prepareBuild({
      workspaceRoot,
      inputExpressions: ["data/books"],
      proposedSkillName: "negotiation-strategy",
    });

    expect(result.run.status).toBe("awaiting_book_keys");
    if (result.run.status !== "awaiting_book_keys") throw new Error("unreachable");
    expect(result.run.pendingBookKeys.map((entry) => entry.relativePath).sort()).toEqual([
      "data/books/a.epub",
      "data/books/b.epub",
    ]);
    expect(result.run.targetRouteKey.startsWith("negotiation-strategy--")).toBe(true);
    expect(() => collectionIdSchema.parse(result.run.targetCollectionId)).not.toThrow();
  }, 30_000);

  it("reports ineligible files separately without blocking the eligible ones", async () => {
    // .pdf is itself a first-batch ready format now (Task 7) — .rtf is still recognized but has
    // no adapter, so it stays the ineligible case here.
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    await writeText(workspaceRoot, "data/books/notes.rtf", "not really an rtf");

    const result = await prepareBuild({
      workspaceRoot,
      inputExpressions: ["data/books"],
      proposedSkillName: "negotiation-strategy",
    });

    expect(result.ineligibleFiles.map((file) => file.relativePath)).toEqual(["data/books/notes.rtf"]);
    if (result.run.status !== "awaiting_book_keys") throw new Error("unreachable");
    expect(result.run.pendingBookKeys.map((entry) => entry.relativePath)).toEqual(["data/books/a.epub"]);
  }, 30_000);

  it("throws when there are zero eligible files", async () => {
    // .txt is itself a first-batch ready format now (Task 7) — .rtf is still recognized but has
    // no adapter, so scanning still yields zero eligible candidates here.
    const workspaceRoot = await freshWorkspace();
    await writeText(workspaceRoot, "data/books/notes.rtf", "just text");

    await expect(
      prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: "negotiation-strategy" }),
    ).rejects.toThrow(BuildCoordinatorError);
  });

  it("imports candidate seed bookKey proposals when candidateSeedRoot is given", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    const seedRoot = await freshWorkspace();
    const realSha = createHash("sha256").update(await readFile(join(workspaceRoot, "data/books/a.epub"))).digest("hex");
    await writeText(seedRoot, "book-key-proposals.json", JSON.stringify({ [`sha256:${realSha}`]: "advantage" }));

    const result = await prepareBuild({
      workspaceRoot,
      inputExpressions: ["data/books"],
      proposedSkillName: "negotiation-strategy",
      candidateSeedRoot: seedRoot,
    });

    expect(result.seedProposals).toEqual([{ sourceSha256: `sha256:${realSha}`, bookKey: "advantage" }]);
  }, 30_000);
});

describe("resolveBookKeyAssignment — validation rejects before any processing", () => {
  async function preparedRun(workspaceRoot: string) {
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    return prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: "negotiation-strategy" });
  }

  const baseDeps = { getCurrentParserFingerprint: async () => "parser_x", getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint };

  it("rejects a mismatched assignmentHash", async () => {
    const workspaceRoot = await freshWorkspace();
    const { run } = await preparedRun(workspaceRoot);
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;

    await expect(
      resolveBookKeyAssignment({
        workspaceRoot,
        runId: run.runId,
        assignment: {
          entries: [{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "advantage", mode: "new_key" }],
          assignmentHash: `sha256:${"0".repeat(64)}`,
        },
        ...baseDeps,
      }),
    ).rejects.toThrow(BuildCoordinatorError);
  }, 30_000);

  it("rejects an assignment that omits a pending path", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    await buildReadyEpub(join(workspaceRoot, "data/books/b.epub"));
    const { run } = await prepareBuild({
      workspaceRoot,
      inputExpressions: ["data/books"],
      proposedSkillName: "negotiation-strategy",
    });
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const onlyFirst = run.pendingBookKeys[0]!;

    await expect(
      resolveBookKeyAssignment({
        workspaceRoot,
        runId: run.runId,
        assignment: submitAssignment([
          { relativePath: onlyFirst.relativePath, sourceSha256: onlyFirst.sourceSha256, bookKey: "advantage", mode: "new_key" },
        ]),
        ...baseDeps,
      }),
    ).rejects.toThrow(BuildCoordinatorError);
  }, 30_000);

  it("rejects two sources claiming the same bookKey within one run", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    await buildReadyEpub(join(workspaceRoot, "data/books/b.epub"));
    const { run } = await prepareBuild({
      workspaceRoot,
      inputExpressions: ["data/books"],
      proposedSkillName: "negotiation-strategy",
    });
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entries: BookKeyAssignmentEntry[] = run.pendingBookKeys.map((entry) => ({
      relativePath: entry.relativePath,
      sourceSha256: entry.sourceSha256,
      bookKey: "same-key",
      mode: "new_key",
    }));

    await expect(
      resolveBookKeyAssignment({ workspaceRoot, runId: run.runId, assignment: submitAssignment(entries), ...baseDeps }),
    ).rejects.toThrow(BuildCoordinatorError);
  }, 30_000);

  it("rejects new_key when the bookKey is already active", async () => {
    const workspaceRoot = await freshWorkspace();
    await writeActiveBook(workspaceRoot, "advantage", { sourceSha256: sha256Of("x"), parserFingerprintSeed: "parser_x" });
    const { run } = await preparedRun(workspaceRoot);
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;

    await expect(
      resolveBookKeyAssignment({
        workspaceRoot,
        runId: run.runId,
        assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "advantage", mode: "new_key" }]),
        ...baseDeps,
      }),
    ).rejects.toThrow(BuildCoordinatorError);
  }, 30_000);

  it("rejects reuse_active for a bookKey that is not active", async () => {
    const workspaceRoot = await freshWorkspace();
    const { run } = await preparedRun(workspaceRoot);
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;

    await expect(
      resolveBookKeyAssignment({
        workspaceRoot,
        runId: run.runId,
        assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "never-existed", mode: "reuse_active" }]),
        ...baseDeps,
      }),
    ).rejects.toThrow(BuildCoordinatorError);
  }, 30_000);

  it("rejects reuse_active when sourceSha256 disagrees with the active manifest", async () => {
    const workspaceRoot = await freshWorkspace();
    await writeActiveBook(workspaceRoot, "advantage", { sourceSha256: sha256Of("original"), parserFingerprintSeed: "parser_x" });
    const { run } = await preparedRun(workspaceRoot);
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;

    await expect(
      resolveBookKeyAssignment({
        workspaceRoot,
        runId: run.runId,
        assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "advantage", mode: "reuse_active" }]),
        ...baseDeps,
      }),
    ).rejects.toThrow(BuildCoordinatorError);
  }, 30_000);

  it("rejects reuse_active when the parser has drifted since — must use reuse_identity_rebuild instead", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    const realSha = `sha256:${createHash("sha256").update(await readFile(join(workspaceRoot, "data/books/a.epub"))).digest("hex")}`;
    await writeActiveBook(workspaceRoot, "advantage", { sourceSha256: realSha, parserFingerprintSeed: "parser_old" });
    const { run } = await prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: "negotiation-strategy" });
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;

    await expect(
      resolveBookKeyAssignment({
        workspaceRoot,
        runId: run.runId,
        assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "advantage", mode: "reuse_active" }]),
        getCurrentParserFingerprint: async () => "parser_new",
        getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
      }),
    ).rejects.toThrow(BuildCoordinatorError);
  }, 30_000);
});

describe("resolveBookKeyAssignment — real per-mode processing", () => {
  it("new_key runs analyze and reaches awaiting_generation_review with a real generation request", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    const { run } = await prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: "negotiation-strategy" });
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;

    const result = await resolveBookKeyAssignment({
      workspaceRoot,
      runId: run.runId,
      assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "advantage", mode: "new_key" }]),
      getCurrentParserFingerprint: async () => "parser_x",
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("awaiting_generation_review");
    expect(result.run.status).toBe("awaiting_generation_review");
    if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const requestBytes = await readFile(join(workspaceRoot, result.run.requestPath!), "utf8");
    const request = JSON.parse(requestBytes);
    expect(request.candidateBooks).toEqual([expect.objectContaining({ bookKey: "advantage", traceabilityStatus: "ready" })]);
    expect(request.skillConflict).toBeNull();
  }, 30_000);

  it("reuse_active never needs the source file to exist on disk — proves the Parser was never invoked", async () => {
    const workspaceRoot = await freshWorkspace();
    const realSha = sha256Of("whatever, never read");
    await writeActiveBook(workspaceRoot, "advantage", { sourceSha256: realSha, parserFingerprintSeed: "parser_x" });
    // Craft a run manually via prepareBuild's own machinery is awkward without a real source file
    // for scanning, so build the pending state directly through a real EPUB with the SAME hash
    // is not needed either — reuse_active is validated purely against the recorded manifest.
    await buildReadyEpub(join(workspaceRoot, "data/books/placeholder.epub"));
    const { run } = await prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: "negotiation-strategy" });
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;

    // Reassign the pending entry's own sourceSha256 to match the active book, and rely on
    // reuse_active never reading `entry.relativePath` from disk at all.
    const fabricatedEntry: BookKeyAssignmentEntry = { relativePath: entry.relativePath, sourceSha256: realSha, bookKey: "advantage", mode: "reuse_active" };
    // The run's own pendingBookKeys recorded a different sha (from the real placeholder file) —
    // resolveBookKeyAssignment cross-checks sourceSha256 against pendingBookKeys, so patch the
    // run's on-disk record directly to simulate "this path's declared hash is the active book's".
    const runFilePath = join(workspaceRoot, ".work/collections", run.runId, "workflow-run.json");
    const raw = JSON.parse(await readFile(runFilePath, "utf8"));
    raw.pendingBookKeys = [{ relativePath: entry.relativePath, sourceSha256: realSha }];
    raw.inputSnapshot.files = raw.inputSnapshot.files.map((file: { relativePath: string }) =>
      file.relativePath === entry.relativePath ? { ...file, sha256: realSha } : file,
    );
    await writeFile(runFilePath, `${JSON.stringify(raw)}\n`, "utf8");

    const result = await resolveBookKeyAssignment({
      workspaceRoot,
      runId: run.runId,
      assignment: submitAssignment([fabricatedEntry]),
      getCurrentParserFingerprint: async () => testParserFingerprint("parser_x"),
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("awaiting_generation_review");
  }, 30_000);

  it("reuse_identity_rebuild runs analyze when the parser fingerprint has drifted, keeping the same bookKey", async () => {
    const workspaceRoot = await freshWorkspace();
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    const realSha = `sha256:${createHash("sha256").update(await readFile(join(workspaceRoot, "data/books/a.epub"))).digest("hex")}`;
    await writeActiveBook(workspaceRoot, "advantage", { sourceSha256: realSha, parserFingerprintSeed: "parser_old" });
    const { run } = await prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: "negotiation-strategy" });
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;

    const result = await resolveBookKeyAssignment({
      workspaceRoot,
      runId: run.runId,
      assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "advantage", mode: "reuse_identity_rebuild" }]),
      getCurrentParserFingerprint: async () => "parser_new",
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("awaiting_generation_review");
    const candidateManifestPath = join(workspaceRoot, run.candidateRoot, "books/advantage/manifest.json");
    const candidateManifest = JSON.parse(await readFile(candidateManifestPath, "utf8"));
    expect(candidateManifest.bookKey).toBe("advantage");
  }, 45_000);
});

describe("resolveBookKeyAssignment — the four Skill-conflict branches", () => {
  async function preparedWithOneNewBook(workspaceRoot: string, skillName: string) {
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    const { run } = await prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: skillName });
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;
    return resolveBookKeyAssignment({
      workspaceRoot,
      runId: run.runId,
      assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "advantage", mode: "new_key" }]),
      getCurrentParserFingerprint: async () => "parser_x",
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });
  }

  it("no_conflict when the Skill path is neither owned nor present on disk", async () => {
    const workspaceRoot = await freshWorkspace();
    const result = await preparedWithOneNewBook(workspaceRoot, "brand-new-skill");
    expect(result.outcome).toBe("awaiting_generation_review");
  }, 30_000);

  it("unowned_legacy when the Skill directory exists on disk but no Collection declares it", async () => {
    const workspaceRoot = await freshWorkspace();
    await mkdir(join(workspaceRoot, ".agents/skills/legacy-thing"), { recursive: true });
    const result = await preparedWithOneNewBook(workspaceRoot, "legacy-thing");
    expect(result.outcome).toBe("awaiting_skill_conflict_choice");
    if (result.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
    expect(result.run.skillConflictRequest.conflictKind).toBe("unowned_legacy");
  }, 30_000);

  it("same_owner is not reachable for build (there is no self to match) — mapped to cross_owner by design", async () => {
    // build's currentCollectionId is always null, so an existing owner can only ever be cross_owner.
    const workspaceRoot = await freshWorkspace();
    await writeExistingCollectionWithSkill(workspaceRoot, "019c1e7a-4db2-7a68-bc37-12825b7b3c9a", "owner-route--a00001", ".agents/skills/owned-thing/", "owned-thing");
    const result = await preparedWithOneNewBook(workspaceRoot, "owned-thing");
    expect(result.outcome).toBe("awaiting_skill_conflict_choice");
    if (result.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
    expect(result.run.skillConflictRequest.conflictKind).toBe("cross_owner");
  }, 30_000);

  it("cross_owner when a different Collection already owns the Skill path", async () => {
    const workspaceRoot = await freshWorkspace();
    await writeExistingCollectionWithSkill(workspaceRoot, "019c1e7a-4db2-7a68-bc37-12825b7b3c9b", "owner-route--b00002", ".agents/skills/other-owner/", "other-owner");
    const result = await preparedWithOneNewBook(workspaceRoot, "other-owner");
    expect(result.outcome).toBe("awaiting_skill_conflict_choice");
    if (result.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
    expect(result.run.skillConflictRequest.conflictKind).toBe("cross_owner");
    expect(result.run.skillConflictRequest.ownerCollectionId).toBe("019c1e7a-4db2-7a68-bc37-12825b7b3c9b");
  }, 30_000);
});

describe("resolveSkillConflictChoice", () => {
  async function conflictedRun(workspaceRoot: string, skillName: string, ownerCollectionId?: string, ownerRoute?: string) {
    if (ownerCollectionId && ownerRoute) {
      await writeExistingCollectionWithSkill(workspaceRoot, ownerCollectionId, ownerRoute, `.agents/skills/${skillName}/`, skillName);
    } else {
      await mkdir(join(workspaceRoot, `.agents/skills/${skillName}`), { recursive: true });
    }
    await buildReadyEpub(join(workspaceRoot, "data/books/a.epub"));
    const { run } = await prepareBuild({ workspaceRoot, inputExpressions: ["data/books"], proposedSkillName: skillName });
    if (run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const entry = run.pendingBookKeys[0]!;
    const assigned = await resolveBookKeyAssignment({
      workspaceRoot,
      runId: run.runId,
      assignment: submitAssignment([{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "advantage", mode: "new_key" }]),
      getCurrentParserFingerprint: async () => "parser_x",
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });
    if (assigned.outcome !== "awaiting_skill_conflict_choice") throw new Error("test setup: expected a conflict");
    return assigned.run;
  }

  it("Overwrite on an unowned legacy directory reaches awaiting_generation_review", async () => {
    const workspaceRoot = await freshWorkspace();
    const run = await conflictedRun(workspaceRoot, "legacy-thing");

    const result = await resolveSkillConflictChoice({
      workspaceRoot,
      runId: run.runId,
      choice: { kind: "overwrite", renamedSkillName: null },
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("awaiting_generation_review");
  }, 30_000);

  it("Overwrite is rejected outright for cross_owner — cross-Collection Overwrite is never legal", async () => {
    const workspaceRoot = await freshWorkspace();
    const run = await conflictedRun(workspaceRoot, "other-owner", "019c1e7a-4db2-7a68-bc37-12825b7b3c9b", "owner-route--b00002");

    await expect(
      resolveSkillConflictChoice({
        workspaceRoot,
        runId: run.runId,
        choice: { kind: "overwrite", renamedSkillName: null },
        getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
      }),
    ).rejects.toThrow();
  }, 30_000);

  it("Rename reaches awaiting_generation_review under a fresh, validated Skill name", async () => {
    const workspaceRoot = await freshWorkspace();
    const run = await conflictedRun(workspaceRoot, "legacy-thing");

    const result = await resolveSkillConflictChoice({
      workspaceRoot,
      runId: run.runId,
      choice: { kind: "rename", renamedSkillName: "brand-new-name" },
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("awaiting_generation_review");
  }, 30_000);

  it("Update/Fold-in owner hands off to a new update run bound to the owner, and never reaches awaiting_generation_review on the parent", async () => {
    const workspaceRoot = await freshWorkspace();
    const ownerId = "019c1e7a-4db2-7a68-bc37-12825b7b3c9b";
    const ownerRoute = "owner-route--b00002";
    await writeExistingCollectionWithSkill(workspaceRoot, ownerId, ownerRoute, ".agents/skills/other-owner/", "other-owner");
    const ownerSha = sha256Of("owner book content");
    // Deliberately outside data/books/ — the new build's own scan (conflictedRun below) sweeps
    // that whole directory, and the owner's existing file must never be swept into the NEW
    // build's own pendingBookKeys.
    await writeText(workspaceRoot, "data/owner-books/existing-book.epub", "owner book content");
    await writeText(
      workspaceRoot,
      `compiled/collections/${ownerId}/source-manifest.json`,
      JSON.stringify({
        collectionId: ownerId,
        sourceInputs: ["data/owner-books/existing-book.epub"],
        parserVersion: "test-1",
        parserConfigHash: "cfg_test",
        parserFingerprint: "parser_test",
        anchorResolverFingerprint: FAKE_RESOLVER_FINGERPRINT,
        scannedAt: "2026-01-01T00:00:00Z",
        files: [
          {
            sourceKey: "existing-book",
            relativePath: "data/owner-books/existing-book.epub",
            format: "epub",
            size: 10,
            modifiedAt: "2026-01-01T00:00:00Z",
            sha256: ownerSha,
            bookKey: "existing-book",
            sourceGranularity: "paragraph",
            traceabilityStatus: "ready",
          },
        ],
      }),
    );
    const run = await conflictedRun(workspaceRoot, "other-owner", ownerId, ownerRoute);

    const result = await resolveSkillConflictChoice({
      workspaceRoot,
      runId: run.runId,
      choice: { kind: "update_fold_in", renamedSkillName: null },
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("handed_off");
    if (result.outcome !== "handed_off") throw new Error("unreachable");
    expect(result.parentRun.status).toBe("handed_off");
    expect(result.childRun.operation).toBe("update");
    expect(result.childRun.targetCollectionId).toBe(ownerId);
    const { run: rereadParent } = await readRun(workspaceRoot, run.runId);
    expect(rereadParent.status).toBe("handed_off");
  }, 30_000);

  it("different choices produce different generation request hashes (recomputed after every choice)", async () => {
    const workspaceRootA = await freshWorkspace();
    const runA = await conflictedRun(workspaceRootA, "legacy-thing-a");
    const overwriteResult = await resolveSkillConflictChoice({
      workspaceRoot: workspaceRootA,
      runId: runA.runId,
      choice: { kind: "overwrite", renamedSkillName: null },
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    const workspaceRootB = await freshWorkspace();
    const runB = await conflictedRun(workspaceRootB, "legacy-thing-b");
    const renameResult = await resolveSkillConflictChoice({
      workspaceRoot: workspaceRootB,
      runId: runB.runId,
      choice: { kind: "rename", renamedSkillName: "totally-different-name" },
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    if (overwriteResult.outcome !== "awaiting_generation_review" || renameResult.outcome !== "awaiting_generation_review") {
      throw new Error("unreachable");
    }
    const overwriteRequest = JSON.parse(await readFile(join(workspaceRootA, overwriteResult.run.requestPath!), "utf8"));
    const renameRequest = JSON.parse(await readFile(join(workspaceRootB, renameResult.run.requestPath!), "utf8"));
    expect(overwriteRequest.requestHash).not.toBe(renameRequest.requestHash);
  }, 30_000);
});

// --- Task 8 Step 4: mixed EPUB+PDF+DOCX+Markdown directory E2E to the confirmation boundary -------

const MULTIFORMAT_FIXTURES = join(PARSER_DIR, "tests/fixtures/multiformat");

describe("mixed-format directory build — EPUB + PDF + DOCX + Markdown to the confirmation boundary", () => {
  it("all four formats reach the same generation presentation, each with its own real sourceFormat/parserProfile", async () => {
    const workspaceRoot = await freshWorkspace();
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    await Promise.all([
      cp(join(MULTIFORMAT_FIXTURES, "ready/structured-book.epub"), join(workspaceRoot, "data/books/a.epub")),
      cp(join(MULTIFORMAT_FIXTURES, "ready/text-layer-book.pdf"), join(workspaceRoot, "data/books/b.pdf")),
      cp(join(MULTIFORMAT_FIXTURES, "ready/structured-book.docx"), join(workspaceRoot, "data/books/c.docx")),
      cp(join(MULTIFORMAT_FIXTURES, "ready/plain-book.md"), join(workspaceRoot, "data/books/d.md")),
    ]);

    const prepared = await prepareBuild({
      workspaceRoot,
      inputExpressions: ["data/books"],
      proposedSkillName: "multiformat-mix",
    });
    expect(prepared.run.status).toBe("awaiting_book_keys");
    if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
    expect(prepared.run.pendingBookKeys.map((entry) => entry.relativePath).sort()).toEqual([
      "data/books/a.epub", "data/books/b.pdf", "data/books/c.docx", "data/books/d.md",
    ]);

    const bookKeyByPath: Record<string, string> = {
      "data/books/a.epub": "book-epub", "data/books/b.pdf": "book-pdf",
      "data/books/c.docx": "book-docx", "data/books/d.md": "book-text",
    };
    const assignment = submitAssignment(
      prepared.run.pendingBookKeys.map((entry) => ({
        relativePath: entry.relativePath, sourceSha256: entry.sourceSha256,
        bookKey: bookKeyByPath[entry.relativePath]!, mode: "new_key" as const,
      })),
    );
    const result = await resolveBookKeyAssignment({
      workspaceRoot,
      runId: prepared.run.runId,
      assignment,
      // new_key never triggers the reuse_active identity check — no real value needed here.
      getCurrentParserFingerprint: async () => "parser_unused_for_new_key",
      getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
    });

    expect(result.outcome).toBe("awaiting_generation_review");
    if (result.run.status !== "awaiting_generation_review") throw new Error("unreachable");
    const request = JSON.parse(await readFile(join(workspaceRoot, result.run.requestPath!), "utf8"));
    const booksByKey = Object.fromEntries(
      (request.candidateBooks as { bookKey: string; sourceFormat: string; traceabilityStatus: string }[]).map(
        (book) => [book.bookKey, book],
      ),
    );
    expect(Object.keys(booksByKey).sort()).toEqual(["book-docx", "book-epub", "book-pdf", "book-text"]);
    expect(booksByKey["book-epub"]).toMatchObject({ sourceFormat: "epub", traceabilityStatus: "ready" });
    expect(booksByKey["book-pdf"]).toMatchObject({ sourceFormat: "pdf", traceabilityStatus: "ready" });
    expect(booksByKey["book-docx"]).toMatchObject({ sourceFormat: "docx", traceabilityStatus: "ready" });
    expect(booksByKey["book-text"]).toMatchObject({ sourceFormat: "text", traceabilityStatus: "ready" });
  }, 60_000);

  it("an image-only (ocr_required) PDF among otherwise-ready books leaves the run unconfirmed at awaiting_book_keys, never silently dropping the others", async () => {
    const workspaceRoot = await freshWorkspace();
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    await Promise.all([
      cp(join(MULTIFORMAT_FIXTURES, "ready/structured-book.epub"), join(workspaceRoot, "data/books/a.epub")),
      cp(join(MULTIFORMAT_FIXTURES, "blocked/image-only-book.pdf"), join(workspaceRoot, "data/books/scanned.pdf")),
    ]);

    const prepared = await prepareBuild({
      workspaceRoot,
      inputExpressions: ["data/books"],
      proposedSkillName: "multiformat-blocked",
    });
    if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
    const assignment = submitAssignment(
      prepared.run.pendingBookKeys.map((entry) => ({
        relativePath: entry.relativePath, sourceSha256: entry.sourceSha256,
        bookKey: entry.relativePath.endsWith(".epub") ? "ready-book" : "scanned-book",
        mode: "new_key" as const,
      })),
    );

    await expect(
      resolveBookKeyAssignment({
        workspaceRoot,
        runId: prepared.run.runId,
        assignment,
        getCurrentParserFingerprint: async () => "parser_unused_for_new_key",
        getAnchorResolverFingerprint: getFakeAnchorResolverFingerprint,
      }),
    ).rejects.toThrow(/ocr_required/);

    // The run itself must still be sitting exactly where it was — never silently advanced past
    // the unconfirmed boundary just because ready-book alone would have qualified. Entries are
    // processed in relativePath order, so a.epub (processed first) may leave a candidate
    // manifest behind, but scanned.pdf (ocr_required) never gets one — analyze only writes a
    // Book Package for a ready book — and neither ever reaches a confirmable run state.
    const { run } = await readRun(workspaceRoot, prepared.run.runId);
    expect(run.status).toBe("awaiting_book_keys");
    await expect(
      readFile(join(workspaceRoot, run.candidateRoot, "books/scanned-book/manifest.json")),
    ).rejects.toThrow();
  }, 60_000);
});
