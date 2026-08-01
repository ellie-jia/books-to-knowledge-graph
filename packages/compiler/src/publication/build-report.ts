import { buildReportSchema, type ArtifactScanReport, type BuildReport, type PortableExcerptPolicy } from "@bkg/schema";
import { computePublicationFingerprint } from "../emit-dist-data.js";
import type { CollectionCandidateSummary } from "./build-candidate.js";

export type BuildReportVersions = { readonly node: string; readonly icu: string; readonly compiler: string };

export type BuildPublicationReportInput = {
  readonly status: "published" | "degraded" | "blocked";
  readonly collections: readonly CollectionCandidateSummary[];
  readonly excerptBudget: { readonly bookCount: number; readonly usedGraphemes: number; readonly maxGraphemes: number };
  readonly securityScan: ArtifactScanReport;
  readonly inputSnapshotHash: string;
  readonly outputManifestHash: string;
  readonly portableExcerptPolicy: PortableExcerptPolicy;
};

export type BuildPublicationReportOptions = {
  readonly clock?: () => string;
  readonly runtimeVersions?: () => BuildReportVersions;
};

function defaultRuntimeVersions(): BuildReportVersions {
  return {
    node: process.versions.node,
    icu: process.versions.icu ?? "unknown",
    compiler: "1.2.0",
  };
}

/** Short `pub_`-prefixed id derived from the same contract fingerprint emit-dist-data.ts seals into the excerpt registry. */
function publicationFingerprintId(policy: PortableExcerptPolicy): string {
  const digest = computePublicationFingerprint(policy);
  return `pub_${digest.slice("sha256:".length, "sha256:".length + 12)}`;
}

/**
 * Builds the local-only build report (Decision 9): never written to `dist/`, excluded from the
 * output manifest hash it itself reports, and never bytes-for-bytes deterministic across runs
 * only in its `generatedAt`/versions fields — everything else must reproduce identically for the
 * same candidate. `generatedAt` and runtime versions are injected so tests never depend on the
 * machine that ran them.
 */
export function buildPublicationReport(
  input: BuildPublicationReportInput,
  options: BuildPublicationReportOptions = {},
): BuildReport {
  const now = options.clock ?? (() => new Date().toISOString());
  const versions = options.runtimeVersions ?? defaultRuntimeVersions;

  return buildReportSchema.parse({
    schemaVersion: 1,
    generatedAt: now(),
    status: input.status,
    publicationFingerprint: publicationFingerprintId(input.portableExcerptPolicy),
    inputSnapshotHash: input.inputSnapshotHash,
    outputManifestHash: input.outputManifestHash,
    collections: [...input.collections]
      .map((summary) => ({
        collectionId: summary.collectionId,
        routeKey: summary.routeKey,
        isolatedSourceCount: summary.decision.isolatedSourceCount,
        isolatedNodeCount: summary.decision.isolatedNodeCount,
        isolatedEdgeCount: summary.decision.isolatedEdgeCount,
        nodeCount: summary.nodeCount,
        crossBookEdgeCount: summary.crossBookEdgeCount,
        presentationCount: summary.presentationCount,
        skillManifestHash: summary.skillManifestHash,
      }))
      .sort((left, right) => (left.collectionId < right.collectionId ? -1 : left.collectionId > right.collectionId ? 1 : 0)),
    excerptBudget: input.excerptBudget,
    securityScan: input.securityScan,
    versions: versions(),
  });
}
