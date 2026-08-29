import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hashCanonical } from "../fingerprint.js";
import { snapshotInputFiles, stageRoots, type AgentStageRootContext } from "./stage-roots.js";

const RUN_ID = `run_${"a".repeat(32)}`;
const ROUTE_KEY = "fixture-route--a00001";

function runContext(): AgentStageRootContext {
  return {
    runId: RUN_ID,
    targetRouteKey: ROUTE_KEY,
    curationRoot: `.work/collections/${RUN_ID}/curation`,
    chapterAnalysisRoot: `.work/collections/${RUN_ID}/chapter-analysis`,
    affectedBookKeys: ["book-b", "book-a"],
  };
}

function sha256(raw: string): string {
  return `sha256:${createHash("sha256").update(raw, "utf8").digest("hex")}`;
}

let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

async function write(relativePath: string, contents: string): Promise<void> {
  const absolutePath = join(workspaceRoot, relativePath);
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, contents, "utf8");
}

describe("agent curation stage roots", () => {
  it("declares only run-private stage inputs, including the frozen prior snapshot", () => {
    const run = runContext();
    expect(stageRoots(run, "chapter-digests")).toEqual({
      inputs: [`.work/collections/${RUN_ID}/chapter-analysis`],
      outputs: [
        `.work/collections/${RUN_ID}/agent-curation/candidates/chapter-sources`,
        `.work/collections/${RUN_ID}/chapter-analysis`,
        `.work/collections/${RUN_ID}/curation/books`,
      ],
    });
    expect(stageRoots(run, "book-maps")).toEqual({
      inputs: [
        `.work/collections/${RUN_ID}/curation/books`,
        `.work/collections/${RUN_ID}/agent-curation/candidates/chapter-sources`,
      ],
      outputs: [
        `.work/collections/${RUN_ID}/agent-curation/candidates/promotion-assessments`,
        `.work/collections/${RUN_ID}/agent-curation/candidates/theme-summary-assessments.json`,
        `.work/collections/${RUN_ID}/curation/books/book-b/book-map.yaml`,
        `.work/collections/${RUN_ID}/curation/books/book-a/book-map.yaml`,
      ],
    });
    expect(stageRoots(run, "connections")).toEqual({
      inputs: [
        `.work/collections/${RUN_ID}/curation/books`,
        `.work/collections/${RUN_ID}/curation/collections/${ROUTE_KEY}/collection.yaml`,
        `.work/collections/${RUN_ID}/agent-curation/candidates/promotion-finalizations`,
        `.work/collections/${RUN_ID}/agent-curation/prior-authority-snapshot.json`,
        `.work/collections/${RUN_ID}/agent-curation/connections/requests/derived-theme-documents.json`,
        `.work/collections/${RUN_ID}/agent-curation/connections/requests/connection-candidates.json`,
      ],
      outputs: [
        `.work/collections/${RUN_ID}/curation/collections/${ROUTE_KEY}/connections.yaml`,
        `.work/collections/${RUN_ID}/agent-curation/candidates/connection-disposition-receipt.json`,
      ],
    });
    expect(stageRoots(run, "presentations")).toEqual({
      inputs: [
        `.work/collections/${RUN_ID}/curation/books`,
        `.work/collections/${RUN_ID}/curation/collections/${ROUTE_KEY}/connections.yaml`,
      ],
      outputs: [`.work/collections/${RUN_ID}/curation/collections/${ROUTE_KEY}/views`],
    });
    expect(stageRoots(run, "guides")).toEqual({
      inputs: [
        `.work/collections/${RUN_ID}/curation/collections/${ROUTE_KEY}/views`,
        `.work/collections/${RUN_ID}/curation/books`,
      ],
      outputs: [`.work/collections/${RUN_ID}/curation/collections/${ROUTE_KEY}/views`],
    });
    expect(stageRoots(run, "quality-review")).toEqual({
      inputs: [
        `.work/collections/${RUN_ID}/curation`,
        `.work/collections/${RUN_ID}/agent-curation/candidates/promotion-assessments`,
        `.work/collections/${RUN_ID}/agent-curation/candidates/promotion-finalizations`,
        `.work/collections/${RUN_ID}/agent-curation/prior-authority-snapshot.json`,
        `.work/collections/${RUN_ID}/agent-curation/candidates/connection-disposition-receipt.json`,
        `.work/collections/${RUN_ID}/agent-curation/candidates/theme-summary-assessments.json`,
        `.work/collections/${RUN_ID}/agent-curation/requests/quality-facts.json`,
      ],
      outputs: [`.work/collections/${RUN_ID}/agent-curation/candidates/quality-review.json`],
    });
  });

  it("snapshots sorted input files while preserving the existing exclusions", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-stage-roots-"));
    await write("curation/books/book-a/book-map.yaml", "alpha\n");
    await write("curation/books/book-a/anchors.lock.json", "ignored compiler lock\n");
    await write("curation/books/book-b/book-map.yaml", "excluded output\n");
    await write(`.work/collections/${RUN_ID}/chapter-analysis/book-a/ch01/raw.json`, "raw\n");
    await write(`.work/collections/${RUN_ID}/chapter-analysis/book-a/ch01/ch01-complete.json`, "ignored completion\n");
    await write(`.work/collections/${RUN_ID}/chapter-analysis/book-a/ch01/ch01-merge.json`, "ignored merge\n");
    await write(`.work/collections/${RUN_ID}/chapter-analysis/book-a/ch01/agent-self-checks.json`, "ignored checks\n");

    const expected = [
      {
        path: `.work/collections/${RUN_ID}/chapter-analysis/book-a/ch01/raw.json`,
        sha256: sha256("raw\n"),
        bytes: Buffer.byteLength("raw\n", "utf8"),
      },
      {
        path: "curation/books/book-a/book-map.yaml",
        sha256: sha256("alpha\n"),
        bytes: Buffer.byteLength("alpha\n", "utf8"),
      },
    ];

    await expect(snapshotInputFiles(workspaceRoot, [
      "curation/books",
      `.work/collections/${RUN_ID}/chapter-analysis`,
      "missing-input-root",
    ], ["curation/books/book-b"])).resolves.toEqual({
      paths: expected.map((entry) => entry.path),
      bytes: expected.reduce((sum, entry) => sum + entry.bytes, 0),
      hash: hashCanonical(expected),
    });
  });

  it("rejects symlinked input entries", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-stage-roots-"));
    await write("target.txt", "outside\n");
    await mkdir(join(workspaceRoot, "curation/books/book-a"), { recursive: true });
    await symlink(join(workspaceRoot, "target.txt"), join(workspaceRoot, "curation/books/book-a/book-map.yaml"));

    await expect(snapshotInputFiles(workspaceRoot, ["curation/books"])).rejects.toThrow(/符号链接|symbolic|symlink/i);
  });
});
