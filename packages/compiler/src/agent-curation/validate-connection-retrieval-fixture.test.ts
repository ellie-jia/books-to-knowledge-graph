import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  connectionRetrievalFixtureContentHash,
  connectionRetrievalFixtureInputHash,
  connectionRetrievalFixtureOutputHash,
  ConnectionRetrievalFixtureValidationError,
  validateConnectionRetrievalFixture,
} from "./validate-connection-retrieval-fixture.js";

const FIXTURE_URL = new URL("../../../../fixtures/p1c/connection-retrieval-golden.json", import.meta.url);
const FROZEN_FIXTURE_HASH = "sha256:91bba6584e6cbd77e744f7ef0b0bce7d56df415ba19ee70740b085b7b1fdbf41";

async function readGolden(): Promise<unknown> {
  return JSON.parse(await readFile(FIXTURE_URL, "utf8")) as unknown;
}

describe("connection retrieval golden fixture validator", () => {
  it("validates and freezes the checked-in fixture hashes", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    expect(fixture.fixtureVersion).toBe("1.0.0");
    expect(fixture.contractVersion).toBe("2.0.0");
    expect(fixture.inputHash).toBe(connectionRetrievalFixtureInputHash(fixture));
    expect(fixture.outputHash).toBe(connectionRetrievalFixtureOutputHash(fixture));
    expect(fixture.fixtureHash).toBe(connectionRetrievalFixtureContentHash(fixture));
    expect(fixture.fixtureHash).toBe(FROZEN_FIXTURE_HASH);
  });

  it("rejects changed case inputs unless their declared hashes are regenerated", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    const changed = structuredClone(fixture);
    changed.cases[0]!.left.themeRef.themeKey = "changed-theme";
    expect(() => validateConnectionRetrievalFixture(changed)).toThrow(ConnectionRetrievalFixtureValidationError);
    expect(() => validateConnectionRetrievalFixture(changed)).toThrow(/inputHash/);
  });

  it("rejects changed expected labels and stale fixture content hash", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    const changed = structuredClone(fixture);
    changed.cases[0]!.kind = "positive_different_wording";
    changed.cases[1]!.kind = "positive_similar_wording";
    expect(() => validateConnectionRetrievalFixture(changed)).toThrow(/outputHash/);
  });

  it("rejects a changed policy statement with a stale fixture hash", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    const changed = structuredClone(fixture);
    changed.policy.statement = "The policy text changed without a version bump or review.";
    expect(() => validateConnectionRetrievalFixture(changed)).toThrow(/fixtureHash/);
  });
});
