import { describe, expect, it } from "vitest";
import { canonicalJson, canonicalJsonFile } from "./canonical-json.js";

describe("canonicalJson", () => {
  it("produces identical output regardless of key insertion order", () => {
    const a = { b: 1, a: 2, c: { z: 1, y: 2 } };
    const b = { c: { y: 2, z: 1 }, a: 2, b: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });

  it("sorts keys recursively", () => {
    expect(canonicalJson({ b: { d: 1, c: 2 }, a: 3 })).toBe('{"a":3,"b":{"c":2,"d":1}}');
  });

  it("preserves array order", () => {
    expect(canonicalJson({ list: [3, 1, 2] })).toBe('{"list":[3,1,2]}');
  });

  it("emits no incidental whitespace", () => {
    expect(canonicalJson({ a: 1 })).not.toContain(" ");
  });

  it("throws on undefined values so fields are never silently dropped", () => {
    expect(() => canonicalJson({ a: undefined })).toThrow(/undefined/);
  });

  it("throws on non-finite numbers", () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(/有限数值/);
  });

  it("keeps null values", () => {
    expect(canonicalJson({ a: null })).toBe('{"a":null}');
  });

  it("appends a trailing newline when writing files", () => {
    expect(canonicalJsonFile({ a: 1 })).toBe('{"a":1}\n');
  });
});
