import { describe, expect, it } from "vitest";
import { DEFAULT_PORTABLE_EXCERPT_POLICY, buildReportSchema } from "@bkg/schema";
import type { CollectionCandidateSummary } from "./build-candidate.js";
import { buildPublicationReport } from "./build-report.js";

function summary(overrides: Partial<CollectionCandidateSummary> = {}): CollectionCandidateSummary {
  return {
    collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
    routeKey: "negotiation-strategy--a13f2c",
    decision: {
      status: "published",
      isolatedSourceCount: 0,
      isolatedNodeCount: 0,
      isolatedEdgeCount: 0,
      reasons: [],
    },
    nodeCount: 25,
    crossBookEdgeCount: 4,
    presentationCount: 8,
    skillManifestHash: `sha256:${"a".repeat(64)}`,
    ...overrides,
  };
}

const HASHES = { inputSnapshotHash: `sha256:${"1".repeat(64)}`, outputManifestHash: `sha256:${"2".repeat(64)}` };
const CLEAN_SCAN = { rulesVersion: "scan-rules-1", blockingFindingCount: 0, findingCount: 0, findings: [] };

describe("buildPublicationReport", () => {
  it("produces a schema-valid report for a published candidate", () => {
    const report = buildPublicationReport(
      {
        status: "published",
        collections: [summary()],
        excerptBudget: { bookCount: 2, usedGraphemes: 3000, maxGraphemes: 6000 },
        securityScan: CLEAN_SCAN,
        ...HASHES,
        portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
      },
      { clock: () => "2026-07-31T12:00:00.000Z", runtimeVersions: () => ({ node: "20.19.0", icu: "77.1", compiler: "1.2.0" }) },
    );

    expect(() => buildReportSchema.parse(report)).not.toThrow();
    expect(report.generatedAt).toBe("2026-07-31T12:00:00.000Z");
    expect(report.versions).toEqual({ node: "20.19.0", icu: "77.1", compiler: "1.2.0" });
    expect(report.publicationFingerprint).toMatch(/^pub_[a-zA-Z0-9_-]+$/);
    expect(report.status).toBe("published");
  });

  it("uses injected clock/runtimeVersions instead of the real machine's values", () => {
    const report = buildPublicationReport(
      {
        status: "blocked",
        collections: [],
        excerptBudget: { bookCount: 0, usedGraphemes: 0, maxGraphemes: 0 },
        securityScan: CLEAN_SCAN,
        ...HASHES,
        portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
      },
      { clock: () => "2020-01-01T00:00:00.000Z", runtimeVersions: () => ({ node: "test-node", icu: "test-icu", compiler: "test-compiler" }) },
    );

    expect(report.generatedAt).toBe("2020-01-01T00:00:00.000Z");
    expect(report.versions).toEqual({ node: "test-node", icu: "test-icu", compiler: "test-compiler" });
  });

  it("derives isolated* counts from each collection's decision", () => {
    const report = buildPublicationReport(
      {
        status: "degraded",
        collections: [
          summary({
            decision: { status: "degraded", isolatedSourceCount: 1, isolatedNodeCount: 2, isolatedEdgeCount: 1, reasons: [] },
          }),
        ],
        excerptBudget: { bookCount: 2, usedGraphemes: 100, maxGraphemes: 6000 },
        securityScan: CLEAN_SCAN,
        ...HASHES,
        portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
      },
      { clock: () => "2026-01-01T00:00:00.000Z" },
    );

    expect(report.collections[0]).toMatchObject({
      isolatedSourceCount: 1,
      isolatedNodeCount: 2,
      isolatedEdgeCount: 1,
    });
  });

  it("sorts collections by collectionId regardless of input order", () => {
    const report = buildPublicationReport(
      {
        status: "published",
        collections: [
          summary({ collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3ccc", routeKey: "z" }),
          summary({ collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3aaa", routeKey: "a" }),
        ],
        excerptBudget: { bookCount: 4, usedGraphemes: 100, maxGraphemes: 6000 },
        securityScan: CLEAN_SCAN,
        ...HASHES,
        portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
      },
      { clock: () => "2026-01-01T00:00:00.000Z" },
    );

    expect(report.collections.map((c) => c.collectionId)).toEqual([
      "019d02d4-8a10-7a68-bc37-12825b7b3aaa",
      "019d02d4-8a10-7a68-bc37-12825b7b3ccc",
    ]);
  });

  it("is deterministic: same input (with the same injected clock) produces byte-identical reports", () => {
    const input = {
      status: "published" as const,
      collections: [summary()],
      excerptBudget: { bookCount: 2, usedGraphemes: 3000, maxGraphemes: 6000 },
      securityScan: CLEAN_SCAN,
      ...HASHES,
      portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
    };
    const options = { clock: () => "2026-07-31T12:00:00.000Z", runtimeVersions: () => ({ node: "20.19.0", icu: "77.1", compiler: "1.2.0" }) };

    expect(buildPublicationReport(input, options)).toEqual(buildPublicationReport(input, options));
  });

  it("changing the portable excerpt policy changes the publicationFingerprint", () => {
    const base = {
      status: "published" as const,
      collections: [summary()],
      excerptBudget: { bookCount: 2, usedGraphemes: 3000, maxGraphemes: 6000 },
      securityScan: CLEAN_SCAN,
      ...HASHES,
    };
    const first = buildPublicationReport(
      { ...base, portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY },
      { clock: () => "2026-01-01T00:00:00.000Z" },
    );
    const second = buildPublicationReport(
      { ...base, portableExcerptPolicy: { ...DEFAULT_PORTABLE_EXCERPT_POLICY, portableQuoteMaxRatioPerBook: 0.5 } },
      { clock: () => "2026-01-01T00:00:00.000Z" },
    );

    expect(first.publicationFingerprint).not.toBe(second.publicationFingerprint);
  });

  it("rejects a published status when the security scan has a blocking finding (schema-level guard)", () => {
    expect(() =>
      buildPublicationReport(
        {
          status: "published",
          collections: [summary()],
          excerptBudget: { bookCount: 2, usedGraphemes: 3000, maxGraphemes: 6000 },
          securityScan: { rulesVersion: "scan-rules-1", blockingFindingCount: 1, findingCount: 1, findings: [{ severity: "block", ruleId: "x", path: "a", line: null, message: "m" }] },
          ...HASHES,
          portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
        },
        { clock: () => "2026-01-01T00:00:00.000Z" },
      ),
    ).toThrow();
  });

  it("never reports usedGraphemes exceeding maxGraphemes (schema-level guard)", () => {
    expect(() =>
      buildPublicationReport(
        {
          status: "blocked",
          collections: [],
          excerptBudget: { bookCount: 1, usedGraphemes: 100, maxGraphemes: 50 },
          securityScan: CLEAN_SCAN,
          ...HASHES,
          portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
        },
        { clock: () => "2026-01-01T00:00:00.000Z" },
      ),
    ).toThrow();
  });
});
