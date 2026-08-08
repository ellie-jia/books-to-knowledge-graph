import { describe, expect, it } from "vitest";
import { generationDepthSchema, generationPurposeSchema } from "./generation-config.js";

describe("generationPurposeSchema", () => {
  it("accepts a normal purpose string", () => {
    expect(generationPurposeSchema.parse("synthesis")).toBe("synthesis");
  });

  it("trims leading and trailing whitespace", () => {
    expect(generationPurposeSchema.parse("  synthesis  ")).toBe("synthesis");
  });

  it("rejects a whitespace-only purpose", () => {
    expect(generationPurposeSchema.safeParse("   ").success).toBe(false);
  });

  it("rejects an empty string", () => {
    expect(generationPurposeSchema.safeParse("").success).toBe(false);
  });

  it("accepts exactly 160 graphemes", () => {
    expect(generationPurposeSchema.safeParse("字".repeat(160)).success).toBe(true);
  });

  it("rejects 161 graphemes", () => {
    expect(generationPurposeSchema.safeParse("字".repeat(161)).success).toBe(false);
  });

  it("counts the 160-grapheme boundary after trimming, not before", () => {
    const padded = `  ${"字".repeat(160)}  `;
    expect(generationPurposeSchema.safeParse(padded).success).toBe(true);
  });
});

describe("generationDepthSchema", () => {
  it("accepts both known depth values", () => {
    expect(generationDepthSchema.parse("reference")).toBe("reference");
    expect(generationDepthSchema.parse("study")).toBe("study");
  });

  it("rejects an unrecognized depth", () => {
    expect(generationDepthSchema.safeParse("deep").success).toBe(false);
  });
});
