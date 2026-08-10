import { describe, expect, it } from "vitest";
import { buildCurationDescriptor, buildCurationLock, descriptorFingerprint } from "./descriptor.js";
import type { CollectionCuration } from "@bkg/schema";

const collection: CollectionCuration = {
  id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a", name: "Fixture", description: "Generic fixture", skill_name: "fixture", slug: "fixture", contentLocale: "en-US", bookKeys: ["alpha"], sourceInputs: ["books"], skillOutputPath: ".agents/skills/fixture/", purpose: "synthesis", depth: "study", curationProfile: "quick", defaultCanvasPresetKey: "full-graph", releasePolicy: { minNodeCount: 1, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 1 },
};

describe("curation descriptor", () => {
  it("binds Collection identity, profile, contract and Skill tree", () => {
    const descriptor = buildCurationDescriptor({ workspaceRoot: process.cwd(), collection, routeKey: "fixture-collection--f00001" });
    expect(descriptor.profile).toBe("quick");
    expect(descriptor.agentSkill.name).toBe("curate-book-collection");
    expect(descriptor.fingerprint).toBe(descriptorFingerprint(descriptor));
    expect(buildCurationLock(descriptor).promotionCommitments).toEqual([]);
  });
});

