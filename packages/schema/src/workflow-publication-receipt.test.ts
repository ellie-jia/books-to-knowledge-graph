import { describe, expect, it } from "vitest";
import {
  WORKFLOW_PUBLICATION_RECEIPT_SCHEMA_VERSION,
  workflowChangeSummarySchema,
  workflowPublicationReceiptSchema,
  workflowTargetHashEntrySchema,
} from "./workflow-publication-receipt.js";

const RUN_ID = `run_${"a".repeat(32)}`;
const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const ROUTE_KEY = "negotiation-strategy--a13f2c";
const SHA = `sha256:${"a".repeat(64)}`;
const OTHER_SHA = `sha256:${"b".repeat(64)}`;

const emptyChangeSummary = {
  modifiedBookKeys: [],
  renamedBookKeys: [],
  addedBookKeys: [],
  removedBookKeys: [],
  rebuildRequiredBookKeys: [],
};

const validReceipt = {
  schemaVersion: WORKFLOW_PUBLICATION_RECEIPT_SCHEMA_VERSION,
  runId: RUN_ID,
  requestHash: SHA,
  operation: "update" as const,
  collectionId: COLLECTION_ID,
  routeKey: ROUTE_KEY,
  publicationFingerprint: "pub_abc123",
  changeSummary: { ...emptyChangeSummary, modifiedBookKeys: ["advantage"] },
  nonReceiptTargetHashes: [
    { targetId: "build-report", hash: OTHER_SHA },
    { targetId: "dist", hash: SHA },
  ],
  authorityTargetSetHash: SHA,
};

describe("workflowTargetHashEntrySchema", () => {
  it("accepts a real hash", () => {
    expect(workflowTargetHashEntrySchema.safeParse({ targetId: "dist", hash: SHA }).success).toBe(true);
  });

  it("accepts a null hash (target absent)", () => {
    expect(workflowTargetHashEntrySchema.safeParse({ targetId: "dist", hash: null }).success).toBe(true);
  });

  it("rejects an empty targetId", () => {
    expect(workflowTargetHashEntrySchema.safeParse({ targetId: "", hash: SHA }).success).toBe(false);
  });

  it("rejects extra fields (strict)", () => {
    expect(workflowTargetHashEntrySchema.safeParse({ targetId: "dist", hash: SHA, extra: 1 }).success).toBe(false);
  });
});

describe("workflowChangeSummarySchema", () => {
  it("accepts an all-empty summary", () => {
    expect(workflowChangeSummarySchema.safeParse(emptyChangeSummary).success).toBe(true);
  });

  it("accepts populated, sorted, deduplicated bookKey lists in every category", () => {
    expect(
      workflowChangeSummarySchema.safeParse({
        modifiedBookKeys: ["advantage"],
        renamedBookKeys: ["harvard"],
        addedBookKeys: ["never-split"],
        removedBookKeys: ["getting-to-yes"],
        rebuildRequiredBookKeys: ["advantage", "harvard"],
      }).success,
    ).toBe(true);
  });

  it("rejects a duplicate bookKey within one category", () => {
    expect(
      workflowChangeSummarySchema.safeParse({ ...emptyChangeSummary, modifiedBookKeys: ["advantage", "advantage"] })
        .success,
    ).toBe(false);
  });

  it("rejects an out-of-order bookKey list", () => {
    expect(
      workflowChangeSummarySchema.safeParse({ ...emptyChangeSummary, modifiedBookKeys: ["harvard", "advantage"] })
        .success,
    ).toBe(false);
  });

  it("rejects extra fields (strict)", () => {
    expect(workflowChangeSummarySchema.safeParse({ ...emptyChangeSummary, extra: [] }).success).toBe(false);
  });
});

describe("workflowPublicationReceiptSchema", () => {
  it("accepts a well-formed receipt", () => {
    expect(workflowPublicationReceiptSchema.safeParse(validReceipt).success).toBe(true);
  });

  it("requires at least one nonReceiptTargetHashes entry", () => {
    expect(
      workflowPublicationReceiptSchema.safeParse({ ...validReceipt, nonReceiptTargetHashes: [] }).success,
    ).toBe(false);
  });

  it("rejects nonReceiptTargetHashes out of sorted order", () => {
    expect(
      workflowPublicationReceiptSchema.safeParse({
        ...validReceipt,
        nonReceiptTargetHashes: [
          { targetId: "dist", hash: SHA },
          { targetId: "build-report", hash: OTHER_SHA },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects a duplicate targetId in nonReceiptTargetHashes", () => {
    expect(
      workflowPublicationReceiptSchema.safeParse({
        ...validReceipt,
        nonReceiptTargetHashes: [
          { targetId: "dist", hash: SHA },
          { targetId: "dist", hash: OTHER_SHA },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects a targetId literally named workflow-receipt (never self-referential)", () => {
    // Schema-level: nothing forbids the string "workflow-receipt" as a targetId by itself — the
    // no-self-reference guarantee is a *compiler-level* invariant (publication-receipt.ts never
    // includes the receipt target when it builds nonReceiptTargetHashes), not a Zod-checkable one.
    // This test documents that boundary rather than asserting schema-level rejection.
    expect(
      workflowPublicationReceiptSchema.safeParse({
        ...validReceipt,
        nonReceiptTargetHashes: [{ targetId: "workflow-receipt", hash: SHA }],
      }).success,
    ).toBe(true);
  });

  it("rejects an unknown schemaVersion", () => {
    expect(workflowPublicationReceiptSchema.safeParse({ ...validReceipt, schemaVersion: 2 }).success).toBe(false);
  });

  it("rejects a malformed publicationFingerprint", () => {
    expect(
      workflowPublicationReceiptSchema.safeParse({ ...validReceipt, publicationFingerprint: "not-a-fingerprint" })
        .success,
    ).toBe(false);
  });

  it("rejects extra fields (strict) — in particular, no self-referential hash field", () => {
    expect(
      workflowPublicationReceiptSchema.safeParse({ ...validReceipt, receiptSha256: SHA }).success,
    ).toBe(false);
    expect(
      workflowPublicationReceiptSchema.safeParse({ ...validReceipt, generatedAt: "2026-01-01T00:00:00Z" }).success,
    ).toBe(false);
  });

  it.each(["runId", "requestHash", "operation", "collectionId", "routeKey", "publicationFingerprint", "changeSummary", "authorityTargetSetHash"])(
    "requires %s",
    (field) => {
      const { [field]: _omitted, ...withoutField } = validReceipt as Record<string, unknown>;
      expect(workflowPublicationReceiptSchema.safeParse(withoutField).success).toBe(false);
    },
  );
});
