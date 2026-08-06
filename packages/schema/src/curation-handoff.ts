import { z } from "zod";
import { sha256Schema, semanticKeySchema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";
import { workflowOperationSchema, workspaceRelativePathSchema } from "./workflow-run.js";

/**
 * `.work/collections/<runId>/curation-request.json` and `curation-baseline.json` — the other half
 * of the Compiler/Agent handoff contract (see this file's own doc comment below). Both are strict
 * on every level: a byte-shape that doesn't match exactly is rejected before any hash comparison
 * runs, the same discipline `generation-request.ts` applies to `generation-request.json`.
 */

export const candidateBookPackageRefSchema = z
  .object({
    bookKey: semanticKeySchema,
    candidatePackageDir: workspaceRelativePathSchema,
  })
  .strict();

export const changedSourcesSummarySchema = z
  .object({
    modified: z.array(semanticKeySchema),
    renamed: z.array(
      z
        .object({
          previousPath: workspaceRelativePathSchema,
          currentPath: workspaceRelativePathSchema,
          bookKey: semanticKeySchema,
        })
        .strict(),
    ),
    added: z.array(semanticKeySchema),
    removed: z.array(semanticKeySchema),
    rebuildRequired: z.array(semanticKeySchema),
  })
  .strict();

export const gateProfileSchema = z.enum(["normal", "degraded"]);

export const curationRequestInputSchema = z
  .object({
    operation: workflowOperationSchema,
    routeKey: routeKeySchema,
    candidateBookPackages: z.array(candidateBookPackageRefSchema),
    changedSources: changedSourcesSummarySchema,
    affectedBookKeys: z.array(semanticKeySchema).min(1),
    previousAuthorityInventoryHash: sha256Schema.nullable(),
    gateProfile: gateProfileSchema,
    candidateCurationRoot: workspaceRelativePathSchema,
    requiredSelfChecks: z.array(z.string().min(1)),
  })
  .strict();

export const curationRequestSchema = z
  .object({
    operation: workflowOperationSchema,
    routeKey: routeKeySchema,
    candidateBookPackages: z.array(candidateBookPackageRefSchema),
    changedSources: changedSourcesSummarySchema,
    affectedBookKeys: z.array(semanticKeySchema).min(1),
    previousAuthorityInventoryHash: sha256Schema.nullable(),
    gateProfile: gateProfileSchema,
    candidateCurationRoot: workspaceRelativePathSchema,
    requiredSelfChecks: z.array(z.string().min(1)),
    requestHash: sha256Schema,
  })
  .strict();

/** `relativePath` (within the candidate curation root) -> sha256 of file content, snapshotted before the Agent's edits. */
export const curationBaselineSchema = z.record(workspaceRelativePathSchema, sha256Schema);

export type CandidateBookPackageRef = z.infer<typeof candidateBookPackageRefSchema>;
export type ChangedSourcesSummary = z.infer<typeof changedSourcesSummarySchema>;
export type GateProfile = z.infer<typeof gateProfileSchema>;
export type CurationRequestInput = z.infer<typeof curationRequestInputSchema>;
export type CurationRequest = z.infer<typeof curationRequestSchema>;
export type CurationBaseline = z.infer<typeof curationBaselineSchema>;

export const curationSelfCheckResultSchema = z
  .object({
    checkId: z.string().min(1),
    passed: z.boolean(),
    notes: z.string(),
  })
  .strict();

export const curationCompleteSubmissionSchema = z
  .object({
    requestHash: sha256Schema,
    executionMode: z.enum(["local", "remote"]),
    provider: z.string().min(1).nullable(),
    modifiedFiles: z.array(workspaceRelativePathSchema),
    selfCheckResults: z.array(curationSelfCheckResultSchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.executionMode === "local" && value.provider !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "本地模式不得声明 provider" });
    }
    if (value.executionMode === "remote" && value.provider === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "远程模式必须声明 provider" });
    }
    if (new Set(value.modifiedFiles).size !== value.modifiedFiles.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "modifiedFiles 不得重复" });
    }
    const checkIds = value.selfCheckResults.map((entry) => entry.checkId);
    if (new Set(checkIds).size !== checkIds.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "selfCheckResults.checkId 不得重复" });
    }
  });

export type CurationCompleteSubmission = z.infer<typeof curationCompleteSubmissionSchema>;
