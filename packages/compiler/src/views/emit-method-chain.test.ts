import { describe, expect, it } from "vitest";
import { fixtureToCompileInput } from "../compile-input.js";
import { buildDistData } from "../emit-dist-data.js";
import { loadFixture } from "../load-fixture.js";
import { localSourceFingerprintsFor } from "../local-source-fingerprints.test-support.js";
import { buildMethodChains } from "./emit-method-chain.js";

async function setup() {
  const input = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
  const data = buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
  });
  return { input, data };
}

describe("buildMethodChains", () => {
  it("resolves the curated chain to runtime node and edge ids", async () => {
    const { input, data } = await setup();
    const [chain] = buildMethodChains(input, data);
    expect(chain!.steps).toHaveLength(3);
    expect(chain!.transitions).toHaveLength(2);
    expect(chain!.phases.map((phase) => phase.nodeIds.length)).toEqual([2, 1]);
    expect(chain!.branches).toHaveLength(1);
    expect(chain!.branches[0]!.nodeIds).toHaveLength(3);
    expect(chain!.branches[0]!.edgeIds).toHaveLength(2);
    expect(chain).not.toHaveProperty("positions");
  });

  it("rejects a main sequence that disagrees with its transitions", async () => {
    const { input, data } = await setup();
    const chain = input.views.methodChains[0]!;
    const invalid = {
      ...input,
      views: {
        ...input.views,
        methodChains: [{
          ...chain,
          steps: [chain.steps[0]!, chain.steps[2]!, chain.steps[1]!],
        }],
      },
    };
    expect(() => buildMethodChains(invalid, data)).toThrow(/主链顺序/);
  });

  it("rejects duplicate steps", async () => {
    const { input, data } = await setup();
    const chain = input.views.methodChains[0]!;
    const invalid = {
      ...input,
      views: {
        ...input.views,
        methodChains: [{
          ...chain,
          steps: [chain.steps[0]!, chain.steps[0]!, chain.steps[2]!],
        }],
      },
    };
    expect(() => buildMethodChains(invalid, data)).toThrow(/步骤.*重复/);
  });
});
