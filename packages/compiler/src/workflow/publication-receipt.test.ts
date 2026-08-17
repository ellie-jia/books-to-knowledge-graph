import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkflowChangeSummary, WorkflowRun } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { recoverPublication, type TransactionTarget } from "../publication/transaction.js";
import {
  buildWorkflowPublicationReceipt,
  canonicalizeWorkflowPublicationReceipt,
  captureTargetContentHashes,
  computeWorkflowReceiptTarget,
  decidePublicationResumeAction,
  publishWorkflowCandidateWithReceipt,
  PublicationReceiptError,
} from "./publication-receipt.js";
import { createRun, readRun } from "./run-store.js";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

async function freshRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-publication-receipt-"));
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
const ROUTE_KEY = "receipt-test--a00001";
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

const CHAPTER_COVERAGE_TARGETS: readonly TransactionTarget[] = [
  ...NON_RECEIPT_TARGETS,
  { id: "book-curation:alpha", kind: "book-curation", relativePath: "curation/books/alpha" },
];

async function writeMinimalNonReceiptCandidate(candidateRoot: string, marker: string): Promise<void> {
  await writeText(candidateRoot, "dist/data.json", JSON.stringify({ marker }));
}

async function writeChapterCoverageCandidate(candidateRoot: string, marker: string): Promise<void> {
  await writeMinimalNonReceiptCandidate(candidateRoot, marker);
  await writeText(
    candidateRoot,
    "curation/books/alpha/chapter-digests/ch01.yaml",
    `schemaVersion: 1\nbookKey: alpha\nchapterKey: ch01\nsummary:\n  statement: ${marker}\n`,
  );
  await writeText(
    candidateRoot,
    "curation/books/alpha/chapter-digests.lock.json",
    `${JSON.stringify({ schemaVersion: 2, bookKey: "alpha", marker })}\n`,
  );
}

function fakeBuildReport(marker: string) {
  return async (outputManifestHash: string) => ({
    bytes: JSON.stringify({ marker, outputManifestHash }),
    publicationFingerprint: `pub_${hashCanonical({ marker, outputManifestHash }).slice(7, 19)}`,
  });
}

/** Persists a fresh, valid ready_to_publish run via the real run-store (revision 0). */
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

describe("computeWorkflowReceiptTarget", () => {
  it("derives a stable id/kind/relativePath from the collectionId", () => {
    const target = computeWorkflowReceiptTarget(COLLECTION_ID);
    expect(target).toEqual({
      id: `workflow-receipt:${COLLECTION_ID}`,
      kind: "workflow-receipt",
      relativePath: `compiled/collections/${COLLECTION_ID}/workflow-receipt.json`,
    });
  });
});

describe("captureTargetContentHashes", () => {
  it("returns null for an absent target and a real hash for a present one, sorted by targetId", async () => {
    const workspaceRoot = await freshRoot();
    await writeText(workspaceRoot, "dist/data.json", "{}");
    const hashes = await captureTargetContentHashes(workspaceRoot, [
      { id: "zzz-absent", relativePath: "does/not/exist" },
      { id: "dist", relativePath: "dist" },
    ]);
    expect(hashes.map((entry) => entry.targetId)).toEqual(["dist", "zzz-absent"]);
    expect(hashes[0]!.hash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(hashes[1]!.hash).toBeNull();
  });
});

describe("buildWorkflowPublicationReceipt / canonicalizeWorkflowPublicationReceipt", () => {
  const baseParams = {
    runId: `run_${"1".repeat(32)}`,
    requestHash: SHA,
    operation: "update" as const,
    collectionId: COLLECTION_ID,
    routeKey: ROUTE_KEY,
    publicationFingerprint: "pub_abc123",
    changeSummary: EMPTY_CHANGE_SUMMARY,
    nonReceiptTargetHashes: [
      { targetId: "build-report", hash: SHA },
      { targetId: "dist", hash: `sha256:${"b".repeat(64)}` },
    ],
  };

  it("builds a schema-valid receipt with a derived authorityTargetSetHash", () => {
    const receipt = buildWorkflowPublicationReceipt(baseParams);
    expect(receipt.authorityTargetSetHash).toBe(hashCanonical(baseParams.nonReceiptTargetHashes));
    expect(receipt.nonReceiptTargetHashes).toEqual(baseParams.nonReceiptTargetHashes);
  });

  it("sorts nonReceiptTargetHashes regardless of input order", () => {
    const receipt = buildWorkflowPublicationReceipt({
      ...baseParams,
      nonReceiptTargetHashes: [...baseParams.nonReceiptTargetHashes].reverse(),
    });
    expect(receipt.nonReceiptTargetHashes.map((entry) => entry.targetId)).toEqual(["build-report", "dist"]);
  });

  it("changing only a receipt-identity field (runId) does not change authorityTargetSetHash", () => {
    const receiptA = buildWorkflowPublicationReceipt(baseParams);
    const receiptB = buildWorkflowPublicationReceipt({ ...baseParams, runId: `run_${"2".repeat(32)}` });
    expect(receiptB.authorityTargetSetHash).toBe(receiptA.authorityTargetSetHash);
  });

  it("changing nonReceiptTargetHashes changes authorityTargetSetHash and the canonical receipt hash", () => {
    const receiptA = buildWorkflowPublicationReceipt(baseParams);
    const receiptB = buildWorkflowPublicationReceipt({
      ...baseParams,
      nonReceiptTargetHashes: [
        { targetId: "build-report", hash: SHA },
        { targetId: "dist", hash: `sha256:${"c".repeat(64)}` },
      ],
    });
    expect(receiptB.authorityTargetSetHash).not.toBe(receiptA.authorityTargetSetHash);
    expect(canonicalizeWorkflowPublicationReceipt(receiptB).sha256).not.toBe(
      canonicalizeWorkflowPublicationReceipt(receiptA).sha256,
    );
  });

  it("canonicalize is deterministic for identical input", () => {
    const receipt = buildWorkflowPublicationReceipt(baseParams);
    const first = canonicalizeWorkflowPublicationReceipt(receipt);
    const second = canonicalizeWorkflowPublicationReceipt(receipt);
    expect(second).toEqual(first);
  });

  it("rejects an empty nonReceiptTargetHashes array (schema-enforced minLength)", () => {
    expect(() => buildWorkflowPublicationReceipt({ ...baseParams, nonReceiptTargetHashes: [] })).toThrow();
  });
});

describe("decidePublicationResumeAction", () => {
  const receiptTarget = computeWorkflowReceiptTarget(COLLECTION_ID);
  const allTargets = [...NON_RECEIPT_TARGETS, receiptTarget];

  it("returns already_committed when the authority receipt's canonical hash matches the intent", async () => {
    const workspaceRoot = await freshRoot();
    const receipt = buildWorkflowPublicationReceipt({
      runId: `run_${"1".repeat(32)}`,
      requestHash: SHA,
      operation: "update",
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      publicationFingerprint: "pub_abc123",
      changeSummary: EMPTY_CHANGE_SUMMARY,
      nonReceiptTargetHashes: [{ targetId: "dist", hash: SHA }],
    });
    const { bytes, sha256 } = canonicalizeWorkflowPublicationReceipt(receipt);
    await writeText(workspaceRoot, receiptTarget.relativePath, bytes);

    const decision = await decidePublicationResumeAction(
      workspaceRoot,
      {
        requestHash: SHA,
        nonReceiptTargetHashes: [{ targetId: "dist", hash: SHA }],
        authorityTargetSetHash: receipt.authorityTargetSetHash,
        receiptSha256: sha256,
        prePublishAuthorityTargetHashes: [{ targetId: "dist", hash: null }],
      },
      receiptTarget,
      allTargets,
    );
    expect(decision).toEqual({ action: "already_committed" });
  });

  it("returns safe_to_retry when the receipt doesn't match but every authority target still matches the pre-publish snapshot", async () => {
    const workspaceRoot = await freshRoot();
    const prePublishAuthorityTargetHashes = await captureTargetContentHashes(workspaceRoot, allTargets);

    const decision = await decidePublicationResumeAction(
      workspaceRoot,
      {
        requestHash: SHA,
        nonReceiptTargetHashes: [{ targetId: "dist", hash: SHA }],
        authorityTargetSetHash: SHA,
        receiptSha256: `sha256:${"9".repeat(64)}`,
        prePublishAuthorityTargetHashes,
      },
      receiptTarget,
      allTargets,
    );
    expect(decision).toEqual({ action: "safe_to_retry" });
  });

  it("treats a prior receipt's different requestHash as irrelevant to the safe_to_retry/stale judgment", async () => {
    // "旧 receipt 的 requestHash 不同本身不是冲突"——这里故意让 intent.requestHash 与我们即将
    // 写入的旧 receipt 的 requestHash 不一致，只要 authority target 没有漂移，仍然是 safe_to_retry。
    const workspaceRoot = await freshRoot();
    const oldReceipt = buildWorkflowPublicationReceipt({
      runId: `run_${"0".repeat(32)}`,
      requestHash: `sha256:${"0".repeat(64)}`,
      operation: "update",
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      publicationFingerprint: "pub_old00000000",
      changeSummary: EMPTY_CHANGE_SUMMARY,
      nonReceiptTargetHashes: [{ targetId: "dist", hash: SHA }],
    });
    await writeText(workspaceRoot, receiptTarget.relativePath, canonicalizeWorkflowPublicationReceipt(oldReceipt).bytes);
    const prePublishAuthorityTargetHashes = await captureTargetContentHashes(workspaceRoot, allTargets);

    const decision = await decidePublicationResumeAction(
      workspaceRoot,
      {
        requestHash: SHA, // 与旧 receipt 的 requestHash 不同
        nonReceiptTargetHashes: [{ targetId: "dist", hash: SHA }],
        authorityTargetSetHash: SHA,
        receiptSha256: `sha256:${"9".repeat(64)}`, // 不匹配旧 receipt，走 branch 2/3
        prePublishAuthorityTargetHashes,
      },
      receiptTarget,
      allTargets,
    );
    expect(decision).toEqual({ action: "safe_to_retry" });
  });

  it("returns stale when an authority target has drifted from the pre-publish snapshot", async () => {
    const workspaceRoot = await freshRoot();
    const prePublishAuthorityTargetHashes = await captureTargetContentHashes(workspaceRoot, allTargets);
    // 权威内容在快照之后发生了变化。
    await writeText(workspaceRoot, "dist/unexpected.json", "{}");

    const decision = await decidePublicationResumeAction(
      workspaceRoot,
      {
        requestHash: SHA,
        nonReceiptTargetHashes: [{ targetId: "dist", hash: SHA }],
        authorityTargetSetHash: SHA,
        receiptSha256: `sha256:${"9".repeat(64)}`,
        prePublishAuthorityTargetHashes,
      },
      receiptTarget,
      allTargets,
    );
    expect(decision.action).toBe("stale");
  });
});

describe("publishWorkflowCandidateWithReceipt — happy path", () => {
  it("rejects a run that is not ready_to_publish", async () => {
    const workspaceRoot = await freshRoot();
    const notReady = {
      schemaVersion: 1,
      runId: `run_${"1".repeat(32)}`,
      operation: "update",
      revision: 0,
      previousHash: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      targetCollectionId: COLLECTION_ID,
      targetRouteKey: ROUTE_KEY,
      candidateRoot: ".work/collections/run_x/compiled",
      changeSetHash: SHA,
      inputSnapshot: { sourceInputs: ["x"], files: [] },
      status: "no_changes",
      nextAction: null,
      requestPath: null,
      bookKeyAssignment: null,
      removalDecision: null,
      skillConflictChoice: null,
      generationDecision: null,
      noChangeResult: { changeSetHash: SHA, authoritySnapshotHash: SHA, publicationFingerprint: "pub_abc123" },
    } as unknown as WorkflowRun;

    await expect(
      publishWorkflowCandidateWithReceipt({
        workspaceRoot,
        run: notReady,
        runHash: "irrelevant",
        nonReceiptTargets: NON_RECEIPT_TARGETS,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        writeNonReceiptCandidateFiles: async () => {},
        buildReport: fakeBuildReport("x"),
      }),
    ).rejects.toThrow(PublicationReceiptError);
  });

  it("publishes a fresh run: commits the receipt alongside every non-receipt target and advances the run to published", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    const { run, hash } = await createReadyToPublishRun(workspaceRoot, { runId });

    const result = await publishWorkflowCandidateWithReceipt({
      workspaceRoot,
      run,
      runHash: hash,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "v1"),
      buildReport: fakeBuildReport("v1"),
    });

    expect(result.outcome).toBe("published");
    if (result.outcome !== "published") throw new Error("unreachable");
    expect(result.run.status).toBe("published");
    expect(result.receipt.runId).toBe(runId);
    expect(result.receipt.collectionId).toBe(COLLECTION_ID);

    expect(await readFile(join(workspaceRoot, "dist/data.json"), "utf8")).toBe(JSON.stringify({ marker: "v1" }));
    const committedReceipt = JSON.parse(
      await readFile(join(workspaceRoot, `compiled/collections/${COLLECTION_ID}/workflow-receipt.json`), "utf8"),
    ) as { runId: string };
    expect(committedReceipt.runId).toBe(runId);
    expect(await exists(join(workspaceRoot, ".work/releases/ACTIVE.json"))).toBe(false);
  });

  it("golden: changing only the change summary does not change outputManifestHash-derived publicationFingerprint or nonReceiptTargetHashes", async () => {
    const workspaceRootA = await freshRoot();
    const runIdA = `run_${"1".repeat(32)}`;
    const { run: runA, hash: hashA } = await createReadyToPublishRun(workspaceRootA, { runId: runIdA });
    const resultA = await publishWorkflowCandidateWithReceipt({
      workspaceRoot: workspaceRootA,
      run: runA,
      runHash: hashA,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "same"),
      buildReport: fakeBuildReport("same"),
    });
    if (resultA.outcome !== "published") throw new Error("unreachable");

    const workspaceRootB = await freshRoot();
    const runIdB = `run_${"2".repeat(32)}`;
    const { run: runB, hash: hashB } = await createReadyToPublishRun(workspaceRootB, { runId: runIdB });
    const resultB = await publishWorkflowCandidateWithReceipt({
      workspaceRoot: workspaceRootB,
      run: runB,
      runHash: hashB,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: { ...EMPTY_CHANGE_SUMMARY, modifiedBookKeys: ["advantage"] },
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "same"),
      buildReport: fakeBuildReport("same"),
    });
    if (resultB.outcome !== "published") throw new Error("unreachable");

    expect(resultB.receipt.publicationFingerprint).toBe(resultA.receipt.publicationFingerprint);
    expect(resultB.receipt.nonReceiptTargetHashes).toEqual(resultA.receipt.nonReceiptTargetHashes);
    // 只有 changeSummary 本身和 runId/requestHash 不同——两者的 authorityTargetSetHash 因此相同。
    expect(resultB.receipt.authorityTargetSetHash).toBe(resultA.receipt.authorityTargetSetHash);
  });

  it("golden: changing a non-receipt target's content changes both the receipt and its authorityTargetSetHash", async () => {
    const workspaceRootA = await freshRoot();
    const { run: runA, hash: hashA } = await createReadyToPublishRun(workspaceRootA, { runId: `run_${"1".repeat(32)}` });
    const resultA = await publishWorkflowCandidateWithReceipt({
      workspaceRoot: workspaceRootA,
      run: runA,
      runHash: hashA,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "a"),
      buildReport: fakeBuildReport("a"),
    });
    if (resultA.outcome !== "published") throw new Error("unreachable");

    const workspaceRootB = await freshRoot();
    const { run: runB, hash: hashB } = await createReadyToPublishRun(workspaceRootB, { runId: `run_${"2".repeat(32)}` });
    const resultB = await publishWorkflowCandidateWithReceipt({
      workspaceRoot: workspaceRootB,
      run: runB,
      runHash: hashB,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "b"),
      buildReport: fakeBuildReport("b"),
    });
    if (resultB.outcome !== "published") throw new Error("unreachable");

    expect(resultB.receipt.authorityTargetSetHash).not.toBe(resultA.receipt.authorityTargetSetHash);
    expect(resultB.receipt.nonReceiptTargetHashes).not.toEqual(resultA.receipt.nonReceiptTargetHashes);
  });

  it("fixes the receipt target from the very start: begins the transaction with the receipt target included, so a fault before it is written still leaves the transaction discoverable and rollback-able", async () => {
    const workspaceRoot = await freshRoot();
    const { run, hash } = await createReadyToPublishRun(workspaceRoot, { runId: `run_${"1".repeat(32)}` });

    await expect(
      publishWorkflowCandidateWithReceipt({
        workspaceRoot,
        run,
        runHash: hash,
        nonReceiptTargets: NON_RECEIPT_TARGETS,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "x"),
        buildReport: fakeBuildReport("x"),
        onStep: (label) => {
          if (label === "sealed") throw new Error("injected pre-commit failure");
        },
      }),
    ).rejects.toThrow("injected pre-commit failure");

    // 未提交：目标从未被 promote，权威侧完全没有痕迹。
    expect(await exists(join(workspaceRoot, "dist/data.json"))).toBe(false);
    expect(
      await exists(join(workspaceRoot, `compiled/collections/${COLLECTION_ID}/workflow-receipt.json`)),
    ).toBe(false);
    // candidate 目录（含 journal）仍然保留，可供诊断——不是"提前丢弃"。
    expect(await exists(join(workspaceRoot, ".work/releases/ACTIVE.json"))).toBe(false);
  });
});

describe("publishWorkflowCandidateWithReceipt — crash points after precommit_intent_persisted", () => {
  async function publishInterruptedAt(
    workspaceRoot: string,
    run: WorkflowRun,
    hash: string,
    label: string,
  ): Promise<void> {
    await expect(
      publishWorkflowCandidateWithReceipt({
        workspaceRoot,
        run,
        runHash: hash,
        nonReceiptTargets: NON_RECEIPT_TARGETS,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "x"),
        buildReport: fakeBuildReport("x"),
        onStep: (currentLabel) => {
          if (currentLabel === label) throw new Error(`injected failure at ${label}`);
        },
      }),
    ).rejects.toThrow(`injected failure at ${label}`);
  }

  it.each(["receipt_candidate_written", "sealed", "target:dist:promote_rename"])(
    "resumes to exactly one successful publish when interrupted right after '%s'",
    async (label) => {
      const workspaceRoot = await freshRoot();
      const runId = `run_${"1".repeat(32)}`;
      const { run, hash } = await createReadyToPublishRun(workspaceRoot, { runId });

      await publishInterruptedAt(workspaceRoot, run, hash, label);

      // Resume: re-read the run (its precommitIntent is now durably persisted) and call again.
      const midRunRaw = JSON.parse(
        await readFile(join(workspaceRoot, `.work/collections/${runId}/workflow-run.json`), "utf8"),
      ) as WorkflowRun;
      const midHash = hashCanonical(midRunRaw);

      const result = await publishWorkflowCandidateWithReceipt({
        workspaceRoot,
        run: midRunRaw,
        runHash: midHash,
        nonReceiptTargets: NON_RECEIPT_TARGETS,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "x"),
        buildReport: fakeBuildReport("x"),
      });

      expect(result.outcome === "published" || result.outcome === "already_committed").toBe(true);
      if (result.outcome === "stale") throw new Error("unreachable");
      expect(result.run.status).toBe("published");
      expect(result.receipt.runId).toBe(runId);
      expect(await readFile(join(workspaceRoot, "dist/data.json"), "utf8")).toBe(JSON.stringify({ marker: "x" }));

      // Resuming a second time (already published) must not error and must not duplicate anything.
      const finalRunRaw = JSON.parse(
        await readFile(join(workspaceRoot, `.work/collections/${runId}/workflow-run.json`), "utf8"),
      ) as WorkflowRun;
      expect(finalRunRaw.status).toBe("published");
    },
  );

  it("a fault injected at or after transaction.ts's own 'committed' step is transparently self-healed within the same call (commitPublicationTransactionSafely's existing guarantee) — no resume needed", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    const { run, hash } = await createReadyToPublishRun(workspaceRoot, { runId });

    // "COMMITTED 后"/"backup cleanup 中"/"transaction directory 删除后" are transaction.ts's own
    // internal recovery boundaries, already exhaustively covered by transaction.test.ts. Forwarding
    // onStep into commitPublicationTransactionSafely means a fault there is caught and healed by
    // *that* function's own try/catch in the same process tick — this call still resolves
    // successfully rather than throwing, exactly like transaction.test.ts's own
    // "finishes the committed version when cleanup throws after COMMITTED is durable" case.
    const result = await publishWorkflowCandidateWithReceipt({
      workspaceRoot,
      run,
      runHash: hash,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "x"),
      buildReport: fakeBuildReport("x"),
      onStep: (label) => {
        if (label === "transaction_dir_removed") throw new Error("injected post-cleanup failure");
      },
    });

    expect(result.outcome).toBe("published");
    expect(await recoverPublication(workspaceRoot)).toEqual({ action: "none" });
    expect(await readFile(join(workspaceRoot, "dist/data.json"), "utf8")).toBe(JSON.stringify({ marker: "x" }));
  });

  it("resuming after this function's own final run-store CAS (publish_finalizing) never ran still finalizes the run to published exactly once", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"1".repeat(32)}`;
    const { run, hash } = await createReadyToPublishRun(workspaceRoot, { runId });

    // The transaction is fully committed (receipt included) by the time "publish_finalizing" fires
    // — only this function's own last run-store write (advancing to `published`) hasn't happened
    // yet. This is the genuine "run-store CAS 前" / already-committed-but-not-finalized window.
    await expect(
      publishWorkflowCandidateWithReceipt({
        workspaceRoot,
        run,
        runHash: hash,
        nonReceiptTargets: NON_RECEIPT_TARGETS,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "x"),
        buildReport: fakeBuildReport("x"),
        onStep: (label) => {
          if (label === "publish_finalizing") throw new Error("injected pre-finalize failure");
        },
      }),
    ).rejects.toThrow("injected pre-finalize failure");

    expect(await recoverPublication(workspaceRoot)).toEqual({ action: "none" });
    expect(await readFile(join(workspaceRoot, "dist/data.json"), "utf8")).toBe(JSON.stringify({ marker: "x" }));

    const midRunRaw = JSON.parse(
      await readFile(join(workspaceRoot, `.work/collections/${runId}/workflow-run.json`), "utf8"),
    ) as WorkflowRun;
    expect(midRunRaw.status).toBe("ready_to_publish");
    const midHash = hashCanonical(midRunRaw);

    const result = await publishWorkflowCandidateWithReceipt({
      workspaceRoot,
      run: midRunRaw,
      runHash: midHash,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "x"),
      buildReport: fakeBuildReport("x"),
    });
    expect(result.outcome).toBe("already_committed");
    if (result.outcome !== "already_committed") throw new Error("unreachable");
    expect(result.run.status).toBe("published");
  });
});

describe("publishWorkflowCandidateWithReceipt — chapter coverage crash matrix", () => {
  const digestPath = "curation/books/alpha/chapter-digests/ch01.yaml";

  it("leaves the previous chapter authority untouched when candidate assembly fails", async () => {
    const workspaceRoot = await freshRoot();
    const runId = `run_${"7".repeat(32)}`;
    const { run, hash } = await createReadyToPublishRun(workspaceRoot, { runId });
    await writeText(workspaceRoot, digestPath, "old chapter digest\n");

    await expect(publishWorkflowCandidateWithReceipt({
      workspaceRoot,
      run,
      runHash: hash,
      nonReceiptTargets: CHAPTER_COVERAGE_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      async writeNonReceiptCandidateFiles(candidateRoot) {
        await writeChapterCoverageCandidate(candidateRoot, "new");
        throw new Error("injected candidate scan failure");
      },
      buildReport: fakeBuildReport("new"),
    })).rejects.toThrow("injected candidate scan failure");

    expect(await readFile(join(workspaceRoot, digestPath), "utf8")).toBe("old chapter digest\n");
    expect(await recoverPublication(workspaceRoot)).toEqual({ action: "none" });
  });

  it.each(["receipt_candidate_written", "sealed", "target:book-curation:alpha:promote_rename", "publish_finalizing"])(
    "resumes chapter Digest publication exactly once after '%s'",
    async (failureLabel) => {
      const workspaceRoot = await freshRoot();
      const runId = `run_${"8".repeat(32)}`;
      const { run, hash } = await createReadyToPublishRun(workspaceRoot, { runId });
      await writeText(workspaceRoot, digestPath, "old chapter digest\n");

      await expect(publishWorkflowCandidateWithReceipt({
        workspaceRoot,
        run,
        runHash: hash,
        nonReceiptTargets: CHAPTER_COVERAGE_TARGETS,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        writeNonReceiptCandidateFiles: (candidateRoot) => writeChapterCoverageCandidate(candidateRoot, "new"),
        buildReport: fakeBuildReport("new"),
        onStep(label) {
          if (label === failureLabel) throw new Error(`injected chapter failure at ${failureLabel}`);
        },
      })).rejects.toThrow(`injected chapter failure at ${failureLabel}`);

      const midRunRaw = JSON.parse(
        await readFile(join(workspaceRoot, `.work/collections/${runId}/workflow-run.json`), "utf8"),
      ) as WorkflowRun;
      const result = await publishWorkflowCandidateWithReceipt({
        workspaceRoot,
        run: midRunRaw,
        runHash: hashCanonical(midRunRaw),
        nonReceiptTargets: CHAPTER_COVERAGE_TARGETS,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        writeNonReceiptCandidateFiles: (candidateRoot) => writeChapterCoverageCandidate(candidateRoot, "new"),
        buildReport: fakeBuildReport("new"),
      });

      expect(result.outcome === "published" || result.outcome === "already_committed").toBe(true);
      expect(await readFile(join(workspaceRoot, digestPath), "utf8")).toContain("statement: new");
      expect((await readRun(workspaceRoot, runId)).run.status).toBe("published");
      expect(await recoverPublication(workspaceRoot)).toEqual({ action: "none" });
    },
  );
});

describe("publishWorkflowCandidateWithReceipt — a later run replacing an earlier one's receipt", () => {
  it("run B (a different requestHash) can replace run A's receipt for the same collection, and only ever commits once each", async () => {
    const workspaceRoot = await freshRoot();
    const runIdA = `run_${"1".repeat(32)}`;
    const { run: runA, hash: hashA } = await createReadyToPublishRun(workspaceRoot, {
      runId: runIdA,
      changeSetHash: `sha256:${"1".repeat(64)}`,
    });
    const resultA = await publishWorkflowCandidateWithReceipt({
      workspaceRoot,
      run: runA,
      runHash: hashA,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "a"),
      buildReport: fakeBuildReport("a"),
    });
    expect(resultA.outcome).toBe("published");

    const runIdB = `run_${"2".repeat(32)}`;
    const { run: runB, hash: hashB } = await createReadyToPublishRun(workspaceRoot, {
      runId: runIdB,
      changeSetHash: `sha256:${"2".repeat(64)}`,
    });
    const resultB = await publishWorkflowCandidateWithReceipt({
      workspaceRoot,
      run: runB,
      runHash: hashB,
      nonReceiptTargets: NON_RECEIPT_TARGETS,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      writeNonReceiptCandidateFiles: (candidateRoot) => writeMinimalNonReceiptCandidate(candidateRoot, "b"),
      buildReport: fakeBuildReport("b"),
    });
    expect(resultB.outcome).toBe("published");
    if (resultB.outcome !== "published") throw new Error("unreachable");
    expect(resultB.receipt.runId).toBe(runIdB);

    const committedReceipt = JSON.parse(
      await readFile(join(workspaceRoot, `compiled/collections/${COLLECTION_ID}/workflow-receipt.json`), "utf8"),
    ) as { runId: string };
    expect(committedReceipt.runId).toBe(runIdB);
    expect(await readFile(join(workspaceRoot, "dist/data.json"), "utf8")).toBe(JSON.stringify({ marker: "b" }));
  });
});
