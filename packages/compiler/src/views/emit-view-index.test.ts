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
  return { input, canvas, methodChains };
}

describe("buildViewIndex", () => {
  it("indexes every canvas preset and method chain", async () => {
    const { input, canvas, methodChains } = await setup();
    const index = buildViewIndex(input, canvas, methodChains);
    expect(index.entries).toHaveLength(canvas.presets.length + methodChains.length);
    expect(index.entries.filter((entry) => entry.type === "method-chain").every(
      (entry) => !entry.quickAccess,
    )).toBe(true);
  });

  it("rejects a method chain key that collides with a canvas preset", async () => {
    const { input, canvas, methodChains } = await setup();
    const collision = [{ ...methodChains[0]!, key: canvas.presets[0]!.key }];
    expect(() => buildViewIndex(input, canvas, collision)).toThrow(/展示 key 重复/);
  });
});
