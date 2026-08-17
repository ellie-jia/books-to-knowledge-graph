import { describe, expect, it } from "vitest";
import { curationDescriptorSchema, curationLockSchema } from "./curation-descriptor.js";

const dependencyScopes = {
  curationProfile: ["book-maps", "connections", "guides", "presentations", "quality-review"],
  chapterDigest: ["book-maps", "chapter-digests", "connections", "guides", "presentations", "quality-review"],
  bookMap: ["book-maps", "connections", "guides", "presentations", "quality-review"],
  connections: ["connections", "guides", "presentations", "quality-review"],
  presentations: ["guides", "presentations", "quality-review"],
  viewGuide: ["guides", "quality-review"],
  qualityReview: ["quality-review"],
} as const;

const descriptor = {
  schemaVersion: 1,
  collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  routeKey: "fixture-collection--f00001",
  profile: "standard",
  agentSkill: {
    name: "curate-book-collection",
    skillVersion: "1.0.0",
    treeHash: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  },
  contracts: {
    curationProfile: "2.0.0",
    chapterDigest: "1.0.0",
    bookMap: "1.0.0",
    connections: "2.0.0",
    presentations: "1.0.0",
    viewGuide: "1.0.0",
    qualityReview: "2.0.0",
  },
  promptVersions: {
    chapterDigest: "1.0.0",
    bookMap: "1.0.0",
    connections: "2.0.0",
    presentations: "1.0.0",
    viewGuide: "1.0.0",
    qualityReview: "2.0.0",
  },
  dependencyScopes,
  fingerprint: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
};

describe("curationDescriptorSchema", () => {
  it("accepts the strict canonical descriptor shape", () => {
    expect(curationDescriptorSchema.safeParse(descriptor).success).toBe(true);
  });

  it("rejects prompt bodies, paths and unknown fields", () => {
    expect(curationDescriptorSchema.safeParse({ ...descriptor, promptBody: "no" }).success).toBe(false);
    expect(curationDescriptorSchema.safeParse({ ...descriptor, routeKey: "/tmp/route" }).success).toBe(false);
    expect(curationDescriptorSchema.safeParse({ ...descriptor, machinePath: "/tmp" }).success).toBe(false);
  });

  it("requires sorted unique promotion commitments", () => {
    const valid = { schemaVersion: 1, descriptor, promotionCommitments: [] };
    expect(curationLockSchema.safeParse(valid).success).toBe(true);
    const commitment = {
      bookKey: "fixture-alpha",
      assessmentSetHash: descriptor.fingerprint,
      finalizationReceiptHash: descriptor.fingerprint,
      bookMapHash: descriptor.fingerprint,
      digestSetHash: descriptor.fingerprint,
    };
    expect(curationLockSchema.safeParse({ ...valid, promotionCommitments: [commitment, commitment] }).success).toBe(false);
    expect(curationLockSchema.safeParse({ ...valid, promotionCommitments: [{ ...commitment, bookKey: "fixture-beta" }, commitment] }).success).toBe(false);
  });
});
