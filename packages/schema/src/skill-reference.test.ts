import { describe, expect, it } from "vitest";
import { skillReferenceIndexSchema } from "./skill-reference.js";

const validEntry = {
  sourceKey: "fixture-alpha/deadlock-peripheral-issues",
  bookKey: "fixture-alpha",
  bookTitle: "Fixture Alpha",
  chapterKey: "ch01",
  chapterTitle: "僵局",
  chapterOrder: 1,
  anchorIds: ["pa_alpha01", "pa_alpha02"],
  quote: "当主要议题无法推进时，先转向外围议题。",
  localSourceFingerprint: "lsrc_7f21a9",
  portableQuotePath: "references/books/fixture-alpha/deadlock-peripheral-issues.md",
  webPath: "/collections/fixture-collection--a13f2c/sources?book=fixture-alpha&chapter=ch01&source=fixture-alpha%2Fdeadlock-peripheral-issues",
  resolver: {
    command: "npm",
    args: ["run", "compile", "--", "resolve", "--collection", "019c1e7a-4db2-7a68-bc37-12825b7b3c9a", "--source", "fixture-alpha/deadlock-peripheral-issues", "--context", "span", "--json"],
  },
};

const validIndex = {
  schemaVersion: 2 as const,
  collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  references: {
    "fixture-alpha/deadlock-peripheral-issues": validEntry,
  },
};

describe("skillReferenceIndexSchema", () => {
  it("accepts a v2 index with Web and resolver locators", () => {
    expect(skillReferenceIndexSchema.parse(validIndex)).toBeTruthy();
  });

  it("rejects the v1 index contract", () => {
    expect(skillReferenceIndexSchema.safeParse({ ...validIndex, schemaVersion: 1 }).success).toBe(false);
  });

  it("rejects a localPath field on an entry", () => {
    const bad = {
      ...validIndex,
      references: {
        "fixture-alpha/deadlock-peripheral-issues": {
          ...validEntry,
          localPath: "/Users/me/books/fixture-alpha.epub",
        },
      },
    };
    expect(skillReferenceIndexSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a map key that doesn't match entry.sourceKey", () => {
    const bad = {
      ...validIndex,
      references: {
        "mismatched-key": validEntry,
      },
    };
    expect(skillReferenceIndexSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a quote longer than 150 graphemes", () => {
    const bad = {
      ...validIndex,
      references: {
        "fixture-alpha/deadlock-peripheral-issues": {
          ...validEntry,
          quote: "字".repeat(151),
        },
      },
    };
    expect(skillReferenceIndexSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unsafe portable path and malformed Web route", () => {
    expect(skillReferenceIndexSchema.safeParse({ ...validIndex, references: { [validEntry.sourceKey]: { ...validEntry, portableQuotePath: "references/books/../secret.md" } } }).success).toBe(false);
    expect(skillReferenceIndexSchema.safeParse({ ...validIndex, references: { [validEntry.sourceKey]: { ...validEntry, webPath: "https://example.com" } } }).success).toBe(false);
  });
});
