import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { NoChangeResult, WorkflowChangeSummary, WorkflowRun } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { withPublicationReadLock, withPublicationWriteLock } from "../publication/publication-lock.js";
import { recoverPublication, type TransactionTarget } from "../publication/transaction.js";
import { BookLockContentionError } from "../curation/book-write-lock.js";
import { withBookWriteLock } from "../curation/book-write-lock.js";
import { FinalizeRunError, ReleaseBlockedError, finalizeWorkflowRun } from "./finalize-run.js";
import { casAdvanceRun, createRun, readRun } from "./run-store.js";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

async function freshRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-finalize-run-"));
  return root;
}

async function writeText(base: string, relativePath: string, contents: string): Promise<void> {
  const target = join(base, ...relativePath.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, "utf8");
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

const COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7bc001";
const ROUTE_KEY = "finalize-test--a00001";
const SHA = `sha256:${"a".repeat(64)}`;

const EMPTY_CHANGE_SUMMARY: WorkflowChangeSummary = {
  modifiedBookKeys: [],
  renamedBookKeys: [],
  addedBookKeys: [],
  removedBookKeys: [],
  rebuildRequiredBookKeys: [],
};

const NON_RECEIPT_TARGETS: readonly TransactionTarget[] = [
  { id: "dist", kind: "dist", relativePath: "dist" },
  { id: "build-report", kind: "build-report", relativePath: "build-report.json" },
];

async function writeMinimalNonReceiptCandidate(candidateRoot: string, marker: string): Promise<void> {
  await writeText(candidateRoot, "dist/data.json", JSON.stringify({ marker }));
}

function fakeBuildReport(marker: string) {
  return async (outputManifestHash: string) => ({
    bytes: JSON.stringify({ marker, outputManifestHash }),
    publicationFingerprint: `pub_${hashCanonical({ marker, outputManifestHash }).slice(7, 19)}`,
  });
}

const neverNoChanges = async (): Promise<NoChangeResult | null> => null;

async function createReadyToPublishRun(
  workspaceRoot: string,
  overrides: { readonly runId: string; readonly changeSetHash?: string },
): Promise<{ readonly run: WorkflowRun; readonly hash: string }> {
  const run: WorkflowRun = {
    schemaVersion: 5,
    runId: overrides.runId,
    operation: "update",
    revision: 0,
    previousHash: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    targetCollectionId: COLLECTION_ID,
    targetRouteKey: ROUTE_KEY,
    candidateRoot: `.work/collections/${overrides.runId}/compiled`,
    changeSetHash: overrides.changeSetHash ?? SHA,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    inputSnapshot: {
      sourceInputs: ["data/books/advantage"],
      files: [
        {
          relativePath: "data/books/advantage/advantage.epub",
          sha256: SHA,
          size: 100,
          mtimeMs: 0,
          bookKey: "advantage",
        },
      ],
    },
    status: "ready_to_publish",
    nextAction: "publish",
    requestPath: null,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
    precommitIntent: null,
  };
  return createRun(workspaceRoot, run);
}

function baseParams(workspaceRoot: string, runId: string, marker = "x") {
  return {
    workspaceRoot,
    runId,
    nonReceiptTargets: NON_RECEIPT_TARGETS,
    changeSummary: EMPTY_CHANGE_SUMMARY,
    checkNoChanges: neverNoChanges,
    writeNonReceiptCandidateFiles: (candidateRoot: string) => writeMinimalNonReceiptCandidate(candidateRoot, marker),
    buildReport: fakeBuildReport(marker),
  };
}

describe("finalizeWorkflowRun — hook order and locking", () => {
  it("rejects a run that is not ready_to_publish before touching anything", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    const { run, hash } = await createReadyToPublishRun(workspaceRoot, { runId });
    if (run.status !== "ready_to_publish") throw new Error("test setup: expected ready_to_publish");
    // 提前把它推进到一个终态，模拟"resume 一个已经终结的 run"。
    const noChangeResult: NoChangeResult = { changeSetHash: SHA, authoritySnapshotHash: SHA, publicationFingerprint: "pub_x" };
    const { precommitIntent: _drop, ...withoutIntent } = run;
    await casAdvanceRun(workspaceRoot, {
      ...withoutIntent,
      status: "no_changes",
      nextAction: null,
      requestPath: null,
      revision: run.revision + 1,
      previousHash: hash,
      updatedAt: "2026-01-01T00:00:01Z",
      noChangeResult,
    });

    await expect(finalizeWorkflowRun(baseParams(workspaceRoot, runId))).rejects.toThrow(FinalizeRunError);
  });

  it("runs recovery before deciding anything: a leftover sealed-but-uncommitted transaction (unrelated to this run) is rolled back before checkNoChanges is ever asked", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });

    // 独立于 finalizeWorkflowRun，直接用底层 transaction 引擎留下一个已经 seal（ACTIVE.json +
    // journal 都已写好）但从未 commit 的事务残留——例如上一个进程在调用 commit 之前的某个更早
    // 阶段崩溃。这必须在 finalizeWorkflowRun 触碰 checkNoChanges 之前就被 recovery 干净回滚。
    const { beginPublicationTransaction, sealPublicationCandidate } = await import("../publication/transaction.js");
    await writeText(workspaceRoot, "build-report.json", '{"marker":"pre-existing"}');
    const leftoverHandle = await beginPublicationTransaction(workspaceRoot, [
      { id: "leftover", kind: "build-report", relativePath: "build-report.json" },
    ]);
    await writeText(leftoverHandle.candidateRoot, "build-report.json", '{"marker":"never-committed"}');
    await sealPublicationCandidate(workspaceRoot, leftoverHandle);
    expect(await exists(join(workspaceRoot, ".work/releases/ACTIVE.json"))).toBe(false); // sealing alone doesn't mark ACTIVE
    // sealPublicationCandidate 本身不写 ACTIVE.json（那是 commitPublicationTransaction 的第一步）；
    // 手写一份 ACTIVE.json 指向它，模拟"commit 已经开始、active pointer 已经写入，但随后崩溃"。
    await writeText(workspaceRoot, ".work/releases/ACTIVE.json", JSON.stringify({ transactionId: leftoverHandle.transactionId }));

    let noChangesCalled = false;
    const result = await finalizeWorkflowRun({
      ...baseParams(workspaceRoot, runId),
      checkNoChanges: async () => {
        noChangesCalled = true;
        return null;
      },
    });

    expect(noChangesCalled).toBe(true);
    expect(result.outcome).toBe("published");
    // 遗留事务已经被彻底回滚/清理：再跑一次 recovery 无事可做。若 finalizeWorkflowRun 没有先
    // 处理它就直接往下走，beginPublicationTransaction（同一个 build-report target）会在
    // ACTIVE.json 仍然存在时被 assertNoActivePublication 风格的检查挡住，测试会直接失败在这里。
    expect(await recoverPublication(workspaceRoot)).toEqual({ action: "none" });
  });

  it("blocks a second concurrent publisher and a shared reader for the entire finalizer session (recovery included)", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });

    let releaseHold!: () => void;
    const canRelease = new Promise<void>((resolvePromise) => {
      releaseHold = resolvePromise;
    });
    let signalHeld!: () => void;
    const held = new Promise<void>((resolvePromise) => {
      signalHeld = resolvePromise;
    });

    const finalizePromise = finalizeWorkflowRun({
      ...baseParams(workspaceRoot, runId),
      checkNoChanges: async () => {
        signalHeld();
        await canRelease;
        return null;
      },
    });

    await held;
    await expect(withPublicationWriteLock(workspaceRoot, async () => undefined)).rejects.toThrow(
      BookLockContentionError,
    );
    await expect(withPublicationReadLock(workspaceRoot, async () => undefined)).rejects.toThrow(
      BookLockContentionError,
    );

    releaseHold();
    const result = await finalizePromise;
    expect(result.outcome).toBe("published");

    // 锁必须在结束后立即可用。
    await withPublicationWriteLock(workspaceRoot, async () => undefined);
  });

  it("discovers publication topology under the publication lock and holds final book locks through commit", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"7".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });
    const base = baseParams(workspaceRoot, runId);
    let preparationSawPublicationLock = false;
    let writerBlockedDuringCandidate = false;
    let writerBlockedDuringCommit = false;
    const result = await finalizeWorkflowRun({
      ...base,
      prepareLockedPublication: async () => {
        await expect(withPublicationReadLock(workspaceRoot, async () => undefined)).rejects.toThrow(BookLockContentionError);
        preparationSawPublicationLock = true;
        return {
          nonReceiptTargets: base.nonReceiptTargets!,
          changeSummary: base.changeSummary!,
          bookKeys: ["book-a"],
        };
      },
      writeNonReceiptCandidateFiles: async (candidateRoot) => {
        await expect(withBookWriteLock(workspaceRoot, "book-a", "racing-writer", async () => undefined))
          .rejects.toThrow(BookLockContentionError);
        writerBlockedDuringCandidate = true;
        await writeMinimalNonReceiptCandidate(candidateRoot, "locked");
      },
      onStep: async (label) => {
        if (!label.endsWith(":promoted")) return;
        await expect(withBookWriteLock(workspaceRoot, "book-a", "racing-writer", async () => undefined))
          .rejects.toThrow(BookLockContentionError);
        writerBlockedDuringCommit = true;
      },
    });
    expect(result.outcome).toBe("published");
    expect({ preparationSawPublicationLock, writerBlockedDuringCandidate, writerBlockedDuringCommit }).toEqual({
      preparationSawPublicationLock: true,
      writerBlockedDuringCandidate: true,
      writerBlockedDuringCommit: true,
    });
    await withBookWriteLock(workspaceRoot, "book-a", "after-publish", async () => undefined);
  });

  it("does not reuse route topology discovered by a publisher that lost the publication-lock race", async () => {
    const workspaceRoot = await freshRoot();
    const firstRunId = `run_${"8".repeat(32)}`;
    const secondRunId = `run_${"9".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId: firstRunId });
    await createReadyToPublishRun(workspaceRoot, { runId: secondRunId });
    let releaseFirst!: () => void;
    const release = new Promise<void>((resolvePromise) => { releaseFirst = resolvePromise; });
    let signalHeld!: () => void;
    const held = new Promise<void>((resolvePromise) => { signalHeld = resolvePromise; });
    const first = finalizeWorkflowRun({
      ...baseParams(workspaceRoot, firstRunId),
      checkNoChanges: async () => {
        signalHeld();
        await release;
        return null;
      },
    });
    await held;

    let topologyVersion = 1;
    let preparationCalls = 0;
    const secondBase = baseParams(workspaceRoot, secondRunId);
    const secondParams = {
      ...secondBase,
      prepareLockedPublication: async () => {
        preparationCalls += 1;
        expect(topologyVersion).toBe(2);
        return {
          nonReceiptTargets: secondBase.nonReceiptTargets!,
          changeSummary: secondBase.changeSummary!,
          bookKeys: ["book-a"],
        };
      },
    };
    await expect(finalizeWorkflowRun(secondParams)).rejects.toThrow(BookLockContentionError);
    expect(preparationCalls).toBe(0);
    topologyVersion = 2;
    releaseFirst();
    await first;
    await expect(finalizeWorkflowRun(secondParams)).resolves.toMatchObject({ outcome: "published" });
    expect(preparationCalls).toBe(1);
  });
});

describe("finalizeWorkflowRun — no_changes", () => {
  it("advances the run to no_changes via exactly one revision, writes no receipt, opens no transaction, and leaves authority byte-for-byte untouched", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    const { hash } = await createReadyToPublishRun(workspaceRoot, { runId });
    await writeText(workspaceRoot, "dist/preexisting.json", '{"marker":"authority"}');
    const before = await readFile(join(workspaceRoot, "dist/preexisting.json"), "utf8");

    const noChangeResult: NoChangeResult = {
      changeSetHash: SHA,
      authoritySnapshotHash: `sha256:${"b".repeat(64)}`,
      publicationFingerprint: "pub_nochangefp1",
    };

    const result = await finalizeWorkflowRun({
      ...baseParams(workspaceRoot, runId),
      checkNoChanges: async () => noChangeResult,
    });

    expect(result.outcome).toBe("no_changes");
    if (result.outcome !== "no_changes") throw new Error("unreachable");
    expect(result.run.revision).toBe(1);
    expect(result.run.status).toBe("no_changes");

    // 逐字节比较：权威内容完全没变。
    expect(await readFile(join(workspaceRoot, "dist/preexisting.json"), "utf8")).toBe(before);
    expect(await exists(join(workspaceRoot, `compiled/collections/${COLLECTION_ID}/workflow-receipt.json`))).toBe(
      false,
    );
    expect(await exists(join(workspaceRoot, "dist/data.json"))).toBe(false); // never wrote a candidate
    expect(await exists(join(workspaceRoot, "build-report.json"))).toBe(false);
    expect(await exists(join(workspaceRoot, ".work/releases/ACTIVE.json"))).toBe(false);

    const persisted = await readRun(workspaceRoot, runId);
    expect(persisted.run.status).toBe("no_changes");
    expect(persisted.hash).toBe(hashCanonical(persisted.run));
    void hash;
  });

  it("rejects a repeated resume of an already-terminal no_changes run", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });
    const noChangeResult: NoChangeResult = { changeSetHash: SHA, authoritySnapshotHash: SHA, publicationFingerprint: "pub_x" };

    const first = await finalizeWorkflowRun({
      ...baseParams(workspaceRoot, runId),
      checkNoChanges: async () => noChangeResult,
    });
    expect(first.outcome).toBe("no_changes");

    await expect(
      finalizeWorkflowRun({ ...baseParams(workspaceRoot, runId), checkNoChanges: async () => noChangeResult }),
    ).rejects.toThrow(FinalizeRunError);
  });
});

describe("finalizeWorkflowRun — blocked", () => {
  it("advances the run to blocked when the release gate rejects the candidate, committing nothing", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });

    const result = await finalizeWorkflowRun({
      ...baseParams(workspaceRoot, runId),
      buildReport: async () => {
        throw new ReleaseBlockedError("release gate: blocked");
      },
    });

    expect(result.outcome).toBe("blocked");
    if (result.outcome !== "blocked") throw new Error("unreachable");
    expect(result.run.status).toBe("blocked");
    expect(await exists(join(workspaceRoot, `compiled/collections/${COLLECTION_ID}/workflow-receipt.json`))).toBe(
      false,
    );
    expect(await exists(join(workspaceRoot, ".work/releases/ACTIVE.json"))).toBe(false);
  });

  it("a non-ReleaseBlockedError from the callbacks propagates unchanged, leaving the run resumable (not terminal)", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });

    await expect(
      finalizeWorkflowRun({
        ...baseParams(workspaceRoot, runId),
        writeNonReceiptCandidateFiles: async () => {
          throw new Error("unexpected I/O failure");
        },
      }),
    ).rejects.toThrow("unexpected I/O failure");

    const persisted = await readRun(workspaceRoot, runId);
    expect(persisted.run.status).toBe("ready_to_publish");
  });
});

describe("finalizeWorkflowRun — published / resume", () => {
  it("publishes a fresh run end to end", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });

    const result = await finalizeWorkflowRun(baseParams(workspaceRoot, runId, "v1"));

    expect(result.outcome).toBe("published");
    if (result.outcome !== "published") throw new Error("unreachable");
    expect(result.run.status).toBe("published");
    expect(result.receipt.runId).toBe(runId);
    expect(await readFile(join(workspaceRoot, "dist/data.json"), "utf8")).toBe(JSON.stringify({ marker: "v1" }));
  });

  it("resumes to exactly one successful publish after a fault right after the receipt candidate is written", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });

    await expect(
      finalizeWorkflowRun({
        ...baseParams(workspaceRoot, runId, "x"),
        onStep: (label) => {
          if (label === "receipt_candidate_written") throw new Error("injected failure");
        },
      }),
    ).rejects.toThrow("injected failure");

    const midState = await readRun(workspaceRoot, runId);
    expect(midState.run.status).toBe("ready_to_publish");

    const result = await finalizeWorkflowRun(baseParams(workspaceRoot, runId, "x"));
    expect(result.outcome === "published" || result.outcome === "already_committed").toBe(true);
    if (result.outcome === "no_changes" || result.outcome === "blocked" || result.outcome === "stale") {
      throw new Error("unreachable");
    }
    expect(result.run.status).toBe("published");
    expect(result.receipt.runId).toBe(runId);

    // Resuming a third time (already published) must be rejected by the terminal-state rule.
    await expect(finalizeWorkflowRun(baseParams(workspaceRoot, runId, "x"))).rejects.toThrow(FinalizeRunError);
  });

  it("resumes to exactly one successful publish after a fault right after the transaction is sealed", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });

    await expect(
      finalizeWorkflowRun({
        ...baseParams(workspaceRoot, runId, "x"),
        onStep: (label) => {
          if (label === "sealed") throw new Error("injected failure");
        },
      }),
    ).rejects.toThrow("injected failure");

    const result = await finalizeWorkflowRun(baseParams(workspaceRoot, runId, "x"));
    expect(result.outcome === "published" || result.outcome === "already_committed").toBe(true);
    expect(await readFile(join(workspaceRoot, "dist/data.json"), "utf8")).toBe(JSON.stringify({ marker: "x" }));
  });
});

describe("finalizeWorkflowRun — stale", () => {
  it("advances the run to stale when authority drifts between a fault and its resume", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    await createReadyToPublishRun(workspaceRoot, { runId });

    await expect(
      finalizeWorkflowRun({
        ...baseParams(workspaceRoot, runId, "x"),
        onStep: (label) => {
          if (label === "precommit_intent_persisted") throw new Error("injected failure");
        },
      }),
    ).rejects.toThrow("injected failure");

    // 权威内容在故障之后、resume 之前发生了漂移（例如另一个进程写入了 dist/）。
    await writeText(workspaceRoot, "dist/unexpected.json", "{}");

    const result = await finalizeWorkflowRun(baseParams(workspaceRoot, runId, "x"));
    expect(result.outcome).toBe("stale");
    if (result.outcome !== "stale") throw new Error("unreachable");
    expect(result.run.status).toBe("stale");
    expect(await exists(join(workspaceRoot, "dist/data.json"))).toBe(false);
  });
});
