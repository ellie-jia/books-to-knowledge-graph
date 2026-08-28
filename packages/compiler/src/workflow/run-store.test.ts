import { mkdir, mkdtemp, readFile, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJsonFile } from "../canonical-json.js";
import {
  RunConcurrencyError,
  RunCorruptedError,
  RunTerminalError,
  casAdvanceRun,
  computeRunHash,
  createRun,
  generateRunId,
  readRun,
  runDirectoryRelativePath,
  runExists,
  runFileRelativePath,
} from "./run-store.js";
import type { WorkflowRun } from "@bkg/schema";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-run-store-"));
  return tempRoot;
}

const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const ROUTE_KEY = "negotiation-strategy--a13f2c";
const SHA = `sha256:${"a".repeat(64)}`;
const TIMESTAMP = "2026-08-05T00:00:00+08:00";

function awaitingConfirmationFixture(runId: string): WorkflowRun {
  return {
    schemaVersion: 5,
    runId,
    operation: "build",
    revision: 0,
    previousHash: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    targetCollectionId: COLLECTION_ID,
    targetRouteKey: ROUTE_KEY,
    candidateRoot: `.work/collections/${runId}/compiled`,
    changeSetHash: SHA,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: {
      sourceInputs: ["data/books/negotiation"],
      files: [
        {
          relativePath: "data/books/negotiation/优势谈判.epub",
          sha256: SHA,
          size: 1827364,
          mtimeMs: 0,
          bookKey: "advantage",
        },
      ],
    },
    status: "awaiting_confirmation",
    nextAction: "confirm_generation",
    requestPath: `.work/collections/${runId}/generation-request.json`,
    generationRequestHash: SHA,
    presentationHash: SHA,
    presentationRevision: 0,
    presentationRelativePath: `.work/collections/${runId}/confirmations/generation-presentation-0000.json`,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
  };
}

/** Deliberately packs Chinese text, emoji, ints, null, nested objects and a sorted array. */
function unicodeHeavyCompletedFixture(runId: string, previous: { revision: number; hash: string }): WorkflowRun {
  return {
    schemaVersion: 5,
    runId,
    operation: "build",
    revision: previous.revision + 1,
    previousHash: previous.hash,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    targetCollectionId: COLLECTION_ID,
    targetRouteKey: ROUTE_KEY,
    candidateRoot: `.work/collections/${runId}/compiled`,
    changeSetHash: SHA,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: {
      sourceInputs: ["data/books/优势谈判.epub", "data/books/哈佛商学院谈判课.epub"],
      files: [
        {
          relativePath: "data/books/优势谈判.epub",
          sha256: SHA,
          size: 1827364,
          mtimeMs: 0,
          bookKey: "advantage",
        },
        {
          relativePath: "data/books/哈佛商学院谈判课.epub",
          sha256: SHA,
          size: 2048,
          mtimeMs: 12,
          bookKey: "harvard",
        },
      ],
    },
    // Deliberately non-terminal (unlike the plain-terminal-status tests elsewhere in this file):
    // several tests below chain two casAdvanceRun calls on the same runId to exercise CAS
    // staleness rejection specifically — a terminal status would make the second call fail on
    // "already terminal" instead, never reaching the staleness check this fixture exists to drive.
    status: "awaiting_confirmation",
    nextAction: "confirm_generation",
    requestPath: `.work/collections/${runId}/generation-request.json`,
    generationRequestHash: SHA,
    presentationHash: SHA,
    presentationRevision: 0,
    presentationRelativePath: `.work/collections/${runId}/confirmations/generation-presentation-0000.json`,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: {
      bookKeys: ["advantage", "harvard"],
      collectionName: "谈判策略 🤝",
      skillName: "negotiation-strategy",
      skillOutputPath: ".agents/skills/negotiation-strategy",
      purpose: "synthesis",
      depth: "study",
      executionMode: "local",
      provider: null,
      remoteContentConsent: null,
      chapterTransferEstimate: null, curationTransferEstimate: null,
      requestHash: SHA,
      presentationHash: SHA,
      presentationRevision: 0,
    },
  };
}

function noChangesFixture(runId: string): WorkflowRun {
  const awaiting = awaitingConfirmationFixture(runId);
  if (awaiting.status !== "awaiting_confirmation") throw new Error("unreachable");
  const {
    generationRequestHash: _generationRequestHash,
    presentationHash: _presentationHash,
    presentationRevision: _presentationRevision,
    presentationRelativePath: _presentationRelativePath,
    ...confirmed
  } = awaiting;
  return {
    ...confirmed,
    status: "no_changes",
    nextAction: null,
    requestPath: null,
    noChangeResult: {
      changeSetHash: SHA,
      authoritySnapshotHash: SHA,
      publicationFingerprint: "pub_abc123",
    },
  };
}

describe("createRun", () => {
  it("persists revision 0 and returns a hash readRun can reproduce", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const { run, hash } = await createRun(workspaceRoot, awaitingConfirmationFixture(runId));
    expect(run.revision).toBe(0);
    expect(hash).toBe(computeRunHash(run));

    const reread = await readRun(workspaceRoot, runId);
    expect(reread.run).toEqual(run);
    expect(reread.hash).toBe(hash);
  });

  it("creates the run directory as 0700 and the run file as 0600", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    await createRun(workspaceRoot, awaitingConfirmationFixture(runId));

    const dirStat = await stat(join(workspaceRoot, runDirectoryRelativePath(runId)));
    expect(dirStat.mode & 0o777).toBe(0o700);
    const fileStat = await stat(join(workspaceRoot, runFileRelativePath(runId)));
    expect(fileStat.mode & 0o077).toBe(0);
  });

  it("rejects revision !== 0 or a non-null previousHash on first create", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    await expect(
      createRun(workspaceRoot, { ...awaitingConfirmationFixture(runId), revision: 1 }),
    ).rejects.toThrow(RunConcurrencyError);
    await expect(
      createRun(workspaceRoot, { ...awaitingConfirmationFixture(runId), previousHash: SHA }),
    ).rejects.toThrow(RunConcurrencyError);
  });

  it("refuses to overwrite an existing run", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    await createRun(workspaceRoot, awaitingConfirmationFixture(runId));
    await expect(createRun(workspaceRoot, awaitingConfirmationFixture(runId))).rejects.toThrow(
      RunConcurrencyError,
    );
  });
});

describe("run path validation", () => {
  it("rejects traversal, absolute, and malformed run ids before deriving a path", () => {
    expect(() => runDirectoryRelativePath("../escape")).toThrow();
    expect(() => runDirectoryRelativePath("/tmp/escape")).toThrow();
    expect(() => runDirectoryRelativePath("run_abc")).toThrow();
    expect(() => runFileRelativePath("../../outside")).toThrow();
  });
});

describe("casAdvanceRun", () => {
  it("accepts a write whose previousHash/revision match the current on-disk run", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const created = await createRun(workspaceRoot, awaitingConfirmationFixture(runId));
    const advanced = await casAdvanceRun(
      workspaceRoot,
      unicodeHeavyCompletedFixture(runId, { revision: created.run.revision, hash: created.hash }),
    );
    expect(advanced.run.revision).toBe(1);
    expect(advanced.run.previousHash).toBe(created.hash);
  });

  it("rejects a stale previousHash (concurrent writer already advanced the run)", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const created = await createRun(workspaceRoot, awaitingConfirmationFixture(runId));
    await casAdvanceRun(
      workspaceRoot,
      unicodeHeavyCompletedFixture(runId, { revision: created.run.revision, hash: created.hash }),
    );
    // Retrying with the same (now-stale) previousHash/revision must fail, not silently overwrite.
    await expect(
      casAdvanceRun(
        workspaceRoot,
        unicodeHeavyCompletedFixture(runId, { revision: created.run.revision, hash: created.hash }),
      ),
    ).rejects.toThrow(RunConcurrencyError);
  });

  it("rejects a revision that skips ahead even with a correct previousHash", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const created = await createRun(workspaceRoot, awaitingConfirmationFixture(runId));
    const skippingAhead = {
      ...unicodeHeavyCompletedFixture(runId, { revision: created.run.revision, hash: created.hash }),
      revision: 5,
    };
    await expect(casAdvanceRun(workspaceRoot, skippingAhead)).rejects.toThrow(RunConcurrencyError);
  });

  it("rejects any write once the run is terminal, even a well-formed CAS token", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const created = await createRun(workspaceRoot, noChangesFixture(runId));
    const attempted = unicodeHeavyCompletedFixture(runId, {
      revision: created.run.revision,
      hash: created.hash,
    });
    await expect(casAdvanceRun(workspaceRoot, attempted)).rejects.toThrow(RunTerminalError);

    // And the file on disk must be byte-for-byte unchanged.
    const bytesAfter = await readFile(join(workspaceRoot, runFileRelativePath(runId)), "utf8");
    expect(bytesAfter).toBe(canonicalJsonFile(created.run));
  });

  it("rejects changing operation across a CAS write", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const created = await createRun(workspaceRoot, awaitingConfirmationFixture(runId));
    const flipped = {
      ...unicodeHeavyCompletedFixture(runId, { revision: created.run.revision, hash: created.hash }),
      operation: "update" as const,
    };
    await expect(casAdvanceRun(workspaceRoot, flipped)).rejects.toThrow();
  });
});

describe("corruption and tampering", () => {
  it("rejects a run file that isn't valid JSON", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    await mkdir(join(workspaceRoot, runDirectoryRelativePath(runId)), { recursive: true, mode: 0o700 });
    await writeFile(join(workspaceRoot, runFileRelativePath(runId)), "not json", "utf8");
    await expect(readRun(workspaceRoot, runId)).rejects.toThrow(RunCorruptedError);
  });

  it("rejects an unsupported schemaVersion", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const run = awaitingConfirmationFixture(runId);
    await mkdir(join(workspaceRoot, runDirectoryRelativePath(runId)), { recursive: true, mode: 0o700 });
    await writeFile(
      join(workspaceRoot, runFileRelativePath(runId)),
      canonicalJsonFile({ ...run, schemaVersion: 999 }),
      "utf8",
    );
    await expect(readRun(workspaceRoot, runId)).rejects.toThrow(RunCorruptedError);
  });

  it("rejects a run file replaced by a symlink", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    await createRun(workspaceRoot, awaitingConfirmationFixture(runId));

    const outsideSecret = join(tempRoot, "..", "outside-secret.json");
    const filePath = join(workspaceRoot, runFileRelativePath(runId));
    await unlink(filePath);
    await symlink(outsideSecret, filePath);

    await expect(readRun(workspaceRoot, runId)).rejects.toThrow(RunCorruptedError);
  });

  it("rejects a run directory replaced by a symlink", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const elsewhere = await mkdtemp(join(tmpdir(), "bkg-run-store-elsewhere-"));
    const dirPath = join(workspaceRoot, runDirectoryRelativePath(runId));
    await mkdir(join(workspaceRoot, ".work/collections"), { recursive: true });
    await symlink(elsewhere, dirPath);

    await expect(readRun(workspaceRoot, runId)).rejects.toThrow(RunCorruptedError);
    await rm(elsewhere, { recursive: true, force: true });
  });

  it("reports absence (not corruption) via runExists for a run that was never created", async () => {
    const workspaceRoot = await freshWorkspace();
    expect(await runExists(workspaceRoot, generateRunId())).toBe(false);
  });
});

describe("golden byte determinism", () => {
  it("writes exactly canonicalJsonFile(run) — sorted keys, no whitespace, trailing newline", async () => {
    const workspaceRoot = await freshWorkspace();
    const runId = generateRunId();
    const created = await createRun(workspaceRoot, awaitingConfirmationFixture(runId));
    const advanced = await casAdvanceRun(
      workspaceRoot,
      unicodeHeavyCompletedFixture(runId, { revision: created.run.revision, hash: created.hash }),
    );

    const bytes = await readFile(join(workspaceRoot, runFileRelativePath(runId)), "utf8");
    expect(bytes).toBe(canonicalJsonFile(advanced.run));
    expect(bytes.endsWith("\n")).toBe(true);
    expect(bytes.includes("\r")).toBe(false);
    expect(bytes.includes("  ")).toBe(false);

    // Round-trips Chinese, emoji, ints, null and the sorted files[]/bookKeys[] arrays byte-exactly.
    expect(JSON.parse(bytes)).toEqual(advanced.run);
    expect(bytes).toContain("哈佛商学院谈判课.epub");
    expect(bytes).toContain("🤝");
    expect(bytes).toContain('"provider":null');
    expect(bytes).toContain('"size":1827364');
  });

  it("produces identical bytes for the same logical run across two independent workspaces", async () => {
    const runId = generateRunId();
    const workspaceA = await mkdtemp(join(tmpdir(), "bkg-run-store-a-"));
    const workspaceB = await mkdtemp(join(tmpdir(), "bkg-run-store-b-"));
    try {
      await createRun(workspaceA, awaitingConfirmationFixture(runId));
      await createRun(workspaceB, awaitingConfirmationFixture(runId));
      const bytesA = await readFile(join(workspaceA, runFileRelativePath(runId)), "utf8");
      const bytesB = await readFile(join(workspaceB, runFileRelativePath(runId)), "utf8");
      expect(bytesA).toBe(bytesB);
    } finally {
      await rm(workspaceA, { recursive: true, force: true });
      await rm(workspaceB, { recursive: true, force: true });
    }
  });
});
