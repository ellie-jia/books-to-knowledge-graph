import { describe, expect, it } from "vitest";
import { chapterDigestCurationSchema } from "@bkg/schema";
import {
  MAX_BOOTSTRAP_ANCHOR_INVENTORY_BYTES,
  bootstrapAnchorInventorySchema,
  chapterSourceRegistrySchema,
  parseBootstrapAnchorInventory,
  serializeDigestTransferProjection,
} from "./bootstrap-contract.js";

const SHA = "sha256:" + "a".repeat(64);
const anchor = { anchorId: "pa_000001", chapterKey: "ch01", paragraphOrder: 1, textHash: SHA, previousHash: null, nextHash: null };

describe("bootstrap contracts", () => {
  it("accepts a text-free, sorted anchor inventory", () => {
    expect(bootstrapAnchorInventorySchema.parse({ schemaVersion: 1, bookKey: "book-a", bookPackageHash: SHA, anchors: [anchor] })).toEqual({ schemaVersion: 1, bookKey: "book-a", bookPackageHash: SHA, anchors: [anchor] });
  });

  it("requires registry source declarations and bindings to be identical", () => {
    const value = { schemaVersion: 1, bookKey: "book-a", bookPackageHash: SHA, sources: { "source-a": { label: "source-a", bookKey: "book-a", chapterKey: "ch01", anchorIds: ["pa_000001"] } }, bindings: { "source-a": [{ anchorId: "pa_000001", textHash: SHA }] } };
    expect(chapterSourceRegistrySchema.safeParse(value).success).toBe(true);
    expect(chapterSourceRegistrySchema.safeParse({ ...value, bindings: {} }).success).toBe(false);
  });

  it("projects digest semantics without paragraph arrays or prose", () => {
    const digest = chapterDigestCurationSchema.parse({ schemaVersion: 1, bookKey: "book-a", chapterKey: "ch01", summary: { text: "summary", sourceRefs: ["source-a"] }, concepts: [{ key: "concept-a", term: "Term", definition: "Definition", sourceRefs: ["source-a"], promotedNodeRefs: [] }], methods: [], mechanisms: [], conditions: [], limitations: [], zeroPromotionReason: "kept in digest" });
    const raw = serializeDigestTransferProjection(digest);
    expect(raw).not.toContain("Definition");
    expect(raw).not.toContain("paragraphs");
    expect(JSON.parse(raw).units[0].semanticUnitHash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("rejects inventory bytes over the ceiling before schema work", () => {
    const oversized = "x".repeat(MAX_BOOTSTRAP_ANCHOR_INVENTORY_BYTES + 1);
    expect(() => parseBootstrapAnchorInventory(oversized)).toThrow(/字节上限/);
  });
});
