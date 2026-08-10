import { z } from "zod";
import { curationProfileSchema } from "./curation-profile.js";
import { runIdSchema, sortedUniqueArray, workspaceRelativePathSchema } from "./workflow-run.js";
import { sha256Schema } from "./primitives.js";

export const AGENT_CURATION_SCHEMA_VERSION = 1 as const;
export const MAX_AGENT_STAGE_INPUT_BYTES = 16_777_216 as const;
export const agentStageSchema = z.enum([
  "chapter-digests",
  "book-maps",
  "connections",
  "presentations",
  "guides",
  "quality-review",
]);
export type AgentStage = z.infer<typeof agentStageSchema>;

const stageOrder: readonly AgentStage[] = [
  "chapter-digests",
  "book-maps",
  "connections",
  "presentations",
  "guides",
  "quality-review",
];

const executionSchema = z
  .object({
    mode: z.enum(["local", "remote"]),
    provider: z.string().min(1).nullable(),
    model: z.string().min(1).nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.mode === "local" && (value.provider !== null || value.model !== null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "local stage 不得声明 provider/model" });
    }
    if (value.mode === "remote" && (value.provider === null || value.model === null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "remote stage 必须声明 provider/model" });
    }
  });

const stageListSchema = z.array(agentStageSchema).superRefine((stages, ctx) => {
  const indices = stages.map((stage) => stageOrder.indexOf(stage));
  if (new Set(stages).size !== stages.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "requiredStages 不得重复" });
  }
  if (indices.some((index, position) => position > 0 && index <= indices[position - 1]!)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "requiredStages 必须按 canonical stage 顺序" });
  }
});

const completedStageHashesSchema = z.array(
  z.object({ stage: agentStageSchema, completionHash: sha256Schema }).strict(),
).superRefine((entries, ctx) => {
  const stages = entries.map((entry) => entry.stage);
  if (new Set(stages).size !== stages.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "completedStageHashes 不得重复" });
  }
  const indices = stages.map((stage) => stageOrder.indexOf(stage));
  if (indices.some((index, position) => position > 0 && index <= indices[position - 1]!)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "completedStageHashes 必须按 canonical stage 顺序" });
  }
});

export const agentCurationProgressSchema = z
  .object({
    schemaVersion: z.literal(AGENT_CURATION_SCHEMA_VERSION),
    runId: runIdSchema,
    requestHash: sha256Schema,
    profile: curationProfileSchema,
    requiredStages: stageListSchema,
    currentStageIndex: z.number().int().nonnegative(),
    completedStageHashes: completedStageHashesSchema,
    revision: z.number().int().nonnegative(),
    previousHash: sha256Schema.nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.currentStageIndex > value.requiredStages.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "currentStageIndex 超出 requiredStages" });
    }
    const completed = value.completedStageHashes.map((entry) => entry.stage);
    if (completed.length !== value.currentStageIndex || completed.some((stage, index) => stage !== value.requiredStages[index])) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "completedStageHashes 必须正好覆盖当前之前的 stages" });
    }
    if ((value.revision === 0) !== (value.previousHash === null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "revision=0 时 previousHash 必须为 null" });
    }
  });

export const agentStageRequestSchema = z
  .object({
    schemaVersion: z.literal(AGENT_CURATION_SCHEMA_VERSION),
    runId: runIdSchema,
    requestHash: sha256Schema,
    profile: curationProfileSchema,
    stage: agentStageSchema,
    stageIndex: z.number().int().nonnegative(),
    allowedRoot: workspaceRelativePathSchema,
    declaredInputs: sortedUniqueArray(workspaceRelativePathSchema, (path) => path),
    declaredOutputs: sortedUniqueArray(workspaceRelativePathSchema, (path) => path),
    inputBytes: z.number().int().nonnegative().max(MAX_AGENT_STAGE_INPUT_BYTES),
    inputHash: sha256Schema,
    confirmedTransferManifestHash: sha256Schema,
    execution: executionSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.stage === "quality-review" && value.declaredOutputs.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "quality-review 必须声明 quality-review 输出" });
    }
  });

export const agentStageCompletionSchema = z
  .object({
    schemaVersion: z.literal(AGENT_CURATION_SCHEMA_VERSION),
    runId: runIdSchema,
    requestHash: sha256Schema,
    stage: agentStageSchema,
    stageIndex: z.number().int().nonnegative(),
    execution: executionSchema,
    actualInputBytes: z.number().int().nonnegative().max(MAX_AGENT_STAGE_INPUT_BYTES),
    actualInputHash: sha256Schema,
    confirmedTransferManifestHash: sha256Schema,
    outputFiles: sortedUniqueArray(
      z.object({ path: workspaceRelativePathSchema, sha256: sha256Schema, bytes: z.number().int().nonnegative() }).strict(),
      (file) => file.path,
    ),
    semanticCounts: z.record(z.string().min(1), z.number().int().nonnegative()),
    warnings: z.array(z.string()),
  })
  .strict();

export type AgentCurationProgress = z.infer<typeof agentCurationProgressSchema>;
export type AgentStageRequest = z.infer<typeof agentStageRequestSchema>;
export type AgentStageCompletion = z.infer<typeof agentStageCompletionSchema>;

export function stageIndex(stage: AgentStage): number {
  return stageOrder.indexOf(stage);
}

export const AGENT_STAGE_ORDER = stageOrder;
