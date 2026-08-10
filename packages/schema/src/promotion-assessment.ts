import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { sha256Schema } from "./primitives.js";

export const promotionDecisionSchema = z.enum(["reuse_node", "create_node", "keep_in_digest"]);
export const promotionReasonCodeSchema = z.enum([
  "reuses_existing_identity",
  "new_reusable_knowledge",
  "chapter_specific_detail",
  "example_or_anecdote",
  "insufficient_evidence",
  "duplicate_without_new_value",
  "profile_cap_deferred",
]);

const eligiblePromotionSchema = z.union([
  z.object({ kind: z.literal("reuse_node"), targetNodeRef: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("create_node") }).strict(),
]);
const boundedRefs = z.array(z.string().min(1)).max(64).superRefine((refs, ctx) => {
  if (new Set(refs).size !== refs.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "引用不得重复" });
  if (refs.some((ref, index) => index > 0 && refs[index - 1]! >= ref)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "引用必须稳定排序" });
});

export const promotionAssessmentSchema = z
  .object({
    schemaVersion: z.literal(1),
    candidateRef: z.string().min(1),
    decision: promotionDecisionSchema,
    eligiblePromotion: eligiblePromotionSchema.nullable(),
    targetNodeRef: z.string().min(1).nullable(),
    proposedNodeRef: z.string().min(1).nullable(),
    proposedNodeContentHash: sha256Schema.nullable(),
    evidenceSourceRefs: boundedRefs,
    comparedNodeRefs: boundedRefs,
    supportingCandidateRefs: boundedRefs,
    convergenceCandidateRefs: boundedRefs,
    valueSignals: z
      .object({
        standalone: z.boolean(),
        actionableOrExplanatory: z.boolean(),
        reusableAcrossContexts: z.boolean(),
        supportedAcrossChapters: z.boolean(),
        supportedAcrossBooks: z.boolean(),
      })
      .strict(),
    reasonCode: promotionReasonCodeSchema,
    rationale: z.string().min(1).superRefine((text, ctx) => {
      if (countGraphemes(text) > 500) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "rationale 不超过 500 graphemes" });
    }),
  })
  .strict()
  .superRefine((value, ctx) => {
    const selected = value.decision === "reuse_node" || value.decision === "create_node";
    if (selected && value.eligiblePromotion === null) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "selected promotion 必须声明 eligiblePromotion" });
    if (!selected && value.reasonCode !== "profile_cap_deferred" && value.eligiblePromotion !== null) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "keep decision 不得声明 eligiblePromotion" });
    if (value.decision === "reuse_node") {
      if (value.eligiblePromotion?.kind !== "reuse_node" || value.targetNodeRef === null || value.proposedNodeRef !== null || value.proposedNodeContentHash !== null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "reuse_node 必须有 targetNodeRef 且不得有 proposed node" });
      }
    }
    if (value.decision === "create_node") {
      if (value.eligiblePromotion?.kind !== "create_node" || value.targetNodeRef !== null || value.proposedNodeRef === null || value.proposedNodeContentHash === null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "create_node 必须有 proposedNodeRef/contentHash" });
      }
    }
    if (value.decision === "keep_in_digest" && value.convergenceCandidateRefs.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "keep_in_digest 不得声明 convergence group" });
    }
    if (value.supportingCandidateRefs.includes(value.candidateRef)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "supporting refs 不得包含自身" });
    if (value.decision === "create_node" && !value.valueSignals.standalone) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "create_node 必须 standalone" });
    if (selected && value.evidenceSourceRefs.length === 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "selected promotion 必须有 evidence" });
  });

export const promotionAssessmentFileSchema = z
  .object({ schemaVersion: z.literal(1), bookKey: z.string().min(1), digestSetHash: sha256Schema, assessments: z.array(promotionAssessmentSchema) })
  .strict();

export type PromotionAssessment = z.infer<typeof promotionAssessmentSchema>;
export type PromotionAssessmentFile = z.infer<typeof promotionAssessmentFileSchema>;
