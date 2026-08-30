import { describe, expect, it } from "vitest";
import { operationLivenessSchema, type OperationLiveness } from "../workflow/operation-liveness.js";
import {
  BuildRetentionError,
  computeRetentionRoots,
  selectPrunableBuilds,
  type BuildRetentionCandidate,
  type RetainedBuildDescriptor,
} from "./retention.js";

const NOW = () => new Date("2026-08-30T00:00:00Z");

function build(overrides: Partial<RetainedBuildDescriptor> = {}): RetainedBuildDescriptor {
  return {
    collectionId: "collection-a",
    buildId: "build_a",
    packageIds: [],
    bookKnowledgeIds: [],
    collectionSynthesisIds: [],
    ...overrides,
  };
}

function operation(overrides: Partial<OperationLiveness> = {}): OperationLiveness {
  return operationLivenessSchema.parse({
    operationId: "op_1",
    workflowStatus: "needs_input",
    disposition: "active",
    leaseExpiresAt: null,
    updatedAt: "2026-08-30T00:00:00Z",
    ...overrides,
  });
}

describe("computeRetentionRoots", () => {
  it("unions every retained build's referenced ids across the whole set", () => {
    const roots = computeRetentionRoots(
      [
        build({ buildId: "build_a", packageIds: ["pkg_1"], bookKnowledgeIds: ["bk_1"], collectionSynthesisIds: ["cs_1"] }),
        build({ buildId: "build_b", packageIds: ["pkg_2"], bookKnowledgeIds: ["bk_2"], collectionSynthesisIds: [] }),
      ],
      [],
      NOW,
    );
    expect(roots.buildIds).toEqual(new Set(["build_a", "build_b"]));
    expect(roots.packageIds).toEqual(new Set(["pkg_1", "pkg_2"]));
    expect(roots.bookKnowledgeIds).toEqual(new Set(["bk_1", "bk_2"]));
    expect(roots.collectionSynthesisIds).toEqual(new Set(["cs_1"]));
  });

  it("a legacy build contributes only its buildId — empty knowledge/synthesis arrays are valid", () => {
    const roots = computeRetentionRoots([build({ buildId: "legacy_build" })], [], NOW);
    expect(roots.buildIds.has("legacy_build")).toBe(true);
    expect(roots.bookKnowledgeIds.size).toBe(0);
    expect(roots.collectionSynthesisIds.size).toBe(0);
  });

  it("only includes an operation's id when isLiveOperation says it is currently live", () => {
    const roots = computeRetentionRoots(
      [],
      [
        operation({ operationId: "op_waiting", workflowStatus: "needs_input" }),
        operation({ operationId: "op_done", workflowStatus: "completed" }),
      ],
      NOW,
    );
    expect(roots.liveOperationIds).toEqual(new Set(["op_waiting"]));
  });
});

describe("selectPrunableBuilds", () => {
  const candidates: BuildRetentionCandidate[] = [
    { collectionId: "c1", buildId: "build_current", isCurrent: true },
    { collectionId: "c1", buildId: "build_old", isCurrent: false },
    { collectionId: "c1", buildId: "build_pinned", isCurrent: false },
    { collectionId: "c1", buildId: "build_in_progress", isCurrent: false },
  ];

  it("defaults to pruning nothing when no build is explicitly requested", () => {
    expect(selectPrunableBuilds(candidates, new Set())).toEqual([]);
  });

  it("prunes only an explicitly requested, unprotected build", () => {
    expect(selectPrunableBuilds(candidates, new Set(["build_old"]))).toEqual(["build_old"]);
  });

  it("refuses to prune the current build even when explicitly requested", () => {
    expect(() => selectPrunableBuilds(candidates, new Set(["build_current"]))).toThrow(BuildRetentionError);
  });

  it("refuses to prune a pinned build even when explicitly requested", () => {
    expect(() =>
      selectPrunableBuilds(candidates, new Set(["build_pinned"]), new Set(["build_pinned"])),
    ).toThrow(BuildRetentionError);
  });

  it("refuses to prune a build a live operation is still targeting", () => {
    expect(() =>
      selectPrunableBuilds(candidates, new Set(["build_in_progress"]), new Set(), new Set(["build_in_progress"])),
    ).toThrow(BuildRetentionError);
  });
});
