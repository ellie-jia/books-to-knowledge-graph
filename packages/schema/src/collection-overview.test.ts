import { describe, expect, it } from "vitest";
import { collectionOverviewSchema, connectionPresentationTargetSchema } from "./collection-overview.js";

const canvasTarget = {
  type: "canvas" as const,
  viewKey: "knowledge-canvas" as const,
  presetKey: "stalemate-process-bridge",
};

const methodChainTarget = {
  type: "method-chain" as const,
  viewKey: "stalemate-to-audience",
  presetKey: null,
};

const overview = {
  schemaVersion: 2,
  routeKey: "negotiation-strategy--a13f2c",
  themeCoverage: [
    {
      bookKey: "advantage",
      key: "opening-moves",
      title: "开局定价策略",
      summary: "这个主题说明开局报价如何影响后续议价空间。它帮助谈判者把首次动作放进可解释的策略框架。",
      nodeCount: 2,
      nodeIds: ["n_aaaaaa", "n_bbbbbb"],
    },
  ],
  connections: [
    {
      connectionKey: "stalemate-momentum-and-process-control",
      edgeId: "e_abcdef",
      title: "困境破局的具体抓手",
      type: "complementary_combination",
      explanation: "占位说明，用于验证 Schema 结构。",
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_aaaaaa", "n_cccccc"],
      target: canvasTarget,
    },
  ],
  recommendedConnectionKeys: ["stalemate-momentum-and-process-control"],
};

describe("connectionPresentationTargetSchema", () => {
  it("accepts a canvas target", () => {
    expect(connectionPresentationTargetSchema.parse(canvasTarget)).toBeTruthy();
  });

  it("accepts a method-chain target with a null presetKey", () => {
    expect(connectionPresentationTargetSchema.parse(methodChainTarget)).toBeTruthy();
  });

  it("rejects a canvas target with a viewKey other than knowledge-canvas", () => {
    const bad = { ...canvasTarget, viewKey: "something-else" };
    expect(connectionPresentationTargetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a canvas target with a null presetKey", () => {
    const bad = { ...canvasTarget, presetKey: null };
    expect(connectionPresentationTargetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a method-chain target with a non-null presetKey", () => {
    const bad = { ...methodChainTarget, presetKey: "should-not-exist" };
    expect(connectionPresentationTargetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unknown type discriminator", () => {
    expect(
      connectionPresentationTargetSchema.safeParse({
        type: "book-map",
        viewKey: "knowledge-canvas",
        presetKey: "full-graph",
      }).success,
    ).toBe(false);
  });
});

describe("collectionOverviewSchema", () => {
  it("accepts theme coverage and connection summaries", () => {
    expect(collectionOverviewSchema.parse(overview)).toBeTruthy();
  });

  it("rejects a legacy overview schemaVersion 1 document", () => {
    expect(collectionOverviewSchema.safeParse({ ...overview, schemaVersion: 1 }).success).toBe(false);
  });

  it("carries recommendation keys separately from the canonical connection list", () => {
    expect(collectionOverviewSchema.parse(overview).recommendedConnectionKeys).toEqual([
      "stalemate-momentum-and-process-control",
    ]);
  });

  it("requires coverage counts to be consistent with the node id list", () => {
    const bad = {
      ...overview,
      themeCoverage: [{ ...overview.themeCoverage[0]!, nodeCount: 99 }],
    };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
  });

  it("requires connection summaries to name exactly two books", () => {
    const bad = {
      ...overview,
      connections: [{ ...overview.connections[0]!, bookKeys: ["advantage"] }],
    };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts an explicit empty connections list", () => {
    const empty = { ...overview, connections: [], recommendedConnectionKeys: [] };
    expect(collectionOverviewSchema.parse(empty)).toBeTruthy();
  });

  it("requires a non-empty title", () => {
    const bad = { ...overview, connections: [{ ...overview.connections[0]!, title: "" }] };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts a method-chain target", () => {
    const value = {
      ...overview,
      connections: [{ ...overview.connections[0]!, target: methodChainTarget }],
    };
    expect(collectionOverviewSchema.parse(value)).toBeTruthy();
  });

  it("accepts a null target when no recommendation resolved", () => {
    const value = {
      ...overview,
      connections: [{ ...overview.connections[0]!, target: null }],
    };
    expect(collectionOverviewSchema.parse(value)).toBeTruthy();
  });

  it("requires the target field to be present (not omitted)", () => {
    const { target: _omitted, ...withoutTarget } = overview.connections[0]!;
    const bad = { ...overview, connections: [withoutTarget] };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a structural relation type on a cross-book connection", () => {
    const bad = {
      ...overview,
      connections: [{ ...overview.connections[0]!, type: "followed_by" }],
    };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects unknown extra fields on a connection entry", () => {
    const bad = {
      ...overview,
      connections: [{ ...overview.connections[0]!, recommendedPresetKey: "full-graph" }],
    };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
  });
});
