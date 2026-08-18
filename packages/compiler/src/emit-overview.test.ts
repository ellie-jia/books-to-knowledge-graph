import { describe, expect, it } from "vitest";
import { collectionOverviewSchema, type ViewIndex } from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "./compile-input.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { buildOverview } from "./emit-overview.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";
import { buildCanvas } from "./views/emit-canvas.js";
import { buildMethodChains } from "./views/emit-method-chain.js";
import { buildViewIndex } from "./views/emit-view-index.js";

const FIXTURE = "fixtures/ui/minimal";

async function load(): Promise<{ input: CompileInput; data: DistData; viewIndex: ViewIndex }> {
  const input = fixtureToCompileInput(await loadFixture(FIXTURE));
  const data = buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
  });
  const canvas = await buildCanvas(input, data);
  const methodChains = buildMethodChains(input, data);
  return { input, data, viewIndex: buildViewIndex(data, canvas, methodChains) };
}

/** `fixtures/ui/views` 有真实的 canvas preset（power-layers）和 method chain
    （stalemate-chain），用来验证 target 按 ViewIndex entry 类型解析，不靠字符串猜测。 */
async function loadViewsFixture(): Promise<{
  input: CompileInput;
  data: DistData;
  viewIndex: ViewIndex;
}> {
  const input = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
  const data = buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
  });
  const canvas = await buildCanvas(input, data);
  const methodChains = buildMethodChains(input, data);
  const viewIndex = buildViewIndex(data, canvas, methodChains);
  return { input, data, viewIndex };
}

describe("buildOverview", () => {
  it("satisfies its own runtime schema", async () => {
    const { input, data, viewIndex } = await load();
    expect(() => collectionOverviewSchema.parse(buildOverview(input, data, viewIndex))).not.toThrow();
  });

  it("orders connection summaries by connection key, not by perceived value", async () => {
    const { input, data, viewIndex } = await load();
    const overview = buildOverview(input, data, viewIndex);
    const keys = overview.connections.map((summary) => summary.connectionKey);
    expect(keys).toEqual(keys.slice().sort());
  });

  it("aggregates participating books and endpoint node ids from edges.json", async () => {
    const { input, data, viewIndex } = await load();
    const overview = buildOverview(input, data, viewIndex);
    expect(overview.connections.length).toBeGreaterThan(0);
    for (const summary of overview.connections) {
      expect(summary.bookKeys).toHaveLength(2);
      expect(summary.bookKeys).toEqual(summary.bookKeys.slice().sort());
      expect(summary.nodeIds).toHaveLength(2);
    }
  });

  it("projects the curation title verbatim onto every connection summary", async () => {
    const { input, data, viewIndex } = await load();
    const overview = buildOverview(input, data, viewIndex);
    const titleByKey = new Map(input.connections.connections.map((c) => [c.key, c.title]));
    for (const summary of overview.connections) {
      expect(summary.title).toBe(titleByKey.get(summary.connectionKey));
    }
  });

  it("projects a canvas target for a recommendation that resolves to a Canvas preset", async () => {
    const { input, data, viewIndex } = await loadViewsFixture();
    const target = input.connections.connections[0]!.key;
    const withRecommendation: CompileInput = {
      ...input,
      connections: {
        connections: input.connections.connections.map((connection) =>
          connection.key === target
            ? { ...connection, recommendedPresetKey: "power-layers" }
            : connection,
        ),
      },
    };
    const overview = buildOverview(withRecommendation, data, viewIndex);
    const summary = overview.connections.find((c) => c.connectionKey === target)!;
    expect(summary.target).toEqual({
      type: "canvas",
      viewKey: "knowledge-canvas",
      presetKey: "power-layers",
    });
  });

  it("projects a method-chain target for a recommendation that resolves to a MethodChain", async () => {
    const { input, data, viewIndex } = await loadViewsFixture();
    const target = input.connections.connections[0]!.key;
    const withRecommendation: CompileInput = {
      ...input,
      connections: {
        connections: input.connections.connections.map((connection) =>
          connection.key === target
            ? { ...connection, recommendedPresetKey: "stalemate-chain" }
            : connection,
        ),
      },
    };
    const overview = buildOverview(withRecommendation, data, viewIndex);
    const summary = overview.connections.find((c) => c.connectionKey === target)!;
    expect(summary.target).toEqual({
      type: "method-chain",
      viewKey: "stalemate-chain",
      presetKey: null,
    });
  });

  it("projects a null target when a connection declares no recommendation", async () => {
    const { input, data, viewIndex } = await loadViewsFixture();
    const overview = buildOverview(input, data, viewIndex);
    for (const connection of input.connections.connections) {
      expect(connection.recommendedPresetKey).toBeUndefined();
    }
    for (const summary of overview.connections) {
      expect(summary.target).toBeNull();
    }
  });

  it("still throws when recommendedPresetKey does not resolve to any ViewIndex entry", async () => {
    const { input, data, viewIndex } = await loadViewsFixture();
    const target = input.connections.connections[0]!.key;
    const bad: CompileInput = {
      ...input,
      connections: {
        connections: input.connections.connections.map((connection) =>
          connection.key === target
            ? { ...connection, recommendedPresetKey: "does-not-exist" }
            : connection,
        ),
      },
    };
    expect(() => buildOverview(bad, data, viewIndex)).toThrow(/不存在/);
  });

  it("counts theme coverage across every book in the collection", async () => {
    /** 只统计书内节点：综合节点不属于任何 Book Map 主题（P0-D2）。minimal 目前没有综合节点，
        这条公式与 data.nodes.length 在数值上等价，但后者一旦出现综合节点就会假失败。 */
    const { input, data, viewIndex } = await load();
    const overview = buildOverview(input, data, viewIndex);
    const covered = overview.themeCoverage.reduce((total, theme) => total + theme.nodeCount, 0);
    expect(covered).toBe(data.nodes.filter((node) => node.bookKey !== null).length);
  });

  it("reports an explicit empty state instead of omitting the field", async () => {
    /** 规格 §6.2：多书 Collection 没有可靠关联时显示"暂无关联"。
        缺字段和空数组在 UI 里是两回事——前者是 bug，后者是状态。 */
    const { input, data, viewIndex } = await load();
    const inputWithoutConnections: CompileInput = { ...input, connections: { connections: [] } };
    const dataWithoutCrossBookEdges = buildDistData(inputWithoutConnections, {
      localSourceFingerprints: localSourceFingerprintsFor(inputWithoutConnections),
    });
    const overview = buildOverview(inputWithoutConnections, dataWithoutCrossBookEdges, viewIndex);
    expect(overview.connections).toEqual([]);
    // 主题覆盖不依赖跨书连接，去掉 connections 之后节点总数应保持不变
    const covered = overview.themeCoverage.reduce((total, theme) => total + theme.nodeCount, 0);
    expect(covered).toBe(data.nodes.length);
  });

  it("is deterministic and canonically ordered across runs", async () => {
    const { input, data, viewIndex } = await load();
    expect(JSON.stringify(buildOverview(input, data, viewIndex))).toBe(
      JSON.stringify(buildOverview(input, data, viewIndex)),
    );
  });

  it("compiles the Agent recommendation order without reordering connections", async () => {
    const input = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
    const data = buildDistData(input, {
      localSourceFingerprints: localSourceFingerprintsFor(input),
    });
    const canvas = await buildCanvas(input, data);
    const methodChains = buildMethodChains(input, data);
    const viewIndex = buildViewIndex(data, canvas, methodChains);
    const overview = buildOverview(input, data, viewIndex);
    expect(overview.recommendedConnectionKeys).toEqual(
      input.views.overview!.recommendedConnectionKeys,
    );
    expect(overview.connections.map((item) => item.connectionKey)).toEqual(
      overview.connections.map((item) => item.connectionKey).slice().sort(),
    );
  });

  it("rejects duplicate and unknown recommendation keys", async () => {
    const { input, data, viewIndex } = await load();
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
    expect(() => buildOverview(duplicate, data, viewIndex)).toThrow(/重复/);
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
    expect(() => buildOverview(unknown, data, viewIndex)).toThrow(/不存在/);
  });
});
