import { describe, expect, it } from "vitest";
import { hashCanonical, computeShardsManifestHash, computeLocalSourceFingerprint } from "./fingerprint.js";

const input = {
  sourceSha256: "sha256:aaaa",
  parserFingerprint: "parser_fixture0",
  bookPackageSchemaVersion: 3,
  chaptersHash: "sha256:bbbb",
  shardsManifestHash: "sha256:cccc",
};

describe("hashCanonical", () => {
  it("is stable across key order", () => {
    expect(hashCanonical({ a: 1, b: 2 })).toBe(hashCanonical({ b: 2, a: 1 }));
  });

  it("returns a sha256-prefixed digest", () => {
    expect(hashCanonical({ a: 1 })).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe("computeShardsManifestHash", () => {
  it("ignores input ordering by sorting on path", () => {
    const a = [
      { path: "chapters/ch01.json", sha256: "sha256:1" },
      { path: "chapters/ch02.json", sha256: "sha256:2" },
    ];
    expect(computeShardsManifestHash(a)).toBe(computeShardsManifestHash([...a].reverse()));
  });

  it("changes when a shard content hash changes", () => {
    const a = [{ path: "chapters/ch01.json", sha256: "sha256:1" }];
    const b = [{ path: "chapters/ch01.json", sha256: "sha256:2" }];
    expect(computeShardsManifestHash(a)).not.toBe(computeShardsManifestHash(b));
  });
});

describe("computeLocalSourceFingerprint", () => {
  it("matches the lsrc_ shape and is deterministic", () => {
    const value = computeLocalSourceFingerprint(input);
    expect(value).toMatch(/^lsrc_[0-9a-f]{12}$/);
    expect(computeLocalSourceFingerprint(input)).toBe(value);
  });

  it("changes when the parser fingerprint changes", () => {
    expect(computeLocalSourceFingerprint({ ...input, parserFingerprint: "parser_other" })).not.toBe(
      computeLocalSourceFingerprint(input),
    );
  });

  it("changes when the shards manifest changes", () => {
    expect(computeLocalSourceFingerprint({ ...input, shardsManifestHash: "sha256:dddd" })).not.toBe(
      computeLocalSourceFingerprint(input),
    );
  });
});
