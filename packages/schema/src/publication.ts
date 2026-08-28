import { z } from "zod";
import { sha256Schema } from "./primitives.js";
import { collectionIdSchema } from "./runtime.js";

export const SKILL_TEMPLATE_VERSION = "skill-template-6";
export const ARTIFACT_SCAN_RULES_VERSION = "scan-rules-1";
/**
 * v2 adds the `workflow-receipt` target kind (see `transaction.ts`'s `TransactionTargetKind`
 * and its own `validateJournalShape`). `commitPublicationTransaction` always seals new journals at
 * the current version; recovery must still accept a leftover v1 journal sealed before this bump.
 */
export const PUBLICATION_TRANSACTION_SCHEMA_VERSION = 2;
export const PUBLICATION_TRANSACTION_SCHEMA_VERSIONS = [1, 2] as const;

/**
 * `activation/transaction.ts`'s journal version. Unlike `PUBLICATION_TRANSACTION_SCHEMA_VERSION`,
 * there is no dual-version acceptance here: activation is a fresh mechanism with no prior format
 * to stay backward-compatible with, so an unrecognized version is always rejected outright.
 */
export const ACTIVATION_TRANSACTION_SCHEMA_VERSION = 1;

/** Keep schema ordering aligned with compiler manifests for non-BMP Unicode path segments. */
function compareCodePoints(left: string, right: string): number {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftPoint = left.codePointAt(leftIndex)!;
    const rightPoint = right.codePointAt(rightIndex)!;
    if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }
  return leftIndex === left.length ? (rightIndex === right.length ? 0 : -1) : 1;
}

function strictlySortedUnique<T>(
  values: readonly T[],
  key: (value: T) => string,
): boolean {
  return values.every((value, index) => {
    if (index === 0) return true;
    const previous = key(values[index - 1]!);
    const current = key(value);
    return compareCodePoints(previous, current) < 0;
  });
}

function sortedUniqueArray<T extends z.ZodTypeAny>(schema: T, key: (value: z.infer<T>) => string) {
  return z.array(schema).superRefine((values, ctx) => {
    if (!strictlySortedUnique(values, key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "数组必须按 key 稳定排序且不含重复值" });
    }
  });
}

export const artifactManifestEntrySchema = z
  .object({
    path: z.string().min(1),
    bytes: z.number().int().nonnegative(),
    sha256: sha256Schema,
  })
  .strict();

export const artifactManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    files: sortedUniqueArray(artifactManifestEntrySchema, (file) => file.path),
    manifestHash: sha256Schema,
  })
  .strict();

export const artifactScanFindingSchema = z
  .object({
    severity: z.enum(["block", "quote", "info"]),
    ruleId: z.string().min(1),
    path: z.string().min(1),
    line: z.number().int().positive().nullable(),
    message: z.string().min(1),
  })
  .strict();

export const artifactScanReportSchema = z
  .object({
    rulesVersion: z.string().min(1),
    blockingFindingCount: z.number().int().nonnegative(),
    findingCount: z.number().int().nonnegative(),
    findings: sortedUniqueArray(artifactScanFindingSchema, (finding) =>
      `${finding.path}\u0000${String(finding.line)}\u0000${finding.ruleId}`,
    ),
  })
  .strict()
  .superRefine((report, ctx) => {
    const actualBlocks = report.findings.filter((finding) => finding.severity === "block").length;
    if (actualBlocks !== report.blockingFindingCount || report.findings.length !== report.findingCount) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "security finding 计数必须与 findings 一致" });
    }
  });

export const isolationReasonSchema = z
  .object({
    code: z.string().min(1),
    objectKey: z.string().min(1),
    detail: z.string().min(1),
  })
  .strict();

export const isolationPlanSchema = z
  .object({
    sourceRefs: sortedUniqueArray(z.string().min(1), (value) => value),
    nodeRefs: sortedUniqueArray(z.string().min(1), (value) => value),
    edgeRefs: sortedUniqueArray(z.string().min(1), (value) => value),
    synthesisRefs: sortedUniqueArray(z.string().min(1), (value) => value),
    invalidCanvasKeys: sortedUniqueArray(z.string().min(1), (value) => value),
    invalidMethodChainKeys: sortedUniqueArray(z.string().min(1), (value) => value),
    invalidModuleKeys: sortedUniqueArray(z.string().min(1), (value) => value),
    reasons: sortedUniqueArray(isolationReasonSchema, (reason) =>
      `${reason.objectKey}\u0000${reason.code}\u0000${reason.detail}`,
    ),
  })
  .strict();

export const publicationDecisionSchema = z
  .object({
    status: z.enum(["published", "degraded", "blocked"]),
    isolatedSourceCount: z.number().int().nonnegative(),
    isolatedNodeCount: z.number().int().nonnegative(),
    isolatedEdgeCount: z.number().int().nonnegative(),
    reasons: sortedUniqueArray(isolationReasonSchema, (reason) =>
      `${reason.objectKey}\u0000${reason.code}\u0000${reason.detail}`,
    ),
  })
  .strict();

const buildCollectionSchema = z
  .object({
    collectionId: collectionIdSchema,
    routeKey: z.string().min(1),
    isolatedSourceCount: z.number().int().nonnegative(),
    isolatedNodeCount: z.number().int().nonnegative(),
    isolatedEdgeCount: z.number().int().nonnegative(),
    nodeCount: z.number().int().nonnegative(),
    crossBookEdgeCount: z.number().int().nonnegative(),
    presentationCount: z.number().int().nonnegative(),
    skillManifestHash: sha256Schema,
  })
  .strict();

export const buildReportSchema = z
  .object({
    schemaVersion: z.literal(1),
    generatedAt: z.string().datetime({ offset: true }),
    status: z.enum(["published", "degraded", "blocked"]),
    publicationFingerprint: z.string().regex(/^pub_[a-zA-Z0-9_-]+$/),
    inputSnapshotHash: sha256Schema,
    outputManifestHash: sha256Schema,
    collections: sortedUniqueArray(buildCollectionSchema, (collection) => collection.collectionId),
    excerptBudget: z
      .object({
        bookCount: z.number().int().nonnegative(),
        usedGraphemes: z.number().int().nonnegative(),
        maxGraphemes: z.number().int().nonnegative(),
      })
      .strict(),
    securityScan: artifactScanReportSchema,
    versions: z
      .object({ node: z.string().min(1), icu: z.string().min(1), compiler: z.string().min(1) })
      .strict(),
  })
  .strict()
  .superRefine((report, ctx) => {
    if (report.status === "published" && report.securityScan.blockingFindingCount > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "published 不允许 blocking finding" });
    }
    if (report.excerptBudget.usedGraphemes > report.excerptBudget.maxGraphemes) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "excerpt budget 超限" });
    }
  });

export type ArtifactManifestEntry = z.infer<typeof artifactManifestEntrySchema>;
export type ArtifactManifest = z.infer<typeof artifactManifestSchema>;
export type ArtifactScanFinding = z.infer<typeof artifactScanFindingSchema>;
export type ArtifactScanReport = z.infer<typeof artifactScanReportSchema>;
export type IsolationPlan = z.infer<typeof isolationPlanSchema>;
export type PublicationDecision = z.infer<typeof publicationDecisionSchema>;
export type BuildReport = z.infer<typeof buildReportSchema>;
