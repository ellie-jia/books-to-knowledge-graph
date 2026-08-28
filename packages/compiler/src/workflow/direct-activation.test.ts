import { readFile, rm, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { readCurrent } from "../activation/transaction.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";
import { prepareBookLock } from "./prepare-anchor-locks.js";
import { prepareBuild, resolveBookKeyAssignment } from "./build-coordinator.js";
import { completeDirectBuild, DirectActivationError } from "./direct-activation.js";

const REPO_ROOT = resolve(new URL("../../../..", import.meta.url).pathname);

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

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EISDIR") return true;
    return false;
  }
}

async function writeYaml(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(join(absolutePath, ".."), { recursive: true });
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
}

const REAL_RESOLVER_FINGERPRINT = await getCurrentAnchorResolverFingerprint("");

/** Real, ready-verdict EPUB — clears DEFAULT_PARSER_CONFIG's eligibility gate. Nav label and first
 * paragraph both carry "占位正文" so a hand-written book-map's chapterHint/quoteHint (matching this
 * codebase's own gate-4-fixtures.ts convention) resolves against real anchors. */
async function buildRealEpub(destinationAbsolutePath: string): Promise<void> {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execFileAsync = promisify(execFile);
  const REPO_ROOT = resolve(new URL("../../../..", import.meta.url).pathname);
  const PARSER_DIR = resolve(REPO_ROOT, "parser");
  const script = `
import sys
sys.path.insert(0, "tests")
from fixtures.epub_builder import FixtureDoc, NavPoint, build_epub
from pathlib import Path
paragraph = "这是一段占位正文，需要足够长以越过正文字符下限。" * 14
docs = [
    FixtureDoc(href=f"text/ch{i:02d}.xhtml", paragraphs=tuple(f"{paragraph}第{i}章第{n}段。" for n in range(20)))
    for i in range(1, 4)
]
nav = [NavPoint(label=f"第{i}章 占位", target=f"text/ch{i:02d}.xhtml") for i in range(1, 4)]
build_epub(Path(${JSON.stringify(destinationAbsolutePath)}), docs=docs, nav_points=nav)
`;
  await execFileAsync("uv", ["run", "--directory", PARSER_DIR, "python3", "-c", script], { cwd: REPO_ROOT });
}

/**
 * Seeds a real candidate the same way build-coordinator.ts's own tests do: a real EPUB through
 * the real `analyze` subprocess (via resolveBookKeyAssignment) and a real anchor lock (via
 * prepareBookLock's "create" plan) — then hand-writes just the curation layer an Agent would
 * produce (book-map.yaml + collection.yaml), matching the real analyzed content's chapter title
 * and paragraph text so loadCuration's hash-reproducibility check passes for real.
 */
async function seedRealCandidate(): Promise<{ readonly workspaceRoot: string; readonly runId: string; readonly routeKey: string }> {
  const workspaceRoot = await tempDir("bkg-direct-activation-");
  await cp(
    join(REPO_ROOT, ".agents/skills/curate-book-collection"),
    join(workspaceRoot, ".agents/skills/curate-book-collection"),
    { recursive: true },
  );
  await buildRealEpub(join(workspaceRoot, "data/books/fixture-alpha.epub"));

  const prepared = await prepareBuild({
    workspaceRoot,
    inputExpressions: ["data/books"],
    proposedSkillName: "direct-activation-fixture",
  });
  if (prepared.run.status !== "awaiting_book_keys") throw new Error("test setup: expected awaiting_book_keys");
  const entry = prepared.run.pendingBookKeys[0]!;

  const resolved = await resolveBookKeyAssignment({
    workspaceRoot,
    runId: prepared.run.runId,
    assignment: {
      entries: [{ relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "fixture-alpha", mode: "new_key" }],
      assignmentHash: (await import("./build-coordinator.js")).computeBookKeyAssignmentHash([
        { relativePath: entry.relativePath, sourceSha256: entry.sourceSha256, bookKey: "fixture-alpha", mode: "new_key" },
      ]),
    },
    getCurrentParserFingerprint: async () => "parser_x",
    getAnchorResolverFingerprint: async () => REAL_RESOLVER_FINGERPRINT,
  });
  if (resolved.outcome !== "awaiting_generation_review") {
    throw new Error(`test setup: expected awaiting_generation_review, got ${resolved.outcome}`);
  }
  const runId = prepared.run.runId;
  const routeKey = resolved.run.targetRouteKey;
  const candidateCompiledRoot = join(workspaceRoot, ".work/collections", runId, "compiled");
  const candidateCurationRoot = join(workspaceRoot, ".work/collections", runId, "curation");

  await writeYaml(join(candidateCurationRoot, "books/fixture-alpha/book-map.yaml"), {
    book: "fixture-alpha",
    short_title: "Fixture Alpha",
    focus_summary: "Fixture Alpha 的占位摘要。",
    sources: { "some-source": { chapterHint: "第1章 占位", rangeHint: "p001-p001", quoteHint: "占位正文" } },
    themes: [
      {
        key: "main-theme",
        title: "占位主题",
        summary: "该主题汇集用于验证工作流、来源闭包和运行时投影的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。",
        sourceRefs: ["some-source"],
        itemRefs: ["fixture-alpha-item"],
      },
    ],
    items: [
      {
        key: "fixture-alpha-item",
        type: "claim",
        title: "Fixture Alpha 的占位节点",
        summary: "占位节点摘要。",
        sourceRefs: ["some-source"],
        provenance: "author_explicit",
        titleSource: "curated_label",
      },
    ],
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  });

  await prepareBookLock(
    {
      workspaceRoot,
      candidateCompiledRoot,
      candidateCurationRoot,
      getAnchorResolverFingerprint: async () => REAL_RESOLVER_FINGERPRINT,
    },
    { bookKey: "fixture-alpha", plan: "create" },
  );

  const collection = {
    id: resolved.run.targetCollectionId,
    name: "Direct Activation Fixture",
    description: "completeDirectBuild 集成测试用的占位 Collection。",
    skill_name: "direct-activation-fixture",
    slug: "direct-activation-fixture",
    contentLocale: "zh-CN",
    bookKeys: ["fixture-alpha"],
    sourceInputs: ["data/books"],
    skillOutputPath: ".agents/skills/direct-activation-fixture/",
    purpose: "synthesis" as const,
    depth: "study" as const,
    curationProfile: "standard" as const,
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 1, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  };
  await writeYaml(join(candidateCurationRoot, "collections", routeKey, "collection.yaml"), collection);
  await writeYaml(join(candidateCurationRoot, "collections", routeKey, "connections.yaml"), { connections: [] });

  const descriptor = buildCurationDescriptor({ workspaceRoot, collection, routeKey });
  const lock = buildCurationLock(descriptor);
  await mkdir(join(candidateCurationRoot, "collections", routeKey), { recursive: true });
  await writeFile(
    join(candidateCurationRoot, "collections", routeKey, "curation.lock.json"),
    canonicalJsonFile(lock),
    "utf8",
  );

  return { workspaceRoot, runId, routeKey };
}

describe("completeDirectBuild", () => {
  it("compiles, seals, and activates a real single-book candidate end to end", async () => {
    const { workspaceRoot, runId, routeKey } = await seedRealCandidate();

    const result = await completeDirectBuild({
      workspaceRoot,
      runId,
      anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT,
      skillOutputPath: ".agents/skills/direct-activation-fixture/",
      skillName: "direct-activation-fixture",
    });

    expect(result.outcome).toBe("completed");
    expect(result.buildId).toMatch(/^build_[0-9a-f]{64}$/);

    expect(await exists(join(workspaceRoot, "dist/data/collections", routeKey, "collection.json"))).toBe(true);
    expect(await exists(join(workspaceRoot, "local-sources/books/fixture-alpha/chapters/ch01.json"))).toBe(true);
    expect(await exists(join(workspaceRoot, ".agents/skills/direct-activation-fixture/SKILL.md"))).toBe(true);

    const current = await readCurrent(workspaceRoot, routeKey);
    expect(current?.buildId).toBe(result.buildId);
    expect(current?.routeKey).toBe(routeKey);

    expect(await exists(join(workspaceRoot, "library/book-packages"))).toBe(true);

    // ADR 0005: Plan A preserves existing curation semantics — candidate curation must still
    // become the new global authority, so a subsequent update starts from what this run wrote.
    expect(await exists(join(workspaceRoot, "curation/collections", routeKey, "collection.yaml"))).toBe(true);
    expect(await exists(join(workspaceRoot, "curation/books/fixture-alpha/book-map.yaml"))).toBe(true);

    // ADR 0007: Plan A imports/advances each Collection's own identity ledger so retired-key
    // reuse is still caught, matching compile staging's own loadAuthoritativeIdentity ->
    // buildIdentityCandidates -> validateOutputs pattern.
    const collectionIdentity = JSON.parse(
      await readFile(join(workspaceRoot, "curation/collections", routeKey, "identity.lock.json"), "utf8"),
    ) as { schemaVersion: number };
    expect(collectionIdentity.schemaVersion).toBeGreaterThan(0);
    const bookIdentity = JSON.parse(
      await readFile(join(workspaceRoot, "curation/books/fixture-alpha/identity.lock.json"), "utf8"),
    ) as { schemaVersion: number };
    expect(bookIdentity.schemaVersion).toBeGreaterThan(0);

    if (result.run.status !== "completed") throw new Error("test assertion: expected completed");
    expect(result.run.completedBuild.buildId).toBe(result.buildId);
  }, 60_000);

  it("rejects a run that has already reached a terminal status", async () => {
    const { workspaceRoot, runId } = await seedRealCandidate();
    await completeDirectBuild({
      workspaceRoot,
      runId,
      anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT,
      skillOutputPath: ".agents/skills/direct-activation-fixture/",
      skillName: "direct-activation-fixture",
    });

    await expect(
      completeDirectBuild({
        workspaceRoot,
        runId,
        anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT,
        skillOutputPath: ".agents/skills/direct-activation-fixture/",
        skillName: "direct-activation-fixture",
      }),
    ).rejects.toThrow(DirectActivationError);
  }, 60_000);
});
