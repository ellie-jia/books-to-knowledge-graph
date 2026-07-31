import { describe, expect, it } from "vitest";
import { countGraphemes } from "./graphemes.js";
import {
  portableExcerptBookRegistrySchema,
  portableExcerptRegistryEntrySchema,
  portableExcerptRegistrySchema,
  PORTABLE_EXCERPT_REGISTRY_SCHEMA_VERSION,
} from "./excerpt-registry.js";

const quote = "外围问题先行推进。";

const validEntry = {
  excerptKey: "ex_1a2b3c4d5e6f",
  sourceKeys: ["fixture-alpha/deadlock-peripheral-issues"],
  bookKey: "fixture-alpha",
  anchorIds: ["pa_alpha01"],
  normalizedTextHash: `sha256:${"a".repeat(64)}`,
  meteringQuote: quote,
  graphemeCount: countGraphemes(quote),
  usedBy: ["fixture-alpha/suspend-core-dispute"],
};

describe("portableExcerptRegistryEntrySchema", () => {
  it("accepts an entry reused by two distinct consumers of the same canonical quote", () => {
    const entry = {
      ...validEntry,
      usedBy: ["fixture-alpha/suspend-core-dispute", "fixture-alpha/reframe-as-interest"],
    };
    expect(portableExcerptRegistryEntrySchema.safeParse(entry).success).toBe(true);
  });

  it("rejects a graphemeCount that doesn't match meteringQuote", () => {
    const bad = { ...validEntry, graphemeCount: validEntry.graphemeCount + 1 };
    expect(portableExcerptRegistryEntrySchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate usedBy entries", () => {
    const bad = {
      ...validEntry,
      usedBy: ["fixture-alpha/suspend-core-dispute", "fixture-alpha/suspend-core-dispute"],
    };
    expect(portableExcerptRegistryEntrySchema.safeParse(bad).success).toBe(false);
  });
});

describe("portableExcerptBookRegistrySchema", () => {
  it("counts a shared entry's graphemes once in totalUniqueGraphemes, regardless of usedBy fan-out", () => {
    const sharedEntry = {
      ...validEntry,
      usedBy: ["fixture-alpha/suspend-core-dispute", "fixture-alpha/reframe-as-interest"],
    };
    const book = {
      bookKey: "fixture-alpha",
      normalizedBodyGraphemeCount: 500,
      maxPortableGraphemes: 100,
      totalUniqueGraphemes: sharedEntry.graphemeCount,
      entries: [sharedEntry],
    };
    expect(portableExcerptBookRegistrySchema.safeParse(book).success).toBe(true);
  });

  it("rejects a totalUniqueGraphemes that doesn't match the sum of entry graphemeCounts", () => {
    const book = {
      bookKey: "fixture-alpha",
      normalizedBodyGraphemeCount: 500,
      maxPortableGraphemes: 100,
      totalUniqueGraphemes: validEntry.graphemeCount * 2,
      entries: [validEntry],
    };
    expect(portableExcerptBookRegistrySchema.safeParse(book).success).toBe(false);
  });

  it("rejects an entry whose bookKey doesn't match its book registry", () => {
    const book = {
      bookKey: "fixture-alpha",
      normalizedBodyGraphemeCount: 500,
      maxPortableGraphemes: 100,
      totalUniqueGraphemes: validEntry.graphemeCount,
      entries: [{ ...validEntry, bookKey: "fixture-beta" }],
    };
    expect(portableExcerptBookRegistrySchema.safeParse(book).success).toBe(false);
  });

  it("rejects duplicate excerptKeys within a book and duplicate bookKeys across the registry", () => {
    const dupExcerptBook = {
      bookKey: "fixture-alpha",
      normalizedBodyGraphemeCount: 500,
      maxPortableGraphemes: 100,
      totalUniqueGraphemes: validEntry.graphemeCount * 2,
      entries: [validEntry, { ...validEntry, usedBy: ["fixture-alpha/another-consumer"] }],
    };
    expect(portableExcerptBookRegistrySchema.safeParse(dupExcerptBook).success).toBe(false);

    const validBook = {
      bookKey: "fixture-alpha",
      normalizedBodyGraphemeCount: 500,
      maxPortableGraphemes: 100,
      totalUniqueGraphemes: validEntry.graphemeCount,
      entries: [validEntry],
    };
    const dupBookRegistry = {
      schemaVersion: PORTABLE_EXCERPT_REGISTRY_SCHEMA_VERSION,
      publicationFingerprint: "pub_fixture0",
      books: [validBook, validBook],
    };
    expect(portableExcerptRegistrySchema.safeParse(dupBookRegistry).success).toBe(false);
  });

  it("accepts only schema version 2 and strictly rejects the legacy quote field", () => {
    const validBook = {
      bookKey: "fixture-alpha",
      normalizedBodyGraphemeCount: 500,
      maxPortableGraphemes: 100,
      totalUniqueGraphemes: validEntry.graphemeCount,
      entries: [validEntry],
    };
    expect(
      portableExcerptRegistrySchema.safeParse({
        schemaVersion: 2,
        publicationFingerprint: "pub_fixture0",
        books: [validBook],
      }).success,
    ).toBe(true);
    expect(
      portableExcerptRegistrySchema.safeParse({
        schemaVersion: 1,
        publicationFingerprint: "pub_fixture0",
        books: [validBook],
      }).success,
    ).toBe(false);
    expect(
      portableExcerptRegistryEntrySchema.safeParse({
        ...validEntry,
        quote: validEntry.meteringQuote,
      }).success,
    ).toBe(false);
  });
});
