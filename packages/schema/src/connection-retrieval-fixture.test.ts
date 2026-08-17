import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { connectionRetrievalFixtureSchema } from "./connection-retrieval-fixture.js";

const golden = JSON.parse(readFileSync("fixtures/p1c/connection-retrieval-golden.json", "utf8")) as Record<string, unknown>;

describe("connection retrieval golden fixture schema", () => {
  it("requires all three retrieval labels, human rationales, and two-sided evidence", () => {
    const parsed = connectionRetrievalFixtureSchema.parse(golden);
    expect(parsed.cases.map((entry) => entry.kind)).toEqual([
      "positive_similar_wording",
      "positive_different_wording",
      "hard_negative",
    ]);
    expect(parsed.cases.every((entry) => entry.humanRationale.length >= 10)).toBe(true);
    expect(parsed.cases.every((entry) => entry.left.evidenceRef && entry.right.evidenceRef)).toBe(true);
    expect(parsed.policy).toMatchObject({
      updateMode: "explicit_version_bump_and_human_review",
      requiresExplicitVersionBump: true,
      requiresHumanReview: true,
      versionField: "fixtureVersion",
      referenceUniqueness: "global",
    });
  });

  it("rejects a one-sided or cross-book evidence reference", () => {
    const cases = golden.cases as Array<Record<string, unknown>>;
    const first = cases[0]!;
    const left = first.left as Record<string, unknown>;
    expect(connectionRetrievalFixtureSchema.safeParse({
      ...golden,
      cases: [{ ...first, left: { ...left, evidenceRef: "soil-ecosystems/foreign-source" } }, ...cases.slice(1)],
    }).success).toBe(false);
  });

  it("rejects a hard negative relabeled as positive", () => {
    const cases = golden.cases as Array<Record<string, unknown>>;
    expect(connectionRetrievalFixtureSchema.safeParse({
      ...golden,
      cases: [...cases.slice(0, 2), { ...cases[2], expected: "positive" }],
    }).success).toBe(false);
  });

  it("rejects a policy that permits silent fixture edits", () => {
    const policy = golden.policy as Record<string, unknown>;
    expect(connectionRetrievalFixtureSchema.safeParse({
      ...golden,
      policy: { ...policy, requiresExplicitVersionBump: false },
    }).success).toBe(false);
  });

  it("rejects duplicate scoped theme and evidence refs across cases under global policy", () => {
    const cases = golden.cases as Array<Record<string, unknown>>;
    const first = cases[0]!;
    const parsed = connectionRetrievalFixtureSchema.safeParse({
      ...golden,
      cases: [...cases, { ...first, caseId: "duplicate-cross-case" }],
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.map((issue) => issue.message)).toEqual(expect.arrayContaining([
      expect.stringContaining("themeRef 重复"),
      expect.stringContaining("evidenceRef 重复"),
    ]));
  });

  it("rejects duplicate refs within a single case", () => {
    const cases = golden.cases as Array<Record<string, unknown>>;
    const first = cases[0]!;
    const left = first.left as Record<string, unknown>;
    expect(connectionRetrievalFixtureSchema.safeParse({
      ...golden,
      cases: [{ ...first, right: left }, ...cases.slice(1)],
    }).success).toBe(false);
  });

  it("rejects reserved collection scope in books, theme bookKeys, and evidence refs", () => {
    const cases = golden.cases as Array<Record<string, unknown>>;
    const first = cases[0]!;
    const left = first.left as Record<string, unknown>;
    const themeRef = left.themeRef as Record<string, unknown>;
    expect(connectionRetrievalFixtureSchema.safeParse({ ...golden, books: ["collection", "soil-ecosystems"] }).success).toBe(false);
    expect(connectionRetrievalFixtureSchema.safeParse({
      ...golden,
      cases: [{ ...first, left: { ...left, themeRef: { ...themeRef, bookKey: "collection" } } }, ...cases.slice(1)],
    }).success).toBe(false);
    expect(connectionRetrievalFixtureSchema.safeParse({
      ...golden,
      cases: [{ ...first, left: { ...left, evidenceRef: "collection/source" } }, ...cases.slice(1)],
    }).success).toBe(false);
  });
});
