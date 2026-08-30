import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildAnchors } from "../curation/formal-workspace.test-support.js";
import { prepareLearningBuild } from "../runtime/learning-build.js";
import { bookKnowledgeFor, ingestTestBook, loadedBookFor } from "../runtime/learning-build.test-support.js";
import type { PinnedSynthesisBook } from "../runtime/synthesis-adapter.js";
import { BuildRetentionError } from "./retention.js";
import { describeSealedBuildForRetention } from "./gc.js";
import { runGcLibraryCommand, runPruneBuildsCommand } from "./gc-cli.js";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bkg-gc-cli-"));
  tempDirs.push(dir);
  return dir;
}

/** Seals a build without activating it (exactly the shape Task 9's rebuild-experiment leaves on
 * disk while a candidate awaits review), then drops the same handoff marker file Task 9's own CLI
 * (`rebuild-experiment-cli.ts`'s `preparedFilePath`) would have written for it. */
async function seedPendingCandidate(workspaceRoot: string): Promise<{ readonly buildId: string; readonly bookKnowledgeId: string }> {
  const anchors = buildAnchors([
    { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "第一段正文，用于验证进行中候选的保护行为，介绍其基本方法与背景。" },
  ]);
  const ingested = await ingestTestBook(workspaceRoot, "pending-book", anchors, (dir) => tempDirs.push(dir));
  const knowledgeId = `bk_${"1".repeat(64)}`;
  const pinned: PinnedSynthesisBook = {
    bookSlug: "pending-book",
    title: "待审候选书籍",
    author: "Test Author",
    language: "zh-CN",
    knowledgeId,
    knowledge: bookKnowledgeFor("core-method", anchors),
    loadedBook: loadedBookFor("pending-book", ingested.sourceSha256, anchors),
  };
  const ref = { knowledgeId, itemKey: "core-method" };
  const prepared = await prepareLearningBuild({
    workspaceRoot,
    collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3cdd",
    routeKey: "pending-candidate--f00097",
    collectionName: "待审候选合集",
    description: "待审候选合集描述",
    skillName: "pending-candidate",
    skillOutputPath: ".agents/skills/pending-candidate",
    sourceInputs: ["data/books"],
    books: [
      {
        book: pinned,
        relativePath: "data/books/pending-book.epub",
        packageId: ingested.packageId,
        packageTreeHash: ingested.packageTreeHash,
        occurrenceDiagnostics: ingested.occurrenceDiagnostics,
      },
    ],
    synthesis: {
      schemaVersion: 1,
      overview: "待审候选合集的整体学习概览，说明其定位与核心价值所在。",
      themes: [
        {
          key: "core-theme",
          title: "核心主题",
          summary: "本主题总结了这本书最重要的方法论。它帮助读者快速掌握其应用方式与边界。",
          memberRefs: [ref],
        },
      ],
      bookRoles: [{ knowledgeId, role: "方法论", strengths: "步骤清晰", boundaries: "案例有限", uniqueMaterial: "核心清单" }],
      crossBookRelations: [],
      views: [],
      coverage: { baselineRefs: [ref], placedRefs: [ref], fallbackAssignedRefs: [], unreachableRefs: [] },
      review: { fallbackNotes: [] },
    },
    curationFingerprint: `sha256:${"2".repeat(64)}`,
    portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
  });
  // Never activated — this is deliberately a sealed-but-not-current candidate, same as
  // prepareRebuildExperimentCandidate leaves behind pending review.
  const handoffDir = join(workspaceRoot, ".work/rebuild-experiments");
  await mkdir(handoffDir, { recursive: true });
  await writeFile(join(handoffDir, `${prepared.persistedBuild.buildId}.json`), JSON.stringify(prepared), "utf8");
  const descriptor = await describeSealedBuildForRetention(prepared.persistedBuild);
  return { buildId: prepared.persistedBuild.buildId, bookKnowledgeId: descriptor.bookKnowledgeIds[0]! };
}

describe("prune-builds protects an in-progress rebuild-experiment candidate", () => {
  it("refuses to prune a build a pending candidate handoff file still targets", async () => {
    const workspaceRoot = await tempWorkspace();
    const { buildId } = await seedPendingCandidate(workspaceRoot);
    await expect(runPruneBuildsCommand(workspaceRoot, [`--prune`, buildId])).rejects.toThrow(BuildRetentionError);
  });
});

describe("gc-library retains a pending candidate's own referenced objects", () => {
  it("does not mark a pending candidate's book knowledge as deletable", async () => {
    const workspaceRoot = await tempWorkspace();
    const { bookKnowledgeId } = await seedPendingCandidate(workspaceRoot);
    const report = await runGcLibraryCommand(workspaceRoot, []);
    expect(report.deletableKnowledgeIds).not.toContain(bookKnowledgeId);
  });
});
