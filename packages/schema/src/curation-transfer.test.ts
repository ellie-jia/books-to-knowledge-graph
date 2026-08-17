import { describe, expect, it } from "vitest";
import {
  MAX_CHAPTER_SOURCE_REGISTRY_BYTES,
  MAX_DIGEST_TRANSFER_BYTES,
  curationTransferEstimateSchema,
  curationTransferManifestSchema,
} from "./curation-transfer.js";

const SHA = `sha256:${"a".repeat(64)}`;
const base = {
  schemaVersion: 2,
  profile: "standard",
  collectionBookKeys: ["alpha", "beta"],
  affectedBookKeys: ["alpha"],
  upstreamOutputCeilings: [{
    stage: "chapter-digests",
    bookKeys: ["alpha"],
    outputs: [
      { kind: "chapter_digest", itemCount: 1, maxBytes: MAX_DIGEST_TRANSFER_BYTES },
      { kind: "chapter_source_registry", itemCount: 1, maxBytes: MAX_CHAPTER_SOURCE_REGISTRY_BYTES },
    ],
    maxOutputBytes: MAX_DIGEST_TRANSFER_BYTES + MAX_CHAPTER_SOURCE_REGISTRY_BYTES,
  }],
  stages: [{
    stage: "book-maps",
    bookKeys: ["alpha"],
    inputArtifactKinds: ["chapter_digest", "chapter_source_registry", "source_span"],
    itemCount: 1,
    knownInputBytes: 10,
    maxInputBytes: 100,
    maxOutputBytes: 90,
  }],
  totals: { knownInputBytes: 10, maxInputBytes: 100, maxInputTokens: 34, maxOutputBytes: 90, maxOutputTokens: 30 },
  manifestHash: SHA,
};

describe("curation transfer contract", () => {
  it("accepts a complete bounded manifest and rejects inconsistent ceilings", () => {
    expect(curationTransferManifestSchema.safeParse(base).success).toBe(true);
    expect(curationTransferManifestSchema.safeParse({ ...base, totals: { ...base.totals, maxInputBytes: 101 } }).success).toBe(false);
    expect(curationTransferManifestSchema.safeParse({
      ...base,
      upstreamOutputCeilings: [{ ...base.upstreamOutputCeilings[0], outputs: [{ ...base.upstreamOutputCeilings[0]!.outputs[0], maxBytes: MAX_DIGEST_TRANSFER_BYTES + 1 }, base.upstreamOutputCeilings[0]!.outputs[1]] }],
    }).success).toBe(false);
  });

  it("requires bounded provider/model estimates", () => {
    expect(curationTransferEstimateSchema.safeParse({ provider: "p", model: "m", method: "host tokenizer", estimatedInputTokens: 1, estimatedOutputTokens: 1 }).success).toBe(true);
    expect(curationTransferEstimateSchema.safeParse({ provider: "p", model: "m", method: "host tokenizer", estimatedInputTokens: 0, estimatedOutputTokens: 1 }).success).toBe(false);
  });

  it("binds affected books as a subset and permits full collection connection inputs", () => {
    const fullConnectionStage = {
      ...base.stages[0],
      stage: "connections" as const,
      bookKeys: ["alpha", "beta"],
      inputArtifactKinds: ["book_map", "connection_candidates", "connection_disposition_receipt", "promotion_finalization", "source_span", "theme_documents"],
      itemCount: 2,
    };
    const manifest = {
      ...base,
      stages: [fullConnectionStage],
      totals: { knownInputBytes: 10, maxInputBytes: 100, maxInputTokens: 34, maxOutputBytes: 90, maxOutputTokens: 30 },
    };
    expect(curationTransferManifestSchema.safeParse(manifest).success).toBe(true);
    expect(curationTransferManifestSchema.safeParse({ ...base, affectedBookKeys: ["gamma"] }).success).toBe(false);
  });
});
