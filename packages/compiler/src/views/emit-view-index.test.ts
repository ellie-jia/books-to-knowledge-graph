import { describe, expect, it } from "vitest";
import { fixtureToCompileInput } from "../compile-input.js";
import { buildDistData } from "../emit-dist-data.js";
import { loadFixture } from "../load-fixture.js";
import { localSourceFingerprintsFor } from "../local-source-fingerprints.test-support.js";
import { buildCanvas } from "./emit-canvas.js";
import { buildMethodChains } from "./emit-method-chain.js";
import { buildViewIndex } from "./emit-view-index.js";

async function setup() {
  const input = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
  const data = buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
  });
  const canvas = await buildCanvas(input, data);
  const methodChains = buildMethodChains(input, data);
  return { input, data, canvas, methodChains };
}

describe("buildViewIndex", () => {
  it("indexes every canvas preset and method chain", async () => {
    const { data, canvas, methodChains } = await setup();
    const index = buildViewIndex(data, canvas, methodChains);
    expect(index.entries).toHaveLength(canvas.presets.length + methodChains.length);
    expect(index.entries.filter((entry) => entry.type === "method-chain").every(
      (entry) => !entry.quickAccess,
    )).toBe(true);
    expect(index.totalNodeCount).toBe(data.nodes.length);
    expect(index.books.map((book) => book.displayIndex)).toEqual([1, 2]);
    const preset = canvas.presets.find((entry) => entry.kind !== "full-graph")!;
    const question = index.entries.find((entry) => entry.presetKey === preset.key)!;
    expect(question.nodeIds).toEqual(Object.keys(preset.positions).sort());
    expect(question.nodeCount).toBe(question.nodeIds.length);
    expect(question.conclusion).toBe(preset.guide!.conclusion);
    expect(question.reason).toBe(preset.reason);
    expect(question.bookKeys).toEqual([...question.bookKeys].sort());
    for (const entry of index.entries) {
      expect(entry.nodeCount).toBe(entry.nodeIds.length);
      expect(entry.relationTypes).toEqual([...new Set(entry.relationTypes)].sort());
    }
    expect(index.entries.filter((entry) => entry.type === "method-chain").every(
      (entry) => entry.reason.length > 0 && entry.conclusion !== null,
    )).toBe(true);

    const branchedChain = methodChains.find((chain) => chain.branches.length > 0)!;
    const branchedEntry = index.entries.find((entry) => entry.viewKey === branchedChain.key)!;
    expect(branchedEntry.nodeIds).toEqual(expect.arrayContaining([
      ...branchedChain.steps.map((step) => step.nodeId),
      ...branchedChain.branches.flatMap((branch) => branch.nodeIds),
    ]));
    const branchedEdgeIds = [
      ...branchedChain.transitions.map((transition) => transition.edgeId),
      ...branchedChain.branches.flatMap((branch) => branch.edgeIds),
    ];
    expect(branchedEntry.relationTypes).toEqual(
      expect.arrayContaining(branchedEdgeIds.map((edgeId) => data.edges.find((edge) => edge.id === edgeId)!.type)),
    );

    const fitSubsetCanvas = {
      ...canvas,
      presets: canvas.presets.map((candidate) =>
        candidate.key === preset.key
          ? { ...candidate, fitNodeIds: candidate.fitNodeIds.slice(0, 1) }
          : candidate,
      ),
    };
    const fitSubsetIndex = buildViewIndex(data, fitSubsetCanvas, methodChains);
    const fitSubsetEntry = fitSubsetIndex.entries.find((entry) => entry.presetKey === preset.key)!;
    expect(fitSubsetEntry.nodeIds).toEqual(Object.keys(
      canvas.presets.find((candidate) => candidate.key === preset.key)!.positions,
    ).sort());
  });

  it("rejects a method chain key that collides with a canvas preset", async () => {
    const { data, canvas, methodChains } = await setup();
    const collision = [{ ...methodChains[0]!, key: canvas.presets[0]!.key }];
    expect(() => buildViewIndex(data, canvas, collision)).toThrow(/展示 key 重复/);
  });
});
