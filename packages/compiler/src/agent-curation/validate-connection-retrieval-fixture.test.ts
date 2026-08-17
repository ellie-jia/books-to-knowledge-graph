import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  connectionRetrievalFixtureContentHash,
  connectionRetrievalFixtureInputHash,
  connectionRetrievalFixtureOutputHash,
  ConnectionRetrievalFixtureValidationError,
  FROZEN_CONNECTION_RETRIEVAL_FIXTURE_HASH,
  validateConnectionRetrievalFixture,
} from "./validate-connection-retrieval-fixture.js";

const FIXTURE_URL = new URL("../../../../fixtures/p1c/connection-retrieval-golden.json", import.meta.url);

async function readGolden(): Promise<unknown> {
  return JSON.parse(await readFile(FIXTURE_URL, "utf8")) as unknown;
}

describe("connection retrieval golden fixture validator", () => {
  it("validates and freezes the checked-in fixture hashes", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    expect(fixture.fixtureVersion).toBe("1.0.1");
    expect(fixture.contractVersion).toBe("2.0.0");
    expect(fixture.inputHash).toBe(connectionRetrievalFixtureInputHash(fixture));
    expect(fixture.outputHash).toBe(connectionRetrievalFixtureOutputHash(fixture));
    expect(fixture.fixtureHash).toBe(connectionRetrievalFixtureContentHash(fixture));
    expect(fixture.fixtureHash).toBe(FROZEN_CONNECTION_RETRIEVAL_FIXTURE_HASH);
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

  it("rejects a tampered policy even when the tamperer recomputes fixtureHash", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    const changed = structuredClone(fixture);
    changed.policy.statement = "Any fixture change requires an explicit fixtureVersion bump and human review after merge.";
    changed.fixtureHash = connectionRetrievalFixtureContentHash(changed);
    expect(() => validateConnectionRetrievalFixture(changed)).toThrow(/frozen identity/i);
  });

  it("rejects a version drift even when the tamperer recomputes fixtureHash", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    const changed = structuredClone(fixture);
    changed.fixtureVersion = "1.0.2";
    changed.fixtureHash = connectionRetrievalFixtureContentHash(changed);
    expect(() => validateConnectionRetrievalFixture(changed)).toThrow(/fixtureVersion/);
  });

  it("rejects duplicate refs before hash validation", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    const changed = structuredClone(fixture);
    changed.cases[1]!.left = structuredClone(changed.cases[0]!.left);
    expect(() => validateConnectionRetrievalFixture(changed)).toThrow(/重复|duplicate/i);
  });

  it("rejects reserved collection scope in book and source payloads", async () => {
    const fixture = validateConnectionRetrievalFixture(await readGolden());
    const collectionBook = structuredClone(fixture);
    collectionBook.books[0] = "collection";
    expect(() => validateConnectionRetrievalFixture(collectionBook)).toThrow(/collection|保留 scope/i);

    const collectionTheme = structuredClone(fixture);
    collectionTheme.cases[0]!.left.themeRef.bookKey = "collection";
    expect(() => validateConnectionRetrievalFixture(collectionTheme)).toThrow(/collection|保留 scope/i);

    const collectionEvidence = structuredClone(fixture);
    collectionEvidence.cases[0]!.left.evidenceRef = "collection/source";
    expect(() => validateConnectionRetrievalFixture(collectionEvidence)).toThrow(/collection|保留 scope/i);
  });
});
