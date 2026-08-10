import { z } from "zod";
import { sha256Schema, semanticKeySchema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";
import { curationProfileSchema } from "./curation-profile.js";
import { agentStageSchema, AGENT_STAGE_ORDER } from "./agent-curation.js";
import { sortedUniqueArray, workflowOperationSchema, workspaceRelativePathSchema } from "./workflow-run.js";

/**
 * One book's changed/rebuild-required chapter keys. Chapter identity (not paragraph/anchor
 * detail) is all the curation handoff needs to know to bound the private chapter-analysis
 * request set — see chapter-analysis/change-set.ts for how this set is actually computed.
 */
export const affectedChapterGroupSchema = z
  .object({
    bookKey: semanticKeySchema,
    chapterKeys: sortedUniqueArray(semanticKeySchema, (key) => key, 1),
  })
  .strict();

export type AffectedChapterGroup = z.infer<typeof affectedChapterGroupSchema>;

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
export const curationScopeSchema = z.enum(["source_changes", "view_guides", "semantic_recuration"]);

const curationScopeFields = {
  curationScope: curationScopeSchema.default("source_changes"),
  authoritySnapshotHash: sha256Schema.nullable().default(null),
  curationProfile: curationProfileSchema,
  curationDescriptorFingerprint: sha256Schema,
  requiredStages: z.array(agentStageSchema).min(1).superRefine((stages, ctx) => {
    const indices = stages.map((stage) => AGENT_STAGE_ORDER.indexOf(stage));
    if (new Set(stages).size !== stages.length || indices.some((index, position) => position > 0 && index <= indices[position - 1]!)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "requiredStages 必须按 canonical 顺序且不得重复" });
    }
  }),
};

function refineCurationScope(
  value: {
    curationScope: "source_changes" | "view_guides" | "semantic_recuration";
    authoritySnapshotHash: string | null;
    candidateBookPackages: readonly CandidateBookPackageRef[];
    changedSources: ChangedSourcesSummary;
    affectedBookKeys: readonly string[];
    affectedChapters: readonly AffectedChapterGroup[];
    chapterAnalysisRoot: string | null;
    requiredStages: readonly string[];
  },
  ctx: z.RefinementCtx,
): void {
  if (value.curationScope === "view_guides") {
    if (value.authoritySnapshotHash === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "view_guides 必须绑定 authoritySnapshotHash" });
    }
    if (value.candidateBookPackages.length > 0 || value.affectedBookKeys.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "view_guides 不得携带 Book Package 或 affectedBookKeys" });
    }
    const changed = value.changedSources;
    if (Object.values(changed).some((items) => items.length > 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "view_guides 不得携带 changedSources" });
    }
    if (value.affectedChapters.length > 0 || value.chapterAnalysisRoot !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "view_guides 不得携带 affectedChapters 或 chapterAnalysisRoot" });
    }
  } else {
    if (value.authoritySnapshotHash !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "source_changes 不得携带 authoritySnapshotHash" });
    }
    if (value.affectedBookKeys.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "source_changes 至少需要一个 affectedBookKey" });
    }
    const affectedBookKeySet = new Set(value.affectedBookKeys);
    for (const group of value.affectedChapters) {
      if (!affectedBookKeySet.has(group.bookKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `affectedChapters 引用了不在 affectedBookKeys 中的 bookKey：${group.bookKey}`,
        });
      }
    }
    if (value.affectedChapters.length > 0 && value.chapterAnalysisRoot === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "affectedChapters 非空时必须绑定 chapterAnalysisRoot" });
    }
  }
  if (value.requiredStages.includes("chapter-digests") !== (value.chapterAnalysisRoot !== null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapterAnalysisRoot 必须且只能随 chapter-digests stage 出现" });
  }
}

export const curationRequestInputSchema = z
  .object({
    ...curationScopeFields,
    operation: workflowOperationSchema,
    routeKey: routeKeySchema,
    candidateBookPackages: z.array(candidateBookPackageRefSchema),
    changedSources: changedSourcesSummarySchema,
    affectedBookKeys: z.array(semanticKeySchema),
    affectedChapters: sortedUniqueArray(affectedChapterGroupSchema, (group) => group.bookKey),
    chapterAnalysisRoot: workspaceRelativePathSchema.nullable(),
    previousAuthorityInventoryHash: sha256Schema.nullable(),
    gateProfile: gateProfileSchema,
    candidateCurationRoot: workspaceRelativePathSchema,
    requiredSelfChecks: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine(refineCurationScope);

export const curationRequestSchema = z
  .object({
    ...curationScopeFields,
    operation: workflowOperationSchema,
    routeKey: routeKeySchema,
    candidateBookPackages: z.array(candidateBookPackageRefSchema),
    changedSources: changedSourcesSummarySchema,
    affectedBookKeys: z.array(semanticKeySchema),
    affectedChapters: sortedUniqueArray(affectedChapterGroupSchema, (group) => group.bookKey),
    chapterAnalysisRoot: workspaceRelativePathSchema.nullable(),
    previousAuthorityInventoryHash: sha256Schema.nullable(),
    gateProfile: gateProfileSchema,
    candidateCurationRoot: workspaceRelativePathSchema,
    requiredSelfChecks: z.array(z.string().min(1)),
    requestHash: sha256Schema,
  })
  .strict()
  .superRefine(refineCurationScope);

/** `relativePath` (within the candidate curation root) -> sha256 of file content, snapshotted before the Agent's edits. */
export const curationBaselineSchema = z.record(workspaceRelativePathSchema, sha256Schema);

export type CandidateBookPackageRef = z.infer<typeof candidateBookPackageRefSchema>;
export type ChangedSourcesSummary = z.infer<typeof changedSourcesSummarySchema>;
export type GateProfile = z.infer<typeof gateProfileSchema>;
export type CurationScope = z.infer<typeof curationScopeSchema>;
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
    candidateCurationHash: sha256Schema,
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
