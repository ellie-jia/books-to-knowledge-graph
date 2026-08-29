import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  ParserTimeoutError,
  ParserWorkerError,
  buildAnalyzeArgv,
  currentParserFingerprintFor,
  resolveBookPackageForAssignment,
  resolveNewBookPackage,
  reuseAuthorityBookPackage,
  runAnalyzeForBook,
  runParserCapabilities,
} from "./parser-worker.js";

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const PARSER_DIR = resolve(REPO_ROOT, "parser");

let tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })));
  tempRoots = [];
});

async function freshDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

/** Mirrors parser/tests/test_cli.py's `_ready_book`: 60 paragraphs, ~24,000 characters — clears
 * the real DEFAULT_PARSER_CONFIG eligibility gate (50 paragraphs / 20,000 characters). */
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

/** Mirrors parser/tests/test_cli.py's `_book`: 3 tiny paragraphs — degraded under the real gate. */
async function buildDegradedEpub(destinationAbsolutePath: string): Promise<void> {
  const script = `
import sys
sys.path.insert(0, "tests")
from fixtures.epub_builder import FixtureDoc, NavPoint, build_epub
from pathlib import Path
build_epub(
    Path(${JSON.stringify(destinationAbsolutePath)}),
    docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段。", "第二段。"))],
    nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
)
`;
  await execFileAsync("uv", ["run", "--directory", PARSER_DIR, "python3", "-c", script], { cwd: REPO_ROOT });
}

describe("buildAnalyzeArgv", () => {
  it("invokes analyze for exactly one source file with --book-key and --out pointed at the candidate root", () => {
    const argv = buildAnalyzeArgv({
      sourceAbsolutePath: "/workspace/data/books/advantage.epub",
      bookKey: "advantage",
      candidateCompiledRoot: "/workspace/.work/collections/run_x/compiled",
      workspaceRoot: "/workspace",
    });
    expect(argv).toEqual([
      "analyze",
      "/workspace/data/books/advantage.epub",
      "--out",
      "/workspace/.work/collections/run_x/compiled",
      "--book-key",
      "advantage",
      "--workspace",
      "/workspace",
    ]);
  });
});

describe("resolveNewBookPackage — real analyze subprocess", () => {
  it("returns the report and a readable Book Package for a book that clears the eligibility gate", async () => {
    const workspaceRoot = await freshDir("bkg-parser-worker-ready-");
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    const sourcePath = join(workspaceRoot, "data/books/ready.epub");
    await buildReadyEpub(sourcePath);
    const candidateCompiledRoot = join(workspaceRoot, ".work/collections/run_x/compiled");

    const result = await resolveNewBookPackage({
      sourceAbsolutePath: sourcePath,
      bookKey: "ready-book",
      candidateCompiledRoot,
      workspaceRoot,
    });

    expect(result.report.traceabilityStatus).toBe("ready");
    expect(result.report.bookKey).toBe("ready-book");
    expect(result.book.manifest.bookKey).toBe("ready-book");
    expect(result.book.manifest.sourceGranularity).toBe("paragraph");
    expect(result.book.manifest.traceabilityStatus).toBe("ready");
    expect(result.book.chapters.chapters.length).toBe(3);
  }, 30_000);

  it("throws ParserWorkerError for a book that never clears the eligibility gate, and never leaves a manifest.json", async () => {
    const workspaceRoot = await freshDir("bkg-parser-worker-degraded-");
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    const sourcePath = join(workspaceRoot, "data/books/tiny.epub");
    await buildDegradedEpub(sourcePath);
    const candidateCompiledRoot = join(workspaceRoot, ".work/collections/run_x/compiled");

    await expect(
      resolveNewBookPackage({
        sourceAbsolutePath: sourcePath,
        bookKey: "tiny-book",
        candidateCompiledRoot,
        workspaceRoot,
      }),
    ).rejects.toThrow(ParserWorkerError);

    await expect(readFile(join(candidateCompiledRoot, "books/tiny-book/manifest.json"))).rejects.toThrow();
  }, 30_000);

  it("runAnalyzeForBook returns the report even though the subprocess exits non-zero for a degraded book", async () => {
    const workspaceRoot = await freshDir("bkg-parser-worker-report-");
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    const sourcePath = join(workspaceRoot, "data/books/tiny.epub");
    await buildDegradedEpub(sourcePath);
    const candidateCompiledRoot = join(workspaceRoot, ".work/collections/run_x/compiled");

    const report = await runAnalyzeForBook({
      sourceAbsolutePath: sourcePath,
      bookKey: "tiny-book",
      candidateCompiledRoot,
      workspaceRoot,
    });

    expect(report.traceabilityStatus).toBe("degraded");
    expect(report.eligibilityFailures.length).toBeGreaterThan(0);
  }, 30_000);
});

describe("reuseAuthorityBookPackage — file copy, never invokes the Parser", () => {
  async function writeSeededBook(workspaceRoot: string, bookKey: string): Promise<void> {
    await mkdir(join(workspaceRoot, ".work/collections/run_x/compiled/books", bookKey), { recursive: true });
    await mkdir(join(workspaceRoot, ".work/collections/run_x/curation/books", bookKey), { recursive: true });
    await writeFile(join(workspaceRoot, ".work/collections/run_x/compiled/books", bookKey, "manifest.json"), JSON.stringify({ bookKey }), "utf8");
    await writeFile(join(workspaceRoot, ".work/collections/run_x/curation/books", bookKey, "book-map.yaml"), "book: x\n", "utf8");
    await writeFile(join(workspaceRoot, ".work/collections/run_x/curation/books", bookKey, "anchors.lock.json"), "{}", "utf8");
  }

  it("copies both the compiled Book Package and the curation directory into the candidate roots", async () => {
    const workspaceRoot = await freshDir("bkg-parser-worker-reuse-");
    await writeSeededBook(workspaceRoot, "advantage");
    const candidateCompiledRoot = join(workspaceRoot, ".work/collections/run_x/compiled");
    const candidateCurationRoot = join(workspaceRoot, ".work/collections/run_x/curation");

    await reuseAuthorityBookPackage({
      workspaceRoot,
      bookKey: "advantage",
      candidateCompiledRoot,
      candidateCurationRoot,
    });

    const manifest = await readFile(join(candidateCompiledRoot, "books/advantage/manifest.json"), "utf8");
    expect(JSON.parse(manifest)).toEqual({ bookKey: "advantage" });
    const bookMap = await readFile(join(candidateCurationRoot, "books/advantage/book-map.yaml"), "utf8");
    expect(bookMap).toBe("book: x\n");
    const lock = await readFile(join(candidateCurationRoot, "books/advantage/anchors.lock.json"), "utf8");
    expect(lock).toBe("{}");
  });

  it("dispatch via resolveBookPackageForAssignment with mode=reuse_active never spawns analyze", async () => {
    const workspaceRoot = await freshDir("bkg-parser-worker-dispatch-reuse-");
    await writeSeededBook(workspaceRoot, "advantage");
    const candidateCompiledRoot = join(workspaceRoot, ".work/collections/run_x/compiled");
    const candidateCurationRoot = join(workspaceRoot, ".work/collections/run_x/curation");

    const result = await resolveBookPackageForAssignment({
      mode: "reuse_active",
      sourceAbsolutePath: join(workspaceRoot, "data/books/advantage.epub"),
      bookKey: "advantage",
      workspaceRoot,
      candidateCompiledRoot,
      candidateCurationRoot,
    });

    expect(result.mode).toBe("reuse_active");
    const manifest = await readFile(join(candidateCompiledRoot, "books/advantage/manifest.json"), "utf8");
    expect(JSON.parse(manifest)).toEqual({ bookKey: "advantage" });
  });
});

describe("resolveBookPackageForAssignment — dispatch for new_key/reuse_identity_rebuild spawns analyze", () => {
  it("mode=new_key runs analyze and returns its report", async () => {
    const workspaceRoot = await freshDir("bkg-parser-worker-dispatch-new-");
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    const sourcePath = join(workspaceRoot, "data/books/ready.epub");
    await buildReadyEpub(sourcePath);
    const candidateCompiledRoot = join(workspaceRoot, ".work/collections/run_x/compiled");
    const candidateCurationRoot = join(workspaceRoot, ".work/collections/run_x/curation");

    const result = await resolveBookPackageForAssignment({
      mode: "new_key",
      sourceAbsolutePath: sourcePath,
      bookKey: "ready-book",
      workspaceRoot,
      candidateCompiledRoot,
      candidateCurationRoot,
    });

    expect(result.mode).toBe("new_key");
    if (result.mode === "reuse_active") throw new Error("unreachable");
    expect(result.report.traceabilityStatus).toBe("ready");
  }, 30_000);
});

describe("runAnalyzeForBook — wall-clock timeout kills a hung child", () => {
  it("terminates a Parser child that never exits and throws ParserTimeoutError, with no Book Package written", async () => {
    const workspaceRoot = await freshDir("bkg-parser-worker-timeout-");
    const candidateCompiledRoot = join(workspaceRoot, ".work/collections/run_x/compiled");

    await expect(
      runAnalyzeForBook({
        sourceAbsolutePath: join(workspaceRoot, "data/books/irrelevant.epub"),
        bookKey: "hangs-forever",
        candidateCompiledRoot,
        workspaceRoot,
        // A real child that never exits on its own — proves the timeout mechanism actually
        // kills the process rather than just failing to await it correctly.
        testSpawnOverride: { command: "node", args: ["-e", "setInterval(() => {}, 1000)"], timeoutSeconds: 1 },
      }),
    ).rejects.toThrow(ParserTimeoutError);

    await expect(readFile(join(candidateCompiledRoot, "books/hangs-forever/manifest.json"))).rejects.toThrow();
  }, 15_000);
});

describe("runParserCapabilities — real parser-capabilities subprocess", () => {
  it("reports every registered format as available with a real descriptor, and rtf/calibre_ebook as blocked", async () => {
    const report = await runParserCapabilities();
    for (const sourceFormat of ["epub", "pdf", "docx", "html", "text"]) {
      const entry = report.formats[sourceFormat];
      expect(entry?.available).toBe(true);
      expect(entry?.descriptor?.sourceFormat).toBe(sourceFormat);
      expect(entry?.parserProfile).toBe(entry?.descriptor?.parserProfile);
    }
    expect(report.formats.rtf?.available).toBe(false);
    expect(report.formats.rtf?.blockedReason).toBe("format_not_enabled");
    expect(report.formats.calibre_ebook?.available).toBe(false);
  }, 15_000);
});

describe("currentParserFingerprintFor — pure lookup, fail-closed on any mismatch", () => {
  it("returns the descriptor's fingerprint when sourceFormat and parserProfile both match", async () => {
    const report = await runParserCapabilities();
    const epubEntry = report.formats.epub!;
    expect(currentParserFingerprintFor(report, "epub", epubEntry.parserProfile!)).toBe(
      epubEntry.descriptor!.parserFingerprint,
    );
  }, 15_000);

  it("returns null for an unregistered format", async () => {
    const report = await runParserCapabilities();
    expect(currentParserFingerprintFor(report, "rtf", "anything")).toBeNull();
  }, 15_000);

  it("returns null when the profile doesn't match the currently reported one — e.g. a legacy v3 profile name", async () => {
    const report = await runParserCapabilities();
    expect(currentParserFingerprintFor(report, "epub", "epub-v3-legacy")).toBeNull();
  }, 15_000);

  it("returns null for a source format the report doesn't even know about", async () => {
    const report = await runParserCapabilities();
    expect(currentParserFingerprintFor(report, "not-a-real-format", "x")).toBeNull();
  }, 15_000);
});
