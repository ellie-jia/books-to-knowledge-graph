import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { countUnicodeScalarsV1, UNICODE_SCALAR_CONTRACT, utf8ByteLengthV1 } from "./unicode-scalar-contract.js";

type GoldenVector = {
  readonly name: string;
  readonly text: string;
  readonly unicodeScalarCount: number;
  readonly utf8ByteCount: number;
};

type GoldenDoc = {
  readonly contractVersion: string;
  readonly vectors: readonly GoldenVector[];
};

const golden = JSON.parse(readFileSync("fixtures/contracts/unicode-scalar-count-v1.json", "utf8")) as GoldenDoc;

describe("unicode-scalar-v1 cross-language golden vectors", () => {
  it("pins the shared contract identifier", () => {
    expect(UNICODE_SCALAR_CONTRACT).toBe("unicode-scalar-v1");
    expect(golden.contractVersion).toBe(UNICODE_SCALAR_CONTRACT);
  });

  it("has at least one vector for every required category", () => {
    const names = golden.vectors.map((vector) => vector.name);
    expect(names).toContain("empty");
    expect(names).toContain("basic-ascii");
    expect(names).toContain("cjk");
    expect(names).toContain("combining-mark");
    expect(names).toContain("zwj-family");
    expect(names).toContain("flag-jp");
    expect(names).toContain("variation-selector");
    expect(names).toContain("supplementary-plane");
    expect(names.some((name) => name.includes("12000"))).toBe(true);
    expect(names.some((name) => name.includes("12001"))).toBe(true);
  });

  it.each(golden.vectors.map((vector) => [vector.name, vector] as const))(
    "countUnicodeScalarsV1 matches the golden unicodeScalarCount for %s",
    (_name, vector) => {
      expect(countUnicodeScalarsV1(vector.text)).toBe(vector.unicodeScalarCount);
    },
  );

  it.each(golden.vectors.map((vector) => [vector.name, vector] as const))(
    "utf8ByteLengthV1 matches the golden utf8ByteCount for %s",
    (_name, vector) => {
      expect(utf8ByteLengthV1(vector.text)).toBe(vector.utf8ByteCount);
    },
  );
});

describe("countUnicodeScalarsV1 / utf8ByteLengthV1 — lone surrogate rejection", () => {
  it("rejects a lone high surrogate", () => {
    expect(() => countUnicodeScalarsV1("\uD800")).toThrow(TypeError);
    expect(() => utf8ByteLengthV1("\uD800")).toThrow(TypeError);
  });

  it("rejects a lone low surrogate", () => {
    expect(() => countUnicodeScalarsV1("\uDC00")).toThrow(TypeError);
  });

  it("rejects a lone surrogate embedded in otherwise-valid text", () => {
    expect(() => countUnicodeScalarsV1(`abc\uD800def`)).toThrow(TypeError);
  });

  it("accepts a valid surrogate pair (does not misclassify it as lone)", () => {
    expect(() => countUnicodeScalarsV1("\u{1F600}")).not.toThrow();
    expect(countUnicodeScalarsV1("\u{1F600}")).toBe(1);
  });
});
