import { describe, expect, it } from "vitest";
import { anchorsLockSchema, identityLockSchema } from "./locks.js";

const anchorsLock = {
  "deadlock-peripheral-issues": {
    resolvedAnchorIds: ["pa_alpha01", "pa_alpha02"],
    resolvedDisplayRange: "fixture-alpha/ch01/p001-p002",
    status: "unchanged",
    sourceSha256: "sha256:aaaa",
    parserFingerprint: "parser_fixture0",
    anchorResolverFingerprint: "resolver_fixture0",
  },
};

describe("anchorsLockSchema", () => {
  it("accepts a resolved lock entry", () => {
    expect(anchorsLockSchema.parse(anchorsLock)).toBeTruthy();
  });

  it("accepts every migration status", () => {
    const isolated = new Set(["changed", "ambiguous", "missing"]);
    for (const status of ["unchanged", "moved", "changed", "ambiguous", "missing"]) {
      const entry = {
        ...anchorsLock["deadlock-peripheral-issues"]!,
        status,
        resolvedAnchorIds: isolated.has(status) ? [] : ["pa_alpha01", "pa_alpha02"],
      };
      expect(anchorsLockSchema.safeParse({ x: entry }).success).toBe(true);
    }
  });

  it("rejects an unknown status", () => {
    const bad = { x: { ...anchorsLock["deadlock-peripheral-issues"]!, status: "ok" } };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an isolated status that still claims resolved anchors", () => {
    const bad = {
      x: {
        ...anchorsLock["deadlock-peripheral-issues"]!,
        status: "missing",
        resolvedAnchorIds: ["pa_alpha01"],
      },
    };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a timestamp field that would create noisy diffs", () => {
    const bad = {
      x: { ...anchorsLock["deadlock-peripheral-issues"]!, resolvedAt: "2026-07-28T00:00:00Z" },
    };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });
});

describe("identityLockSchema", () => {
  it("accepts a published key ledger", () => {
    const ledger = {
      schemaVersion: 1,
      publishedKeys: {
        items: {
          "suspend-core-dispute": {
            status: "active",
            firstPublishedManifestHash: "sha256:bbbb",
          },
        },
        relations: {},
        sources: {},
        presentations: {},
      },
    };
    expect(identityLockSchema.parse(ledger)).toBeTruthy();
  });

  it("rejects an unknown key status", () => {
    const bad = {
      schemaVersion: 1,
      publishedKeys: {
        items: { x: { status: "deleted", firstPublishedManifestHash: "sha256:bbbb" } },
        relations: {},
        sources: {},
        presentations: {},
      },
    };
    expect(identityLockSchema.safeParse(bad).success).toBe(false);
  });

  it("requires all four key scopes", () => {
    const bad = { schemaVersion: 1, publishedKeys: { items: {}, relations: {}, sources: {} } };
    expect(identityLockSchema.safeParse(bad).success).toBe(false);
  });
});
