import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../../fixtures/p1c/non-negotiation/", import.meta.url));

describe("P1-C non-negotiation corpus invariants", () => {
  it("contains only structural/evidence invariants, not golden Agent prose", async () => {
    const invariants = JSON.parse(await readFile(`${root}/expected-invariants.json`, "utf8")) as Record<string, unknown>;
    expect(invariants).toMatchObject({ unorderedPairCount: 1 });
    expect(invariants).not.toHaveProperty("expectedNodes");
    expect(invariants).not.toHaveProperty("expectedEdges");
    expect(invariants).not.toHaveProperty("expectedProse");
    expect(invariants).not.toHaveProperty("promotionDecisions");
    const sourceText = `${await readFile(`${root}/urban-balcony-gardening.json`, "utf8")}\n${await readFile(`${root}/soil-ecosystems.json`, "utf8")}`;
    for (const term of invariants.forbiddenTerms as string[]) expect(sourceText.toLowerCase()).not.toContain(term.toLowerCase());
  });
});
