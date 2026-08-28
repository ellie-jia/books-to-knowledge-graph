import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkflowChangeSummary } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import {
  buildWorkflowPublicationReceipt,
  canonicalizeWorkflowPublicationReceipt,
  captureTargetContentHashes,
  computeWorkflowReceiptTarget,
} from "./publication-receipt.js";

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

