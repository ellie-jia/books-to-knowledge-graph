import { describe, expect, it } from "vitest";
import { collectionOverviewSchema } from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "./compile-input.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { buildOverview } from "./emit-overview.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";

const FIXTURE = "fixtures/ui/minimal";

async function load(): Promise<{ input: CompileInput; data: DistData }> {
  const input = fixtureToCompileInput(await loadFixture(FIXTURE));
  const data = buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
  });
  return { input, data };
}

describe("buildOverview", () => {
  it("satisfies its own runtime schema", async () => {
    const { input, data } = await load();
    expect(() => collectionOverviewSchema.parse(buildOverview(input, data))).not.toThrow();
  });

  it("orders connection summaries by connection key, not by perceived value", async () => {
    const { input, data } = await load();
    const overview = buildOverview(input, data);
    const keys = overview.connections.map((summary) => summary.connectionKey);
    expect(keys).toEqual(keys.slice().sort());
  });

  it("aggregates participating books and endpoint node ids from edges.json", async () => {
    const { input, data } = await load();
    const overview = buildOverview(input, data);
    expect(overview.connections.length).toBeGreaterThan(0);
    for (const summary of overview.connections) {
      expect(summary.bookKeys).toHaveLength(2);
      expect(summary.bookKeys).toEqual(summary.bookKeys.slice().sort());
      expect(summary.nodeIds).toHaveLength(2);
    }
  });

  it("counts theme coverage across every book in the collection", async () => {
    /** 只统计书内节点：综合节点不属于任何 Book Map 主题（P0-D2）。minimal 目前没有综合节点，
        这条公式与 data.nodes.length 在数值上等价，但后者一旦出现综合节点就会假失败。 */
    const { input, data } = await load();
    const overview = buildOverview(input, data);
    const covered = overview.themeCoverage.reduce((total, theme) => total + theme.nodeCount, 0);
    expect(covered).toBe(data.nodes.filter((node) => node.bookKey !== null).length);
  });

  it("reports an explicit empty state instead of omitting the field", async () => {
    /** 规格 §6.2：多书 Collection 没有可靠关联时显示"暂无关联"。
        缺字段和空数组在 UI 里是两回事——前者是 bug，后者是状态。 */
    const { input, data } = await load();
    const inputWithoutConnections: CompileInput = { ...input, connections: { connections: [] } };
    const dataWithoutCrossBookEdges = buildDistData(inputWithoutConnections, {
      localSourceFingerprints: localSourceFingerprintsFor(inputWithoutConnections),
    });
    const overview = buildOverview(inputWithoutConnections, dataWithoutCrossBookEdges);
    expect(overview.connections).toEqual([]);
    // 主题覆盖不依赖跨书连接，去掉 connections 之后节点总数应保持不变
    const covered = overview.themeCoverage.reduce((total, theme) => total + theme.nodeCount, 0);
    expect(covered).toBe(data.nodes.length);
  });

  it("is deterministic and canonically ordered across runs", async () => {
    const { input, data } = await load();
    expect(JSON.stringify(buildOverview(input, data))).toBe(
      JSON.stringify(buildOverview(input, data)),
    );
  });

  it("compiles the Agent recommendation order without reordering connections", async () => {
    const input = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
    const data = buildDistData(input, {
      localSourceFingerprints: localSourceFingerprintsFor(input),
    });
    const overview = buildOverview(input, data);
    expect(overview.recommendedConnectionKeys).toEqual(
      input.views.overview!.recommendedConnectionKeys,
    );
    expect(overview.connections.map((item) => item.connectionKey)).toEqual(
      overview.connections.map((item) => item.connectionKey).slice().sort(),
    );
  });

  it("rejects duplicate and unknown recommendation keys", async () => {
    const { input, data } = await load();
    const connectionKey = input.connections.connections[0]!.key;
    const duplicate = {
      ...input,
      views: {
        ...input.views,
        overview: {
          type: "overview" as const,
          recommendedConnectionKeys: [connectionKey, connectionKey],
        },
      },
    };
    expect(() => buildOverview(duplicate, data)).toThrow(/重复/);
    const unknown = {
      ...input,
      views: {
        ...input.views,
        overview: {
          type: "overview" as const,
          recommendedConnectionKeys: ["missing-connection"],
        },
      },
    };
    expect(() => buildOverview(unknown, data)).toThrow(/不存在/);
  });
});
