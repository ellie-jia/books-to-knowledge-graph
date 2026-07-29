import { describe, expect, it } from "vitest";
import { anchorsLockSchema, identityLockSchema } from "./locks.js";

const ANCHOR_A = "pa_alpha01";
const ANCHOR_B = "pa_alpha02";
// 合法的 64 位 hex：夹具自身不满足 hash 合同的话，它挡不住任何东西
const SHA_OLD = `sha256:${"a1".repeat(32)}`;
const SHA_NEW = `sha256:${"b2".repeat(32)}`;

/** 默认构造 unchanged outcome；测试只覆写关心的字段。 */
function outcome(anchorId: string, overrides: Record<string, unknown> = {}) {
  return {
    anchorId,
    status: "unchanged",
    candidateAnchorIds: [anchorId],
    candidateBasis: "exact_hash",
    candidatesTruncated: false,
    ...overrides,
  };
}

const anchorsLock = {
  "deadlock-peripheral-issues": {
    confirmed: {
      anchors: [
        { anchorId: ANCHOR_A, textHash: SHA_OLD, previousHash: null, nextHash: SHA_NEW },
        { anchorId: ANCHOR_B, textHash: SHA_NEW, previousHash: SHA_OLD, nextHash: null },
      ],
      sourceSha256: SHA_OLD,
      parserFingerprint: "parser_fixture0",
    },
    migration: {
      status: "unchanged",
      anchorOutcomes: [outcome(ANCHOR_A), outcome(ANCHOR_B)],
      sourceSha256: SHA_OLD,
      parserFingerprint: "parser_fixture0",
      anchorResolverFingerprint: "resolver_fixture0",
    },
  },
};

/** 夹具有**两个** confirmed anchor —— outcomes 必须逐一覆盖，测试不能只写一条。 */
const CONFIRMED = anchorsLock["deadlock-peripheral-issues"]!.confirmed;
const BASE = anchorsLock["deadlock-peripheral-issues"]!.migration;

function entryWith(status: string, anchorOutcomes: unknown[]) {
  return { x: { confirmed: CONFIRMED, migration: { ...BASE, status, anchorOutcomes } } };
}

describe("anchorsLockSchema", () => {
  it("accepts a confirmed anchoring with a matching migration attempt", () => {
    expect(anchorsLockSchema.parse(anchorsLock)).toBeTruthy();
  });

  it("rejects an unknown status", () => {
    expect(anchorsLockSchema.safeParse(entryWith("ok", BASE.anchorOutcomes)).success).toBe(false);
  });

  it("rejects a timestamp field that would create noisy diffs", () => {
    const bad = {
      x: { confirmed: CONFIRMED, migration: { ...BASE, resolvedAt: "2026-07-28T00:00:00Z" } },
    };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects abbreviated SHA-256 values", () => {
    const bad = {
      x: {
        confirmed: { ...CONFIRMED, sourceSha256: "sha256:a" },
        migration: BASE,
      },
    };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("keeps the confirmed anchoring when a migration is isolated", () => {
    const isolated = entryWith(
      "missing",
      CONFIRMED.anchors.map((anchor) => ({
        anchorId: anchor.anchorId,
        status: "missing",
        candidateAnchorIds: [],
        candidateBasis: "none",
        candidatesTruncated: false,
      })),
    );
    expect(anchorsLockSchema.parse(isolated).x!.confirmed.anchors).toEqual(CONFIRMED.anchors);
  });

  it("rejects an outcome list that does not cover every confirmed anchor", () => {
    /** 少写一条就等于悄悄放弃一个锚点的迁移结论。 */
    expect(anchorsLockSchema.safeParse(entryWith("unchanged", [outcome(ANCHOR_A)])).success).toBe(
      false,
    );
  });

  it("rejects a per-anchor changed with more than one candidate", () => {
    const bad = entryWith("changed", [
      outcome(ANCHOR_A, {
        status: "changed",
        candidateAnchorIds: ["pa_cccccccccccc", "pa_dddddddddddd"],
        candidateBasis: "between_surviving_neighbours",
      }),
      outcome(ANCHOR_B),
    ]);
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("allows a multi-anchor span to mix per-anchor statuses", () => {
    /** 一段 unchanged、一段 changed —— 旧的平铺结构在这里必然违反 schema。 */
    const mixed = entryWith("changed", [
      outcome(ANCHOR_A),
      outcome(ANCHOR_B, {
        status: "changed",
        candidateAnchorIds: ["pa_cccccccccccc"],
        candidateBasis: "between_surviving_neighbours",
      }),
    ]);
    expect(anchorsLockSchema.parse(mixed).x!.migration.status).toBe("changed");
  });

  it("rejects an isolated attempt whose outcomes drifted off the confirmed anchors", () => {
    const bad = entryWith("missing", [
      outcome(ANCHOR_A, { status: "missing", candidateAnchorIds: [], candidateBasis: "none" }),
      outcome("pa_somethingelse", {
        status: "missing",
        candidateAnchorIds: [],
        candidateBasis: "none",
      }),
    ]);
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts moved, where confirmed already holds the new addresses", () => {
    /** 提升之后 confirmed 是新 id，而 outcomes 记的是迁移**前**的 id：两者本就不同。 */
    const promoted = {
      x: {
        confirmed: {
          ...CONFIRMED,
          anchors: CONFIRMED.anchors.map((anchor, index) => ({
            ...anchor,
            anchorId: `pa_moved0000${index}`,
          })),
        },
        migration: {
          ...BASE,
          status: "moved",
          anchorOutcomes: CONFIRMED.anchors.map((anchor, index) =>
            outcome(anchor.anchorId, {
              status: "moved",
              candidateAnchorIds: [`pa_moved0000${index}`],
            }),
          ),
        },
      },
    };
    expect(anchorsLockSchema.parse(promoted).x!.migration.status).toBe("moved");
  });

  it("rejects a span status that is not the worst per-anchor status", () => {
    const bad = entryWith("unchanged", [
      outcome(ANCHOR_A, { status: "missing", candidateAnchorIds: [], candidateBasis: "none" }),
      outcome(ANCHOR_B),
    ]);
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
            firstPublishedManifestHash: SHA_OLD,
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
        items: { x: { status: "deleted", firstPublishedManifestHash: SHA_OLD } },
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
