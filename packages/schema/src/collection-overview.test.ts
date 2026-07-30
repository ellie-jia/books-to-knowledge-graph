import { describe, expect, it } from "vitest";
import { collectionOverviewSchema } from "./collection-overview.js";

const overview = {
  schemaVersion: 1,
  routeKey: "negotiation-strategy--a13f2c",
  themeCoverage: [
    {
      bookKey: "advantage",
      key: "opening-moves",
      title: "开局定价策略",
      nodeCount: 2,
      nodeIds: ["n_aaaaaa", "n_bbbbbb"],
    },
  ],
  connections: [
    {
      connectionKey: "stalemate-momentum-and-process-control",
      edgeId: "e_abcdef",
      type: "complementary_combination",
      explanation: "占位说明，用于验证 Schema 结构。",
      bookKeys: ["advantage", "harvard"],
      nodeIds: ["n_aaaaaa", "n_cccccc"],
    },
  ],
};

describe("collectionOverviewSchema", () => {
  it("accepts theme coverage and connection summaries", () => {
    expect(collectionOverviewSchema.parse(overview)).toBeTruthy();
  });

  it("has no recommendation field — ordering is a D2 concern", () => {
    /** 决定三：现在写一个必然被 D2 推翻的字段，只会让 E1 先写一遍分支再删掉。 */
    const bad = { ...overview, recommendedConnectionKeys: ["x"] };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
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
    const empty = { ...overview, connections: [] };
    expect(collectionOverviewSchema.parse(empty)).toBeTruthy();
  });
});
