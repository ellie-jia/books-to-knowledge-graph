import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import { scopedEdgeRefSchema, scopedNodeRefSchema } from "./refs.js";
import { collectionIdSchema, routeKeySchema } from "./runtime.js";

/** B 相对 A 的增量贡献类别。「都在谈判」不是增量，必须落在这六类之一。 */
export const incrementalContributionKindSchema = z.enum([
  "mechanism",
  "condition",
  "evidence",
  "action",
  "scale",
  "counterexample",
]);

/**
 * 判别联合：verified=true 时必须给出至少一个贡献类别与解释；verified=false 时只允许一个
 * 不通过原因，不得混入任何"成功态"字段——这样失败态无法悄悄携带一个从未被校验过的 kinds。
 */
export const incrementalContributionSchema = z.discriminatedUnion("verified", [
  z
    .object({
      verified: z.literal(true),
      kinds: z.array(incrementalContributionKindSchema).min(1),
      explanation: z.string().min(1),
    })
    .strict(),
  z
    .object({
      verified: z.literal(false),
      reason: z.string().min(1),
    })
    .strict(),
]);

export const gate1ConnectionAssessmentSchema = z
  .object({
    connectionKey: semanticKeySchema,
    relationTypeSupportedBySources: z.boolean(),
    endpointMeaningVerified: z
      .object({
        from: z.boolean(),
        to: z.boolean(),
      })
      .strict(),
    incrementalContribution: incrementalContributionSchema,
    explanationStatesIncrement: z.boolean(),
  })
  .strict();

export const gate1AssessmentSchema = z
  .object({
    schemaVersion: z.literal(1),
    gateProfile: z.literal("negotiation-demo-v1"),
    collectionId: collectionIdSchema,
    routeKey: routeKeySchema,
    curationFingerprint: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    /**
     * 覆盖 Book Map/connection 语义、端点、evidence refs 和上一版 confirmed 来源的稳定语义
     * 身份，但排除 anchorId、display range、sourceSha、Parser/Resolver fingerprint、
     * migration.status 与候选诊断。用于漂移感知的 publish 绑定（decision ten）：完整
     * curationFingerprint 因地址迁移或诊断变化而不再匹配时，这个字段仍可能匹配，允许复用
     * 同一份 assessment 而不必重新走一遍语义评估。
     */
    gate1SemanticFingerprint: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    attempt: z.number().int().min(1).max(3),
    connections: z.array(gate1ConnectionAssessmentSchema).default([]),
    executablePath: z
      .object({
        title: z.string().min(1),
        goal: z.string().min(1),
        steps: z
          .array(
            z
              .object({
                nodeRef: scopedNodeRefSchema,
                action: z.string().min(1),
              })
              .strict(),
          )
          .min(2),
        transitions: z
          .array(
            z
              .object({
                from: scopedNodeRefSchema,
                to: scopedNodeRefSchema,
                edgeRef: scopedEdgeRefSchema,
                dependency: z
                  .object({
                    verified: z.boolean(),
                    rationale: z.string().min(1),
                  })
                  .strict(),
              })
              .strict(),
          )
          .min(1),
      })
      .strict()
      .nullable(),
  })
  .strict();

export type Gate1Assessment = z.infer<typeof gate1AssessmentSchema>;
export type Gate1ConnectionAssessment = z.infer<typeof gate1ConnectionAssessmentSchema>;
export type IncrementalContribution = z.infer<typeof incrementalContributionSchema>;
export type IncrementalContributionKind = z.infer<typeof incrementalContributionKindSchema>;
