import { describe, expect, it } from "vitest";
import { guideRecurationAuthoritySnapshotInputSchema, guideRecurationAuthoritySnapshotSchema } from "./guide-recuration-authority-snapshot.js";

const hash = `sha256:${"a".repeat(64)}`;

const input = {
  schemaVersion: 1,
  runId: `run_${"b".repeat(32)}`,
  collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  routeKey: "negotiation-strategy--a13f2c",
  identity: {
    collectionName: "谈判策略",
    purpose: "synthesis",
    depth: "study",
    skillName: "negotiation-strategy",
    skillOutputPath: "dist/skills/negotiation-strategy--a13f2c",
    bookKeys: ["advantage", "harvard"],
  },
  authorityInventoryHash: hash,
  collectionTreeHash: hash,
  compiledCollectionHash: null,
  skillTargetHash: null,
  sourceManifestHash: hash,
  collectionFiles: [
    { relativePath: "collections/negotiation-strategy--a13f2c/collection.yaml", sha256: hash },
    { relativePath: "collections/negotiation-strategy--a13f2c/views/example.yaml", sha256: hash },
  ],
  viewFiles: [
    { relativePath: "collections/negotiation-strategy--a13f2c/views/example.yaml", sha256: hash, contentsUtf8: "type: canvas-preset\n" },
  ],
};

describe("guide recuration authority snapshot", () => {
  it("accepts a sorted, self-consistent snapshot input", () => {
    expect(guideRecurationAuthoritySnapshotInputSchema.parse(input)).toEqual(input);
  });

  it("requires the persisted snapshot hash and matching view inventory", () => {
    expect(guideRecurationAuthoritySnapshotSchema.safeParse({ ...input, snapshotHash: hash }).success).toBe(true);
    expect(
      guideRecurationAuthoritySnapshotInputSchema.safeParse({
        ...input,
        viewFiles: [{ ...input.viewFiles[0]!, relativePath: "collections/negotiation-strategy--a13f2c/views/missing.yaml" }],
      }).success,
    ).toBe(false);
  });
});
