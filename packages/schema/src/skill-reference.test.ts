import { describe, expect, it } from "vitest";
import { skillReferenceIndexSchema } from "./skill-reference.js";

const validEntry = {
  sourceKey: "fixture-alpha/deadlock-peripheral-issues",
  bookKey: "fixture-alpha",
  bookTitle: "Fixture Alpha",
  chapterKey: "ch01",
  anchorIds: ["pa_alpha01", "pa_alpha02"],
  quote: "当主要议题无法推进时，先转向外围议题。",
  localSourceFingerprint: "lsrc_7f21a9",
};

const validIndex = {
  schemaVersion: 1 as const,
  collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  references: {
    "fixture-alpha/deadlock-peripheral-issues": validEntry,
  },
};

describe("skillReferenceIndexSchema", () => {
  it("accepts an index with only logical refs, anchors, fingerprint and a canonical quote within 150 graphemes", () => {
    expect(skillReferenceIndexSchema.parse(validIndex)).toBeTruthy();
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
});
